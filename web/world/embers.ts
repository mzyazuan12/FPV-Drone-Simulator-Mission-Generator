import { AdditiveBlending, BufferAttribute, BufferGeometry, MathUtils, Points, ShaderMaterial, Vector3 } from "three";

const COUNT = 260;

/** Hot pieces thrown out where a drone hit something. */
export class Embers {
  points: Points<BufferGeometry, ShaderMaterial>;

  constructor(place: Vector3, speed: Vector3) {
    const seed = new Float32Array(COUNT * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = MathUtils.seededRandom(i + 1);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(COUNT * 3), 3));
    geometry.setAttribute("seed", new BufferAttribute(seed, 4));
    this.points = new Points(geometry, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      uniforms: { place: { value: place }, speed: { value: speed }, age: { value: 0 }, screen: { value: 800 } },
      vertexShader: /* glsl */ `
        attribute vec4 seed; uniform vec3 place, speed; uniform float age, screen; varying float heat;
        void main(){
          float a = seed.x * 6.2832, up = seed.y * 2. - 1.;
          vec3 out3 = vec3(cos(a) * sqrt(1. - up * up), sin(a) * sqrt(1. - up * up), up) * (1. + 7. * seed.z * seed.z);
          vec3 v = out3 + speed * (.12 + .4 * seed.w);
          float drag = (1. - exp(-1.6 * age)) / 1.6;
          vec3 p = place + v * drag; p.z -= 3.2 * age * age;
          p.z = p.z > .02 ? p.z : .02 + abs(p.z) * .12 * exp(-age);
          heat = exp(-age * (1.1 + 2.4 * seed.y));
          vec4 seen = viewMatrix * vec4(p, 1.);
          gl_PointSize = clamp(screen * .05 * (.3 + seed.w) / -seen.z, 1.5, 14.);
          gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: /* glsl */ `
        varying float heat;
        void main(){
          float r = length(gl_PointCoord - .5) * 2.; if (r > 1.) discard;
          gl_FragColor = vec4(mix(vec3(.6, .06, .01), vec3(4., 2., .7), heat * heat) * (1. - r) * smoothstep(.0, .12, heat), 1.);
        }`,
    }));
    this.points.frustumCulled = false;
  }

  update(age: number, height: number) {
    this.points.visible = age > 0 && age < 4;
    this.points.material.uniforms.age.value = age;
    this.points.material.uniforms.screen.value = height;
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
