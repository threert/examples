// 桌面歌词 — only the words, floating over whatever is there. Each stage lends its ink: ice, printed coral,
// ultramarine. They keep a soft edge of the opposite tone, so they read on any desktop.
import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { corner, Lyric, map, NOISE, paint, quad, wgsl, type Stage, type Theme, type View, type Zone } from "../stage.ts";
import { Sheet } from "../sheet.ts";

export const STRIP = { w: 1040, h: 178 };
const BUTTONS = { y: 156, gap: 34 };

const LOOK = {
  comet: { sung: [0.30, 0.78, 0.84], lit: [0.93, 1.0, 0.99], wait: [0.95, 0.985, 0.98], edge: [0.02, 0.16, 0.20] },
  night: { sung: [0.985, 0.35, 0.45], lit: [1.0, 0.80, 0.72], wait: [0.995, 0.95, 0.91], edge: [0.10, 0.15, 0.26] },
  blue: { sung: [0.11, 0.12, 0.80], lit: [0.42, 0.47, 1.0], wait: [0.30, 0.31, 0.44], edge: [0.97, 0.98, 1.0] },
} as const;

const stripFn = wgsl(/* wgsl */ `
fn strip(q: vec2f, size: vec2f, dpr: f32, time: f32, level: f32, hover: f32, cSung: vec3f, cLit: vec3f, cWait: vec3f, cEdge: vec3f,
  cur: texture_2d<f32>, curS: sampler, old: texture_2d<f32>, oldS: sampler, marks: texture_2d<f32>, marksS: sampler,
  words: vec4f, sung: f32, fresh: f32, left: f32) -> vec4f {
  let p = q * size;
  var o = vec3f(0.0); var a = 0.0;
  // while the pointer is on it, there is something to hold
  let c = abs(p - size * 0.5) - size * 0.5 + 18.0;
  let box = length(max(c, vec2f(0.0))) + min(max(c.x, c.y), 0.0) - 12.0;
  let held = (1.0 - smoothstep(-1.0, 1.0, box)) * hover * 0.34;
  o = cEdge * held; a = held;
  let wq = (p - words.xy) / words.zw;
  let rise = (1.0 - fresh) * (1.0 - fresh) * 10.0;
  let w0 = wq - vec2f(0.0, rise / words.w);
  let t = textureSampleLevel(cur, curS, w0, 0.0);
  let g = textureSampleLevel(old, oldS, wq + vec2f(0.0, 14.0 * left * left / words.w), 0.0);
  let show = smoothstep(0.0, 1.0, fresh);
  let gone = (1.0 - left) * (1.0 - left);
  // the soft edge: two rings of taps around each letter
  var near = 0.0; var far = 0.0;
  for (var i = 0; i < 12; i++) {
    let an = f32(i) * 0.5236; let d = vec2f(cos(an), sin(an));
    let s1 = textureSampleLevel(cur, curS, w0 + d * 1.7 / words.zw, 0.0); let s2 = textureSampleLevel(cur, curS, w0 + (d * 5.2 + vec2f(0.0, -1.2)) / words.zw, 0.0);
    let r1 = textureSampleLevel(old, oldS, wq + d * 3.0 / words.zw, 0.0);
    near = max(near, max(s1.r, s1.b) * show); far += max(s2.r, s2.b) * show / 12.0 + max(r1.r, r1.b) * gone * 0.4 / 12.0;
  }
  let edge = clamp(near * 0.62 + far * 0.62, 0.0, 0.92);
  o = o * (1.0 - edge) + cEdge * edge; a = a + edge * (1.0 - a);
  let when = (t.g * 255.0 - 4.0) / 251.0;
  let done = clamp((sung - when) * 12.0, 0.0, 1.0);
  let flash = exp(-max(sung - when, 0.0) * 16.0) * step(when, sung);
  let tooth = 0.92 + 0.14 * vnoise(p * 0.9);
  let ink = mix(cWait, mix(cSung, cLit, flash * 0.9 + 0.12 * level), done) * tooth;
  let ja = t.r * show;
  o = mix(o, ink, ja); a = max(a, ja);
  let zh = t.b * show;
  o = mix(o, cWait, zh); a = max(a, zh);
  let gm = max(g.r, g.b * 0.8) * gone * 0.8;
  o = mix(o, cSung, gm); a = max(a, gm);
  let mk = textureSampleLevel(marks, marksS, q, 0.0).r * hover;
  o = mix(o, cWait, mk); a = max(a, mk);
  return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), clamp(a, 0.0, 1.0));
}`, NOISE);

export class StripStage implements Stage {
  readonly id = "strip";
  readonly name = "桌面歌词";
  readonly scene = new THREE.Scene();
  readonly dock = { x: 0, y: 0, h: 0 };
  readonly fade = uniform(1);
  private readonly lyric: Lyric;
  private readonly marks: Sheet;
  private key = "";
  private hover = 0;
  private readonly words = { x: 50, y: 8, w: STRIP.w - 100, h: 130 };
  private readonly u = { time: uniform(0), level: uniform(0), hover: uniform(0) };

  constructor(dpr: number, readonly theme: Theme, look: keyof typeof LOOK) {
    const w = this.words, u = this.u, c = LOOK[look];
    this.lyric = new Lyric(w.w, w.h, dpr, { ja: theme.ja, zh: theme.zh, weight: 600, size: 42, zhSize: 19, tracking: 0.05 });
    this.marks = new Sheet(STRIP.w, STRIP.h, dpr);
    const L = this.lyric, v = (x: readonly number[]) => new THREE.Vector3(x[0], x[1], x[2]);
    this.scene.add(quad(0, 0, STRIP.w, STRIP.h, paint(stripFn({
      q: corner(), size: new THREE.Vector2(STRIP.w, STRIP.h), dpr: uniform(dpr), time: u.time, level: u.level, hover: u.hover, cSung: v(c.sung), cLit: v(c.lit), cWait: v(c.wait), cEdge: v(c.edge),
      ...map("cur", L.now), ...map("old", L.gone), ...map("marks", texture(this.marks.texture)),
      words: new THREE.Vector4(w.x, w.y, w.w, w.h), sung: L.u.sung, fresh: L.u.fresh, left: L.u.left,
    }).mul(this.fade))));
  }

  frame(v: View, dt: number) {
    const u = this.u;
    u.time.value = v.clock; u.level.value = v.level; u.hover.value = this.hover = v.hover;
    this.lyric.frame(v, dt, 0.4, 0.5);
    const key = `${v.playing}`;
    if (key === this.key) return;
    this.key = key;
    this.marks.clear();
    const g = this.marks.canvas.getContext("2d") as OffscreenCanvasRenderingContext2D, dpr = this.marks.dpr, y = BUTTONS.y, x = STRIP.w / 2;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = g.strokeStyle = "#f00";
    for (const k of [-1, 1]) {
      const c = x + k * BUTTONS.gap;
      g.beginPath(); g.moveTo(c - 5 * k, y - 6); g.lineTo(c + 4 * k, y); g.lineTo(c - 5 * k, y + 6); g.closePath(); g.fill();
      g.fillRect(c + 5.5 * k - 1, y - 6, 2, 12);
    }
    g.beginPath();
    if (v.playing) { g.rect(x - 5, y - 7, 3.4, 14); g.rect(x + 1.6, y - 7, 3.4, 14); } else { g.moveTo(x - 5, y - 7.5); g.lineTo(x + 7, y); g.lineTo(x - 5, y + 7.5); }
    g.fill();
    g.lineWidth = 1.6;
    const cx = STRIP.w - 34; // back to the stage
    g.strokeRect(cx - 7, y - 6, 14, 11); g.beginPath(); g.moveTo(cx - 3, y + 8.5); g.lineTo(cx + 3, y + 8.5); g.stroke();
    this.marks.texture.needsUpdate = true;
  }

  get busy() { return this.lyric.busy; }

  hit(x: number, y: number): Zone | null {
    if (this.hover > 0.4 && Math.abs(y - BUTTONS.y) < 15) {
      for (const [kind, k] of [["previous", -1], ["play", 0], ["next", 1]] as const) if (Math.abs(x - STRIP.w / 2 - k * BUTTONS.gap) < 16) return { kind };
      if (Math.abs(x - STRIP.w + 34) < 16) return { kind: "back" };
    }
    // it is held by its words; once held, by all of it
    if (this.hover > 0.15) return x > 6 && x < STRIP.w - 6 && y > 6 && y < STRIP.h - 6 ? { kind: "drag" } : null;
    const b = this.lyric.box, w = this.words;
    return x > w.x + b.x - 6 && x < w.x + b.x + b.w + 6 && y > w.y + b.y && y < w.y + b.y + b.h ? { kind: "drag" } : null;
  }

  dispose() { this.lyric.dispose(); this.marks.texture.dispose(); }
}
