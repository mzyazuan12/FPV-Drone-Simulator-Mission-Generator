import { Vector2, Vector3 } from "three";

import { type Flight, moment } from "@/lib/flight";
import type { Track as TrackData } from "@/lib/types";

import { Drone } from "./drone";
import { Embers } from "./embers";
import { RacingLine } from "./line";
import { Shot, Stage } from "./stage";
import { Track } from "./track";
import { Trail } from "./trail";

export interface Look {
  /** 0 is an empty floor and 1 the whole course. */
  built: number;
  /** How much of the planned line is drawn, and how bright. */
  line: number;
  lineLight: number;
  /** Seconds a trail stays hot, and what is left of it after that. */
  life: number;
  ash: number;
  air: number;
  /** 1 is real time. Only the propellers use it. */
  speed: number;
}

/** One drone on the course, with its trail. */
class Pilot {
  now = moment();
  drone = new Drone();
  trail: Trail;
  private embers: Embers | null = null;
  /** How bright this one is. 0 takes it off the course. */
  light = 1;
  /** Hidden when the camera is on it. */
  seen = true;

  constructor(public flight: Flight, private world: World) {
    this.trail = new Trail(flight);
    world.stage.scene.add(this.drone.group, this.trail.group);
  }

  update(t: number, dt: number, look: Look, size: Vector2, fov: number) {
    const { flight, drone, trail, now } = this;
    flight.at(t, now);
    const { result } = flight.score(t);
    const broken = result?.outcome === "crashed";
    drone.group.position.copy(now.position);
    drone.group.quaternion.copy(now.rotation);
    drone.group.visible = this.light > 0.02 && this.seen && !broken && flight.count > 0;
    drone.spin(dt, look.speed);
    trail.sync();
    trail.set({ now: t, life: look.life, ash: look.ash, light: this.light }, size, fov);
    if (broken && !this.embers) {
      this.embers = new Embers(now.position.clone(), now.velocity.clone());
      this.world.stage.scene.add(this.embers.points);
    }
    this.embers?.update(broken && this.light > 0.02 ? t - result.t : -1, size.y);
  }

  dispose() {
    this.world.stage.scene.remove(this.drone.group, this.trail.group);
    this.drone.dispose();
    this.trail.dispose();
    if (this.embers) {
      this.world.stage.scene.remove(this.embers.points);
      this.embers.dispose();
    }
  }
}

export class World {
  stage: Stage;
  track: Track | null = null;
  pilots: Pilot[] = [];
  shot = new Shot();
  private line: RacingLine | null = null;
  private size = new Vector2();
  private point = new Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas);
  }

  load(data: TrackData) {
    this.fly([]);
    this.unload();
    this.track = new Track(data.course);
    this.line = new RacingLine(data.line);
    this.stage.scene.add(this.track.group, this.line.mesh);
  }

  fly(flights: Flight[]) {
    for (const pilot of this.pilots) if (!flights.includes(pilot.flight)) pilot.dispose();
    this.pilots = flights.map((f) => this.pilots.find((p) => p.flight === f) ?? new Pilot(f, this));
  }

  /** Put everything where it is `t` seconds into the race, seen from `this.shot`. */
  draw(t: number, dt: number, now: number, look: Look) {
    const { stage, track } = this;
    stage.show(this.shot);
    stage.renderer.getSize(this.size);
    const lit: number[] = [];
    for (const pilot of this.pilots) {
      pilot.update(t, dt, look, this.size, stage.camera.fov);
      if (!track || pilot.light < 0.02) continue;
      const { passed, gateAt, result } = pilot.flight.score(t);
      const count = track.count;
      if (passed) lit[(passed - 1) % count] = Math.max(lit[(passed - 1) % count] ?? 0, 1.7 * Math.exp((gateAt - t) * 3.5));
      if (!result) lit[passed % count] = Math.max(lit[passed % count] ?? 0, 0.8);
    }
    track?.update(dt, now, look.built, lit);
    if (track) track.air = look.air;
    this.line?.set(look.line, look.lineLight, this.size, stage.camera.fov);
  }

  /** Where a pilot is on the screen, in pixels, or null when it is behind the camera or off the course. */
  place(pilot: Pilot) {
    if (!pilot.drone.group.visible) return null;
    const p = this.point.copy(pilot.now.position).project(this.stage.camera);
    return p.z < 1 ? { x: (p.x * 0.5 + 0.5) * this.size.x, y: (0.5 - p.y * 0.5) * this.size.y } : null;
  }

  private unload() {
    if (!this.track || !this.line) return;
    this.stage.scene.remove(this.track.group, this.line.mesh);
    this.track.dispose();
    this.line.dispose();
  }

  dispose() {
    this.fly([]);
    this.unload();
    this.stage.stop();
  }
}
