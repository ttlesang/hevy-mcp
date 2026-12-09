import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import express from "express";
import { createOAuth, isAllowedRedirectUri, LOGIN_MAX_FAILURES, OAuthStore } from "../src/oauth.js";

const PASSWORD = "correct-horse-battery";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "a".repeat(50);
const CHALLENGE = crypto.createHash("sha256").update(VERIFIER).digest("base64url");

let baseUrl = "";
let server: ReturnType<express.Express["listen"]>;
let storePath = "";

before(async () => {
  storePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hevy-oauth-")), "oauth.json");
  const oauth = createOAuth({
    baseUrl: "https://hevy.example.com",
    resourceUrl: "https://hevy.example.com/mcp",
    adminPassword: PASSWORD,
    storePath,
    loginFailureDelayMs: 0,
  });
  const app = express();
  app.set("trust proxy", 1);
  app.use(oauth.router);
  app.get("/mcp", oauth.requireBearer, (_req, res) => {
    res.json({ client: res.locals.clientId });
  });
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

async function register(redirectUris: unknown = [REDIRECT]): Promise<Response> {
  return fetch(`${baseUrl}/oauth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Test", redirect_uris: redirectUris }),
  });
}

async function newClient(): Promise<string> {
  const response = await register();
  assert.equal(response.status, 201);
  return ((await response.json()) as { client_id: string }).client_id;
}

function authorizeParams(clientId: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    state: "s1",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    ...extra,
  };
}

async function submit(form: Record<string, string>, ip = "203.0.113.1"): Promise<Response> {
  return fetch(`${baseUrl}/oauth/authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Forwarded-For": ip },
    body: new URLSearchParams(form),
    redirect: "manual",
  });
}

async function approve(clientId: string, ip?: string): Promise<string> {
  const response = await submit({ ...authorizeParams(clientId), password: PASSWORD, decision: "approve" }, ip);
  assert.equal(response.status, 303);
  const location = new URL(response.headers.get("location")!);
  assert.equal(location.searchParams.get("state"), "s1");
  return location.searchParams.get("code")!;
}

async function token(form: Record<string, string>): Promise<Response> {
  return fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
}

async function exchange(clientId: string, code: string) {
  return token({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: REDIRECT,
    code_verifier: VERIFIER,
  });
}

describe("redirect URIs", () => {
  test("allows https, loopback http and app schemes", () => {
    assert.ok(isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback"));
    assert.ok(isAllowedRedirectUri("http://localhost:6274/callback"));
    assert.ok(isAllowedRedirectUri("http://127.0.0.1/cb"));
    assert.ok(isAllowedRedirectUri("cursor://callback"));
  });

  test("rejects remote http, script schemes and fragments", () => {
    assert.ok(!isAllowedRedirectUri("http://evil.example.com/cb"));
    assert.ok(!isAllowedRedirectUri("javascript:alert(1)"));
    assert.ok(!isAllowedRedirectUri("data:text/html,hi"));
    assert.ok(!isAllowedRedirectUri("https://claude.ai/cb#frag"));
    assert.ok(!isAllowedRedirectUri("not a uri"));
  });

  test("registration refuses invalid redirect URIs", async () => {
    assert.equal((await register(["http://evil.example.com/cb"])).status, 400);
    assert.equal((await register([])).status, 400);
    assert.equal((await register("https://claude.ai/cb")).status, 400);
  });
});

describe("authorization", () => {
  test("GET shows the password page and issues no code", async () => {
    const clientId = await newClient();
    const response = await fetch(`${baseUrl}/oauth/authorize?${new URLSearchParams(authorizeParams(clientId))}`, {
      redirect: "manual",
    });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Mot de passe du serveur/);
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    // form-action would also block the redirect to the client after approval.
    assert.doesNotMatch(response.headers.get("content-security-policy")!, /form-action/);
  });

  test("unknown client or unregistered redirect_uri is a plain 400", async () => {
    const clientId = await newClient();
    const unknown = await submit({ ...authorizeParams("nope"), password: PASSWORD, decision: "approve" });
    assert.equal(unknown.status, 400);
    const otherRedirect = await submit({
      ...authorizeParams(clientId, { redirect_uri: "https://attacker.example.com/cb" }),
      password: PASSWORD,
      decision: "approve",
    });
    assert.equal(otherRedirect.status, 400);
  });

  test("plain PKCE is refused", async () => {
    const clientId = await newClient();
    const response = await submit({
      ...authorizeParams(clientId, { code_challenge_method: "plain", code_challenge: VERIFIER }),
      password: PASSWORD,
      decision: "approve",
    });
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get("location")!).searchParams.get("error"), "invalid_request");
  });

  test("page escapes client-controlled values", async () => {
    const clientId = await newClient();
    const response = await fetch(
      `${baseUrl}/oauth/authorize?${new URLSearchParams(authorizeParams(clientId, { state: '"><script>x</script>' }))}`
    );
    const page = await response.text();
    assert.ok(!page.includes("<script>x</script>"));
  });

  test("wrong password is refused", async () => {
    const clientId = await newClient();
    const response = await submit({ ...authorizeParams(clientId), password: "nope", decision: "approve" }, "203.0.113.50");
    assert.equal(response.status, 401);
  });

  test("lockout applies per client IP", async () => {
    const clientId = await newClient();
    const attacker = "198.51.100.66";
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      await submit({ ...authorizeParams(clientId), password: "bad", decision: "approve" }, attacker);
    }
    const locked = await submit({ ...authorizeParams(clientId), password: PASSWORD, decision: "approve" }, attacker);
    assert.equal(locked.status, 429);
    await approve(clientId, "203.0.113.99");
  });

  test("deny redirects with access_denied", async () => {
    const clientId = await newClient();
    const response = await submit({ ...authorizeParams(clientId), decision: "deny" });
    assert.equal(response.status, 302);
    assert.equal(new URL(response.headers.get("location")!).searchParams.get("error"), "access_denied");
  });
});

describe("tokens", () => {
  test("code exchange gives a working bearer token", async () => {
    const clientId = await newClient();
    const response = await exchange(clientId, await approve(clientId));
    assert.equal(response.status, 200);
    const body = (await response.json()) as { access_token: string; expires_in: number };
    assert.equal(body.expires_in, 3600);

    const mcp = await fetch(`${baseUrl}/mcp`, { headers: { Authorization: `Bearer ${body.access_token}` } });
    assert.equal(mcp.status, 200);
    assert.deepEqual(await mcp.json(), { client: clientId });
  });

  test("tokens are stored hashed", async () => {
    const clientId = await newClient();
    const body = (await (await exchange(clientId, await approve(clientId))).json()) as { access_token: string };
    assert.ok(!fs.readFileSync(storePath, "utf8").includes(body.access_token));
    assert.equal(fs.statSync(storePath).mode & 0o777, 0o600);
  });

  test("code is single use, even after a failed exchange", async () => {
    const clientId = await newClient();
    const code = await approve(clientId);
    const bad = await token({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: REDIRECT,
      code_verifier: "wrong",
    });
    assert.equal(bad.status, 400);
    assert.equal((await exchange(clientId, code)).status, 400);
  });

  test("code is bound to its client", async () => {
    const clientId = await newClient();
    const other = await newClient();
    assert.equal((await exchange(other, await approve(clientId))).status, 400);
  });

  test("refresh token rotates", async () => {
    const clientId = await newClient();
    const first = (await (await exchange(clientId, await approve(clientId))).json()) as { refresh_token: string };
    const refreshed = await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: first.refresh_token });
    assert.equal(refreshed.status, 200);
    const reused = await token({ grant_type: "refresh_token", client_id: clientId, refresh_token: first.refresh_token });
    assert.equal(reused.status, 400);
  });

  test("missing or invalid bearer token is refused", async () => {
    const none = await fetch(`${baseUrl}/mcp`);
    assert.equal(none.status, 401);
    assert.match(none.headers.get("www-authenticate")!, /resource_metadata=/);
    const invalid = await fetch(`${baseUrl}/mcp`, { headers: { Authorization: "Bearer nope" } });
    assert.equal(invalid.status, 401);
  });

  test("expired access token is refused", () => {
    const store = new OAuthStore(null);
    const { access_token } = store.issueTokens("c1");
    assert.ok(store.findAccessToken(access_token));
    for (const grant of store.accessTokens.values()) grant.expires_at = Date.now() - 1;
    assert.equal(store.findAccessToken(access_token), undefined);
  });
});

describe("store", () => {
  test("clients and tokens survive a restart", async () => {
    const clientId = await newClient();
    const body = (await (await exchange(clientId, await approve(clientId))).json()) as { access_token: string };
    const reloaded = new OAuthStore(storePath);
    assert.ok(reloaded.clients.has(clientId));
    assert.equal(reloaded.findAccessToken(body.access_token)?.client_id, clientId);
  });
});
