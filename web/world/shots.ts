import { Matrix4, Quaternion, Vector3 } from "three";

import { type Flight, moment } from "@/lib/flight";

import { Shot } from "./stage";
import type { Track } from "./track";

const a = moment(), b = moment(), here = moment();
const nose = new Vector3(), eye = new Vector3(), target = new Vector3(), ahead = new Vector3();
const basis = new Matrix4(), lens = new Quaternion();
const TILT = 0.44; // racing cameras point up, because a fast drone leans forward

/** The way a flight is going, level with the ground and smoothed over most of a second. */
function heading(flight: Flight, t: number) {
  flight.at(t, here);
  const from = flight.at(t - 0.4, a).position, to = flight.at(t + 0.4, b).position;
  nose.set(1, 0, 0).applyQuaternion(here.rotation).setZ(0).multiplyScalar(0.4);
  return ahead.copy(to).sub(from).setZ(0).add(nose).normalize();
}

/** From behind, along the path the drone has just taken. */
export function chase(shot: Shot, flight: Flight, t: number, far = 1.5) {
  const way = heading(flight, t);
  eye.copy(here.position).addScaledVector(way, -far);
  eye.z = here.position.z * 0.55 + a.position.z * 0.45 + far * 0.24;
  target.copy(here.position).addScaledVector(way, 1.2);
  target.z = here.position.z + (b.position.z - here.position.z) * 0.35;
  return shot.look(eye, target, 68);
}

/** Flying next to the drone. `turn` is the angle around it, where 0 is straight ahead of it. */
export function beside(shot: Shot, flight: Flight, t: number, turn: number, far: number, high: number) {
  const way = heading(flight, t);
  const c = Math.cos(turn), s = Math.sin(turn);
  eye.set(way.x * c - way.y * s, way.x * s + way.y * c, 0).multiplyScalar(far).add(here.position);
  eye.z = Math.max(0.15, eye.z + high);
  return shot.look(eye, here.position, 38);
}

/** What the camera on the drone sees. */
export function onboard(shot: Shot, flight: Flight, t: number) {
  flight.at(t, here);
  basis.set(0, 0, -1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  lens.setFromAxisAngle(nose.set(1, 0, 0), TILT);
  shot.turn.copy(here.rotation).multiply(new Quaternion().setFromRotationMatrix(basis)).multiply(lens);
  shot.eye.set(0.095, 0, 0.02).applyQuaternion(here.rotation).add(here.position);
  shot.fov = 84;
  return shot;
}

/** The whole course from outside. `far` 1 just fits it on the screen. */
export function around(shot: Shot, track: Track, turn: number, lift: number, far = 1) {
  const r = (track.reach + 2) * 2.35 * far;
  eye.set(Math.cos(turn) * Math.cos(lift), Math.sin(turn) * Math.cos(lift), Math.sin(lift)).multiplyScalar(r).add(track.middle);
  eye.z = Math.max(0.6, eye.z);
  return shot.look(eye, target.copy(track.middle).setZ(track.middle.z * 0.8), 40);
}
