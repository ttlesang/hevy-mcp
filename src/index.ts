import "dotenv/config";
import http from "http";
import crypto from "crypto";
import express, { Request, Response } from "express";
import cors from "cors";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { HevyClient, Workout, WorkoutSet } from "./hevyClient.js";

// ── helpers ────────────────────────────────────────────────────────────────

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatWeight(kg: number | null): string {
  return kg !== null ? `${kg} kg` : "—";
}

function formatSet(set: WorkoutSet): string {
  const parts: string[] = [`Set ${set.index + 1}`];
  if (set.reps !== null) parts.push(`${set.reps} reps`);
  if (set.weight_kg !== null) parts.push(formatWeight(set.weight_kg));
  if (set.duration_seconds !== null)
    parts.push(formatDuration(set.duration_seconds));
  if (set.distance_meters !== null) parts.push(`${set.distance_meters} m`);
  if (set.rpe !== null) parts.push(`RPE ${set.rpe}`);
  return parts.join(" · ");
}

function formatWorkoutSummary(w: Workout): string {
  const start = formatDate(w.start_time);
  const end = new Date(w.end_time);
  const startD = new Date(w.start_time);
  const durationSec = Math.round((end.getTime() - startD.getTime()) / 1000);
  const duration = formatDuration(durationSec);
  const exerciseCount = w.exercises?.length ?? 0;
  return `• [${w.id}] ${w.title} — ${start} (${duration}) — ${exerciseCount} exercice(s)`;
}

function formatWorkoutDetail(w: Workout): string {
  const start = formatDate(w.start_time);
  const end = new Date(w.end_time);
  const startD = new Date(w.start_time);
  const durationSec = Math.round((end.getTime() - startD.getTime()) / 1000);

  const lines: string[] = [
    `# ${w.title}`,
    `Date : ${start}  |  Durée : ${formatDuration(durationSec)}`,
    w.description ? `Note : ${w.description}` : "",
    "",
  ];

  for (const ex of w.exercises ?? []) {
    lines.push(`## ${ex.title}`);
    if (ex.notes) lines.push(`_${ex.notes}_`);
    for (const set of ex.sets ?? []) {
      lines.push(`  ${formatSet(set)}`);
    }
    lines.push("");
  }

  return lines.filter((l, i, arr) => !(l === "" && arr[i - 1] === "")).join("\n");
}

// ── initialisation ─────────────────────────────────────────────────────────

const apiKey = process.env.HEVY_API_KEY;
if (!apiKey) {
  console.error("Error: HEVY_API_KEY environment variable is not set.");
  process.exit(1);
}

const hevy = new HevyClient(apiKey);

// ── tool definitions ───────────────────────────────────────────────────────

const TOOLS = [
  {
    name: "list_workouts",
    description: "Récupère la liste des séances Hevy récentes.",
    inputSchema: {
      type: "object" as const,
      properties: {
        page: { type: "number", description: "Numéro de page (défaut: 1)" },
        pageSize: {
          type: "number",
          description: "Nombre de séances par page (défaut: 10)",
        },
      },
    },
  },
  {
    name: "get_workout",
    description: "Détails complets d'une séance (exercices, sets, reps, poids).",
    inputSchema: {
      type: "object" as const,
      required: ["workoutId"],
      properties: {
        workoutId: {
          type: "string",
          description: "Identifiant unique de la séance",
        },
      },
    },
  },
  {
    name: "get_workout_count",
    description: "Nombre total de séances enregistrées dans Hevy.",
    inputSchema: { type: "object" as const, properties: {} },
  },
  {
    name: "list_workout_events",
    description:
      "Historique des événements de séances (créations, modifications) pour suivre la progression.",
    inputSchema: {
      type: "object" as const,
      properties: {
        page: { type: "number", description: "Numéro de page (défaut: 1)" },
        pageSize: {
          type: "number",
          description: "Événements par page (défaut: 10)",
        },
        since: {
          type: "string",
          description: "Filtrer depuis cette date (format ISO 8601, ex: 2024-01-01T00:00:00Z)",
        },
      },
    },
  },
];

// ── tool handler ───────────────────────────────────────────────────────────

async function handleToolCall(request: { params: { name: string; arguments?: Record<string, unknown> } }) {
  const { name, arguments: args } = request.params;
  const a = (args ?? {}) as Record<string, unknown>;

  try {
    switch (name) {
      case "list_workouts": {
        const page = typeof a.page === "number" ? a.page : 1;
        const pageSize = typeof a.pageSize === "number" ? a.pageSize : 10;
        const data = await hevy.listWorkouts(page, pageSize);
        const lines = [
          `Page ${data.page}/${data.page_count} — ${data.workouts.length} séance(s)`,
          "",
          ...data.workouts.map(formatWorkoutSummary),
        ];
        return { content: [{ type: "text" as const, text: lines.join("\n") }] };
      }

      case "get_workout": {
        if (typeof a.workoutId !== "string")
          throw new Error("workoutId est requis.");
        const workout = await hevy.getWorkout(a.workoutId);
        return { content: [{ type: "text" as const, text: formatWorkoutDetail(workout) }] };
      }

      case "get_workout_count": {
        const data = await hevy.getWorkoutCount();
        return {
          content: [
            {
              type: "text" as const,
              text: `Nombre total de séances enregistrées : ${data.workout_count}`,
            },
          ],
        };
      }

      case "list_workout_events": {
        const page = typeof a.page === "number" ? a.page : 1;
        const pageSize = typeof a.pageSize === "number" ? a.pageSize : 10;
        const since = typeof a.since === "string" ? a.since : undefined;
        const data = await hevy.listWorkoutEvents(page, pageSize, since);
        const lines = [
          `Page ${data.page}/${data.page_count} — ${data.workout_events.length} événement(s)`,
          since ? `Depuis : ${formatDate(since)}` : "",
          "",
          ...data.workout_events.map(
            (e) =>
              `• [${e.type}] Séance ${e.workout_id} — ${formatDate(e.created_at)}`
          ),
        ].filter((l) => l !== "");
        return { content: [{ type: "text" as const, text: lines.join("\n") }] };
      }

      default:
        throw new Error(`Outil inconnu : ${name}`);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      content: [{ type: "text" as const, text: `Erreur : ${message}` }],
      isError: true,
    };
  }
}

// ── OAuth 2.0 state ────────────────────────────────────────────────────────

interface OAuthClient {
  client_id: string;
  redirect_uris: string[];
}

interface AuthCode {
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  expires_at: number;
}

const oauthClients = new Map<string, OAuthClient>();
const authCodes = new Map<string, AuthCode>();
const accessTokens = new Set<string>();

function verifyPkce(verifier: string, challenge: string, method: string): boolean {
  if (method === "S256") {
    const hash = crypto
      .createHash("sha256")
      .update(verifier)
      .digest("base64url");
    return hash === challenge;
  }
  // plain
  return verifier === challenge;
}

// ── HTTP / SSE server ──────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT ?? "3000", 10);
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;

const app = express();
app.use(cors({
  origin: "*",
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "mcp-session-id"],
  exposedHeaders: ["mcp-session-id"],
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Active transports keyed by session ID
const transports = new Map<string, StreamableHTTPServerTransport>();

// ── OAuth discovery ────────────────────────────────────────────────────────

app.get("/.well-known/oauth-protected-resource", (_req: Request, res: Response) => {
  res.json({
    resource: BASE_URL,
    authorization_servers: [BASE_URL],
  });
});

app.get("/.well-known/oauth-authorization-server", (_req: Request, res: Response) => {
  res.json({
    issuer: BASE_URL,
    authorization_endpoint: `${BASE_URL}/oauth/authorize`,
    token_endpoint: `${BASE_URL}/oauth/token`,
    registration_endpoint: `${BASE_URL}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    code_challenge_methods_supported: ["S256", "plain"],
    token_endpoint_auth_methods_supported: ["none"],
  });
});

// ── Dynamic client registration (RFC 7591) ─────────────────────────────────

app.post("/oauth/register", (req: Request, res: Response) => {
  const { redirect_uris = [], client_name } = req.body as {
    redirect_uris?: string[];
    client_name?: string;
  };

  const client_id = crypto.randomUUID();
  const client: OAuthClient = { client_id, redirect_uris };
  oauthClients.set(client_id, client);

  console.log(`OAuth: registered client ${client_id} (${client_name ?? "unnamed"})`);
  res.status(201).json({
    client_id,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    redirect_uris,
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
});

// ── Authorization endpoint ─────────────────────────────────────────────────

app.get("/oauth/authorize", (req: Request, res: Response) => {
  const {
    client_id,
    redirect_uri,
    state,
    code_challenge,
    code_challenge_method = "S256",
  } = req.query as Record<string, string>;

  if (!client_id || !redirect_uri || !code_challenge) {
    res.status(400).json({ error: "invalid_request", error_description: "Missing required parameters" });
    return;
  }

  const code = crypto.randomBytes(32).toString("base64url");
  authCodes.set(code, {
    client_id,
    redirect_uri,
    code_challenge,
    code_challenge_method,
    expires_at: Date.now() + 5 * 60 * 1000, // 5 min
  });

  const target = new URL(redirect_uri);
  target.searchParams.set("code", code);
  if (state) target.searchParams.set("state", state);

  console.log(`OAuth: auto-approved auth for client ${client_id}`);
  res.redirect(target.toString());
});

// ── Token endpoint ─────────────────────────────────────────────────────────

app.post("/oauth/token", (req: Request, res: Response) => {
  const { grant_type, code, code_verifier, redirect_uri } = req.body as Record<string, string>;

  if (grant_type !== "authorization_code") {
    res.status(400).json({ error: "unsupported_grant_type" });
    return;
  }

  if (!code || !code_verifier) {
    res.status(400).json({ error: "invalid_request", error_description: "Missing code or code_verifier" });
    return;
  }

  const stored = authCodes.get(code);
  if (!stored) {
    res.status(400).json({ error: "invalid_grant", error_description: "Unknown or expired code" });
    return;
  }

  if (Date.now() > stored.expires_at) {
    authCodes.delete(code);
    res.status(400).json({ error: "invalid_grant", error_description: "Code expired" });
    return;
  }

  if (stored.redirect_uri !== redirect_uri) {
    res.status(400).json({ error: "invalid_grant", error_description: "redirect_uri mismatch" });
    return;
  }

  if (!verifyPkce(code_verifier, stored.code_challenge, stored.code_challenge_method)) {
    res.status(400).json({ error: "invalid_grant", error_description: "PKCE verification failed" });
    return;
  }

  authCodes.delete(code);

  const access_token = crypto.randomUUID();
  accessTokens.add(access_token);

  console.log(`OAuth: issued access token for client ${stored.client_id}`);
  res.json({
    access_token,
    token_type: "bearer",
    expires_in: 86400,
  });
});

// ── Bearer token middleware ────────────────────────────────────────────────

function requireBearer(req: Request, res: Response, next: () => void): void {
  const auth = req.headers["authorization"];
  if (!auth || !auth.startsWith("Bearer ")) {
    res.status(401).json({ error: "unauthorized", error_description: "Missing Bearer token" });
    return;
  }
  const token = auth.slice(7);
  if (!accessTokens.has(token)) {
    res.status(401).json({ error: "unauthorized", error_description: "Invalid or expired token" });
    return;
  }
  next();
}

// ── Health (public) ────────────────────────────────────────────────────────

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

// ── MCP endpoint (protected, GET + POST) ──────────────────────────────────

app.all("/sse", requireBearer as express.RequestHandler, async (req: Request, res: Response) => {
  console.log(`[MCP] ${req.method} /sse — session: ${req.headers["mcp-session-id"] ?? "new"}`);

  const sessionId = (req.headers["mcp-session-id"] as string | undefined) ?? crypto.randomUUID();
  let transport = transports.get(sessionId);

  if (!transport) {
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => sessionId,
    });
    transports.set(sessionId, transport);

    const mcpServer = new Server(
      { name: "hevy-mcp", version: "1.0.0" },
      { capabilities: { tools: {} } }
    );
    registerHandlers(mcpServer);
    await mcpServer.connect(transport);

    transport.onclose = () => {
      transports.delete(sessionId);
    };
  }

  await transport.handleRequest(req, res, req.body);
});

function registerHandlers(s: Server) {
  s.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));
  s.setRequestHandler(CallToolRequestSchema, handleToolCall);
}

http.createServer(app).listen(PORT, () => {
  console.log(`Hevy MCP server listening on port ${PORT}`);
  console.log(`OAuth discovery: ${BASE_URL}/.well-known/oauth-authorization-server`);
});
