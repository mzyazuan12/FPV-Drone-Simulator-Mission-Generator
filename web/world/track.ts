import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Group, InstancedMesh,
  LineSegments, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, ShaderMaterial,
  Vector3, Vector4,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { clamp } from "@/lib/math";
import type { Course } from "@/lib/types";

const BAR = 0.12; // the simulator's thickness of a gate's frame
const STRIP = 0.022; // width of the light on a gate, in metres
const MOST_GATES = 24;
const at = new Object3D();
const tint = new Color();

function frame(size: number, bar: number, deep: number) {
  const middle = (size + bar) / 2, outer = size + 2 * bar;
  return mergeGeometries([
    new BoxGeometry(deep, outer, bar).translate(0, 0, middle), new BoxGeometry(deep, outer, bar).translate(0, 0, -middle),
    new BoxGeometry(deep, bar, size).translate(0, middle, 0), new BoxGeometry(deep, bar, size).translate(0, -middle, 0),
  ]);
}

const floorShader = /* glsl */ `
  uniform vec4 lamps[${MOST_GATES}]; uniform float far, opacity;
  varying vec3 place;
  float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p){
    vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
  }
  void main(){
    vec3 toEye = cameraPosition - place; float away = length(toEye);
    vec2 p = place.xy;
    float grain = noise(p * .35) * .5 + noise(p * 1.7) * .3 + noise(p * 9.) * .2 * exp(-away * .04);
    vec2 slab = abs(fract(p / 5. + .5) - .5) * 5.;
    float joint = smoothstep(.0, .025 + away * .0016, min(slab.x, slab.y));
    vec3 light = vec3(.012, .013, .016);
    for (int i = 0; i < ${MOST_GATES}; i++) {
      vec3 d = vec3(lamps[i].xy - p, lamps[i].z);
      float r = dot(d, d);
      light += vec3(1., .42, .14) * lamps[i].w * lamps[i].z / (r * sqrt(r) + 2.);
    }
    vec3 c = (.35 + grain * .75) * mix(.45, 1., joint) * light;
    float fade = exp(-dot(p, p) / (far * far));
    float glance = pow(1. - clamp(toEye.z / away, 0., 1.), 3.);
    // Smooth patches of the concrete mirror more than rough ones.
    gl_FragColor = vec4(c * fade * opacity, mix(.93, .62, glance) + grain * .06);
  }`;

const windShader = /* glsl */ `
  attribute vec4 seed; uniform vec3 wind, middle; uniform float now; varying float bright;
  void main(){
    vec3 size = vec3(60., 60., 16.);
    vec3 p = mod(seed.xyz * size + wind * now * (.7 + .5 * seed.w), size);
    vec2 edge = min(p.xy, size.xy - p.xy);
    bright = smoothstep(0., 8., min(edge.x, edge.y)) * (.35 + .65 * seed.w);
    p += vec3(middle.xy - size.xy * .5, .3) - wind * position.x * .16;
    bright *= 1. - position.x;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  }`;

/**
 * Glowing strips that hold back near the camera, where they would fill the lens. Far away they grow outward to
 * about a pixel and a half on a 900 pixel high screen, or they would break up into dashes.
 */
function softLight(inner: number, width: number) {
  const material = new MeshBasicMaterial();
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("void main() {", "varying float vFar;\nvoid main() {")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        float away = -(modelViewMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).z;
        float outer = ${(inner / 2 + width / 2).toFixed(4)};
        float grow = clamp(away / projectionMatrix[1][1] * ${((2 * 1.5) / 900).toFixed(5)} - ${width.toFixed(4)}, 0., ${(BAR - width).toFixed(4)});
        transformed.yz += sign(position.yz) * step(outer, abs(position.yz)) * grow;`)
      .replace("#include <project_vertex>", "#include <project_vertex>\nvFar = -mvPosition.z;");
    shader.fragmentShader = shader.fragmentShader.replace("void main() {", "varying float vFar;\nvoid main() {")
      .replace("#include <opaque_fragment>", "outgoingLight *= mix(.22, 1., smoothstep(.3, 6., vFar));\n#include <opaque_fragment>");
  };
  return material;
}

/** Everything about a course that stands still: gates, pylons, floor, lamps and the wind. */
export class Track {
  group = new Group();
  middle = new Vector3();
  reach = 10;
  private frames: InstancedMesh;
  private strips: InstancedMesh;
  private stems: InstancedMesh;
  private poles: InstancedMesh;
  private mirrors: InstancedMesh[] = [];
  private floor: ShaderMaterial;
  private wind: ShaderMaterial;
  private heat: number[];

  constructor(private course: Course) {
    const { gates, pylons, gate_size: size } = course;
    for (const g of gates) this.middle.add(at.position.set(g.x, g.y, g.z));
    this.middle.divideScalar(gates.length);
    this.reach = Math.max(...gates.map((g) => Math.hypot(g.x - this.middle.x, g.y - this.middle.y)), 6);
    this.heat = gates.map(() => 0);

    const steel = new MeshStandardMaterial({ color: 0x24252a, roughness: 0.38, metalness: 0.85 });
    this.frames = new InstancedMesh(frame(size, BAR, BAR), steel, gates.length);
    // The strip sits just proud of the frame's inner edge, on both faces.
    this.strips = new InstancedMesh(frame(size + 0.02, STRIP, BAR + 0.012), softLight(size + 0.02, STRIP), gates.length);
    this.stems = new InstancedMesh(
      new CylinderGeometry(0.012, 0.012, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5),
      new MeshStandardMaterial({ color: 0x3a3b42, roughness: 0.5, metalness: 0.7 }), gates.length * 2,
    );
    this.poles = new InstancedMesh(
      new CylinderGeometry(0.15, 0.15, 1, 28).rotateX(Math.PI / 2).translate(0, 0, 0.5),
      new MeshStandardMaterial({ color: 0xb9bac2, roughness: 0.6, metalness: 0.1 }), Math.max(1, pylons.length),
    );
    this.poles.count = pylons.length;
    for (const mesh of [this.frames, this.strips, this.stems, this.poles]) {
      mesh.frustumCulled = false;
      const mirror = new InstancedMesh(mesh.geometry, mesh.material, mesh.count);
      mirror.instanceMatrix = mesh.instanceMatrix;
      mirror.count = mesh.count;
      mirror.frustumCulled = false;
      mirror.scale.z = -1;
      this.mirrors.push(mirror);
      this.group.add(mesh, mirror);
    }
    this.strips.setColorAt(0, tint);
    this.mirrors[1].instanceColor = this.strips.instanceColor;

    this.floor = new ShaderMaterial({
      transparent: true, depthWrite: false, fragmentShader: floorShader,
      vertexShader: "varying vec3 place; void main(){ vec4 w = modelMatrix * vec4(position, 1.); place = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      uniforms: {
        lamps: { value: Array.from({ length: MOST_GATES }, () => new Vector4()) },
        far: { value: this.reach * 2.6 }, opacity: { value: 1 },
      },
    });
    const ground = new Mesh(new PlaneGeometry(700, 700), this.floor);
    ground.position.set(this.middle.x, this.middle.y, 0);
    ground.renderOrder = -1;
    this.group.add(ground, this.scenery());

    const streaks = Math.round(course.wind_kts * 14);
    const seeds = new Float32Array(streaks * 8), ends = new Float32Array(streaks * 6);
    for (let i = 0; i < streaks; i++) {
      const seed = [0, 1, 2, 3].map((k) => MathUtils.seededRandom(i * 4 + k + 1));
      seeds.set([...seed, ...seed], i * 8);
      ends[i * 6 + 3] = 1;
    }
    const lines = new BufferGeometry();
    lines.setAttribute("position", new BufferAttribute(ends, 3));
    lines.setAttribute("seed", new BufferAttribute(seeds, 4));
    const speed = course.wind_kts * 0.514444, away = MathUtils.degToRad(course.wind_from_deg + 180);
    this.wind = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, vertexShader: windShader,
      fragmentShader: "varying float bright; uniform float light; void main(){ gl_FragColor = vec4(vec3(.5, .52, .58) * bright * light, 1.); }",
      uniforms: {
        wind: { value: new Vector3(Math.sin(away) * speed, Math.cos(away) * speed, 0) }, middle: { value: this.middle },
        now: { value: 0 }, light: { value: 0 },
      },
    });
    const air = new LineSegments(lines, this.wind);
    air.frustumCulled = false;
    this.group.add(air);
    this.update(0, 0, 1, []);
  }

  /** Distant floodlights for a stadium, rows of ceiling lamps for a gymnasium. They are not in the simulation. */
  private scenery() {
    const spots: number[][] = [];
    const { middle: m, reach } = this;
    if (this.course.venue === "stadium") {
      for (let k = 0; k < 8; k++) {
        const a = (k + 0.5) * Math.PI / 4, r = reach * 3.4;
        for (let row = 0; row < 3; row++) for (let i = -3; i <= 3; i++) {
          const x = m.x + Math.cos(a) * r - Math.sin(a) * i * 1.5, y = m.y + Math.sin(a) * r + Math.cos(a) * i * 1.5;
          spots.push([x, y, 21 + row * 1.5, a, 0.1, 0.62, 0.5]);
        }
      }
    } else {
      const roof = Math.max(...this.course.gates.map((g) => g.z)) + 5;
      for (let i = -3; i <= 3; i++) for (let j = -2; j <= 2; j++) {
        spots.push([m.x + i * reach * 0.6, m.y + j * reach * 0.8, roof, 0, 0.14, 2.6, 0.05]);
      }
    }
    const lamps = new InstancedMesh(
      new BoxGeometry(), new MeshBasicMaterial({ color: new Color(1.1, 0.98, 0.86) }), spots.length * 2,
    );
    lamps.frustumCulled = false;
    spots.forEach(([x, y, z, turn, a, b, c], i) => {
      for (const up of [1, -1]) {
        at.position.set(x, y, z * up);
        at.rotation.set(0, 0, turn);
        at.scale.set(a, b, c);
        at.updateMatrix();
        lamps.setMatrixAt(i * 2 + (up < 0 ? 1 : 0), at.matrix);
      }
    });
    return lamps;
  }

  /** `built` goes from 0, an empty floor, to 1, the whole course. `lit` holds how bright each gate should be. */
  update(dt: number, now: number, built: number, lit: number[]) {
    const { gates, pylons, gate_size: size } = this.course;
    gates.forEach((g, i) => {
      const up = clamp(built * (gates.length + 2) - i, 0, 1.6) / 1.6;
      const grown = 1 - (1 - up) ** 4;
      this.heat[i] += ((lit[i] ?? 0) - this.heat[i]) * Math.min(1, dt * 9);
      const power = grown * (0.6 + this.heat[i]);
      at.position.set(g.x, g.y, g.z * (0.3 + 0.7 * grown));
      at.rotation.set(0, 0, g.yaw + (1 - grown) * 1.6);
      at.scale.setScalar(Math.max(1e-4, grown));
      at.updateMatrix();
      this.frames.setMatrixAt(i, at.matrix);
      this.strips.setMatrixAt(i, at.matrix);
      this.strips.setColorAt(i, tint.setRGB(3.6 * power, 1.25 * power, 0.32 * power));
      const wide = size / 2 + BAR / 2;
      for (const side of [-1, 1]) {
        at.position.set(g.x - Math.sin(g.yaw) * wide * side, g.y + Math.cos(g.yaw) * wide * side, 0);
        at.rotation.set(0, 0, 0);
        at.scale.set(1, 1, Math.max(1e-4, (g.z - size / 2 - BAR) * grown));
        at.updateMatrix();
        this.stems.setMatrixAt(i * 2 + (side + 1) / 2, at.matrix);
      }
      this.floor.uniforms.lamps.value[i].set(g.x, g.y, g.z, power * size * 0.7);
    });
    pylons.forEach((p, i) => {
      const up = clamp(built * 2 - 1 - (0.4 * i) / pylons.length) / 0.6;
      at.position.set(p.x, p.y, 0);
      at.rotation.set(0, 0, 0);
      at.scale.set(1, 1, Math.max(1e-4, p.height * clamp(1 - (1 - up) ** 3)));
      at.updateMatrix();
      this.poles.setMatrixAt(i, at.matrix);
    });
    for (const mesh of [this.frames, this.strips, this.stems, this.poles]) mesh.instanceMatrix.needsUpdate = true;
    this.strips.instanceColor!.needsUpdate = true;
    this.wind.uniforms.now.value = now;
  }

  get count() {
    return this.course.gates.length;
  }

  /** How much of the wind can be seen, from 0 to 1. */
  set air(light: number) {
    this.wind.uniforms.light.value = light;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof LineSegments) {
        o.geometry.dispose();
        (o.material as MeshBasicMaterial).dispose();
      }
    });
  }
}
