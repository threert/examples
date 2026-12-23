// What a stage (one of the three players) is given to draw, and what it answers. Coordinates are window
// px from the top left, everywhere; colours are written as they appear on screen (no tone mapping), and
// premultiplied: whatever a stage leaves transparent is the desktop.
import * as THREE from "three/webgpu";
import { sampler, texture, uniform, uv, vec2, wgslFn as _wgslFn } from "three/tsl";
import type { Song } from "../../../vendor/kotone/core/types.ts";
import { Sheet, type SheetStyle } from "./sheet.ts";
import { cellsOf } from "./timing.ts";
import { clamp } from "./host.ts";

/** WGSL as a node; three's typings only half know includes, and the results are untyped anyway */
export type WgslCall = (args: Record<string, unknown>) => any;
export const wgsl = (src: string, includes: unknown[] = []): WgslCall => _wgslFn(src, includes as any) as unknown as WgslCall;

export const BANDS = 24;
export const HISTORY = 128;

export interface View {
  song: Song | null;
  title: string;
  artist: string;
  /** seconds */
  t: number;
  duration: number;
  /** 0..1 of the track */
  progress: number;
  playing: boolean;
  /** the line being sung, -1 before the first */
  line: number;
  /** how much of it has been sung, 0..1 */
  sung: number;
  /** eases between 0 (paused: the picture is still) and 1 */
  life: number;
  /** a clock that runs only as fast as `life`: motion comes to rest instead of freezing */
  clock: number;
  /** the sound now: 0..1 per band and overall. Without permission to listen, the voice's own rhythm */
  bands: Float32Array;
  level: number;
  /** `level` over the past seconds, newest first, as a texture */
  history: THREE.DataTexture;
  bandsMap: THREE.DataTexture;
  cover: ImageBitmap | null;
  /** changes with the cover */
  coverKey: string;
  /** over the stage; eased */
  hover: number;
  pointer: { x: number; y: number };
}

export type Zone =
  | { kind: "drag" }
  | { kind: "play" }
  | { kind: "next" }
  | { kind: "previous" }
  /** a place on the progress line, 0..1 */
  | { kind: "seek"; at: number }
  | { kind: "line"; index: number }
  /** the desktop lyrics: back to the stage */
  | { kind: "back" };

/** How the common parts (panes, menu) are dressed on this stage. */
export interface Theme {
  paper: string;
  ink: string;
  soft: string;
  faint: string;
  accent: string;
  /** behind the selected row */
  wash: string;
  ja: string;
  zh: string;
}

export type StageId = "comet" | "night" | "blue";

export interface Stage {
  readonly id: StageId | "strip";
  readonly name: string;
  readonly theme: Theme;
  readonly scene: THREE.Scene;
  /** where the common panes dock */
  readonly dock: { x: number; y: number; h: number };
  /** 0..1: stages dissolve into one another */
  readonly fade: { value: number };
  /** something on it still moves by itself while the song is paused */
  readonly busy: boolean;
  /** offscreen passes, then the uniforms of the picture */
  frame(v: View, dt: number, renderer: THREE.WebGPURenderer): void;
  hit(x: number, y: number): Zone | null;
  dispose(): void;
}

/** px, origin top left, y down */
export function pixelCamera(w: number, h: number): THREE.OrthographicCamera {
  const c = new THREE.OrthographicCamera(0, w, 0, -h, -100, 100);
  return c;
}

/** the point of a quad, 0..1 from its top left corner */
export const corner = (): any => vec2(uv().x, uv().y.oneMinus());
/** a texture's two halves, as a WGSL function takes them */
export const map = (name: string, node: any) => ({ [name]: node, [`${name}S`]: sampler(node) });

/** a material that writes premultiplied screen colours */
export function paint(node: unknown, extra: Partial<THREE.NodeMaterial> = {}): THREE.NodeMaterial {
  const m = new THREE.NodeMaterial();
  m.fragmentNode = node as any;
  m.transparent = true;
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.OneFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  // (`premultipliedAlpha` stays off: with it three would multiply once more)
  m.depthTest = false;
  m.depthWrite = false;
  Object.assign(m, extra);
  return m;
}

/** a quad in a pixelCamera's scene */
export function quad(x: number, y: number, w: number, h: number, material: THREE.Material, order = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
  m.position.set(x + w / 2, -(y + h / 2), 0);
  m.renderOrder = order;
  m.frustumCulled = false;
  return m;
}

export function dataMap(n: number, h = 1): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(n * h * 4), n, h, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}

/** The line being sung and the one that is leaving, for a stage's shader. */
export class Lyric {
  private a: Sheet;
  private b: Sheet;
  readonly now: any;
  readonly gone: any;
  readonly u = { sung: uniform(0), fresh: uniform(1), left: uniform(1), dpr: uniform(2) };
  private age = 0;
  private idle: string;

  constructor(readonly w: number, readonly h: number, dpr: number, private style: SheetStyle, idle = "") {
    this.a = new Sheet(w, h, dpr);
    this.b = new Sheet(w, h, dpr);
    this.now = texture(this.a.texture);
    this.gone = texture(this.b.texture);
    this.u.dpr.value = dpr;
    this.idle = idle;
  }

  /** seconds a line takes to arrive, and the last one to leave */
  frame(v: View, dt: number, arrive = 0.5, leave = 0.7) {
    const { song, line } = v;
    const l = song && line >= 0 ? song.lines[line] : null;
    const key = l ? `${song!.id}/${l.id}/${l.zh ?? ""}/${l.tokens?.length ?? 0}` : `idle/${this.idle}`;
    const next = this.a.key === key ? null : this.b;
    if (next) {
      this.b = this.a;
      this.a = next;
      this.a.key = "";
      if (l) this.a.set(key, cellsOf(song!, l), l.zh ?? "", this.style);
      else { this.a.clear(); this.a.key = key; }
      this.now.value = this.a.texture;
      this.gone.value = this.b.texture;
      this.age = 0;
    }
    this.age += dt;
    this.u.sung.value = v.sung;
    this.u.fresh.value = clamp(this.age / arrive);
    this.u.left.value = clamp(this.age / leave);
  }

  get box() { return this.a.box; }
  /** still moving by itself (a frame is needed even while paused) */
  get busy() { return this.u.left.value < 1 || this.u.fresh.value < 1; }
  dispose() { this.a.texture.dispose(); this.b.texture.dispose(); }
}

/** Noise shared by the stages' shaders. */
export const NOISE = [
  wgsl(`fn hash21(p: vec2f) -> f32 { var q = fract(vec3f(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }`),
  wgsl(`fn hash22(p: vec2f) -> vec2f { var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }`),
  wgsl(`fn vnoise(p: vec2f) -> f32 {
    let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), u.x), mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), u.x), u.y);
  }`),
  wgsl(`fn fbm(p0: vec2f) -> f32 {
    var p = p0; var a = 0.5; var s = 0.0;
    for (var i = 0; i < 5; i++) { s += a * vnoise(p); p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + vec2f(3.1, 7.7); a *= 0.5; }
    return s;
  }`),
  wgsl(`fn fbm3(p0: vec2f) -> f32 {
    var p = p0; var a = 0.5; var s = 0.0;
    for (var i = 0; i < 3; i++) { s += a * vnoise(p); p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + vec2f(3.1, 7.7); a *= 0.5; }
    return s / 0.875;
  }`),
];
