import {
  ACESFilmicToneMapping, BackSide, BoxGeometry, Color, HalfFloatType, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera,
  PMREMGenerator, Quaternion, Scene, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { mix } from "@/lib/math";

Object3D.DEFAULT_UP.set(0, 0, 1);

/** Where the camera is and what it sees. */
export class Shot {
  eye = new Vector3();
  turn = new Quaternion();
  fov = 50;

  look(eye: Vector3, target: Vector3, fov: number) {
    helper.position.copy(eye);
    helper.up.set(0, 0, 1);
    helper.lookAt(target);
    this.eye.copy(eye);
    this.turn.copy(helper.quaternion);
    this.fov = fov;
    return this;
  }

  copy(shot: Shot) {
    return this.toward(shot, 1);
  }

  toward(shot: Shot, w: number) {
    this.eye.lerp(shot.eye, w);
    this.turn.slerp(shot.turn, w);
    this.fov = mix(this.fov, shot.fov, w);
    return this;
  }
}

const helper = new PerspectiveCamera();

/** The renderer, its last passes, and a frame rate that stays smooth by giving up sharpness first. */
export class Stage {
  scene = new Scene();
  camera = new PerspectiveCamera(50, 1, 0.03, 900);
  renderer: WebGLRenderer;
  bloom = new UnrealBloomPass(new Vector2(4, 4), 0.42, 0.7, 0.85);
  /** Moves the picture sideways or down, in parts of the screen, to leave room for text. */
  shift = new Vector2();
  private composer: EffectComposer;
  private frame = 0;
  private slow = 0;
  private dpr: number;
  private onResize = () => this.resize();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, powerPreference: "high-performance" });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.setClearColor(0x000000);
    const small = Math.min(innerWidth, innerHeight) < 600;
    this.dpr = Math.min(devicePixelRatio, small ? 1.75 : 2);
    this.scene.environment = this.studio();
    this.composer = new EffectComposer(
      this.renderer, new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: 4 }),
    );
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    addEventListener("resize", this.onResize);
    this.resize();
  }

  /** Soft white lamps in a black room, seen only in reflections. */
  private studio() {
    const room = new Scene();
    const box = new BoxGeometry();
    const lamp = (size: number[], at: number[], light: number, color = 0xffffff) => {
      const mesh = new Mesh(box, new MeshBasicMaterial({ color: new Color(color).multiplyScalar(light) }));
      mesh.scale.set(size[0], size[1], size[2]);
      mesh.position.set(at[0], at[1], at[2]);
      room.add(mesh);
    };
    const walls = new Mesh(box, new MeshBasicMaterial({ color: 0x0b0b0d, side: BackSide }));
    walls.scale.setScalar(20);
    room.add(walls);
    lamp([7, 2, 0.1], [0, 0, 8], 9);
    lamp([0.1, 9, 1.4], [9, 0, 3], 6);
    lamp([0.1, 9, 0.5], [-9, 0, 1], 7, 0xffb27a);
    lamp([6, 0.1, 0.5], [0, 9, 4], 5);
    const maker = new PMREMGenerator(this.renderer);
    const map = maker.fromScene(room, 0.03).texture;
    maker.dispose();
    return map;
  }

  resize() {
    const { clientWidth: w, clientHeight: h } = this.renderer.domElement;
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
  }

  /** Calls `draw` with the seconds since the last frame, until `stop`. */
  start(draw: (dt: number, now: number) => void) {
    let last = performance.now();
    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop);
      const dt = (now - last) / 1000;
      last = now;
      this.keepPace(dt);
      draw(Math.min(dt, 0.1), now / 1000);
      this.composer.render();
    };
    this.frame = requestAnimationFrame(loop);
  }

  private keepPace(dt: number) {
    if (dt > 0.25) return; // the tab was hidden
    this.slow = Math.max(0, this.slow + (dt > 0.024 ? 1 : -1));
    if (this.slow > 45 && this.dpr > 1) {
      this.dpr = Math.max(1, this.dpr - 0.25);
      this.slow = 0;
      this.resize();
    }
  }

  show(shot: Shot) {
    const { camera } = this;
    camera.position.copy(shot.eye);
    camera.quaternion.copy(shot.turn);
    // `fov` is for a wide screen. A tall one looks wider so that the sides are not cut off.
    const half = Math.tan((shot.fov * Math.PI) / 360);
    camera.fov = (Math.atan(half * Math.max(1, 1.15 / camera.aspect)) * 360) / Math.PI;
    const { x, y } = this.shift;
    camera.setViewOffset(1, 1, -x, -y, 1, 1);
    camera.updateProjectionMatrix();
  }

  stop() {
    cancelAnimationFrame(this.frame);
    removeEventListener("resize", this.onResize);
    this.composer.dispose();
    this.renderer.dispose();
  }
}
