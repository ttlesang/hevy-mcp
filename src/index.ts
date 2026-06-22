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
import { z, ZodError } from "zod";
import {
  BodyMeasurement,
  HevyClient,
  Routine,
  RoutineSet,
  Workout,
  WorkoutSet,
} from "./hevyClient.js";

type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const HEVY_SET_TYPES = ["warmup", "normal", "failure", "dropset"] as const;
const HEVY_RPE_VALUES = [6, 7, 7.5, 8, 8.5, 9, 9.5, 10] as const;
const CUSTOM_EXERCISE_TYPES = [
  "weight_reps",
  "reps_only",
  "bodyweight_reps",
  "bodyweight_assisted_reps",
  "duration",
  "weight_duration",
  "distance_duration",
  "short_distance_weight",
] as const;
const EQUIPMENT_CATEGORIES = [
  "none",
  "barbell",
  "dumbbell",
  "kettlebell",
  "machine",
  "plate",
  "resistance_band",
  "suspension",
  "other",
] as const;
const MUSCLE_GROUPS = [
  "abdominals",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "quadriceps",
  "hamstrings",
  "calves",
  "glutes",
  "abductors",
  "adductors",
  "lats",
  "upper_back",
  "traps",
  "lower_back",
  "chest",
  "cardio",
  "neck",
  "full_body",
  "other",
] as const;

type BodyMeasurementFieldKey = Exclude<keyof BodyMeasurement, "date">;

const BODY_MEASUREMENT_FIELDS: ReadonlyArray<{
  key: BodyMeasurementFieldKey;
  label: string;
  unit?: string;
}> = [
  { key: "weight_kg", label: "Poids", unit: "kg" },
  { key: "lean_mass_kg", label: "Masse maigre", unit: "kg" },
  { key: "fat_percent", label: "Masse grasse", unit: "%" },
  { key: "neck_cm", label: "Tour de cou", unit: "cm" },
  { key: "shoulder_cm", label: "Epaules", unit: "cm" },
  { key: "chest_cm", label: "Poitrine", unit: "cm" },
  { key: "left_bicep_cm", label: "Biceps gauche", unit: "cm" },
  { key: "right_bicep_cm", label: "Biceps droit", unit: "cm" },
  { key: "left_forearm_cm", label: "Avant-bras gauche", unit: "cm" },
  { key: "right_forearm_cm", label: "Avant-bras droit", unit: "cm" },
  { key: "abdomen", label: "Abdomen", unit: "cm" },
  { key: "waist", label: "Taille", unit: "cm" },
  { key: "hips", label: "Hanches", unit: "cm" },
  { key: "left_thigh", label: "Cuisse gauche", unit: "cm" },
  { key: "right_thigh", label: "Cuisse droite", unit: "cm" },
  { key: "left_calf", label: "Mollet gauche", unit: "cm" },
  { key: "right_calf", label: "Mollet droit", unit: "cm" },
];

const requiredString = z.string().min(1, "Ce champ est requis.");
const positiveInt = z.number().int().positive("La valeur doit etre un entier positif.");
const nullableNumber = z.number().nullable().optional();
const nullableInt = z.number().int().nullable().optional();
const isoDateTimeSchema = z.string().datetime({ offset: true });
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Le format attendu est YYYY-MM-DD.");

const paginationArgsSchema = z.object({
  page: positiveInt.optional(),
  pageSize: positiveInt.optional(),
});

const hevySetTypeSchema = z.enum(HEVY_SET_TYPES);
const customExerciseTypeSchema = z.enum(CUSTOM_EXERCISE_TYPES);
const equipmentCategorySchema = z.enum(EQUIPMENT_CATEGORIES);
const muscleGroupSchema = z.enum(MUSCLE_GROUPS);
const rpeSchema = z
  .number()
  .refine(
    (value): value is (typeof HEVY_RPE_VALUES)[number] =>
      HEVY_RPE_VALUES.includes(value as (typeof HEVY_RPE_VALUES)[number]),
    "RPE invalide."
  );

const workoutWriteSetSchema = z.object({
  type: hevySetTypeSchema,
  weight_kg: nullableNumber,
  reps: nullableInt,
  distance_meters: nullableInt,
  duration_seconds: nullableInt,
  custom_metric: nullableNumber,
  rpe: rpeSchema.nullable().optional(),
});

const workoutWriteExerciseSchema = z.object({
  exercise_template_id: requiredString,
  superset_id: nullableInt,
  notes: z.string().nullable().optional(),
  sets: z.array(workoutWriteSetSchema),
});

const repRangeSchema = z.object({
  start: z.number().nullable().optional(),
  end: z.number().nullable().optional(),
});

const routineWriteSetSchema = z.object({
  type: hevySetTypeSchema,
  weight_kg: nullableNumber,
  reps: nullableInt,
  distance_meters: nullableInt,
  duration_seconds: nullableInt,
  custom_metric: nullableNumber,
  rep_range: repRangeSchema.nullable().optional(),
});

const routineWriteExerciseSchema = z.object({
  exercise_template_id: requiredString,
  superset_id: nullableInt,
  rest_seconds: nullableInt,
  notes: z.string().nullable().optional(),
  sets: z.array(routineWriteSetSchema),
});

const bodyMeasurementValuesSchema = z.object({
  weight_kg: nullableNumber,
  lean_mass_kg: nullableNumber,
  fat_percent: nullableNumber,
  neck_cm: nullableNumber,
  shoulder_cm: nullableNumber,
  chest_cm: nullableNumber,
  left_bicep_cm: nullableNumber,
  right_bicep_cm: nullableNumber,
  left_forearm_cm: nullableNumber,
  right_forearm_cm: nullableNumber,
  abdomen: nullableNumber,
  waist: nullableNumber,
  hips: nullableNumber,
  left_thigh: nullableNumber,
  right_thigh: nullableNumber,
  left_calf: nullableNumber,
  right_calf: nullableNumber,
});

const listWorkoutsArgsSchema = paginationArgsSchema;
const getWorkoutArgsSchema = z.object({ workoutId: requiredString });
const listWorkoutEventsArgsSchema = z.object({
  page: positiveInt.optional(),
  pageSize: positiveInt.optional(),
  since: isoDateTimeSchema.optional(),
});
const createWorkoutArgsSchema = z.object({
  title: requiredString,
  start_time: isoDateTimeSchema,
  end_time: isoDateTimeSchema,
  exercises: z.array(workoutWriteExerciseSchema),
});
const updateWorkoutArgsSchema = z
  .object({
    workoutId: requiredString,
    title: requiredString.optional(),
    exercises: z.array(workoutWriteExerciseSchema).optional(),
  })
  .refine(
    (data) => data.title !== undefined || data.exercises !== undefined,
    "Au moins un champ parmi title ou exercises est requis."
  );

const listRoutinesArgsSchema = paginationArgsSchema;
const getRoutineArgsSchema = z.object({ routineId: requiredString });
const createRoutineArgsSchema = z.object({
  title: requiredString,
  folder_id: nullableInt,
  notes: z.string().nullable().optional(),
  exercises: z.array(routineWriteExerciseSchema),
});
const updateRoutineArgsSchema = z
  .object({
    routineId: requiredString,
    title: requiredString.optional(),
    notes: z.string().nullable().optional(),
    exercises: z.array(routineWriteExerciseSchema).optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.notes !== undefined ||
      data.exercises !== undefined,
    "Au moins un champ parmi title, notes ou exercises est requis."
  );

const listRoutineFoldersArgsSchema = paginationArgsSchema;
const getRoutineFolderArgsSchema = z.object({ folderId: requiredString });
const createRoutineFolderArgsSchema = z.object({ title: requiredString });

const listExerciseTemplatesArgsSchema = paginationArgsSchema;
const getExerciseTemplateArgsSchema = z.object({
  exerciseTemplateId: requiredString,
});
const createExerciseTemplateArgsSchema = z.object({
  title: requiredString,
  exercise_type: customExerciseTypeSchema,
  equipment_category: equipmentCategorySchema,
  muscle_group: muscleGroupSchema,
  other_muscles: z.array(muscleGroupSchema).optional(),
});
const getExerciseHistoryArgsSchema = z.object({
  exerciseTemplateId: requiredString,
  page: positiveInt.optional(),
  pageSize: positiveInt.optional(),
  startDate: isoDateTimeSchema.optional(),
  endDate: isoDateTimeSchema.optional(),
});

const getBodyMeasurementArgsSchema = z.object({ date: isoDateSchema });
const listBodyMeasurementsArgsSchema = paginationArgsSchema;
const createBodyMeasurementArgsSchema = bodyMeasurementValuesSchema.extend({
  date: isoDateSchema,
});
const updateBodyMeasurementArgsSchema = bodyMeasurementValuesSchema
  .extend({ date: isoDateSchema })
  .refine(
    (data) =>
      BODY_MEASUREMENT_FIELDS.some((field) => data[field.key] !== undefined),
    "Au moins une mesure est requise pour la mise a jour."
  );

const paginationInputSchema = {
  page: { type: "number", description: "Numero de page (defaut: 1)" },
  pageSize: {
    type: "number",
    description: "Nombre d'elements par page (defaut: 10)",
  },
};

const workoutSetInputSchema = {
  type: "object",
  required: ["type"],
  properties: {
    type: {
      type: "string",
      enum: [...HEVY_SET_TYPES],
      description: "Type du set",
    },
    weight_kg: { type: "number", description: "Poids en kg (optionnel)" },
    reps: { type: "number", description: "Repetitions (optionnel)" },
    distance_meters: {
      type: "number",
      description: "Distance en metres (optionnel)",
    },
    duration_seconds: {
      type: "number",
      description: "Duree en secondes (optionnel)",
    },
    custom_metric: {
      type: "number",
      description: "Metrique personnalisee (optionnel)",
    },
    rpe: {
      type: "number",
      enum: [...HEVY_RPE_VALUES],
      description: "RPE (optionnel)",
    },
  },
};

const workoutExerciseInputSchema = {
  type: "object",
  required: ["exercise_template_id", "sets"],
  properties: {
    exercise_template_id: {
      type: "string",
      description: "ID du template d'exercice",
    },
    superset_id: {
      type: "number",
      description: "ID du superset (optionnel)",
    },
    notes: { type: "string", description: "Notes sur l'exercice (optionnel)" },
    sets: {
      type: "array",
      description: "Liste des sets",
      items: workoutSetInputSchema,
    },
  },
};

const routineRepRangeInputSchema = {
  type: "object",
  properties: {
    start: { type: "number", description: "Debut de la plage de repetitions" },
    end: { type: "number", description: "Fin de la plage de repetitions" },
  },
};

const routineSetInputSchema = {
  type: "object",
  required: ["type"],
  properties: {
    type: {
      type: "string",
      enum: [...HEVY_SET_TYPES],
      description: "Type du set",
    },
    weight_kg: { type: "number", description: "Poids en kg (optionnel)" },
    reps: { type: "number", description: "Repetitions (optionnel)" },
    distance_meters: {
      type: "number",
      description: "Distance en metres (optionnel)",
    },
    duration_seconds: {
      type: "number",
      description: "Duree en secondes (optionnel)",
    },
    custom_metric: {
      type: "number",
      description: "Metrique personnalisee (optionnel)",
    },
    rep_range: {
      ...routineRepRangeInputSchema,
      description: "Plage de repetitions (optionnel)",
    },
  },
};

const routineExerciseInputSchema = {
  type: "object",
  required: ["exercise_template_id", "sets"],
  properties: {
    exercise_template_id: {
      type: "string",
      description: "ID du template d'exercice",
    },
    superset_id: {
      type: "number",
      description: "ID du superset (optionnel)",
    },
    rest_seconds: {
      type: "number",
      description: "Temps de repos en secondes (optionnel)",
    },
    notes: { type: "string", description: "Notes sur l'exercice (optionnel)" },
    sets: {
      type: "array",
      description: "Liste des sets",
      items: routineSetInputSchema,
    },
  },
};

const bodyMeasurementProperties = {
  date: {
    type: "string",
    description: "Date de la mesure au format YYYY-MM-DD",
  },
  weight_kg: { type: "number", description: "Poids en kg (optionnel)" },
  lean_mass_kg: {
    type: "number",
    description: "Masse maigre en kg (optionnel)",
  },
  fat_percent: {
    type: "number",
    description: "Pourcentage de masse grasse (optionnel)",
  },
  neck_cm: { type: "number", description: "Tour de cou en cm (optionnel)" },
  shoulder_cm: { type: "number", description: "Epaules en cm (optionnel)" },
  chest_cm: { type: "number", description: "Poitrine en cm (optionnel)" },
  left_bicep_cm: {
    type: "number",
    description: "Biceps gauche en cm (optionnel)",
  },
  right_bicep_cm: {
    type: "number",
    description: "Biceps droit en cm (optionnel)",
  },
  left_forearm_cm: {
    type: "number",
    description: "Avant-bras gauche en cm (optionnel)",
  },
  right_forearm_cm: {
    type: "number",
    description: "Avant-bras droit en cm (optionnel)",
  },
  abdomen: { type: "number", description: "Abdomen en cm (optionnel)" },
  waist: { type: "number", description: "Taille en cm (optionnel)" },
  hips: { type: "number", description: "Hanches en cm (optionnel)" },
  left_thigh: { type: "number", description: "Cuisse gauche en cm (optionnel)" },
  right_thigh: { type: "number", description: "Cuisse droite en cm (optionnel)" },
  left_calf: { type: "number", description: "Mollet gauche en cm (optionnel)" },
  right_calf: { type: "number", description: "Mollet droit en cm (optionnel)" },
};

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function compactLines(lines: string[]): string {
  return lines.filter((line, index, array) => !(line === "" && array[index - 1] === "")).join("\n");
}

function formatWeight(kg: number | null | undefined): string {
  return kg !== null && kg !== undefined ? `${kg} kg` : "—";
}

function formatSetType(set: Pick<WorkoutSet, "set_type" | "type">): string | undefined {
  return set.set_type ?? set.type;
}

function formatWorkoutSet(set: WorkoutSet): string {
  const parts: string[] = [`Set ${set.index + 1}`];
  const setType = formatSetType(set);
  if (setType) parts.push(setType);
  if (set.reps !== null) parts.push(`${set.reps} reps`);
  if (set.weight_kg !== null) parts.push(formatWeight(set.weight_kg));
  if (set.duration_seconds !== null) parts.push(formatDuration(set.duration_seconds));
  if (set.distance_meters !== null) parts.push(`${set.distance_meters} m`);
  if (set.custom_metric !== null && set.custom_metric !== undefined)
    parts.push(`metric ${set.custom_metric}`);
  if (set.rpe !== null) parts.push(`RPE ${set.rpe}`);
  return parts.join(" · ");
}

function formatRoutineSet(set: RoutineSet): string {
  const parts: string[] = [`Set ${set.index + 1}`, set.type];
  if (set.reps !== null) {
    parts.push(`${set.reps} reps`);
  } else if (set.rep_range?.start !== undefined || set.rep_range?.end !== undefined) {
    const start = set.rep_range?.start ?? "?";
    const end = set.rep_range?.end ?? "?";
    parts.push(`${start}-${end} reps`);
  }
  if (set.weight_kg !== null) parts.push(formatWeight(set.weight_kg));
  if (set.duration_seconds !== null) parts.push(formatDuration(set.duration_seconds));
  if (set.distance_meters !== null) parts.push(`${set.distance_meters} m`);
  if (set.custom_metric !== null && set.custom_metric !== undefined)
    parts.push(`metric ${set.custom_metric}`);
  if (set.rpe !== null && set.rpe !== undefined) parts.push(`RPE ${set.rpe}`);
  return parts.join(" · ");
}

function formatWorkoutSummary(workout: Workout): string {
  const start = formatDate(workout.start_time);
  const end = new Date(workout.end_time);
  const startDate = new Date(workout.start_time);
  const durationSec = Math.max(
    0,
    Math.round((end.getTime() - startDate.getTime()) / 1000)
  );
  const exerciseCount = workout.exercises?.length ?? 0;
  return `• [${workout.id}] ${workout.title} — ${start} (${formatDuration(
    durationSec
  )}) — ${exerciseCount} exercice(s)`;
}

function formatWorkoutDetail(workout: Workout): string {
  const start = formatDate(workout.start_time);
  const end = new Date(workout.end_time);
  const startDate = new Date(workout.start_time);
  const durationSec = Math.max(
    0,
    Math.round((end.getTime() - startDate.getTime()) / 1000)
  );

  const lines: string[] = [
    `# ${workout.title}`,
    `Date : ${start} | Duree : ${formatDuration(durationSec)}`,
    workout.description ? `Note : ${workout.description}` : "",
    "",
  ];

  for (const exercise of workout.exercises ?? []) {
    lines.push(`## ${exercise.title}`);
    if (exercise.notes) lines.push(`_${exercise.notes}_`);
    for (const set of exercise.sets ?? []) {
      lines.push(`  ${formatWorkoutSet(set)}`);
    }
    lines.push("");
  }

  return compactLines(lines);
}

function formatRoutineSummary(routine: Routine): string {
  return `• [${routine.id}] ${routine.title} — ${
    routine.exercises?.length ?? 0
  } exercice(s) — maj ${formatDate(routine.updated_at)}`;
}

function formatRoutineDetail(routine: Routine): string {
  const lines: string[] = [
    `# ${routine.title}`,
    `Creee : ${formatDate(routine.created_at)} | Mise a jour : ${formatDate(
      routine.updated_at
    )}`,
    routine.folder_id !== null ? `Dossier : ${routine.folder_id}` : "",
    routine.notes ? `Note : ${routine.notes}` : "",
    "",
  ];

  for (const exercise of routine.exercises ?? []) {
    lines.push(`## ${exercise.title}`);
    if (exercise.notes) lines.push(`_${exercise.notes}_`);
    if (exercise.rest_seconds !== null && exercise.rest_seconds !== undefined) {
      lines.push(`Repos : ${exercise.rest_seconds}s`);
    }
    for (const set of exercise.sets ?? []) {
      lines.push(`  ${formatRoutineSet(set)}`);
    }
    lines.push("");
  }

  return compactLines(lines);
}

function formatRoutineFolderSummary(folder: {
  id: number;
  index: number;
  title: string;
  updated_at: string;
}): string {
  return `• [${folder.id}] ${folder.title} — index ${folder.index} — maj ${formatDate(
    folder.updated_at
  )}`;
}

function formatRoutineFolderDetail(folder: {
  id: number;
  index: number;
  title: string;
  created_at: string;
  updated_at: string;
}): string {
  return compactLines([
    `# ${folder.title}`,
    `ID : ${folder.id}`,
    `Index : ${folder.index}`,
    `Cree le : ${formatDate(folder.created_at)}`,
    `Mis a jour le : ${formatDate(folder.updated_at)}`,
  ]);
}

function formatExerciseTemplateSummary(template: {
  id: string;
  title: string;
  type: string;
  primary_muscle_group: string;
}): string {
  return `• [${template.id}] ${template.title} — ${template.type} — ${template.primary_muscle_group}`;
}

function formatExerciseTemplateDetail(template: {
  id: string;
  title: string;
  type: string;
  primary_muscle_group: string;
  secondary_muscle_groups: string[];
  is_custom: boolean;
}): string {
  return compactLines([
    `# ${template.title}`,
    `ID : ${template.id}`,
    `Type : ${template.type}`,
    `Muscle principal : ${template.primary_muscle_group}`,
    template.secondary_muscle_groups.length > 0
      ? `Muscles secondaires : ${template.secondary_muscle_groups.join(", ")}`
      : "",
    `Custom : ${template.is_custom ? "oui" : "non"}`,
  ]);
}

function formatExerciseHistoryEntry(entry: {
  workout_id: string;
  workout_title: string;
  workout_start_time: string;
  weight_kg: number | null;
  reps: number | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  rpe: number | null;
  custom_metric: number | null;
  set_type: string;
}): string {
  const parts: string[] = [
    `• [${entry.workout_id}] ${entry.workout_title}`,
    formatDate(entry.workout_start_time),
    entry.set_type,
  ];
  if (entry.reps !== null) parts.push(`${entry.reps} reps`);
  if (entry.weight_kg !== null) parts.push(formatWeight(entry.weight_kg));
  if (entry.duration_seconds !== null) parts.push(formatDuration(entry.duration_seconds));
  if (entry.distance_meters !== null) parts.push(`${entry.distance_meters} m`);
  if (entry.custom_metric !== null) parts.push(`metric ${entry.custom_metric}`);
  if (entry.rpe !== null) parts.push(`RPE ${entry.rpe}`);
  return parts.join(" · ");
}

function formatUserInfo(user: { id: string; name: string; url: string }): string {
  return compactLines([`# ${user.name}`, `ID : ${user.id}`, `Profil : ${user.url}`]);
}

function formatBodyMeasurementValue(
  value: number | null | undefined,
  unit?: string
): string | null {
  if (value === null || value === undefined) return null;
  return unit ? `${value} ${unit}` : `${value}`;
}

function formatBodyMeasurementSummary(measurement: BodyMeasurement): string {
  const parts: string[] = [`• ${measurement.date}`];

  const weight = formatBodyMeasurementValue(measurement.weight_kg, "kg");
  const fat = formatBodyMeasurementValue(measurement.fat_percent, "%");
  const waist = formatBodyMeasurementValue(measurement.waist, "cm");

  if (weight) parts.push(weight);
  if (fat) parts.push(`MG ${fat}`);
  if (waist) parts.push(`Taille ${waist}`);

  return parts.join(" — ");
}

function formatBodyMeasurementDetail(measurement: BodyMeasurement): string {
  const lines: string[] = [`# Mesure du ${measurement.date}`];

  for (const field of BODY_MEASUREMENT_FIELDS) {
    const formatted = formatBodyMeasurementValue(measurement[field.key], field.unit);
    if (formatted) lines.push(`${field.label} : ${formatted}`);
  }

  if (lines.length === 1) lines.push("Aucune mesure detaillee disponible.");
  return lines.join("\n");
}

function formatValidationError(error: ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`)
    .join(" | ");
}

function parseArgs<T>(
  schema: z.ZodType<T>,
  args?: Record<string, unknown>
): T {
  return schema.parse(args ?? {});
}

function textResponse(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function paginateItems<T>(items: T[], page = 1, pageSize = 10) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const startIndex = (page - 1) * pageSize;
  return {
    items: items.slice(startIndex, startIndex + pageSize),
    page,
    page_count: pageCount,
  };
}

const TOOLS: ToolDefinition[] = [
  {
    name: "list_workouts",
    description: "Recupere la liste des seances Hevy recentes.",
    inputSchema: {
      type: "object",
      properties: paginationInputSchema,
    },
  },
  {
    name: "get_workout",
    description: "Details complets d'une seance (exercices, sets, reps, poids).",
    inputSchema: {
      type: "object",
      required: ["workoutId"],
      properties: {
        workoutId: {
          type: "string",
          description: "Identifiant unique de la seance",
        },
      },
    },
  },
  {
    name: "get_workout_count",
    description: "Nombre total de seances enregistrees dans Hevy.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_workout_events",
    description:
      "Historique des evenements de seances (creations, modifications) pour suivre la progression.",
    inputSchema: {
      type: "object",
      properties: {
        ...paginationInputSchema,
        since: {
          type: "string",
          description: "Filtrer depuis cette date (ISO 8601, ex: 2024-01-01T00:00:00Z)",
        },
      },
    },
  },
  {
    name: "create_workout",
    description:
      "Ecriture (POST) - cree une nouvelle seance Hevy. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["title", "start_time", "end_time", "exercises"],
      properties: {
        title: { type: "string", description: "Titre de la seance" },
        start_time: {
          type: "string",
          description: "Heure de debut au format ISO 8601",
        },
        end_time: {
          type: "string",
          description: "Heure de fin au format ISO 8601",
        },
        exercises: {
          type: "array",
          description: "Liste des exercices de la seance",
          items: workoutExerciseInputSchema,
        },
      },
    },
  },
  {
    name: "update_workout",
    description:
      "Ecriture (PUT) - met a jour une seance Hevy existante. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["workoutId"],
      properties: {
        workoutId: { type: "string", description: "Identifiant de la seance" },
        title: { type: "string", description: "Nouveau titre (optionnel)" },
        exercises: {
          type: "array",
          description: "Nouvelle liste d'exercices (optionnel)",
          items: workoutExerciseInputSchema,
        },
      },
    },
  },
  {
    name: "get_user_info",
    description: "Lecture (GET) - recupere le profil utilisateur Hevy authentifie.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_routines",
    description: "Lecture (GET) - recupere la liste paginee des routines Hevy.",
    inputSchema: {
      type: "object",
      properties: paginationInputSchema,
    },
  },
  {
    name: "get_routine",
    description: "Lecture (GET) - recupere le detail complet d'une routine Hevy.",
    inputSchema: {
      type: "object",
      required: ["routineId"],
      properties: {
        routineId: { type: "string", description: "Identifiant de la routine" },
      },
    },
  },
  {
    name: "create_routine",
    description:
      "Ecriture (POST) - cree une nouvelle routine Hevy. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["title", "exercises"],
      properties: {
        title: { type: "string", description: "Titre de la routine" },
        folder_id: {
          type: "number",
          description: "ID du dossier cible, ou null pour My Routines (optionnel)",
        },
        notes: { type: "string", description: "Notes de la routine (optionnel)" },
        exercises: {
          type: "array",
          description: "Liste des exercices de la routine",
          items: routineExerciseInputSchema,
        },
      },
    },
  },
  {
    name: "update_routine",
    description:
      "Ecriture (PUT) - met a jour une routine Hevy existante. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["routineId"],
      properties: {
        routineId: { type: "string", description: "Identifiant de la routine" },
        title: { type: "string", description: "Nouveau titre (optionnel)" },
        notes: { type: "string", description: "Nouvelles notes (optionnel)" },
        exercises: {
          type: "array",
          description: "Nouvelle liste d'exercices (optionnel)",
          items: routineExerciseInputSchema,
        },
      },
    },
  },
  {
    name: "list_routine_folders",
    description:
      "Lecture (GET) - recupere la liste paginee des dossiers de routines Hevy.",
    inputSchema: {
      type: "object",
      properties: paginationInputSchema,
    },
  },
  {
    name: "get_routine_folder",
    description: "Lecture (GET) - recupere le detail d'un dossier de routines.",
    inputSchema: {
      type: "object",
      required: ["folderId"],
      properties: {
        folderId: { type: "string", description: "Identifiant du dossier" },
      },
    },
  },
  {
    name: "create_routine_folder",
    description:
      "Ecriture (POST) - cree un nouveau dossier de routines. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string", description: "Titre du dossier" },
      },
    },
  },
  {
    name: "list_exercise_templates",
    description:
      "Lecture (GET) - recupere la liste paginee des templates d'exercices.",
    inputSchema: {
      type: "object",
      properties: paginationInputSchema,
    },
  },
  {
    name: "get_exercise_template",
    description: "Lecture (GET) - recupere le detail d'un template d'exercice.",
    inputSchema: {
      type: "object",
      required: ["exerciseTemplateId"],
      properties: {
        exerciseTemplateId: {
          type: "string",
          description: "Identifiant du template d'exercice",
        },
      },
    },
  },
  {
    name: "create_exercise_template",
    description:
      "Ecriture (POST) - cree un template d'exercice personnalise. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["title", "exercise_type", "equipment_category", "muscle_group"],
      properties: {
        title: { type: "string", description: "Titre du template" },
        exercise_type: {
          type: "string",
          enum: [...CUSTOM_EXERCISE_TYPES],
          description: "Type d'exercice Hevy",
        },
        equipment_category: {
          type: "string",
          enum: [...EQUIPMENT_CATEGORIES],
          description: "Categorie d'equipement",
        },
        muscle_group: {
          type: "string",
          enum: [...MUSCLE_GROUPS],
          description: "Muscle principal",
        },
        other_muscles: {
          type: "array",
          description: "Muscles secondaires (optionnel)",
          items: {
            type: "string",
            enum: [...MUSCLE_GROUPS],
          },
        },
      },
    },
  },
  {
    name: "get_exercise_history",
    description:
      "Lecture (GET) - recupere l'historique d'un exercice. La pagination page/pageSize est geree cote MCP; la spec Hevy expose aussi startDate/endDate en filtres.",
    inputSchema: {
      type: "object",
      required: ["exerciseTemplateId"],
      properties: {
        exerciseTemplateId: {
          type: "string",
          description: "Identifiant du template d'exercice",
        },
        page: { type: "number", description: "Numero de page local (defaut: 1)" },
        pageSize: {
          type: "number",
          description: "Taille de page locale (defaut: 10)",
        },
        startDate: {
          type: "string",
          description: "Filtre de debut au format ISO 8601 (optionnel)",
        },
        endDate: {
          type: "string",
          description: "Filtre de fin au format ISO 8601 (optionnel)",
        },
      },
    },
  },
  {
    name: "list_body_measurements",
    description:
      "Lecture (GET) - recupere la liste paginee des mensurations corporelles.",
    inputSchema: {
      type: "object",
      properties: paginationInputSchema,
    },
  },
  {
    name: "get_body_measurement",
    description: "Lecture (GET) - recupere une mesure corporelle par date.",
    inputSchema: {
      type: "object",
      required: ["date"],
      properties: {
        date: {
          type: "string",
          description: "Date au format YYYY-MM-DD",
        },
      },
    },
  },
  {
    name: "create_body_measurement",
    description:
      "Ecriture (POST) - cree une mesure corporelle. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["date"],
      properties: bodyMeasurementProperties,
    },
  },
  {
    name: "update_body_measurement",
    description:
      "Ecriture (PUT) - met a jour une mesure corporelle existante. ⚠️ Modifie des donnees — confirmer avec l'utilisateur avant d'appeler.",
    inputSchema: {
      type: "object",
      required: ["date"],
      properties: bodyMeasurementProperties,
    },
  },
];

const apiKey = process.env.HEVY_API_KEY;
if (!apiKey) {
  console.error("Error: HEVY_API_KEY environment variable is not set.");
  process.exit(1);
}

const hevy = new HevyClient(apiKey);

async function handleToolCall(request: {
  params: { name: string; arguments?: Record<string, unknown> };
}) {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "list_workouts": {
        const parsed = parseArgs(listWorkoutsArgsSchema, args);
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const data = await hevy.listWorkouts(page, pageSize);
        return textResponse(
          [
            `Page ${data.page}/${data.page_count} — ${data.workouts.length} seance(s)`,
            "",
            ...data.workouts.map(formatWorkoutSummary),
          ].join("\n")
        );
      }

      case "get_workout": {
        const parsed = parseArgs(getWorkoutArgsSchema, args);
        const workout = await hevy.getWorkout(parsed.workoutId);
        return textResponse(formatWorkoutDetail(workout));
      }

      case "get_workout_count": {
        const data = await hevy.getWorkoutCount();
        return textResponse(
          `Nombre total de seances enregistrees : ${data.workout_count}`
        );
      }

      case "list_workout_events": {
        const parsed = parseArgs(listWorkoutEventsArgsSchema, args);
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const data = await hevy.listWorkoutEvents(page, pageSize, parsed.since);
        return textResponse(
          [
            `Page ${data.page}/${data.page_count} — ${data.workout_events.length} evenement(s)`,
            parsed.since ? `Depuis : ${formatDate(parsed.since)}` : "",
            "",
            ...data.workout_events.map(
              (event) =>
                `• [${event.type}] Seance ${event.workout_id} — ${formatDate(
                  event.created_at
                )}`
            ),
          ]
            .filter(Boolean)
            .join("\n")
        );
      }

      case "create_workout": {
        const parsed = parseArgs(createWorkoutArgsSchema, args);
        const workout = await hevy.createWorkout(parsed);
        return textResponse(formatWorkoutDetail(workout));
      }

      case "update_workout": {
        const parsed = parseArgs(updateWorkoutArgsSchema, args);
        const workout = await hevy.updateWorkout(parsed.workoutId, {
          title: parsed.title,
          exercises: parsed.exercises,
        });
        return textResponse(formatWorkoutDetail(workout));
      }

      case "get_user_info": {
        const user = await hevy.getUserInfo();
        return textResponse(formatUserInfo(user));
      }

      case "list_routines": {
        const parsed = parseArgs(listRoutinesArgsSchema, args);
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const data = await hevy.listRoutines(page, pageSize);
        return textResponse(
          [
            `Page ${data.page}/${data.page_count} — ${data.routines.length} routine(s)`,
            "",
            ...data.routines.map(formatRoutineSummary),
          ].join("\n")
        );
      }

      case "get_routine": {
        const parsed = parseArgs(getRoutineArgsSchema, args);
        const routine = await hevy.getRoutine(parsed.routineId);
        return textResponse(formatRoutineDetail(routine));
      }

      case "create_routine": {
        const parsed = parseArgs(createRoutineArgsSchema, args);
        const routine = await hevy.createRoutine(parsed);
        return textResponse(formatRoutineDetail(routine));
      }

      case "update_routine": {
        const parsed = parseArgs(updateRoutineArgsSchema, args);
        const routine = await hevy.updateRoutine(parsed.routineId, {
          title: parsed.title,
          notes: parsed.notes,
          exercises: parsed.exercises,
        });
        return textResponse(formatRoutineDetail(routine));
      }

      case "list_routine_folders": {
        const parsed = parseArgs(listRoutineFoldersArgsSchema, args);
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const data = await hevy.listRoutineFolders(page, pageSize);
        return textResponse(
          [
            `Page ${data.page}/${data.page_count} — ${data.routine_folders.length} dossier(s)`,
            "",
            ...data.routine_folders.map(formatRoutineFolderSummary),
          ].join("\n")
        );
      }

      case "get_routine_folder": {
        const parsed = parseArgs(getRoutineFolderArgsSchema, args);
        const folder = await hevy.getRoutineFolder(parsed.folderId);
        return textResponse(formatRoutineFolderDetail(folder));
      }

      case "create_routine_folder": {
        const parsed = parseArgs(createRoutineFolderArgsSchema, args);
        const folder = await hevy.createRoutineFolder(parsed.title);
        return textResponse(formatRoutineFolderDetail(folder));
      }

      case "list_exercise_templates": {
        const parsed = parseArgs(listExerciseTemplatesArgsSchema, args);
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const data = await hevy.listExerciseTemplates(page, pageSize);
        return textResponse(
          [
            `Page ${data.page}/${data.page_count} — ${data.exercise_templates.length} template(s)`,
            "",
            ...data.exercise_templates.map(formatExerciseTemplateSummary),
          ].join("\n")
        );
      }

      case "get_exercise_template": {
        const parsed = parseArgs(getExerciseTemplateArgsSchema, args);
        const template = await hevy.getExerciseTemplate(parsed.exerciseTemplateId);
        return textResponse(formatExerciseTemplateDetail(template));
      }

      case "create_exercise_template": {
        const parsed = parseArgs(createExerciseTemplateArgsSchema, args);
        const created = await hevy.createExerciseTemplate(parsed);
        return textResponse(`Template d'exercice cree : ${created.id}`);
      }

      case "get_exercise_history": {
        const parsed = parseArgs(getExerciseHistoryArgsSchema, args);
        const history = await hevy.getExerciseHistory(
          parsed.exerciseTemplateId,
          parsed.startDate,
          parsed.endDate
        );
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const paginated = paginateItems(history.exercise_history ?? [], page, pageSize);
        return textResponse(
          [
            `Page ${paginated.page}/${paginated.page_count} — ${paginated.items.length} entree(s)`,
            parsed.startDate ? `Debut : ${formatDate(parsed.startDate)}` : "",
            parsed.endDate ? `Fin : ${formatDate(parsed.endDate)}` : "",
            "",
            ...paginated.items.map(formatExerciseHistoryEntry),
          ]
            .filter(Boolean)
            .join("\n")
        );
      }

      case "list_body_measurements": {
        const parsed = parseArgs(listBodyMeasurementsArgsSchema, args);
        const page = parsed.page ?? 1;
        const pageSize = parsed.pageSize ?? 10;
        const data = await hevy.listBodyMeasurements(page, pageSize);
        return textResponse(
          [
            `Page ${data.page}/${data.page_count} — ${data.body_measurements.length} mesure(s)`,
            "",
            ...data.body_measurements.map(formatBodyMeasurementSummary),
          ].join("\n")
        );
      }

      case "get_body_measurement": {
        const parsed = parseArgs(getBodyMeasurementArgsSchema, args);
        const measurement = await hevy.getBodyMeasurement(parsed.date);
        return textResponse(formatBodyMeasurementDetail(measurement));
      }

      case "create_body_measurement": {
        const parsed = parseArgs(createBodyMeasurementArgsSchema, args);
        await hevy.createBodyMeasurement(parsed);
        const measurement = await hevy.getBodyMeasurement(parsed.date);
        return textResponse(formatBodyMeasurementDetail(measurement));
      }

      case "update_body_measurement": {
        const parsed = parseArgs(updateBodyMeasurementArgsSchema, args);
        const { date, ...measurement } = parsed;
        await hevy.updateBodyMeasurement(date, measurement);
        const updated = await hevy.getBodyMeasurement(date);
        return textResponse(formatBodyMeasurementDetail(updated));
      }

      default:
        throw new Error(`Outil inconnu : ${name}`);
    }
  } catch (err) {
    const message =
      err instanceof ZodError
        ? formatValidationError(err)
        : err instanceof Error
          ? err.message
          : String(err);

    return {
      content: [{ type: "text" as const, text: `Erreur : ${message}` }],
      isError: true,
    };
  }
}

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

  return verifier === challenge;
}

const PORT = parseInt(process.env.PORT ?? "3000", 10);
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;
const MCP_CANONICAL_PATH = "/mcp";
const MCP_LEGACY_PATH = "/sse";
const MCP_RESOURCE_URL = `${BASE_URL}${MCP_CANONICAL_PATH}`;

const app = express();
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "mcp-session-id"],
    exposedHeaders: ["mcp-session-id"],
    credentials: true,
  })
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

const transports = new Map<string, StreamableHTTPServerTransport>();

app.get("/.well-known/oauth-protected-resource", (_req: Request, res: Response) => {
  res.json({
    resource: MCP_RESOURCE_URL,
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

app.get("/oauth/authorize", (req: Request, res: Response) => {
  const {
    client_id,
    redirect_uri,
    state,
    code_challenge,
    code_challenge_method = "S256",
  } = req.query as Record<string, string>;

  if (!client_id || !redirect_uri || !code_challenge) {
    res.status(400).json({
      error: "invalid_request",
      error_description: "Missing required parameters",
    });
    return;
  }

  const code = crypto.randomBytes(32).toString("base64url");
  authCodes.set(code, {
    client_id,
    redirect_uri,
    code_challenge,
    code_challenge_method,
    expires_at: Date.now() + 5 * 60 * 1000,
  });

  const target = new URL(redirect_uri);
  target.searchParams.set("code", code);
  if (state) target.searchParams.set("state", state);

  console.log(`OAuth: auto-approved auth for client ${client_id}`);
  res.redirect(target.toString());
});

app.post("/oauth/token", (req: Request, res: Response) => {
  const { grant_type, code, code_verifier, redirect_uri } = req.body as Record<
    string,
    string
  >;

  if (grant_type !== "authorization_code") {
    res.status(400).json({ error: "unsupported_grant_type" });
    return;
  }

  if (!code || !code_verifier) {
    res.status(400).json({
      error: "invalid_request",
      error_description: "Missing code or code_verifier",
    });
    return;
  }

  const stored = authCodes.get(code);
  if (!stored) {
    res.status(400).json({
      error: "invalid_grant",
      error_description: "Unknown or expired code",
    });
    return;
  }

  if (Date.now() > stored.expires_at) {
    authCodes.delete(code);
    res.status(400).json({
      error: "invalid_grant",
      error_description: "Code expired",
    });
    return;
  }

  if (stored.redirect_uri !== redirect_uri) {
    res.status(400).json({
      error: "invalid_grant",
      error_description: "redirect_uri mismatch",
    });
    return;
  }

  if (!verifyPkce(code_verifier, stored.code_challenge, stored.code_challenge_method)) {
    res.status(400).json({
      error: "invalid_grant",
      error_description: "PKCE verification failed",
    });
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

function requireBearer(req: Request, res: Response, next: () => void): void {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith("Bearer ")) {
    res.status(401).json({
      error: "unauthorized",
      error_description: "Missing Bearer token",
    });
    return;
  }

  const token = auth.slice(7);
  if (!accessTokens.has(token)) {
    res.status(401).json({
      error: "unauthorized",
      error_description: "Invalid or expired token",
    });
    return;
  }

  next();
}

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  console.log(
    `[MCP] ${req.method} ${req.path} - session: ${req.headers["mcp-session-id"] ?? "new"}`
  );

  const sessionId =
    (req.headers["mcp-session-id"] as string | undefined) ?? crypto.randomUUID();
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
}

function handleProtectedMcpRequest(req: Request, res: Response): void {
  requireBearer(req, res, () => {
    void handleMcpRequest(req, res).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[MCP] Request failed: ${message}`);
      if (!res.headersSent) {
        res.status(500).json({ error: "internal_error", error_description: message });
      }
    });
  });
}

app.get("/", (req: Request, res: Response) => {
  const hasMcpHeaders =
    typeof req.headers.authorization === "string" ||
    typeof req.headers["mcp-session-id"] === "string";

  if (hasMcpHeaders) {
    handleProtectedMcpRequest(req, res);
    return;
  }

  res.json({
    name: "hevy-mcp",
    status: "ok",
    mcp_endpoint: MCP_RESOURCE_URL,
    legacy_endpoints: [`${BASE_URL}${MCP_LEGACY_PATH}`, BASE_URL],
    oauth_authorization_server: `${BASE_URL}/.well-known/oauth-authorization-server`,
    oauth_protected_resource: `${BASE_URL}/.well-known/oauth-protected-resource`,
  });
});

app.post("/", handleProtectedMcpRequest);
app.delete("/", handleProtectedMcpRequest);
app.all([MCP_CANONICAL_PATH, MCP_LEGACY_PATH], handleProtectedMcpRequest);

function registerHandlers(server: Server) {
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS,
  }));
  server.setRequestHandler(CallToolRequestSchema, handleToolCall);
}

http.createServer(app).listen(PORT, () => {
  console.log(`Hevy MCP server listening on port ${PORT}`);
  console.log(`OAuth discovery: ${BASE_URL}/.well-known/oauth-authorization-server`);
  console.log(`MCP endpoint: ${MCP_RESOURCE_URL}`);
});
