import axios, { AxiosInstance, AxiosError } from "axios";

export interface WorkoutSet {
  index: number;
  set_type: string;
  weight_kg: number | null;
  reps: number | null;
  distance_meters: number | null;
  duration_seconds: number | null;
  rpe: number | null;
}

export interface WorkoutExercise {
  index: number;
  title: string;
  notes: string | null;
  exercise_template_id: string;
  supersets_id: number | null;
  sets: WorkoutSet[];
}

export interface Workout {
  id: string;
  title: string;
  description: string | null;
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
      const message = error.response?.data?.message ?? error.message;

      if (status === 401) throw new Error("Invalid or missing Hevy API key.");
      if (status === 404) throw new Error("Resource not found.");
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
      const res = await this.client.get("/v1/workout_events", { params });
      return res.data;
    } catch (err) {
      this.handleError(err);
    }
  }
}
