import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector2, Vector3,
} from "three";

/** The planned racing line: thin, white and drawn from gate 1 onward. */
export class RacingLine {
  mesh: Mesh<BufferGeometry, ShaderMaterial>;

  constructor(points: [number, number, number][]) {
    const n = points.length;
    const position = new Float32Array((n + 1) * 6), along = new Float32Array((n + 1) * 6);
    const place = new Float32Array((n + 1) * 4), index: number[] = [];
    const a = new Vector3(), b = new Vector3();
    for (let i = 0; i <= n; i++) {
      const p = points[i % n];
      a.fromArray(points[(i + n - 1) % n]);
      b.fromArray(points[(i + 1) % n]).sub(a);
      for (const k of [0, 1]) {
        position.set(p, (i * 2 + k) * 3);
        along.set(b.toArray(), (i * 2 + k) * 3);
        place.set([i / n, k * 2 - 1], (i * 2 + k) * 2);
      }
      if (i < n) index.push(...[0, 1, 2, 2, 1, 3].map((k) => i * 2 + k));
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setAttribute("along", new BufferAttribute(along, 3));
    geometry.setAttribute("place", new BufferAttribute(place, 2));
    geometry.setIndex(index);
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
      uniforms: { drawn: { value: 0 }, light: { value: 1 }, pixel: { value: 0.001 } },
      vertexShader: /* glsl */ `
        attribute vec3 along; attribute vec2 place; uniform float pixel; varying vec2 v;
        void main(){
          vec4 seen = modelViewMatrix * vec4(position, 1.);
          // The chase camera flies along this line, so what is right in front of it must stay thin too.
          float least = max(0., -seen.z) * pixel;
          seen.xyz += normalize(cross((modelViewMatrix * vec4(along, 0.)).xyz, seen.xyz)) * place.y * clamp(.012, least, least * 2.5);
          v = place; gl_Position = projectionMatrix * seen;
        }`,
      fragmentShader: /* glsl */ `
        uniform float drawn, light; varying vec2 v;
        void main(){
          if (v.x > drawn) discard;
          float tip = exp((v.x - drawn) * 60.) * step(drawn, .999);
          gl_FragColor = vec4(vec3(.62, .64, .7) * (1. - v.y * v.y) * light * (1. + tip * 5.), 1.);
        }`,
    }));
    this.mesh.frustumCulled = false;
  }

  set(drawn: number, light: number, screen: Vector2, fov: number) {
    const { uniforms } = this.mesh.material;
    this.mesh.visible = light > 0 && drawn > 0;
    uniforms.drawn.value = drawn;
    uniforms.light.value = light;
    uniforms.pixel.value = (Math.tan((fov * Math.PI) / 360) * 1.6) / screen.y;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
