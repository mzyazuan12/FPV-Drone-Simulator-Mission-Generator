import { Quaternion, Vector3 } from "three";

import type { Chunk, Race, RaceEvent } from "./types";

const SIZE = 14;
const STEP = 0.02; // seconds between two poses

export interface Moment {
  position: Vector3;
  rotation: Quaternion;
  velocity: Vector3;
  wind: Vector3;
}

export const moment = (): Moment => ({
  position: new Vector3(), rotation: new Quaternion(), velocity: new Vector3(), wind: new Vector3(),
});

const next = new Quaternion();

/** A recorded or live flight. Chunks can arrive late, twice or in any order. */
export class Flight {
  data = new Float32Array(SIZE * 1024);
  count = 0;
  events: RaceEvent[] = [];
  private seq = 0;
  private early = new Map<number, Chunk>();

  constructor(public race: Race, chunks: Chunk[] = []) {
    for (const chunk of chunks) this.add(chunk);
  }

  add(chunk: Chunk) {
    if (chunk.seq < this.seq) return;
    this.early.set(chunk.seq, chunk);
    for (let ready = this.early.get(this.seq); ready; ready = this.early.get(this.seq)) {
      this.early.delete(this.seq++);
      while ((this.count + ready.poses.length) * SIZE > this.data.length) {
        const more = new Float32Array(this.data.length * 2);
        more.set(this.data);
        this.data = more;
      }
      for (const pose of ready.poses) this.data.set(pose, this.count++ * SIZE);
      this.events.push(...ready.events);
    }
  }

  get end() {
    return this.count ? this.data[(this.count - 1) * SIZE] : 0;
  }

  /** The place in `data` of the last pose at or before `t`. */
  private index(t: number) {
    let i = Math.min(this.count - 1, Math.max(0, Math.floor(t / STEP)));
    while (i > 0 && this.data[i * SIZE] > t) i--;
    while (i < this.count - 1 && this.data[(i + 1) * SIZE] <= t) i++;
    return i;
  }

  at(t: number, out: Moment): Moment {
    if (!this.count) return out;
    const d = this.data;
    const a = this.index(t) * SIZE;
    const b = Math.min(a + SIZE, (this.count - 1) * SIZE);
    const dt = d[b] - d[a];
    const w = dt > 0 ? Math.min(1, Math.max(0, (t - d[a]) / dt)) : 0;
    const w2 = w * w, w3 = w2 * w;
    // The poses carry the speed too, so the curve between two of them is known, not only the ends.
    const h = (k: number) =>
      (2 * w3 - 3 * w2 + 1) * d[a + 1 + k] + (w3 - 2 * w2 + w) * dt * d[a + 8 + k]
      + (3 * w2 - 2 * w3) * d[b + 1 + k] + (w3 - w2) * dt * d[b + 8 + k];
    const mix = (k: number) => d[a + k] * (1 - w) + d[b + k] * w;
    out.position.set(h(0), h(1), h(2));
    out.velocity.set(mix(8), mix(9), mix(10));
    out.wind.set(mix(11), mix(12), mix(13));
    out.rotation.set(d[a + 4], d[a + 5], d[a + 6], d[a + 7]);
    out.rotation.slerp(next.set(d[b + 4], d[b + 5], d[b + 6], d[b + 7]), w);
    return out;
  }

  /** What the referee had seen by `t`. */
  score(t: number) {
    let passed = 0, lap = 1, began = 0, gateAt = 0;
    let result: Extract<RaceEvent, { event: "result" }> | null = null;
    const laps: number[] = [];
    for (const e of this.events) {
      if (e.event === "start" || e.t > t) continue;
      if (e.event === "gate") {
        if (!passed) began = e.t;
        passed++;
        gateAt = e.t;
        lap = e.lap;
      } else if (e.event === "lap") {
        laps.push(e.time);
        began = e.t;
      } else result = e;
    }
    return { passed, lap, laps, gateAt, result, clock: passed && !result ? t - began : 0 };
  }
}
