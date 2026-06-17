import "dotenv/config";
import http from "http";
import express, { Request, Response } from "express";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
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

// ── HTTP / SSE server ──────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT ?? "3000", 10);

const app = express();
app.use(express.json());

// Active SSE transports keyed by session ID
const transports = new Map<string, SSEServerTransport>();

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

app.get("/sse", async (req: Request, res: Response) => {
  const transport = new SSEServerTransport("/messages", res);
  transports.set(transport.sessionId, transport);

  res.on("close", () => {
    transports.delete(transport.sessionId);
  });

  const sseServer = new Server(
    { name: "hevy-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  registerHandlers(sseServer);
  await sseServer.connect(transport);
});

app.post("/messages", async (req: Request, res: Response) => {
  const sessionId = req.query.sessionId as string;
  const transport = transports.get(sessionId);

  if (!transport) {
    res.status(404).json({ error: "Session not found" });
    return;
  }

  await transport.handlePostMessage(req, res);
});

function registerHandlers(s: Server) {
  s.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));
  s.setRequestHandler(CallToolRequestSchema, handleToolCall);
}

http.createServer(app).listen(PORT, () => {
  console.log(`Hevy MCP server listening on port ${PORT}`);
});
