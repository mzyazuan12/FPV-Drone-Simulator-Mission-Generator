import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, LatheGeometry, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, ShaderMaterial, Shape, SphereGeometry,
  Vector2,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const ARM = 0.09; // the simulator's distance from the middle to a motor, along x and along y
const MOTORS = [[ARM, -ARM, 1], [ARM, ARM, -1], [-ARM, ARM, 1], [-ARM, -ARM, -1]];
const PROP = 0.062;

const box = (x: number, y: number, z: number, at: number[]) => new BoxGeometry(x, y, z).translate(at[0], at[1], at[2]);
const tube = (r: number, h: number, at: number[], sides = 24) =>
  new CylinderGeometry(r, r, h, sides).rotateX(Math.PI / 2).translate(at[0], at[1], at[2]);
const join = (parts: BufferGeometry[]) => mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));

/** A flat plate with rounded corners and holes, cut from carbon fibre. */
function plate(length: number, width: number, thick: number, holes: [number, number, number, number][]) {
  const outline = (shape: Shape, x: number, y: number, l: number, w: number, r: number) => {
    shape.moveTo(x - l / 2 + r, y - w / 2);
    shape.lineTo(x + l / 2 - r, y - w / 2).quadraticCurveTo(x + l / 2, y - w / 2, x + l / 2, y - w / 2 + r);
    shape.lineTo(x + l / 2, y + w / 2 - r).quadraticCurveTo(x + l / 2, y + w / 2, x + l / 2 - r, y + w / 2);
    shape.lineTo(x - l / 2 + r, y + w / 2).quadraticCurveTo(x - l / 2, y + w / 2, x - l / 2, y + w / 2 - r);
    shape.lineTo(x - l / 2, y - w / 2 + r).quadraticCurveTo(x - l / 2, y - w / 2, x - l / 2 + r, y - w / 2);
    return shape;
  };
  const shape = outline(new Shape(), 0, 0, length, width, 0.007);
  for (const [x, y, l, w] of holes) shape.holes.push(outline(new Shape(), x, y, l, w, Math.min(l, w) * 0.35));
  return new ExtrudeGeometry(shape, {
    depth: thick, bevelEnabled: true, bevelSize: 0.0005, bevelThickness: 0.0005, bevelSegments: 2, curveSegments: 6,
  });
}

/** One twisted blade, pointing along x. */
function blade() {
  const g = new PlaneGeometry(PROP - 0.007, 0.013, 14, 3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const out = p.getX(i) / (PROP - 0.007) + 0.5;
    const wide = Math.sin(Math.PI * Math.min(1, 0.22 + out * 0.72)) ** 0.7;
    const across = p.getY(i) * wide;
    const pitch = 0.62 - out * 0.42;
    const camber = 0.0012 * (1 - (p.getY(i) / 0.0065) ** 2);
    p.setXYZ(i, 0.006 + out * (PROP - 0.007), across * Math.cos(pitch) + out * out * 0.004, across * Math.sin(pitch) + camber);
  }
  g.computeVertexNormals();
  return g;
}

function build() {
  const slant = Math.PI / 4;
  const arm = (sign: number) =>
    plate(ARM * 2 * Math.SQRT2 + 0.03, 0.019, 0.005, [
      [0.062, 0, 0.034, 0.006], [-0.062, 0, 0.034, 0.006], [0.098, 0, 0.012, 0.004], [-0.098, 0, 0.012, 0.004],
    ]).rotateZ(slant * sign);
  const posts = [[0.05, 0.016], [0.05, -0.016], [0.005, 0.017], [0.005, -0.017], [-0.055, 0.016], [-0.055, -0.016]];
  const strap = (x: number) => box(0.016, 0.0385, 0.0355, [x, 0, 0.0535]);
  const screws = MOTORS.flatMap(([x, y]) => [0, 1, 2, 3].map((k) => {
    const a = k * Math.PI / 2 + 0.4;
    return tube(0.0014, 0.0015, [x + Math.cos(a) * 0.008, y + Math.sin(a) * 0.008, -0.0062], 6);
  }));
  const bell = new LatheGeometry([
    [0.0045, 0], [0.0135, 0], [0.0142, 0.001], [0.0142, 0.0098], [0.013, 0.0125], [0.0055, 0.0138], [0.005, 0.0138],
  ].map(([x, y]) => new Vector2(x, y)), 36).rotateX(Math.PI / 2);
  return {
    carbon: join([
      arm(1).translate(0, 0, -0.005), arm(-1).translate(0, 0, -0.005),
      plate(0.128, 0.042, 0.002, [[0.03, 0, 0.03, 0.018], [-0.03, 0, 0.03, 0.018]]).translate(-0.003, 0, 0.0005),
      plate(0.138, 0.04, 0.002, [[0.045, 0, 0.018, 0.02], [-0.052, 0, 0.012, 0.022]]).translate(-0.003, 0, 0.0325),
      box(0.034, 0.002, 0.03, [0.064, 0.0165, 0.017]), box(0.034, 0.002, 0.03, [0.064, -0.0165, 0.017]),
    ]),
    metal: join([
      ...posts.map(([x, y]) => tube(0.0025, 0.03, [x, y, 0.0175], 12)),
      ...posts.map(([x, y]) => tube(0.0038, 0.0016, [x, y, 0.036], 6)),
      ...screws,
      ...MOTORS.map(([x, y]) => tube(0.0028, 0.022, [x, y, 0.014], 12)),
      ...MOTORS.map(([x, y]) => tube(0.0052, 0.005, [x, y, 0.0255], 6)),
    ]),
    black: join([
      ...MOTORS.map(([x, y]) => tube(0.0115, 0.004, [x, y, 0.003], 24)),
      box(0.038, 0.033, 0.0045, [0.004, 0, 0.0085]), box(0.036, 0.031, 0.0045, [0.004, 0, 0.0165]),
      box(0.009, 0.007, 0.004, [0.012, 0.006, 0.0208]), box(0.012, 0.005, 0.003, [-0.004, -0.006, 0.0204]),
      box(0.02, 0.022, 0.022, [0.066, 0, 0.0185]), tube(0.0085, 0.012, [0, 0, 0], 28).rotateY(Math.PI / 2).translate(0.08, 0, 0.0185),
      box(0.078, 0.036, 0.033, [-0.006, 0, 0.0525]), strap(0.016), strap(-0.028),
      tube(0.0014, 0.075, [0, 0, 0.0375], 8).rotateY(-0.5).translate(-0.066, 0.008, 0.03),
      tube(0.0014, 0.075, [0, 0, 0.0375], 8).rotateY(-0.5).translate(-0.066, -0.008, 0.03),
    ]),
    // The battery's label and the motor bells are the only colour.
    accent: join([
      ...MOTORS.map(([x, y]) => bell.clone().translate(x, y, 0.0055)),
      box(0.03, 0.0364, 0.012, [-0.006, 0, 0.055]),
      tube(0.004, 0.012, [0, 0, 0.081], 12).rotateY(-0.5).translate(-0.066, 0.008, 0.03),
      tube(0.004, 0.012, [0, 0, 0.081], 12).rotateY(-0.5).translate(-0.066, -0.008, 0.03),
    ]),
    lens: new SphereGeometry(0.0078, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).rotateY(Math.PI / 2).scale(0.55, 1, 1)
      .translate(0.0858, 0, 0.0185),
    lamps: join([-1, 1].map((s) => box(0.003, 0.009, 0.005, [-0.074, s * 0.012, 0.012]))),
    blades: join([0, 1, 2].map((k) => blade().rotateZ((k * Math.PI * 2) / 3))),
    disc: new PlaneGeometry(PROP * 2.06, PROP * 2.06),
  };
}

let parts: ReturnType<typeof build> | null = null;

const spinning = () => new ShaderMaterial({
  transparent: true, depthWrite: false, side: DoubleSide,
  uniforms: { turn: { value: 0 }, light: { value: 1 } },
  vertexShader: "varying vec2 at; void main(){ at = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: /* glsl */ `
    varying vec2 at; uniform float turn, light;
    void main(){
      float r = length(at); if (r > .97 || r < .1) discard;
      float a = atan(at.y, at.x) * 3. + turn;
      float blur = pow(.5 + .5 * cos(a), 2.) * .22 + .05 + smoothstep(.86, .95, r) * .16;
      gl_FragColor = vec4(vec3(.62, .6, .58) * light, blur * smoothstep(.1, .2, r));
    }`,
});

/** A five-inch racing drone, to the scale of the one that is simulated. */
export class Drone {
  group = new Group();
  private props: Group[] = [];
  private blur = spinning();
  private lamps = new MeshBasicMaterial({ color: new Color(6, 0.5, 0.12) });
  private materials = {
    carbon: new MeshPhysicalMaterial({ color: 0x15161a, roughness: 0.42, metalness: 0.2, clearcoat: 0.55, clearcoatRoughness: 0.3 }),
    metal: new MeshStandardMaterial({ color: 0xc9c9cf, roughness: 0.24, metalness: 1 }),
    black: new MeshStandardMaterial({ color: 0x1a1a1d, roughness: 0.55, metalness: 0.1 }),
    accent: new MeshPhysicalMaterial({ color: 0xff5313, roughness: 0.28, metalness: 0.55, clearcoat: 0.8 }),
    lens: new MeshPhysicalMaterial({ color: 0x05060a, roughness: 0.04, metalness: 0.4, clearcoat: 1 }),
    blades: new MeshPhysicalMaterial({
      color: 0x9a9aa2, roughness: 0.25, transparent: true, opacity: 0.4, side: DoubleSide, depthWrite: false,
    }),
  };

  constructor() {
    parts ??= build();
    const { materials: m, group } = this;
    for (const name of ["carbon", "metal", "black", "accent", "lens"] as const) group.add(new Mesh(parts[name], m[name]));
    group.add(new Mesh(parts.lamps, this.lamps));
    for (const [x, y] of MOTORS) {
      const prop = new Group();
      prop.position.set(x, y, 0.0215);
      prop.add(new Mesh(parts.blades, m.blades), new Mesh(parts.disc, this.blur));
      this.props.push(prop);
      group.add(prop);
    }
    group.traverse((o) => { o.frustumCulled = false; });
  }

  /** Turns the propellers. Real ones are far too fast to see, so this only looks right. */
  spin(dt: number, slow: number) {
    this.props.forEach((prop, i) => { prop.rotation.z += MOTORS[i][2] * dt * slow * 34; });
    this.blur.uniforms.turn.value += dt * slow * 9;
  }

  dispose() {
    this.blur.dispose();
    this.lamps.dispose();
    for (const material of Object.values(this.materials)) material.dispose();
  }
}
