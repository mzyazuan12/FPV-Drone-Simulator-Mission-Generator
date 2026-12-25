export const MOVES = [
  "straight", "left", "right", "hairpin_left", "hairpin_right", "slalom", "climb", "dive", "spiral",
] as const;
export const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export type Move = (typeof MOVES)[number];

export interface Spec {
  name: string;
  venue: "stadium" | "gymnasium";
  laps: number;
  sections: { move: Move; gates: number }[];
  spacing: "tight" | "medium" | "open";
  gate_size: "small" | "standard" | "large";
  wind_kts: number;
  wind_from: (typeof COMPASS)[number];
  gusts: "steady" | "gusty" | "violent";
  pylons: number;
}

export interface Course {
  name: string;
  venue: Spec["venue"];
  laps: number;
  gate_size: number;
  gates: { x: number; y: number; z: number; yaw: number }[];
  pylons: { x: number; y: number; height: number }[];
  wind_kts: number;
  wind_from_deg: number;
  gusts: number;
}

export interface Race {
  id: string;
  course_id: string;
  callsign: string;
  push: number;
  status: "queued" | "flying" | "done";
  outcome: "finished" | "crashed" | "missed" | "error" | null;
  reason: string | null;
  laps: number[];
  best_lap: number | null;
  tries: number;
}

export type RaceEvent =
  | { event: "start"; gates: number; laps: number }
  | { event: "gate"; t: number; gate: number; lap: number; off: number }
  | { event: "lap"; t: number; lap: number; time: number }
  | { event: "result"; t: number; outcome: NonNullable<Race["outcome"]>; reason: string };

/** t, position xyz, rotation xyzw, velocity xyz, wind at the drone xyz. */
export type Pose = number[];

export interface Chunk {
  seq: number;
  poses: Pose[];
  events: RaceEvent[];
}

export interface Track {
  id: string;
  brief: string | null;
  spec: Spec;
  course: Course;
  line: [number, number, number][];
}

export interface TrackPage extends Track {
  leaderboard: Race[];
  races: Race[];
}

export interface Recording {
  course: Track;
  flights: { race: Race; chunks: Chunk[] }[];
}
