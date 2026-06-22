import axios, { AxiosError, AxiosInstance } from "axios";

export type HevySetType = "warmup" | "normal" | "failure" | "dropset";
export type HevyRpe = 6 | 7 | 7.5 | 8 | 8.5 | 9 | 9.5 | 10;

export type CustomExerciseType =
  | "weight_reps"
  | "reps_only"
  | "bodyweight_reps"
  | "bodyweight_assisted_reps"
  | "duration"
  | "weight_duration"
  | "distance_duration"
  | "short_distance_weight";

export type EquipmentCategory =
  | "none"
  | "barbell"
  | "dumbbell"
  | "kettlebell"
  | "machine"
  | "plate"
  | "resistance_band"
  | "suspension"
  | "other";

export type MuscleGroup =
  | "abdominals"
  | "shoulders"
  | "biceps"
  | "triceps"
  | "forearms"
  | "quadriceps"
  | "hamstrings"
  | "calves"
  | "glutes"
  | "abductors"
  | "adductors"
  | "lats"
  | "upper_back"
  | "traps"
  | "lower_back"
  | "chest"
  | "cardio"
  | "neck"
  | "full_body"
  | "other";

export interface WorkoutSet {
  index: number;
  set_type?: string;
  type?: string;
  weight_kg: number | null;
  reps: number | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  rpe: number | null;
  custom_metric?: number | null;
}

export interface WorkoutExercise {
  index: number;
  title: string;
  notes: string | null;
  exercise_template_id: string;
  supersets_id: number | null;
  superset_id?: number | null;
  sets: WorkoutSet[];
}

export interface Workout {
  id: string;
  title: string;
  description: string | null;
  routine_id?: string | null;
  start_time: string;
  end_time: string;
  updated_at: string;
  created_at: string;
  exercises: WorkoutExercise[];
}

export interface WorkoutEvent {
  id: string;
  workout_id: string;
  type: string;
  created_at: string;
}

export interface PaginatedWorkouts {
  workouts: Workout[];
  page: number;
  page_count: number;
}

export interface PaginatedWorkoutEvents {
  workout_events: WorkoutEvent[];
  page: number;
  page_count: number;
}

export interface WorkoutCount {
  workout_count: number;
}

export interface WorkoutSetInput {
  type: HevySetType;
  weight_kg?: number | null;
  reps?: number | null;
  distance_meters?: number | null;
  duration_seconds?: number | null;
  custom_metric?: number | null;
  rpe?: HevyRpe | null;
}

export interface WorkoutExerciseInput {
  exercise_template_id: string;
  superset_id?: number | null;
  notes?: string | null;
  sets: WorkoutSetInput[];
}

export interface CreateWorkoutInput {
  title: string;
  start_time: string;
  end_time: string;
  exercises: WorkoutExerciseInput[];
}

export interface UpdateWorkoutInput {
  title?: string;
  exercises?: WorkoutExerciseInput[];
}

export interface RepRange {
  start: number | null;
  end: number | null;
}

export interface RepRangeInput {
  start?: number | null;
  end?: number | null;
}

export interface RoutineSet {
  index: number;
  type: string;
  weight_kg: number | null;
  reps: number | null;
  rep_range?: RepRange | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  rpe?: number | null;
  custom_metric?: number | null;
}

export interface RoutineExercise {
  index: number;
  title: string;
  rest_seconds?: string | number | null;
  notes?: string | null;
  exercise_template_id: string;
  supersets_id?: number | null;
  superset_id?: number | null;
  sets: RoutineSet[];
}

export interface Routine {
  id: string;
  title: string;
  folder_id: number | null;
  notes?: string | null;
  updated_at: string;
  created_at: string;
  exercises: RoutineExercise[];
}

export interface RoutineSetInput {
  type: HevySetType;
  weight_kg?: number | null;
  reps?: number | null;
  distance_meters?: number | null;
  duration_seconds?: number | null;
  custom_metric?: number | null;
  rep_range?: RepRangeInput | null;
}

export interface RoutineExerciseInput {
  exercise_template_id: string;
  superset_id?: number | null;
  rest_seconds?: number | null;
  notes?: string | null;
  sets: RoutineSetInput[];
}

export interface CreateRoutineInput {
  title: string;
  folder_id?: number | null;
  notes?: string | null;
  exercises: RoutineExerciseInput[];
}

export interface UpdateRoutineInput {
  title?: string;
  notes?: string | null;
  exercises?: RoutineExerciseInput[];
}

export interface PaginatedRoutines {
  routines: Routine[];
  page: number;
  page_count: number;
}

export interface RoutineFolder {
  id: number;
  index: number;
  title: string;
  updated_at: string;
  created_at: string;
}

export interface PaginatedRoutineFolders {
  routine_folders: RoutineFolder[];
  page: number;
  page_count: number;
}

export interface ExerciseTemplate {
  id: string;
  title: string;
  type: string;
  primary_muscle_group: string;
  secondary_muscle_groups: string[];
  is_custom: boolean;
}

export interface PaginatedExerciseTemplates {
  exercise_templates: ExerciseTemplate[];
  page: number;
  page_count: number;
}

export interface ExerciseHistoryEntry {
  workout_id: string;
  workout_title: string;
  workout_start_time: string;
  workout_end_time: string;
  exercise_template_id: string;
  weight_kg: number | null;
  reps: number | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  rpe: number | null;
  custom_metric: number | null;
  set_type: string;
}

export interface ExerciseHistoryResponse {
  exercise_history: ExerciseHistoryEntry[];
}

export interface CreateCustomExerciseInput {
  title: string;
  exercise_type: CustomExerciseType;
  equipment_category: EquipmentCategory;
  muscle_group: MuscleGroup;
  other_muscles?: MuscleGroup[];
}

export interface CreatedExerciseTemplate {
  id: number;
}

export interface UserInfo {
  id: string;
  name: string;
  url: string;
}

export interface BodyMeasurement {
  date: string;
  weight_kg?: number | null;
  lean_mass_kg?: number | null;
  fat_percent?: number | null;
  neck_cm?: number | null;
  shoulder_cm?: number | null;
  chest_cm?: number | null;
  left_bicep_cm?: number | null;
  right_bicep_cm?: number | null;
  left_forearm_cm?: number | null;
  right_forearm_cm?: number | null;
  abdomen?: number | null;
  waist?: number | null;
  hips?: number | null;
  left_thigh?: number | null;
  right_thigh?: number | null;
  left_calf?: number | null;
  right_calf?: number | null;
}

export type UpdateBodyMeasurementInput = Omit<BodyMeasurement, "date">;

export interface PaginatedBodyMeasurements {
  body_measurements: BodyMeasurement[];
  page: number;
  page_count: number;
}

export class HevyClient {
  private client: AxiosInstance;

  constructor(apiKey: string) {
    this.client = axios.create({
      baseURL: "https://api.hevyapp.com",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      timeout: 10000,
    });
  }

  private handleError(error: unknown): never {
    if (error instanceof AxiosError) {
      const status = error.response?.status;
      const responseData = error.response?.data as
        | { message?: string; error?: string }
        | undefined;
      const message = responseData?.message ?? responseData?.error ?? error.message;

      if (status === 401) throw new Error("Invalid or missing Hevy API key.");
      if (status === 404) throw new Error("Resource not found.");
      if (status === 409) throw new Error(message || "Resource already exists.");
      if (status === 429) throw new Error("Rate limit exceeded. Please wait before retrying.");
      throw new Error(`Hevy API error (${status ?? "network"}): ${message}`);
    }
    throw error;
  }

  async listWorkouts(page = 1, pageSize = 10): Promise<PaginatedWorkouts> {
    try {
      const res = await this.client.get("/v1/workouts", {
        params: { page, pageSize },
      });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getWorkout(workoutId: string): Promise<Workout> {
    try {
      const res = await this.client.get(`/v1/workouts/${workoutId}`);
      return res.data.workout ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async createWorkout(workout: CreateWorkoutInput): Promise<Workout> {
    try {
      const res = await this.client.post("/v1/workouts", { workout });
      return res.data.workout ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async updateWorkout(workoutId: string, workout: UpdateWorkoutInput): Promise<Workout> {
    try {
      const res = await this.client.put(`/v1/workouts/${workoutId}`, { workout });
      return res.data.workout ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getWorkoutCount(): Promise<WorkoutCount> {
    try {
      const res = await this.client.get("/v1/workouts/count");
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async listWorkoutEvents(
    page = 1,
    pageSize = 10,
    since?: string
  ): Promise<PaginatedWorkoutEvents> {
    try {
      const params: Record<string, unknown> = { page, pageSize };
      if (since) params.since = since;
      const res = await this.client.get("/v1/workouts/events", { params });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getUserInfo(): Promise<UserInfo> {
    try {
      const res = await this.client.get("/v1/user/info");
      return res.data.data ?? res.data.user ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async listRoutines(page = 1, pageSize = 10): Promise<PaginatedRoutines> {
    try {
      const res = await this.client.get("/v1/routines", {
        params: { page, pageSize },
      });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getRoutine(routineId: string): Promise<Routine> {
    try {
      const res = await this.client.get(`/v1/routines/${routineId}`);
      return res.data.routine ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async createRoutine(routine: CreateRoutineInput): Promise<Routine> {
    try {
      const res = await this.client.post("/v1/routines", {
        routine: {
          ...routine,
          folder_id: routine.folder_id ?? null,
        },
      });
      return res.data.routine ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async updateRoutine(routineId: string, routine: UpdateRoutineInput): Promise<Routine> {
    try {
      const res = await this.client.put(`/v1/routines/${routineId}`, { routine });
      return res.data.routine ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async listRoutineFolders(page = 1, pageSize = 10): Promise<PaginatedRoutineFolders> {
    try {
      const res = await this.client.get("/v1/routine_folders", {
        params: { page, pageSize },
      });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getRoutineFolder(folderId: string): Promise<RoutineFolder> {
    try {
      const res = await this.client.get(`/v1/routine_folders/${folderId}`);
      return res.data.routine_folder ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async createRoutineFolder(title: string): Promise<RoutineFolder> {
    try {
      const res = await this.client.post("/v1/routine_folders", {
        routine_folder: { title },
      });
      return res.data.routine_folder ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async listExerciseTemplates(
    page = 1,
    pageSize = 10
  ): Promise<PaginatedExerciseTemplates> {
    try {
      const res = await this.client.get("/v1/exercise_templates", {
        params: { page, pageSize },
      });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getExerciseTemplate(exerciseTemplateId: string): Promise<ExerciseTemplate> {
    try {
      const res = await this.client.get(
        `/v1/exercise_templates/${exerciseTemplateId}`
      );
      return res.data.exercise_template ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async createExerciseTemplate(
    exercise: CreateCustomExerciseInput
  ): Promise<CreatedExerciseTemplate> {
    try {
      const res = await this.client.post("/v1/exercise_templates", { exercise });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getExerciseHistory(
    exerciseTemplateId: string,
    startDate?: string,
    endDate?: string
  ): Promise<ExerciseHistoryResponse> {
    try {
      const params: Record<string, string> = {};
      if (startDate) params.start_date = startDate;
      if (endDate) params.end_date = endDate;

      const res = await this.client.get(
        `/v1/exercise_history/${exerciseTemplateId}`,
        { params }
      );
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async listBodyMeasurements(
    page = 1,
    pageSize = 10
  ): Promise<PaginatedBodyMeasurements> {
    try {
      const res = await this.client.get("/v1/body_measurements", {
        params: { page, pageSize },
      });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async getBodyMeasurement(date: string): Promise<BodyMeasurement> {
    try {
      const res = await this.client.get(`/v1/body_measurements/${date}`);
      return res.data.body_measurement ?? res.data;
    } catch (err) {
      this.handleError(err);
    }
  }

  async createBodyMeasurement(measurement: BodyMeasurement): Promise<void> {
    try {
      await this.client.post("/v1/body_measurements", measurement);
    } catch (err) {
      this.handleError(err);
    }
  }

  async updateBodyMeasurement(
    date: string,
    measurement: UpdateBodyMeasurementInput
  ): Promise<void> {
    try {
      await this.client.put(`/v1/body_measurements/${date}`, measurement);
    } catch (err) {
      this.handleError(err);
    }
  }
}
