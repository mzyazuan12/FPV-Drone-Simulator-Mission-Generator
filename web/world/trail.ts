import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Group, Mesh, ShaderMaterial, Vector2,
} from "three";

import type { Flight } from "@/lib/flight";

const vertex = /* glsl */ `
  attribute vec3 along; attribute float time; attribute float side;
  uniform float width, pixel, now, life;
  varying float vSide, vAge, vThin, vHigh;
  void main(){
    vec4 seen = modelViewMatrix * vec4(position, 1.);
    vec3 across = cross((modelViewMatrix * vec4(along, 0.)).xyz, seen.xyz);
    float size = length(across);
    across = size > 1e-5 ? across / size : vec3(1., 0., 0.);
    vAge = now - time;
    // Never thinner than a pixel or so on screen. What it gains in width it loses in light.
    // Never much thicker either, or it would flood a camera that flies next to it.
    float least = -seen.z * pixel;
    float want = min(width * mix(1., .55, smoothstep(0., life, vAge)), least * 5.);
    vThin = min(1., want / least);
    seen.xyz += across * side * max(want, least);
    vSide = side; vHigh = position.z;
    gl_Position = projectionMatrix * seen;
  }`;

// Light left by the drone cools like steel out of a forge: white, orange, dark red, then a last trace of ash.
const fragment = /* glsl */ `
  uniform float life, light, ash, mirror;
  varying float vSide, vAge, vThin, vHigh;
  void main(){
    if (vAge < 0.) discard;
    float heat = exp(-vAge / life * 3.2);
    vec3 red = vec3(.42, .035, .008), orange = vec3(1.25, .34, .05), white = vec3(2.3, 1.55, .95);
    vec3 c = mix(red * .55, orange, smoothstep(.04, .4, heat));
    c = mix(c, white, smoothstep(.55, 1., heat));
    float glow = max(ash, smoothstep(.0, .12, heat)) * smoothstep(.008, .05, vAge); // starts clear of the drone
    float core = exp(-vSide * vSide * 9.), halo = exp(-vSide * vSide * 2.6) * .16;
    float edge = 1. - smoothstep(.7, 1., abs(vSide));
    gl_FragColor = vec4(c * (core + halo) * edge * glow * light * vThin * mix(1., .5 * exp(-vHigh * .22), mirror), 1.);
  }`;

/** The light a flight leaves behind, as one ribbon that always faces the camera. */
export class Trail {
  group = new Group();
  private geometry = new BufferGeometry();
  private materials: ShaderMaterial[];
  private built = 0;
  private room = 0;

  constructor(private flight: Flight) {
    this.materials = [0, 1].map((mirror) => new ShaderMaterial({
      vertexShader: vertex, fragmentShader: fragment, transparent: true, depthWrite: false, side: DoubleSide,
      blending: AdditiveBlending,
      uniforms: {
        width: { value: 0.085 }, pixel: { value: 0.001 }, now: { value: 0 }, life: { value: 5 }, light: { value: 1 },
        ash: { value: 0.16 }, mirror: { value: mirror },
      },
    }));
    for (const material of this.materials) {
      const mesh = new Mesh(this.geometry, material);
      mesh.frustumCulled = false;
      if (material.uniforms.mirror.value) {
        mesh.scale.z = -1;
        mesh.renderOrder = -2; // below the floor, so drawn before it
      }
      this.group.add(mesh);
    }
    this.sync();
  }

  /** Add the poses that have arrived since the last time. */
  sync() {
    const { flight, geometry } = this;
    if (flight.count === this.built) return;
    if (flight.count > this.room) {
      this.room = Math.max(1024, flight.count * 2);
      const index = new Uint32Array(this.room * 6);
      for (let i = 0; i < this.room - 1; i++) {
        index.set([0, 1, 2, 2, 1, 3].map((k) => i * 2 + k), i * 6);
      }
      geometry.dispose();
      geometry.setIndex(new BufferAttribute(index, 1));
      for (const [name, size] of [["position", 3], ["along", 3], ["time", 1], ["side", 1]] as const) {
        const attribute = new BufferAttribute(new Float32Array(this.room * 2 * size), size);
        geometry.setAttribute(name, attribute.setUsage(DynamicDrawUsage));
      }
      this.built = 0;
    }
    const d = flight.data;
    const { position, along, time, side } = geometry.attributes;
    for (let i = this.built; i < flight.count; i++) {
      const a = i * 14;
      const still = Math.hypot(d[a + 8], d[a + 9], d[a + 10]) < 0.05;
      for (const k of [0, 1]) {
        const v = i * 2 + k;
        position.setXYZ(v, d[a + 1], d[a + 2], d[a + 3]);
        along.setXYZ(v, d[a + 8], d[a + 9], still ? 1 : d[a + 10]);
        time.setX(v, d[a]);
        side.setX(v, k * 2 - 1);
      }
    }
    for (const attribute of [position, along, time, side] as BufferAttribute[]) {
      attribute.addUpdateRange(this.built * 2 * attribute.itemSize, (flight.count - this.built) * 2 * attribute.itemSize);
      attribute.needsUpdate = true;
    }
    this.built = flight.count;
    geometry.setDrawRange(0, Math.max(0, this.built - 1) * 6);
  }

  set(values: Partial<Record<"now" | "life" | "light" | "ash" | "width", number>>, screen: Vector2, fov: number) {
    this.group.visible = values.light !== 0;
    for (const { uniforms } of this.materials) {
      for (const [name, value] of Object.entries(values)) uniforms[name].value = value;
      uniforms.pixel.value = (Math.tan((fov * Math.PI) / 360) * 2.6) / screen.y;
    }
  }

  dispose() {
    this.geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
