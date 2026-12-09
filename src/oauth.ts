import crypto from "crypto";
import fs from "fs";
import path from "path";
import express, { NextFunction, Request, Response, Router } from "express";

const AUTH_CODE_TTL_MS = 5 * 60 * 1000;
const ACCESS_TOKEN_TTL_S = parseInt(process.env.HEVY_MCP_ACCESS_TOKEN_TTL ?? "3600", 10);
const REFRESH_TOKEN_TTL_S = parseInt(
  process.env.HEVY_MCP_REFRESH_TOKEN_TTL ?? String(30 * 24 * 3600),
  10
);
// Registration is anonymous by design (MCP clients need it): cap what a
// stranger can make us keep.
const MAX_CLIENTS = 50;
const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2048;
const MAX_CLIENT_NAME_LENGTH = 200;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;
const LOGIN_MAX_TRACKED_IPS = 10_000;
export const MIN_ADMIN_PASSWORD_LENGTH = 12;
const FORBIDDEN_REDIRECT_SCHEMES = new Set(["javascript:", "data:", "file:", "vbscript:", "blob:"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const AUTHORIZE_FIELDS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "state",
  "code_challenge",
  "code_challenge_method",
  "scope",
  "resource",
] as const;

interface Client {
  client_id: string;
  client_name?: string;
  redirect_uris: string[];
  issued_at: number;
}

interface Grant {
  client_id: string;
  expires_at: number;
}

interface AuthCode extends Grant {
  redirect_uri: string;
  code_challenge: string;
}

interface StoreFile {
  version: 1;
  clients: Record<string, Client>;
  access_tokens: Record<string, Grant>;
  refresh_tokens: Record<string, Grant>;
}

export interface OAuthOptions {
  baseUrl: string;
  resourceUrl: string;
  adminPassword: string;
  /** JSON file for clients and token hashes; null keeps everything in memory. */
  storePath: string | null;
  loginFailureDelayMs?: number;
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sha256Equals(candidate: string, expectedHash: string): boolean {
  return crypto.timingSafeEqual(Buffer.from(sha256(candidate), "hex"), Buffer.from(expectedHash, "hex"));
}

function newSecret(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** https anywhere, http only on loopback, custom app schemes, never script-capable ones. */
export function isAllowedRedirectUri(uri: string): boolean {
  if (uri.length > MAX_URI_LENGTH) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || FORBIDDEN_REDIRECT_SCHEMES.has(url.protocol)) return false;
  if (url.protocol === "https:") return url.host !== "";
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(url.hostname);
  return true;
}

function withQuery(uri: string, params: Record<string, string | undefined>): string {
  const url = new URL(uri);
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

export class OAuthStore {
  clients = new Map<string, Client>();
  accessTokens = new Map<string, Grant>();
  refreshTokens = new Map<string, Grant>();
  authCodes = new Map<string, AuthCode>();
  private loginFailures = new Map<string, number[]>();

  constructor(private readonly file: string | null) {
    this.load();
  }

  private load(): void {
    if (!this.file || !fs.existsSync(this.file)) return;
    try {
      const data = JSON.parse(fs.readFileSync(this.file, "utf8")) as StoreFile;
      this.clients = new Map(Object.entries(data.clients ?? {}));
      this.accessTokens = new Map(Object.entries(data.access_tokens ?? {}));
      this.refreshTokens = new Map(Object.entries(data.refresh_tokens ?? {}));
    } catch (error) {
      console.error(`OAuth: could not read ${this.file}, starting empty: ${String(error)}`);
    }
  }

  save(): void {
    if (!this.file) return;
    const data: StoreFile = {
      version: 1,
      clients: Object.fromEntries(this.clients),
      access_tokens: Object.fromEntries(this.accessTokens),
      refresh_tokens: Object.fromEntries(this.refreshTokens),
    };
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } catch (error) {
      console.error(`OAuth: could not write ${this.file}: ${String(error)}`);
    }
  }

  registerClient(client: Client): void {
    while (this.clients.size >= MAX_CLIENTS) {
      const oldest = [...this.clients.values()].reduce((a, b) => (a.issued_at <= b.issued_at ? a : b));
      this.clients.delete(oldest.client_id);
    }
    this.clients.set(client.client_id, client);
    this.save();
  }

  pruneExpired(now = Date.now()): void {
    for (const map of [this.authCodes, this.accessTokens, this.refreshTokens]) {
      for (const [key, grant] of map) {
        if (grant.expires_at <= now) map.delete(key);
      }
    }
  }

  issueTokens(clientId: string): { access_token: string; refresh_token: string } {
    const now = Date.now();
    const access_token = newSecret();
    const refresh_token = newSecret();
    this.accessTokens.set(sha256(access_token), {
      client_id: clientId,
      expires_at: now + ACCESS_TOKEN_TTL_S * 1000,
    });
    this.refreshTokens.set(sha256(refresh_token), {
      client_id: clientId,
      expires_at: now + REFRESH_TOKEN_TTL_S * 1000,
    });
    this.pruneExpired(now);
    this.save();
    return { access_token, refresh_token };
  }

  /** Single use: the refresh token is removed whatever the outcome. */
  takeRefreshToken(token: string): Grant | undefined {
    const key = sha256(token);
    const grant = this.refreshTokens.get(key);
    if (!grant) return undefined;
    this.refreshTokens.delete(key);
    this.save();
    return grant.expires_at > Date.now() ? grant : undefined;
  }

  findAccessToken(token: string): Grant | undefined {
    const grant = this.accessTokens.get(sha256(token));
    return grant && grant.expires_at > Date.now() ? grant : undefined;
  }

  loginLocked(ip: string, now = Date.now()): boolean {
    for (const [key, failures] of this.loginFailures) {
      const recent = failures.filter((t) => t > now - LOGIN_LOCKOUT_MS);
      if (recent.length) this.loginFailures.set(key, recent);
      else this.loginFailures.delete(key);
    }
    return (this.loginFailures.get(ip)?.length ?? 0) >= LOGIN_MAX_FAILURES;
  }

  recordLoginFailure(ip: string): void {
    const failures = this.loginFailures.get(ip);
    if (failures) failures.push(Date.now());
    else if (this.loginFailures.size < LOGIN_MAX_TRACKED_IPS) this.loginFailures.set(ip, [Date.now()]);
  }

  resetLoginFailures(ip: string): void {
    this.loginFailures.delete(ip);
  }
}

interface AuthorizeRequest {
  client: Client;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
}

type ParseResult = { ok: AuthorizeRequest } | { error: (res: Response) => void };

/**
 * Errors found before the redirect URI is trusted are answered with a plain
 * 400; later ones go back to the client through the redirect URI (RFC 6749 4.1.2.1).
 */
function parseAuthorizeRequest(store: OAuthStore, params: Record<string, unknown>): ParseResult {
  const client = store.clients.get(str(params.client_id) ?? "");
  if (!client) {
    return { error: (res) => res.status(400).type("text").send("Unknown client_id") };
  }
  const redirectUri = str(params.redirect_uri);
  if (!redirectUri || !client.redirect_uris.includes(redirectUri)) {
    return { error: (res) => res.status(400).type("text").send("redirect_uri is not registered") };
  }

  const state = str(params.state);
  const fail = (error: string, description: string): ParseResult => ({
    error: (res) =>
      res.redirect(302, withQuery(redirectUri, { error, error_description: description, state })),
  });

  if (params.response_type !== "code") {
    return fail("unsupported_response_type", "Only response_type=code is supported");
  }
  const codeChallenge = str(params.code_challenge);
  if (!codeChallenge || params.code_challenge_method !== "S256") {
    return fail("invalid_request", "PKCE with code_challenge_method=S256 is required");
  }
  return { ok: { client, redirectUri, state, codeChallenge } };
}

function renderAuthorizePage(
  res: Response,
  auth: AuthorizeRequest,
  params: Record<string, unknown>,
  error?: string,
  status = 200
): void {
  const hidden = AUTHORIZE_FIELDS.map((name) => str(params[name]))
    .map((value, i) =>
      value ? `<input type="hidden" name="${AUTHORIZE_FIELDS[i]}" value="${escapeHtml(value)}">` : ""
    )
    .join("\n    ");
  const clientName = escapeHtml(auth.client.client_name ?? "Client MCP inconnu");
  const redirectHost = escapeHtml(new URL(auth.redirectUri).host || auth.redirectUri);

  res
    .status(status)
    .set({
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      // No form-action: browsers apply it to the redirect that follows the
      // POST, which would block the hop back to the client's redirect_uri.
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    })
    .type("html").send(`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Hevy MCP — Autorisation</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f4f5f7; color: #1d1d1f;
         display: flex; justify-content: center; padding: 48px 16px; margin: 0; }
  main { background: #fff; border-radius: 12px; padding: 32px; max-width: 420px; width: 100%;
         box-shadow: 0 2px 12px rgba(0,0,0,.08); }
  h1 { font-size: 1.3rem; margin-top: 0; }
  .muted { color: #555; font-size: .92rem; }
  label { display: block; margin: 20px 0 6px; font-weight: 600; }
  input[type=password] { width: 100%; box-sizing: border-box; padding: 10px; font-size: 1rem;
                         border: 1px solid #c7c7cc; border-radius: 8px; }
  .actions { display: flex; gap: 12px; margin-top: 20px; }
  button { flex: 1; padding: 10px; font-size: 1rem; border-radius: 8px; border: 0; cursor: pointer; }
  .approve { background: #0a66c2; color: #fff; }
  .deny { background: #e5e5ea; color: #1d1d1f; }
  .error { color: #b00020; font-weight: 600; }
</style>
</head>
<body>
<main>
  <h1>Autoriser l'accès à vos données Hevy</h1>
  <p class="muted"><strong>${clientName}</strong> demande l'accès à ce serveur MCP Hevy.
  Après validation, vous serez redirigé vers <strong>${redirectHost}</strong>.</p>
  ${error ? `<p class="error">${escapeHtml(error)}</p>` : ""}
  <form method="post" action="/oauth/authorize">
    ${hidden}
    <label for="password">Mot de passe du serveur</label>
    <input id="password" name="password" type="password" autocomplete="current-password" autofocus>
    <div class="actions">
      <button class="deny" type="submit" name="decision" value="deny">Refuser</button>
      <button class="approve" type="submit" name="decision" value="approve">Autoriser</button>
    </div>
  </form>
</main>
</body>
</html>`);
}

function tokenError(res: Response, status: number, error: string, description: string): void {
  res.status(status).set("Cache-Control", "no-store").json({ error, error_description: description });
}

export function createOAuth(options: OAuthOptions): {
  router: Router;
  requireBearer: (req: Request, res: Response, next: NextFunction) => void;
  store: OAuthStore;
} {
  if (options.adminPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
    throw new Error(`admin password must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters`);
  }
  const { baseUrl, resourceUrl } = options;
  const adminPasswordHash = sha256(options.adminPassword);
  const failureDelayMs = options.loginFailureDelayMs ?? 1000;
  const store = new OAuthStore(options.storePath);
  const router = express.Router();
  const parseBody = [
    express.urlencoded({ extended: false, limit: "16kb" }),
    express.json({ limit: "16kb" }),
  ];

  router.get("/.well-known/oauth-protected-resource", (_req, res) => {
    res.json({ resource: resourceUrl, authorization_servers: [baseUrl] });
  });

  router.get("/.well-known/oauth-authorization-server", (_req, res) => {
    res.json({
      issuer: baseUrl,
      authorization_endpoint: `${baseUrl}/oauth/authorize`,
      token_endpoint: `${baseUrl}/oauth/token`,
      registration_endpoint: `${baseUrl}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    });
  });

  router.post("/oauth/register", parseBody, (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const uris = body.redirect_uris;
    if (
      !Array.isArray(uris) ||
      uris.length === 0 ||
      uris.length > MAX_REDIRECT_URIS ||
      !uris.every((uri) => typeof uri === "string" && isAllowedRedirectUri(uri))
    ) {
      tokenError(res, 400, "invalid_redirect_uri", "redirect_uris must list https, loopback http or app URIs");
      return;
    }
    const authMethod = body.token_endpoint_auth_method ?? "none";
    if (authMethod !== "none") {
      tokenError(res, 400, "invalid_client_metadata", "Only token_endpoint_auth_method=none is supported");
      return;
    }

    const client: Client = {
      client_id: crypto.randomUUID(),
      client_name: str(body.client_name)?.slice(0, MAX_CLIENT_NAME_LENGTH),
      redirect_uris: uris as string[],
      issued_at: Math.floor(Date.now() / 1000),
    };
    store.registerClient(client);
    console.log(`OAuth: registered client ${client.client_id} (${client.client_name ?? "unnamed"})`);
    res.status(201).json({
      client_id: client.client_id,
      client_id_issued_at: client.issued_at,
      client_name: client.client_name,
      redirect_uris: client.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
  });

  router.get("/oauth/authorize", (req, res) => {
    const params = req.query as Record<string, unknown>;
    const parsed = parseAuthorizeRequest(store, params);
    if ("error" in parsed) return parsed.error(res);
    renderAuthorizePage(res, parsed.ok, params);
  });

  router.post("/oauth/authorize", parseBody, async (req: Request, res: Response) => {
    const form = (req.body ?? {}) as Record<string, unknown>;
    const parsed = parseAuthorizeRequest(store, form);
    if ("error" in parsed) return parsed.error(res);
    const auth = parsed.ok;

    if (form.decision !== "approve") {
      res.redirect(
        302,
        withQuery(auth.redirectUri, {
          error: "access_denied",
          error_description: "The user denied the request",
          state: auth.state,
        })
      );
      return;
    }

    const ip = req.ip ?? "unknown";
    if (store.loginLocked(ip)) {
      renderAuthorizePage(res, auth, form, "Trop de tentatives échouées. Réessayez dans quelques minutes.", 429);
      return;
    }
    if (!sha256Equals(str(form.password) ?? "", adminPasswordHash)) {
      store.recordLoginFailure(ip);
      console.warn(`OAuth: wrong password from ${ip}`);
      await new Promise((resolve) => setTimeout(resolve, failureDelayMs));
      renderAuthorizePage(res, auth, form, "Mot de passe incorrect.", 401);
      return;
    }
    store.resetLoginFailures(ip);

    store.pruneExpired();
    const code = newSecret();
    store.authCodes.set(code, {
      client_id: auth.client.client_id,
      redirect_uri: auth.redirectUri,
      code_challenge: auth.codeChallenge,
      expires_at: Date.now() + AUTH_CODE_TTL_MS,
    });
    console.log(`OAuth: approved client ${auth.client.client_id}`);
    // 303 so the browser follows with a GET.
    res.redirect(303, withQuery(auth.redirectUri, { code, state: auth.state }));
  });

  router.post("/oauth/token", parseBody, (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const clientId = str(body.client_id);
    if (!clientId || !store.clients.has(clientId)) {
      tokenError(res, 401, "invalid_client", "Unknown client_id");
      return;
    }

    if (body.grant_type === "authorization_code") {
      const code = str(body.code) ?? "";
      const stored = store.authCodes.get(code);
      // Single use, even when the exchange fails.
      store.authCodes.delete(code);
      const verifier = str(body.code_verifier);
      if (
        !stored ||
        stored.expires_at <= Date.now() ||
        stored.client_id !== clientId ||
        stored.redirect_uri !== body.redirect_uri ||
        !verifier ||
        crypto.createHash("sha256").update(verifier).digest("base64url") !== stored.code_challenge
      ) {
        tokenError(res, 400, "invalid_grant", "Invalid, expired or already used authorization code");
        return;
      }
    } else if (body.grant_type === "refresh_token") {
      const grant = store.takeRefreshToken(str(body.refresh_token) ?? "");
      if (!grant || grant.client_id !== clientId) {
        tokenError(res, 400, "invalid_grant", "Invalid or expired refresh token");
        return;
      }
    } else {
      tokenError(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token");
      return;
    }

    const tokens = store.issueTokens(clientId);
    res.set("Cache-Control", "no-store").json({
      ...tokens,
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_S,
    });
  });

  const resourceMetadata = `${baseUrl}/.well-known/oauth-protected-resource`;

  function requireBearer(req: Request, res: Response, next: NextFunction): void {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    const grant = token ? store.findAccessToken(token) : undefined;
    if (!grant) {
      res
        .status(401)
        .set(
          "WWW-Authenticate",
          `Bearer resource_metadata="${resourceMetadata}"${token ? ', error="invalid_token"' : ""}`
        )
        .json({ error: "invalid_token", error_description: "Missing, invalid or expired access token" });
      return;
    }
    res.locals.clientId = grant.client_id;
    next();
  }

  return { router, requireBearer, store };
}
