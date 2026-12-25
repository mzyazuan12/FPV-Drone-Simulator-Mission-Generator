import type { Move, Race, Track } from "./types";

export const REPO = "https://github.com/mzyazuan12/FPV-Drone-Simulator-Mission-Generator";

export const MOVE_NAMES: Record<Move, string> = {
  straight: "Straight", left: "Left turn", right: "Right turn", hairpin_left: "Hairpin left",
  hairpin_right: "Hairpin right", slalom: "Slalom", climb: "Climb", dive: "Dive", spiral: "Spiral",
};

export const title = (text: string) => text[0].toUpperCase() + text.slice(1);

export const seconds = (s: number) => {
  const whole = Math.floor(s / 60);
  return whole ? `${whole}:${(s % 60).toFixed(2).padStart(5, "0")}` : s.toFixed(2);
};

/** What was asked for, as the rows of a form. */
export const rows = ({ spec, course }: Pick<Track, "spec" | "course">): [string, string][] => [
  ["Venue", title(spec.venue)],
  ["Laps", String(spec.laps)],
  ["Wind", spec.venue === "stadium" && spec.wind_kts ? `${spec.wind_kts} kt from ${spec.wind_from}, ${spec.gusts}` : "None"],
  ["Spacing", title(spec.spacing)],
  ["Gate size", title(spec.gate_size)],
  ["Poles", course.pylons.length < spec.pylons ? `${course.pylons.length}, with no room for ${spec.pylons}` : String(spec.pylons)],
  ["Track", spec.sections.map((s) => MOVE_NAMES[s.move].toLowerCase()).join(", ")],
];

export const ending = (race: Pick<Race, "outcome" | "reason" | "best_lap">) =>
  race.outcome === "finished" && race.best_lap ? seconds(race.best_lap) : race.reason ?? "";
