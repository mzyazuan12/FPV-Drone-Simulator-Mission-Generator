import type { Flight } from "@/lib/flight";
import { clamp, ease, mix } from "@/lib/math";
import type { Track } from "@/lib/types";

import { around, chase, onboard } from "./shots";
import { Shot } from "./stage";
import { World } from "./world";

export type View = "orbit" | "chase" | "onboard";

export interface Reading {
  t: number;
  end: number;
  playing: boolean;
  /** km/h, metres and knots. */
  speed: number;
  height: number;
  wind: number;
  score: ReturnType<Flight["score"]> | null;
}

const AFTER = 1.6; // seconds shown after a flight ends
const GHOST = 0.35;

/** The workshop's 3D view: one course, a flight on it, a ghost to race, and a clock for both. */
export class Viewer {
  view: View = "orbit";
  playing = false;
  private world: World;
  private t = 0;
  private built = 0;
  private orbit = { turn: -0.9, lift: 0.62, far: 1.25 };
  private want = { ...this.orbit };
  private fingers = new Map<number, number>();
  private shot = new Shot();
  private told = 0;
  private stopped = new AbortController();

  constructor(canvas: HTMLCanvasElement, private tell: (reading: Reading) => void) {
    this.world = new World(canvas);
    const { signal } = this.stopped;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    canvas.addEventListener("pointerdown", (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.fingers.set(e.pointerId, e.clientX);
    }, { signal });
    for (const name of ["pointerup", "pointercancel"] as const) {
      canvas.addEventListener(name, (e) => this.fingers.delete(e.pointerId), { signal });
    }
    canvas.addEventListener("pointermove", (e) => {
      if (!this.fingers.has(e.pointerId)) return;
      this.want.turn -= e.movementX * 0.006;
      this.want.lift = clamp(this.want.lift + e.movementY * 0.004, 0.06, 1.5);
    }, { signal });
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.want.far = clamp(this.want.far * Math.exp(e.deltaY * 0.001), 0.25, 2);
    }, { signal, passive: false });

    this.world.stage.start((dt, now) => {
      this.advance(dt);
      if (!this.playing && !this.fingers.size && !still) this.want.turn += dt * 0.02;
      const { track } = this.world;
      this.built = track ? Math.min(1, this.built + dt / (still ? 0.01 : 2.2)) : 0;
      if (track) this.aim(dt);
      this.world.stage.shift.y = innerWidth > 1000 ? 0 : -0.19; // on a small screen the settings cover all but the top 62%
      this.world.draw(this.t, dt, still ? 0 : now, {
        built: this.built, line: this.built, lineLight: this.main ? 0.16 : 0.75, life: 2.4, ash: 0.22, air: 0.6,
        speed: this.playing ? 1 : 0,
      });
      if (now - this.told > 0.08) {
        this.told = now;
        this.tell(this.reading());
      }
    });
  }

  private get main(): Flight | undefined {
    return this.world.pilots[0]?.flight;
  }

  private get last() {
    const { main } = this;
    // A drone that is still in the air is only known up to its last pose.
    return main ? main.end + (main.race.status === "done" ? AFTER : 0) : 0;
  }

  private advance(dt: number) {
    if (!this.playing || !this.main?.count) return;
    this.t = Math.min(this.t + dt, this.last);
    if (this.main.race.status === "done" && this.t >= this.last) this.playing = false;
  }

  private aim(dt: number) {
    const { orbit, want, shot, world } = this;
    for (const k of ["turn", "lift", "far"] as const) orbit[k] = mix(orbit[k], want[k], ease(9, dt));
    const { main } = this;
    const riding = main?.count ? this.view : "orbit";
    if (riding === "chase") chase(shot, main!, Math.min(this.t, main!.end));
    else if (riding === "onboard") onboard(shot, main!, Math.min(this.t, main!.end));
    else around(shot, world.track!, orbit.turn, orbit.lift, orbit.far);
    world.shot.copy(shot);
    if (world.pilots[0]) world.pilots[0].seen = riding !== "onboard";
  }

  private reading(): Reading {
    const { main, t } = this;
    const now = this.world.pilots[0]?.now;
    return {
      t, end: this.last, playing: this.playing,
      speed: now ? now.velocity.length() * 3.6 : 0, height: now ? now.position.z : 0,
      wind: now ? now.wind.length() / 0.514444 : 0,
      score: main ? main.score(t) : null,
    };
  }

  load(track: Track) {
    this.world.load(track);
    this.built = 0;
    this.t = 0;
    this.playing = false;
  }

  /** Watch `flight` from the start, next to `ghost`. */
  fly(flight: Flight | null, ghost: Flight | null) {
    this.world.fly([flight, ghost].filter((f) => f !== null));
    this.world.pilots.forEach((pilot, i) => { pilot.light = i ? GHOST : 1; });
    this.t = 0;
    this.playing = flight !== null;
  }

  play(on: boolean) {
    if (on && this.t >= this.last) this.t = 0;
    this.playing = on;
  }

  seek(t: number) {
    this.t = clamp(t, 0, this.last);
  }

  dispose() {
    this.stopped.abort();
    this.world.dispose();
  }
}
