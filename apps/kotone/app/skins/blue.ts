// 群青 — a canvas on an easel and one pigment. The song's cover is painted again in ultramarine, stroke by
// stroke, for as long as the song lasts: at the end it is finished. The words are brushed across it and
// over its edge. The sound runs down as wet paint.
import * as THREE from "three/webgpu";
import { attribute, texture, uniform, varying } from "three/tsl";
import { clamp, clock, damp, mix, rng } from "../host.ts";
import { corner, Lyric, map, NOISE, paint, quad, wgsl, type Stage, type Theme, type View, type Zone } from "../stage.ts";
import { Sheet } from "../sheet.ts";

const W = 780, H = 680;
/** the canvas's corners as it leans on the easel: top left, top right, bottom right, bottom left */
const QUAD = [[170, 50], [588, 34], [600, 452], [158, 449]] as const;
const LEDGE = { x0: 118, x1: 640, y: 455, end: 528 };
const SWASH = { x: 34, y: 466, w: 700, h: 124 };
const TUBES = [{ kind: "previous", x: 556 }, { kind: "play", x: 588 }, { kind: "next", x: 620 }] as const;
const SIZE = 1024;
const MINCHO = '"Hiragino Mincho ProN", "Songti SC", serif';
const KLEE = '"Klee", "Hiragino Mincho ProN", "Kaiti SC", serif';
const KAI = '"Kaiti SC", "Songti SC", serif';

const THEME: Theme = {
  paper: "#eef0f4", ink: "#1a1f9e", soft: "#6d73b4", faint: "#d3d6e8", accent: "#2a2fd0", wash: "#d9dcf3",
  ja: KLEE, zh: KAI,
};

// ------------------------------------------------------------------ the strokes

interface Strokes { mesh: THREE.InstancedMesh | THREE.Mesh; count: number; dispose(): void }

/** Pigment for each point of a picture, 0 bare canvas to 1 pure ultramarine, over a size x size grid. */
function pigment(cover: ImageBitmap | null, n: number): Float32Array {
  const c = new OffscreenCanvas(n, n), g = c.getContext("2d", { willReadFrequently: true })!;
  if (cover) {
    const s = Math.min(cover.width, cover.height);
    g.drawImage(cover as any, (cover.width - s) / 2, (cover.height - s) / 2, s, s, 0, 0, n, n);
  } else study(g, n);
  const d = g.getImageData(0, 0, n, n).data;
  const lum = new Float32Array(n * n), hist = new Uint32Array(256);
  for (let i = 0; i < lum.length; i++) {
    const v = (0.35 * d[i * 4] + 0.5 * d[i * 4 + 1] + 0.15 * d[i * 4 + 2]) | 0;
    lum[i] = v; hist[v]++;
  }
  // stretch between the 3rd and 97th percentile, so a pale cover is painted with as much depth as a dark one
  const at = (q: number) => { let k = 0; for (let v = 0; v < 256; v++) { k += hist[v]; if (k >= q * lum.length) return v; } return 255; };
  const lo = at(0.03), hi = Math.max(lo + 24, at(0.97));
  return lum.map((v) => clamp(1 - (v - lo) / (hi - lo)) ** 1.12);
}

/** Without a cover: a window over the sea, the sun low. */
function study(g: OffscreenCanvasRenderingContext2D, n: number) {
  g.scale(n / 100, n / 100);
  const sky = g.createLinearGradient(0, 0, 0, 62);
  sky.addColorStop(0, "#3a3a3a"); sky.addColorStop(0.7, "#c4c4c4"); sky.addColorStop(1, "#f4f4f4");
  g.fillStyle = sky; g.fillRect(0, 0, 100, 62);
  g.fillStyle = "#fff"; g.beginPath(); g.arc(66, 44, 9, 0, 7); g.fill();
  g.fillStyle = "#e6e6e6";
  for (const [x, y, r] of [[18, 30, 9], [28, 26, 11], [40, 31, 8], [80, 20, 7], [89, 23, 8]]) { g.beginPath(); g.ellipse(x, y, r, r * 0.55, 0, 0, 7); g.fill(); }
  const sea = g.createLinearGradient(0, 60, 0, 100);
  sea.addColorStop(0, "#777"); sea.addColorStop(1, "#0a0a0a");
  g.fillStyle = sea; g.fillRect(0, 60, 100, 40);
  g.fillStyle = "#f2f2f2";
  for (let i = 0; i < 9; i++) g.fillRect(66 - 8 + i * 0.6 - (i % 3) * 3, 61.5 + i * 3.6, 17 - i * 1.1 + (i % 2) * 4, 1.1);
  g.fillStyle = "#141414"; g.fillRect(0, 0, 4, 100); g.fillRect(96, 0, 4, 100); g.fillRect(0, 0, 100, 3.5); g.fillRect(48.8, 0, 2, 100);
  g.setTransform(1, 0, 0, 1, 0, 0);
}

const LAYERS = [
  { n: 170, len: 0.34, wide: 0.105, tight: 0 },
  { n: 420, len: 0.19, wide: 0.056, tight: 0.05 },
  { n: 1100, len: 0.095, wide: 0.027, tight: 0.075 },
  { n: 2300, len: 0.05, wide: 0.0125, tight: 0.10 },
];
export const STROKES = LAYERS.reduce((s, l) => s + l.n, 0);

/** Lay the strokes: big ones first, along the forms, each layer only where the last left it wrong. */
function layStrokes(tone: Float32Array, n: number, seed: number) {
  const rand = rng(seed);
  const T = (x: number, y: number) => tone[clamp(Math.floor(y * n), 0, n - 1) * n + clamp(Math.floor(x * n), 0, n - 1)];
  const blur = (x: number, y: number, r: number) => { let s = 0; for (let i = 0; i < 9; i++) s += T(x + ((i % 3) - 1) * r, y + (Math.floor(i / 3) - 1) * r); return s / 9; };
  const data = new Float32Array(STROKES * 8); // x, y, angle, length | width, tone, seed, load
  let k = 0;
  for (const [li, l] of LAYERS.entries()) {
    const batch: number[][] = [];
    for (let tries = 0; batch.length < l.n; tries++) {
      const x = rand(), y = rand();
      const gx = blur(x + l.wide, y, l.wide * 0.6) - blur(x - l.wide, y, l.wide * 0.6), gy = blur(x, y + l.wide, l.wide * 0.6) - blur(x, y - l.wide, l.wide * 0.6);
      const edge = Math.hypot(gx, gy);
      if (tries < l.n * 8 && edge < l.tight * (0.4 + rand())) continue; // details only where there are any
      const flow = Math.sin(x * 3.1 + seed) + Math.cos(y * 2.7 - x * 1.4 + seed * 0.7); // elsewhere the hand swings
      const angle = edge > 0.03 ? Math.atan2(gy, gx) + Math.PI / 2 + (rand() - 0.5) * 0.35 : flow * 0.9 + (rand() - 0.5) * 0.8;
      batch.push([x, y, angle, l.len * (0.7 + rand() * 0.7) * (1 - 0.45 * clamp(edge * 2)), l.wide * (0.75 + rand() * 0.5), clamp(blur(x, y, l.wide * 0.35) + (rand() - 0.5) * 0.09), rand(), 0.55 + 0.45 * rand()]);
    }
    // a painter works an area, then the next: order by a wandering front, not at random
    const wander = li === 0 ? 0.35 : 0.75;
    const key = (b: number[]) => (b[0] * 0.45 + b[1] * 0.55) * (1 - wander) + wander * (0.5 + 0.5 * Math.sin(b[0] * 5.3 + li) * Math.cos(b[1] * 4.1 - li * 2)) + rand() * 0.25;
    for (const [, b] of batch.map((b) => [key(b), b] as const).sort((p, q) => p[0] - q[0])) data.set(b, 8 * k++);
  }
  return data;
}

const strokeVertex = wgsl(/* wgsl */ `
fn strokeAt(q: vec2f, a: vec4f, b: vec4f) -> vec4f {
  let along = (q.x - 0.5) * a.w; let across = (q.y - 0.5) * b.x * 1.25;
  let c = cos(a.z); let s = sin(a.z);
  let bow = (q.x - 0.5) * (q.x - 0.5) * a.w * (b.z - 0.5) * 0.7;
  let p = a.xy + vec2f(c * along - s * (across + bow), s * along + c * (across + bow));
  return vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`);

// red: pigment · green: height of the paint · blue: how wet it still is
const strokeFn = wgsl(/* wgsl */ `
fn strokeInk(q: vec2f, b: vec4f, ratio: f32) -> vec4f {
  let v = (q.y - 0.5) * 2.0;
  let sd = b.z * 91.0;
  let lane = v * 9.0 + (vnoise(vec2f(q.x * 3.0, sd)) - 0.5) * 1.2;
  let hair = 0.55 * vnoise(vec2f(q.x * 2.0 + sd, lane * 2.0)) + 0.45 * vnoise(vec2f(q.x * 5.0 + sd, lane * 5.0 + 3.0));
  let edge = 1.0 - smoothstep(0.72, 0.98, abs(v) + (hair - 0.5) * 0.35);
  // the brush lands full and lifts dry
  let start = smoothstep(0.0, 0.05 + 0.05 * hair, q.x);
  let dry = smoothstep(b.w + 0.35, b.w - 0.35, q.x + (0.5 - hair) * 0.9);
  let body = edge * start * dry;
  let a = smoothstep(0.18, 0.55, body);
  let ridge = 0.35 + 0.5 * hair + 0.35 * smoothstep(0.55, 0.85, abs(v)) * edge;
  let tone = clamp(b.y + (hair - 0.5) * 0.13, 0.0, 1.0);
  return vec4f(tone * a, ridge * a, a, a);
}`, NOISE);

// ------------------------------------------------------------------ the picture

const pictureFn = wgsl(/* wgsl */ `
fn blue(q: vec2f, size: vec2f, qa: vec4f, qb: vec4f, ledge: vec4f, swash: vec4f, time: f32, life: f32, level: f32, progress: f32, look: vec2f, brush: vec2f, swept: f32,
  art: texture_2d<f32>, artS: sampler, bands: texture_2d<f32>, bandsS: sampler,
  cur: texture_2d<f32>, curS: sampler, old: texture_2d<f32>, oldS: sampler, marks: texture_2d<f32>, marksS: sampler,
  words: vec4f, sung: f32, fresh: f32, left: f32) -> vec4f {
  let p = q * size;
  let ultra = vec3f(0.098, 0.106, 0.745);
  let deep = vec3f(0.047, 0.043, 0.420);
  let milk = vec3f(0.925, 0.937, 0.962);
  let grain = hash21(floor(p * 2.0)) * 0.5 + vnoise(p * 1.3) * 0.5;
  var o = vec3f(0.0);
  var a = 0.0;
  let L = normalize(vec3f(-0.45, -0.62, 0.64));

  // ---- the easel: raw wood washed white, shaded with the same blue
  let legs = array<vec4f, 3>(vec4f(376.0, 9.0, 380.0, 480.0), vec4f(220.0, 440.0, 146.0, 668.0), vec4f(540.0, 440.0, 618.0, 668.0));
  for (var i = 0; i < 3; i++) {
    let s = legs[i];
    let ab = s.zw - s.xy;
    let t = clamp(dot(p - s.xy, ab) / dot(ab, ab), 0.0, 1.0);
    let n = normalize(vec2f(-ab.y, ab.x));
    let d = dot(p - s.xy - ab * t, n);
    let l = length(p - s.xy - ab * t);
    let hw = select(8.0, 9.5, i == 0);
    let on = 1.0 - smoothstep(hw - 0.7, hw + 0.7, max(abs(d), l * step(0.001, l - abs(d))));
    let wood = fbm3(vec2f(d * 0.35, t * 9.0 + f32(i) * 4.0));
    var c = milk * (0.90 + 0.12 * wood);
    c = mix(c, mix(ultra, milk, 0.45), smoothstep(-0.2, 1.0, d / hw * select(1.0, -1.0, i == 1)) * (0.35 + 0.35 * wood));
    o = mix(o, c, on); a = max(a, on);
  }

  // ---- the canvas: where p is on it (inverse bilinear)
  let e = qa.zw - qa.xy; let f = qb.zw - qa.xy; let g = qa.xy - qa.zw + qb.xy - qb.zw; let h = p - qa.xy;
  let k2 = g.x * f.y - g.y * f.x; let k1 = e.x * f.y - e.y * f.x + h.x * g.y - h.y * g.x; let k0 = h.x * e.y - h.y * e.x;
  var v = -k0 / k1;
  if (abs(k2) > 1.0) { let w = sqrt(max(k1 * k1 - 4.0 * k0 * k2, 0.0)); let v1 = (-k1 - w) / (2.0 * k2); let v2 = (-k1 + w) / (2.0 * k2); v = select(v2, v1, v1 > -0.2 && v1 < 1.2); }
  let den = e + g * v; let num = h - f * v;
  let u = select(num.y / den.y, num.x / den.x, abs(den.x) > abs(den.y));
  let uv = vec2f(u, v);
  let scale = 420.0;
  let dq = max(max(-uv.x, uv.x - 1.0), max(-uv.y, uv.y - 1.0)) * scale;
  // its shadow, on the easel and on the desktop
  let sp = (uv - 0.5) * vec2f(1.0, 1.0) - vec2f(0.012, 0.03);
  let sd = max(abs(sp.x), abs(sp.y)) * scale - scale * 0.485;
  let sh = exp(-pow(max(sd, 0.0) / 17.0, 1.2)) * 0.36;
  o = mix(o, vec3f(0.04, 0.045, 0.16) * a, sh * 0.8 * a);
  a = a + sh * (1.0 - a);
  // the stretcher's thick side
  let side = (1.0 - smoothstep(-0.7, 0.7, dq - 5.0)) * step(0.0, uv.x);
  o = mix(o, milk * (0.70 + 0.10 * grain), side); a = max(a, side);
  let on = 1.0 - smoothstep(-0.7, 0.7, dq);
  if (on > 0.0) {
    let px = 1.0 / 1024.0;
    let weave = 0.5 + 0.25 * sin(uv.x * 420.0 * 2.1) + 0.25 * sin(uv.y * 420.0 * 2.1);
    let t = textureSampleLevel(art, artS, uv, 0.0);
    let hx = textureSampleLevel(art, artS, uv + vec2f(px, 0.0), 0.0).g - textureSampleLevel(art, artS, uv - vec2f(px, 0.0), 0.0).g;
    let hy = textureSampleLevel(art, artS, uv + vec2f(0.0, px), 0.0).g - textureSampleLevel(art, artS, uv - vec2f(0.0, px), 0.0).g;
    let bare = 1.0 - smoothstep(0.1, 0.6, t.b);
    let n = normalize(vec3f(-hx * 2.6 + look.x * 0.12, -hy * 2.6 + look.y * 0.12, 1.0));
    // one pigment: thin it is violet-white, thick it goes nearly black
    let k = t.r;
    var c = mix(milk, mix(milk, ultra, 0.40), smoothstep(0.05, 0.42, k));
    c = mix(c, ultra, smoothstep(0.36, 0.72, k));
    c = mix(c, deep, smoothstep(0.74, 1.0, k) * 0.8);
    // dry brush: the weave shows through where the paint is thin
    c = mix(c, milk, (1.0 - smoothstep(0.25, 0.75, t.g + 0.35 * weave)) * 0.35 * smoothstep(0.1, 0.6, k));
    let canvas_ = milk * (0.955 + 0.045 * weave) - vec3f(0.02, 0.02, 0.0) * fbm3(uv * 6.0);
    c = mix(c, canvas_, bare);
    let diff = 0.72 + 0.40 * dot(n, L);
    let spec = pow(clamp(dot(reflect(-L, n), normalize(vec3f(look.x * 0.4, look.y * 0.3, 1.0))), 0.0, 1.0), 34.0);
    c = c * mix(1.0, diff, 1.0 - bare * 0.7) + vec3f(0.80, 0.85, 1.0) * spec * 0.42 * (1.0 - bare);
    c *= 0.97 + 0.05 * grain;
    o = mix(o, c, on); a = max(a, on);
  }

  // ---- the ledge, the brush and the tubes lie on it (drawn as marks, lit here)
  {
    let r = vec2f(abs(p.x - (ledge.x + ledge.y) * 0.5) - (ledge.y - ledge.x) * 0.5, abs(p.y - ledge.z - 5.0) - 6.0);
    let d = length(max(r, vec2f(0.0))) + min(max(r.x, r.y), 0.0) - 1.5;
    let on3 = 1.0 - smoothstep(-0.6, 0.6, d);
    let wood = fbm3(vec2f(p.x * 0.03, p.y * 0.6));
    var c = milk * (0.93 + 0.10 * wood);
    c = mix(c, mix(ultra, milk, 0.40), smoothstep(ledge.z + 2.0, ledge.z + 12.0, p.y) * 0.65);
    // the part of the song already painted
    let done = step(p.x, mix(ledge.x + 14.0, ledge.w, progress)) * step(ledge.x + 6.0, p.x);
    c = mix(c, ultra * (0.92 + 0.2 * wood), done * (1.0 - smoothstep(1.2, 2.0, abs(p.y - ledge.z - 5.5 - (vnoise(vec2f(p.x * 0.1, 2.0)) - 0.5) * 1.6))));
    o = mix(o, c, on3); a = max(a, on3);
  }

  // ---- wet paint running down from that stroke: the sound
  {
    let x = (p.x - swash.x - 92.0) / (swash.z - 240.0);
    if (x > 0.0 && x < 1.0 && swept > 0.0) {
      let c = x * 24.0; let i = floor(c); let r = hash22(vec2f(i, 5.0));
      let b = textureSampleLevel(bands, bandsS, vec2f((i + 0.5) / 24.0, 0.5), 0.0).x;
      let len = (10.0 + 96.0 * b * (0.62 + 0.38 * r.x)) * smoothstep(x * 0.8, x * 0.8 + 0.2, swept);
      let cx = (c - i - 0.5 - (r.y - 0.5) * 0.36) * ((swash.z - 240.0) / 24.0);
      let y = p.y - (swash.y + swash.w * 0.80);
      let wide = mix(3.4, 1.7, clamp(y / len, 0.0, 1.0)) * (0.75 + 0.6 * r.x);
      let bead = length(vec2f(cx, (y - len) * 0.86)) - 3.5 * (0.8 + 0.45 * r.y);
      let d = min(max(abs(cx) - wide, max(-y, y - len)), bead);
      let on2 = (1.0 - smoothstep(-0.6, 0.6, d)) * smoothstep(0.0, 6.0, y) * smoothstep(size.y - 1.0, size.y - 10.0, p.y);
      let round = clamp(cx / max(wide, 2.0), -1.0, 1.0);
      var c2 = mix(ultra * 1.08, deep, smoothstep(-0.4, 1.0, round) * 0.7);
      c2 += vec3f(0.42, 0.46, 0.55) * exp(-pow((round + 0.45) * 4.2, 2.0)) * 0.55;
      c2 += vec3f(0.75) * (1.0 - smoothstep(0.5, 1.4, length(vec2f(cx + 1.2, y - len + 0.8))));
      o = mix(o, c2, on2); a = max(a, on2);
    }
  }

  // ---- the words: brushed across in white, on one wide stroke of blue
  let s = (p - swash.xy) / swash.zw;
  if (all(s > vec2f(0.0)) && all(s < vec2f(1.0))) {
    let sv = (s.y - 0.5) * 2.0 + (s.x - 0.5) * (s.x - 0.5) * 0.42 - 0.04 + (vnoise(vec2f(s.x * 6.0, 1.0)) - 0.5) * 0.10;
    let lane = sv * 11.0 + (vnoise(vec2f(s.x * 4.0, 7.0)) - 0.5) * 0.8;
    let hair = 0.62 * vnoise(vec2f(s.x * 5.0, lane * 1.5)) + 0.38 * vnoise(vec2f(s.x * 13.0 + 4.0, lane * 4.2));
    let edge = 1.0 - smoothstep(0.62, 0.92, abs(sv) + (hair - 0.5) * 0.45);
    let tipx = swept * 1.25;
    let start = smoothstep(0.012, 0.05, s.x + (hair - 0.5) * 0.07);
    let end_ = smoothstep(1.0, 0.72, s.x + (0.5 - hair) * 0.42);
    let drawn = smoothstep(tipx, tipx - 0.09, s.x + (0.5 - hair) * 0.10);
    let ink = smoothstep(0.16, 0.48, edge * start * end_) * drawn;
    let hN = 0.62 * vnoise(vec2f(s.x * 5.0, (lane + 0.16) * 1.5)) + 0.38 * vnoise(vec2f(s.x * 13.0 + 4.0, (lane + 0.16) * 4.2));
    let slope = (hN - hair) * 1.7;
    var c = mix(ultra, deep, 0.30 + 0.45 * (hair - 0.4)) * (1.0 + slope * 0.5) + vec3f(0.30, 0.33, 0.42) * pow(clamp(slope * 1.8, 0.0, 1.0), 2.0) * 0.8;
    let wq = (p - words.xy) / words.zw;
    if (all(wq > vec2f(0.0)) && all(wq < vec2f(1.0))) {
      let tooth = vec2f(vnoise(p * 0.55) - 0.5, vnoise(p * 0.55 + 9.0) - 0.5) * 0.7;
      let t = textureSampleLevel(cur, curS, wq + tooth / words.zw, 0.0);
      let sub = textureSampleLevel(cur, curS, wq, 0.0).b;
      let t1 = textureSampleLevel(cur, curS, wq + (tooth + vec2f(-0.9, -1.1)) / words.zw, 0.0).r;
      let when = (t.g * 255.0 - 4.0) / 251.0;
      let done = clamp((sung - when) * 10.0, 0.0, 1.0);
      let show = smoothstep(0.35, 1.0, fresh);
      // waiting: thinned white; sung: thick titanium white with a lit edge
      let thin = mix(c, vec3f(0.66, 0.70, 0.98), 0.80);
      let thick = vec3f(0.985, 0.99, 1.0) * (0.93 + 0.09 * hair) - vec3f(0.16, 0.14, 0.03) * clamp(t.r - t1, 0.0, 1.0);
      c = mix(c, c * 0.55, clamp(t1 - t.r, 0.0, 1.0) * done * show);
      c = mix(c, mix(thin, thick, done), t.r * show * mix(0.92, 1.0, done));
      c = mix(c, vec3f(0.88, 0.90, 1.0), sub * show);
    }
    o = mix(o, c, ink); a = max(a, ink);
  }

  // ---- brush, tubes, lettering
  let mk = textureSampleLevel(marks, marksS, q, 0.0);
  o = mix(o, milk, mk.g); a = max(a, mk.g);
  o = mix(o, ultra, mk.r); a = max(a, mk.r);
  o = mix(o, deep, mk.b * 0.9); a = max(a, mk.b * 0.9);
  // the brush rides the ledge
  let bp = p - brush;
  let ax = normalize(vec2f(0.34, -0.94));
  let al = dot(bp, ax); let ac = dot(bp, vec2f(-ax.y, ax.x));
  let handle = max(abs(ac) - mix(3.3, 1.5, clamp((al - 34.0) / 92.0, 0.0, 1.0)) - 1.1 * exp(-pow((al - 48.0) / 16.0, 2.0)), max(34.0 - al, al - 126.0));
  let ferrule = max(abs(ac) - 3.7, max(20.0 - al, al - 36.0));
  let tip = max(abs(ac) - 5.4 * sqrt(clamp(al / 14.0, 0.0, 1.0)) * mix(1.0, 0.72, clamp((al - 14.0) / 8.0, 0.0, 1.0)), max(-al, al - 21.0));
  let shb = max(abs(ac + 6.0) - 4.0, max(2.0 - al, al - 120.0));
  let bs = (1.0 - smoothstep(-2.0, 6.0, shb)) * 0.30;
  o = o * (1.0 - bs); a = a + bs * (1.0 - a);
  let round = clamp(ac / 4.0, -1.0, 1.0);
  let onH = 1.0 - smoothstep(-0.6, 0.6, handle);
  o = mix(o, mix(milk, mix(ultra, milk, 0.45), smoothstep(-0.3, 1.0, round)), onH); a = max(a, onH);
  let onF = 1.0 - smoothstep(-0.6, 0.6, ferrule);
  o = mix(o, vec3f(0.70, 0.72, 0.80) * (0.72 + 0.5 * exp(-pow((round + 0.35) * 2.6, 2.0))), onF); a = max(a, onF);
  let onT = 1.0 - smoothstep(-0.7, 0.7, tip);
  o = mix(o, mix(ultra * 1.12, deep, smoothstep(-0.6, 1.0, round) * 0.7) + vec3f(0.35) * exp(-pow((round + 0.45) * 4.0, 2.0)) * 0.5, onT); a = max(a, onT);
  return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), clamp(a, 0.0, 1.0));
}`, NOISE);

export class BlueStage implements Stage {
  readonly id = "blue";
  readonly name = "群青";
  readonly theme = THEME;
  readonly scene = new THREE.Scene();
  readonly fade = uniform(1);
  readonly dock = { x: 700, y: 60, h: 566 };

  private readonly art: THREE.RenderTarget;
  private readonly easel = new THREE.Scene();
  private readonly flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private strokes: THREE.Mesh | null = null;
  private data: Float32Array | null = null;
  private coverKey = "\0";
  private painted = 0;
  private readonly lyric: Lyric;
  private readonly marks: Marks;
  private look = new THREE.Vector2();
  private swept = 1;
  private line = "";
  private readonly u = {
    time: uniform(0), life: uniform(0), level: uniform(0), progress: uniform(0), look: uniform(new THREE.Vector2()), brush: uniform(new THREE.Vector2()), swept: uniform(1),
  };

  constructor(dpr: number, bands: THREE.Texture) {
    this.art = new THREE.RenderTarget(SIZE, SIZE, { depthBuffer: false });
    const words = { x: SWASH.x + 74, y: SWASH.y + 6, w: SWASH.w - 168, h: SWASH.h - 14 };
    this.lyric = new Lyric(words.w, words.h, dpr, { ja: KLEE, zh: KAI, weight: 600, size: 32, zhSize: 15.5, tracking: 0.04 });
    this.marks = new Marks(dpr);
    const u = this.u, L = this.lyric;
    const [a, b, c, d] = QUAD;
    this.scene.add(quad(0, 0, W, H, paint(pictureFn({
      q: corner(), size: new THREE.Vector2(W, H), qa: new THREE.Vector4(a[0], a[1], b[0], b[1]), qb: new THREE.Vector4(c[0], c[1], d[0], d[1]),
      ledge: new THREE.Vector4(LEDGE.x0, LEDGE.x1, LEDGE.y, LEDGE.end), swash: new THREE.Vector4(SWASH.x, SWASH.y, SWASH.w, SWASH.h),
      time: u.time, life: u.life, level: u.level, progress: u.progress, look: u.look, brush: u.brush, swept: u.swept,
      ...map("art", texture(this.art.texture)), ...map("bands", texture(bands)), ...map("cur", L.now), ...map("old", L.gone), ...map("marks", texture(this.marks.sheet.texture)),
      words: new THREE.Vector4(words.x, words.y, words.w, words.h), sung: L.u.sung, fresh: L.u.fresh, left: L.u.left,
    }).mul(this.fade))));
  }

  /** a new picture to paint */
  private prepare(v: View) {
    this.coverKey = v.coverKey;
    let seed = 7;
    for (const ch of v.coverKey) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    this.data = layStrokes(pigment(v.cover, 160), 160, (seed % 9973) + 1);
    if (this.strokes) { this.strokes.geometry.dispose(); (this.strokes.material as THREE.Material).dispose(); this.easel.clear(); }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const buf = new THREE.InstancedInterleavedBuffer(this.data, 8);
    g.setAttribute("strokeA", new THREE.InterleavedBufferAttribute(buf, 4, 0));
    g.setAttribute("strokeB", new THREE.InterleavedBufferAttribute(buf, 4, 4));
    const q: any = attribute("uv", "vec2"), A: any = attribute("strokeA", "vec4"), B: any = attribute("strokeB", "vec4");
    const m = paint(strokeFn({ q: varying(q), b: varying(B), ratio: varying((A as any).w) }), { side: THREE.DoubleSide });
    m.vertexNode = strokeVertex({ q, a: A, b: B });
    this.strokes = new THREE.Mesh(g, m);
    this.strokes.frustumCulled = false;
    this.easel.add(this.strokes);
    this.painted = -1;
  }

  frame(v: View, dt: number, renderer: THREE.WebGPURenderer) {
    if (v.coverKey !== this.coverKey) this.prepare(v);
    // the last stroke falls a little before the last note; the first is there from the start
    const want = Math.round(STROKES * clamp(v.song || v.duration ? 0.012 + 1.03 * v.progress ** 0.82 : 0));
    if (want !== this.painted) {
      const g = this.strokes!.geometry as THREE.InstancedBufferGeometry;
      const back = this.painted < 0 || want < this.painted;
      const start = back ? 0 : this.painted;
      this.render(renderer, g, start, want, back);
      this.painted = want;
    }
    const u = this.u;
    this.look.x = damp(this.look.x, (v.pointer.x / W - 0.5) * 2 * v.hover, 4, dt);
    this.look.y = damp(this.look.y, (v.pointer.y / H - 0.5) * 2 * v.hover, 4, dt);
    (u.look.value as THREE.Vector2).copy(this.look);
    u.time.value = v.clock; u.life.value = v.life; u.level.value = v.level; u.progress.value = v.progress;
    const x = mix(LEDGE.x0 + 14, LEDGE.end, clamp(v.progress));
    (u.brush.value as THREE.Vector2).set(x + Math.sin(v.clock * 3.1) * 1.2 * v.life, LEDGE.y + 5 + Math.sin(v.clock * 4.3) * 0.8 * v.life);
    // each line has its own stroke of the brush under it
    const line = `${v.song?.id}/${v.line}`;
    if (line !== this.line) { this.line = line; if (v.line >= 0) this.swept = 0; }
    this.swept = v.line < 0 ? Math.max(0, this.swept - dt * 2) : Math.min(1, this.swept + dt * 2.6);
    u.swept.value = 1 - (1 - this.swept) ** 2;
    this.lyric.frame(v, dt, 0.55, 0.3);
    this.marks.set(v);
  }

  private render(renderer: THREE.WebGPURenderer, g: THREE.InstancedBufferGeometry, first: number, end: number, clear: boolean) {
    const mesh = this.strokes!;
    renderer.setRenderTarget(this.art);
    renderer.setClearColor(0x000000, 0);
    const auto = renderer.autoClear;
    renderer.autoClear = clear;
    if (end > 0) {
      // instanceCount counts from 0, so for an increment the new strokes are copied to the front
      if (clear || first === 0) this.upload(this.data!, 0, end);
      else this.upload(this.data!, first, end);
      g.instanceCount = end - (clear ? 0 : first);
      mesh.visible = g.instanceCount > 0;
    } else mesh.visible = false;
    renderer.render(this.easel, this.flat);
    renderer.autoClear = auto;
    renderer.setRenderTarget(null);
  }

  private upload(all: Float32Array, first: number, end: number) {
    const buf = (this.strokes!.geometry.getAttribute("strokeA") as THREE.InterleavedBufferAttribute).data as THREE.InstancedInterleavedBuffer;
    if (buf.array === all) buf.array = all.slice();
    (buf.array as Float32Array).set(all.subarray(first * 8, end * 8), 0);
    buf.clearUpdateRanges();
    buf.addUpdateRange(0, (end - first) * 8);
    buf.needsUpdate = true;
  }

  get busy() { return this.lyric.busy || (this.swept > 0 && this.swept < 1); }

  hit(x: number, y: number): Zone | null {
    for (const t of TUBES) if (Math.abs(x - t.x) < 15 && y > LEDGE.y - 52 && y < LEDGE.y + 8) return { kind: t.kind };
    if (y > LEDGE.y - 7 && y < LEDGE.y + 15 && x > LEDGE.x0 && x < LEDGE.end + 10) return { kind: "seek", at: clamp((x - LEDGE.x0 - 14) / (LEDGE.end - LEDGE.x0 - 14)) };
    const [a, b, c, d] = QUAD;
    let inside = false;
    const poly = [a, b, c, d];
    for (let i = 0, j = 3; i < 4; j = i++) { const p = poly[i], q = poly[j]; if (p[1] > y !== q[1] > y && x < ((q[0] - p[0]) * (y - p[1])) / (q[1] - p[1]) + p[0]) inside = !inside; }
    if (inside) return { kind: "drag" };
    const s = SWASH;
    if (this.swept > 0.5 && x > s.x + 40 && x < s.x + s.w - 60 && y > s.y + 14 && y < s.y + s.h - 14) return { kind: "drag" };
    if (Math.abs(x - 378) < 11 && y > 8 && y < 50) return { kind: "drag" };
    return null;
  }

  dispose() { this.art.dispose(); this.lyric.dispose(); this.marks.sheet.texture.dispose(); this.strokes?.geometry.dispose(); }
}

/** Red: ultramarine · green: milk white · blue: the darkest pigment. */
class Marks {
  readonly sheet: Sheet;
  private key = "";
  constructor(dpr: number) { this.sheet = new Sheet(W, H, dpr); }

  set(v: View) {
    const key = [v.song?.id, v.line, v.title, v.artist, v.playing, Math.round(v.duration), v.hover > 0.5 ? clock(v.t) : ""].join("|");
    if (key === this.key) return;
    this.key = key;
    this.sheet.clear();
    const g = this.sheet.canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
    const dpr = this.sheet.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "source-over";
    // a dab for each line along the ledge
    if (v.song && v.duration) v.song.lines.forEach((l, i) => {
      if (l.time === undefined) return;
      const x = mix(LEDGE.x0 + 14, LEDGE.end, Math.min(1, l.time / v.duration));
      g.fillStyle = i <= v.line ? "#f00" : "rgba(255,0,0,0.35)";
      g.beginPath(); g.ellipse(x, LEDGE.y - 0.5 - (i % 3) * 0.4, 1.9, i === v.line ? 4.4 : 2.4, 0.2, 0, Math.PI * 2); g.fill();
    });
    for (const t of TUBES) this.tube(g, t.x, t.kind, v.playing);
    // the painter's note, on the canvas's lower left corner
    g.save();
    g.translate(172, 434); g.rotate(-0.003);
    g.fillStyle = "#0f0";
    g.textAlign = "left"; g.textBaseline = "alphabetic";
    g.shadowColor = "rgba(0,0,255,0.9)"; g.shadowBlur = 5 * dpr;
    g.font = `600 17px ${MINCHO}`; g.fillText(v.title, 0, 0, 250);
    const w = Math.min(250, g.measureText(v.title).width);
    g.font = `400 11px ${MINCHO}`; g.fillText(v.hover > 0.5 && v.duration ? `${clock(v.t)} / ${clock(v.duration)}` : v.artist, w + 11, 0, 120);
    g.restore();
    this.sheet.texture.needsUpdate = true;
  }

  /** a paint tube standing on its cap; its label is the button */
  private tube(g: OffscreenCanvasRenderingContext2D, x: number, kind: string, playing: boolean) {
    const y = LEDGE.y;
    g.fillStyle = "#0f0";
    g.beginPath(); g.moveTo(x - 12, y - 47); g.lineTo(x + 12, y - 47); g.lineTo(x + 9.5, y - 10); g.quadraticCurveTo(x + 9, y - 7, x + 4, y - 6.5); g.lineTo(x - 4, y - 6.5); g.quadraticCurveTo(x - 9, y - 7, x - 9.5, y - 10); g.closePath(); g.fill();
    g.fillStyle = "#f00";
    g.beginPath(); g.moveTo(x - 11.3, y - 38); g.lineTo(x + 11.3, y - 38); g.lineTo(x + 9.9, y - 16); g.lineTo(x - 9.9, y - 16); g.closePath(); g.fill();
    g.fillStyle = "#00f"; g.fillRect(x - 12.6, y - 50, 25.2, 4.4); // the folded end
    g.beginPath(); g.roundRect(x - 5, y - 7, 10, 7.5, 1); g.fill(); // the cap
    g.strokeStyle = "rgba(255,0,0,0.5)"; g.lineWidth = 0.8;
    for (const d of [-6, 5]) { g.beginPath(); g.moveTo(x + d, y - 45); g.lineTo(x + d * 0.85, y - 39); g.stroke(); }
    const c = y - 27;
    g.fillStyle = "#0f0";
    g.beginPath();
    if (kind === "play") {
      if (playing) { g.rect(x - 4.4, c - 5, 3, 10); g.rect(x + 1.4, c - 5, 3, 10); }
      else { g.moveTo(x - 3.6, c - 5.4); g.lineTo(x + 5, c); g.lineTo(x - 3.6, c + 5.4); }
    } else {
      const k = kind === "next" ? 1 : -1;
      g.moveTo(x - 4.6 * k, c - 4.8); g.lineTo(x + 2.6 * k, c); g.lineTo(x - 4.6 * k, c + 4.8); g.closePath();
      g.rect(x + (k > 0 ? 3.2 : -4.8), c - 4.8, 1.6, 9.6);
    }
    g.fill();
  }
}
