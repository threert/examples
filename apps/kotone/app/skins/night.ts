// 夜行 — a stage of cut paper, printed in three inks: coral, teal and slate. The town goes by behind a
// wire fence, its lit windows rise and fall with the sound, and somebody runs along the roofs, sometimes
// out of the picture. The words hang from the sky, written downwards. The train below is the song.
import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { clamp, clock, smooth } from "../host.ts";
import { corner, Lyric, map, NOISE, paint, quad, wgsl, type Stage, type Theme, type View, type Zone } from "../stage.ts";
import { Sheet } from "../sheet.ts";
import { Runner, RUNNER } from "./runner.ts";

const W = 780, H = 680;
/** the card, and the opening cut into it */
const CARD = { x: 78, y: 44, w: 596, h: 598 };
const HOLE = { x: 110, y: 76, w: 532, h: 470 };
const RAIL = { x0: 128, x1: 624, y: 578 };
/** only this band of the card is drawn again as the train moves */
const MARKS = { y: 556, h: 72 };
const BUTTONS = { x: 556, y: 612, gap: 34 };
const MINCHO = '"Hiragino Mincho ProN", "Songti SC", serif';
const SONG = '"Songti SC", "Hiragino Mincho ProN", serif';

const THEME: Theme = {
  paper: "#f7ece2", ink: "#273b5a", soft: "#7a7f8d", faint: "#e5d3c8", accent: "#ee4964", wash: "#f6d5cd",
  ja: MINCHO, zh: SONG,
};

const LIB = [
  ...NOISE,
  // the outline of a town: buildings of uneven width, some with a tank or an aerial
  wgsl(`fn town(x: f32, unit: f32, low: f32, high: f32, seed: f32) -> vec4f {
    let u = x / unit; let i = floor(u); let f = u - i;
    let h = hash21(vec2f(i, seed));
    let cut = 0.25 + 0.5 * hash21(vec2f(i, seed + 3.0));
    let k = select(i + 0.5, i, f < cut);
    let hh = hash21(vec2f(k * 2.0, seed + 7.0));
    var top = low + (high - low) * hh * hh;
    let a = select(cut, 0.0, f < cut); let b = select(1.0, cut, f < cut);
    let g = (f - a) / (b - a);
    let wide = (b - a) * unit;
    if (hash21(vec2f(k, seed + 11.0)) > 0.62 && g > 0.22 && g < 0.55) { top += 7.0; }
    if (hash21(vec2f(k, seed + 13.0)) > 0.70 && abs(g - 0.72) * wide < 0.8) { top += 19.0; }
    return vec4f(top, g * wide, wide, k + h * 0.0);
  }`),
  wgsl(`fn boxd(p: vec2f, r: vec4f, round: f32) -> f32 {
    let c = r.xy + r.zw * 0.5; let q = abs(p - c) - r.zw * 0.5 + round;
    return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - round;
  }`),
];

const pictureFn = wgsl(/* wgsl */ `
fn night(q: vec2f, size: vec2f, card: vec4f, hole: vec4f, runner: vec4f, time: f32, run: f32, night: f32, progress: f32, level: f32, look: vec2f, moon: vec2f, dawn: f32,
  bands: texture_2d<f32>, bandsS: sampler, body: texture_2d<f32>, bodyS: sampler,
  cur: texture_2d<f32>, curS: sampler, old: texture_2d<f32>, oldS: sampler, marks: texture_2d<f32>, marksS: sampler,
  words: vec4f, sung: f32, fresh: f32, left: f32) -> vec4f {
  let p = q * size;
  let coral = vec3f(0.980, 0.357, 0.451);
  let slate = vec3f(0.310, 0.427, 0.518);
  let navy = vec3f(0.137, 0.216, 0.341);
  let teal = vec3f(0.220, 0.510, 0.560);
  let cream = vec3f(0.988, 0.941, 0.898);
  let grain = hash21(floor(p * 2.0)) * 0.6 + vnoise(p * 1.4) * 0.4;
  let fibre = fbm3(vec2f(p.x * 0.35, p.y * 0.07)) * 0.5 + fbm3(vec2f(p.x * 0.06, p.y * 0.4)) * 0.5;
  // halftone, turned as a printer turns the second ink
  let ht = mat2x2f(0.2588, 0.9659, -0.9659, 0.2588) * p / 5.2;
  let dotd = length(fract(ht) - 0.5);

  // ---- the sky
  let y01 = (p.y - hole.y) / hole.w;
  var col = mix(coral, vec3f(0.996, 0.560, 0.510), smoothstep(0.35, 0.95, y01) * 0.75);
  col = mix(col, vec3f(1.0, 0.78, 0.63), dawn * smoothstep(0.1, 0.9, y01) * 0.8);
  let m = p - moon - look * 5.0;
  let md = length(m);
  let mr = 82.0 + (vnoise(m * 0.05) - 0.5) * 3.0;
  let inMoon = 1.0 - smoothstep(-0.8, 0.8, md - mr);
  let halo = exp(-max(md - mr, 0.0) / 60.0);
  let shade_ = night * (1.0 - smoothstep(-0.05, 0.75, y01)) * (1.0 - 0.75 * halo);
  let dots = 1.0 - smoothstep(-0.05, 0.05, dotd - sqrt(clamp(shade_, 0.0, 1.0)) * 0.60);
  col = mix(col, vec3f(0.655, 0.165, 0.290), dots * 0.9);
  // the moon: a hole in the ink, its seas in halftone
  let seas = smoothstep(0.50, 0.66, fbm3(m * 0.022 + vec2f(4.0, 9.0)));
  var mc = mix(cream, vec3f(0.985, 0.80, 0.74), seas * (1.0 - smoothstep(-0.08, 0.08, dotd - 0.30)));
  mc = mix(mc, vec3f(0.985, 0.80, 0.74), 0.25 * smoothstep(mr * 0.4, mr, length(m + vec2f(18.0, 14.0))));
  col = mix(col, mc, inMoon);
  // a thread of cloud
  let cl = smoothstep(0.55, 0.62, fbm3(vec2f((p.x + time * 6.0) * 0.0065, p.y * 0.034)));
  col = mix(col, mix(coral, cream, 0.30), cl * 0.55 * smoothstep(0.02, 0.2, y01) * (1.0 - smoothstep(0.55, 0.75, y01)) * (1.0 - 0.6 * inMoon));

  // ---- the town, three sheets of paper, each with a shadow on the last
  let base = hole.y + hole.w * 0.80;
  // far: its windows are the sound
  {
    let x = p.x + time * 9.0 - look.x * 8.0;
    var s = 0.0;
    for (var i = 0; i < 6; i++) { let o = vec2f(cos(f32(i) * 1.047), sin(f32(i) * 1.047)) * 7.0 + vec2f(-3.0, -5.0); let t = town(x + o.x, 74.0, 64.0, 196.0, 3.0); s += step(base - t.x, p.y + o.y) / 6.0; }
    col = mix(col, col * vec3f(0.70, 0.52, 0.60), s * 0.45);
    let t = town(x, 74.0, 64.0, 196.0, 3.0);
    let inb = smoothstep(-0.6, 0.6, p.y - (base - t.x));
    var c = mix(vec3f(0.835, 0.255, 0.365), vec3f(0.90, 0.36, 0.43), smoothstep(0.55, 0.85, y01));
    let cw = vec2f(9.0, 12.0);
    let g = vec2f(t.y - 4.0, p.y - (base - t.x) - 9.0) / cw;
    let gi = floor(g); let gf = g - gi;
    let cols = floor((t.z - 7.0) / cw.x);
    if (gi.x >= 0.0 && gi.x < cols && gi.y >= 0.0) {
      let pane = step(0.20, gf.x) * step(gf.x, 0.78) * step(0.18, gf.y) * step(gf.y, 0.72);
      let sx = clamp((p.x - t.y + t.z * 0.5 - hole.x) / hole.z, 0.0, 1.0);
      let v = textureSampleLevel(bands, bandsS, vec2f(sx, 0.5), 0.0).x;
      let floors = max(1.0, floor((t.x - 9.0) / cw.y));
      let storey = floors - 1.0 - gi.y;
      let on = smoothstep(storey / floors - 0.02, storey / floors + 0.05, v * 1.05);
      let own = step(0.30, hash21(gi + t.w * 7.0));
      let lit = mix(0.0, 1.0, on * own);
      c = mix(c, mix(c * 0.86, vec3f(1.0, 0.905, 0.745), lit), pane);
    }
    col = mix(col, c, inb);
  }
  // near: teal and slate
  {
    let x = p.x + time * 26.0 - look.x * 15.0;
    var s = 0.0;
    for (var i = 0; i < 6; i++) { let o = vec2f(cos(f32(i) * 1.047), sin(f32(i) * 1.047)) * 9.0 + vec2f(-4.0, -7.0); let t = town(x + o.x, 118.0, 26.0, 92.0, 9.0); s += step(base - t.x, p.y + o.y) / 6.0; }
    col = mix(col, col * vec3f(0.55, 0.45, 0.55), s * 0.5);
    let t = town(x, 118.0, 26.0, 92.0, 9.0);
    var c = mix(teal, slate, 0.35 + 0.65 * smoothstep(base - 90.0, base, p.y));
    let g = vec2f(t.y - 9.0, p.y - (base - t.x) - 12.0) / vec2f(15.0, 17.0);
    let gi = floor(g); let gf = g - gi;
    if (gi.x >= 0.0 && gi.x < floor((t.z - 14.0) / 15.0) && gi.y >= 0.0) {
      let pane = step(0.18, gf.x) * step(gf.x, 0.80) * step(0.15, gf.y) * step(gf.y, 0.75);
      let own = hash21(gi + t.w * 5.0);
      c = mix(c, select(c * 0.86, vec3f(1.0, 0.86, 0.68), own > 0.80), pane);
    }
    col = mix(col, c, smoothstep(-0.6, 0.6, p.y - (base - t.x)));
  }
  // the wire fence
  {
    let x = p.x + time * 92.0 - look.x * 26.0;
    let top = base - 74.0;
    let on = smoothstep(-0.5, 0.5, p.y - top);
    let d1 = abs(fract((x + p.y) / 15.0) - 0.5) * 15.0 * 0.7071;
    let d2 = abs(fract((x - p.y) / 15.0) - 0.5) * 15.0 * 0.7071;
    let wire = 1.0 - smoothstep(0.35, 1.0, min(d1, d2));
    let post = 1.0 - smoothstep(2.2, 3.0, abs(fract(x / 190.0) - 0.5) * 190.0);
    let rail = 1.0 - smoothstep(1.2, 2.0, abs(p.y - top - 1.5));
    col = mix(col, navy, clamp(max(wire * 0.55, max(post, rail) * 0.92), 0.0, 1.0) * on);
  }
  // the roof she runs on
  {
    let roof = base + 1.0;
    let dy = p.y - roof;
    let on = smoothstep(-0.6, 0.6, dy);
    col = mix(col, col * vec3f(0.5, 0.45, 0.55), exp(-max(-dy, 0.0) / 9.0) * 0.45 * (1.0 - on));
    let away = clamp(dy / (hole.y + hole.w - roof), 0.0, 1.0);
    var c = mix(slate * 0.86, slate * 1.13, away);
    let vx = (p.x - 376.0) / (0.35 + 0.65 * away) + time * 200.0;
    let seam = 1.0 - smoothstep(0.5, 1.6, abs(fract(vx / 260.0) - 0.5) * 260.0 * (0.35 + 0.65 * away));
    c = mix(c, navy, seam * 0.5);
    c = mix(c, vec3f(0.62, 0.72, 0.76), (1.0 - smoothstep(1.0, 2.4, abs(dy - 5.0))) * 0.7);
    // her shadow
    let feet = vec2f(runner.x + runner.z * 0.61, base + 44.0);
    let sd = (p - feet) / vec2f(66.0, 8.0);
    c = mix(c, navy, 0.55 * exp(-dot(sd, sd)));
    col = mix(col, c, on);
  }
  // ink on paper
  col *= 0.94 + 0.10 * grain;
  col = mix(col, col * (0.90 + 0.2 * fibre), 0.6);

  // ---- the words, written downwards
  let wq0 = (p - words.xy) / words.zw;
  if (all(wq0 > vec2f(0.0)) && all(wq0 < vec2f(1.0))) {
    // a new line drops in; the last one is blown away to the left, the way she came
    let drop = (1.0 - fresh) * (1.0 - fresh);
    let m0 = textureSampleLevel(cur, curS, wq0 + vec2f(0.0, drop * 0.10), 0.0);
    let when = (m0.g * 255.0 - 4.0) / 251.0;
    let done = clamp((sung - when) * 11.0, 0.0, 1.0);
    let lift = vec2f(0.0, sin(done * 3.14159) * 2.6);
    let t = textureSampleLevel(cur, curS, wq0 + (lift + vec2f(0.0, drop * 0.10 * words.w)) / words.zw, 0.0);
    let ts = textureSampleLevel(cur, curS, wq0 + (vec2f(2.2, -3.0) + lift) / words.zw, 0.0);
    let show = smoothstep(0.0, 1.0, fresh);
    col = mix(col, col * vec3f(0.62, 0.45, 0.52), ts.r * 0.40 * show);
    let glyph = mix(cream, navy, smoothstep(0.15, 0.85, done));
    col = mix(col, glyph, t.r * show);
    col = mix(col, cream, t.b * show * 0.92);
    if (left < 1.0) {
      let gust = left * left;
      let wv = (vnoise(p * 0.045 + 3.0) - 0.5) * 60.0 * gust;
      let o = textureSampleLevel(old, oldS, wq0 + vec2f(150.0 * gust, wv) / words.zw, 0.0);
      let keep = 1.0 - smoothstep(0.0, 0.25, left * 1.25 - hash21(floor(p * 0.8)));
      col = mix(col, mix(navy, coral, 0.2), max(o.r, o.b * 0.6) * keep * (1.0 - gust));
    }
  }

  // ---- the card
  let wob = (vnoise(p * 0.05) - 0.5) * 1.3 + (vnoise(p * 0.31) - 0.5) * 0.7;
  let dh = boxd(p, hole, 5.0) + wob;
  let dc = boxd(p, card, 7.0) + wob * 0.8;
  let shIn = boxd(p - vec2f(3.0, 8.0), hole, 5.0);
  col *= 1.0 - 0.46 * smoothstep(-15.0, 1.0, shIn); // the card's shadow on the scene
  var paper = vec3f(0.972, 0.930, 0.890) * (0.955 + 0.075 * fibre + 0.03 * grain);
  paper = mix(paper, vec3f(1.0, 0.985, 0.965), (1.0 - smoothstep(0.0, 2.2, dh)) * 0.8); // the cut edge catches light
  paper *= 1.0 - 0.10 * smoothstep(-5.0, 0.0, dc);
  let onCard = smoothstep(-0.7, 0.7, dh);
  col = mix(col, paper, onCard);
  let mk = textureSampleLevel(marks, marksS, vec2f(q.x, (q.y * size.y - ${MARKS.y}.0) / ${MARKS.h}.0), 0.0);
  col = mix(col, navy, mk.r * onCard);
  col = mix(col, vec3f(0.80, 0.74, 0.70), mk.g * onCard);
  col = mix(col, coral, mk.b * onCard);
  var a = 1.0 - smoothstep(-0.8, 0.8, dc);
  var o = col * a;
  let far = boxd(p - vec2f(0.0, 9.0), card + vec4f(8.0, 8.0, -16.0, -16.0), 14.0);
  let sh = exp(-pow(max(far + 2.0, 0.0) / 17.0, 1.35)) * 0.42 * (1.0 - a);
  a = a + sh;

  // ---- the runner, in front of everything, the card too
  let rq = (p - runner.xy) / runner.zw;
  var rs = 0.0;
  for (var i = 0; i < 8; i++) { let an = f32(i) * 0.785; let r2 = (p + vec2f(cos(an), sin(an)) * 7.0 - vec2f(7.0, 11.0) - runner.xy) / runner.zw;
    rs += textureSampleLevel(body, bodyS, clamp(r2, vec2f(0.001), vec2f(0.999)), 0.0).a / 8.0; }
  let shadow = rs * 0.30;
  o *= 1.0 - shadow * mix(1.0, 0.9, onCard);
  if (all(rq > vec2f(0.0)) && all(rq < vec2f(1.0))) {
    let b = textureSampleLevel(body, bodyS, rq, 0.0);
    let up = textureSampleLevel(body, bodyS, rq + vec2f(-1.6, 1.6) / runner.zw, 0.0).a;
    var bc = b.rgb * (0.93 + 0.12 * grain);
    // the coral sky on her edge
    bc = mix(bc, vec3f(1.0, 0.52, 0.55) * b.a, clamp(b.a - up, 0.0, 1.0) * 0.75);
    o = bc + o * (1.0 - b.a);
    a = b.a + a * (1.0 - b.a);
  }
  return vec4f(o, clamp(a, 0.0, 1.0));
}`, LIB);

export class NightStage implements Stage {
  readonly id = "night";
  readonly name = "夜行";
  readonly theme = THEME;
  readonly scene = new THREE.Scene();
  readonly fade = uniform(1);
  readonly dock = { x: 696, y: 60, h: 566 };

  private readonly runner: Runner;
  private readonly body: THREE.CanvasTexture;
  private readonly lyric: Lyric;
  private readonly marks: Marks;
  private look = new THREE.Vector2();
  private readonly u = {
    runner: uniform(new THREE.Vector4()), time: uniform(0), run: uniform(0), night: uniform(0), dawn: uniform(0), progress: uniform(0), level: uniform(0),
    look: uniform(new THREE.Vector2()), moon: uniform(new THREE.Vector2()),
  };

  constructor(dpr: number, bands: THREE.Texture) {
    this.runner = new Runner(dpr);
    this.body = new THREE.CanvasTexture(this.runner.canvas as unknown as HTMLCanvasElement);
    this.body.flipY = false;
    this.body.colorSpace = THREE.NoColorSpace;
    this.body.generateMipmaps = false;
    this.body.minFilter = THREE.LinearFilter;
    this.body.premultiplyAlpha = true;
    const words = { x: HOLE.x + HOLE.w - 262, y: HOLE.y + 22, w: 250, h: 330 };
    this.lyric = new Lyric(words.w, words.h, dpr, { vertical: true, ja: MINCHO, zh: SONG, weight: 600, size: 31, zhSize: 14, tracking: 0.05 });
    this.marks = new Marks(dpr);
    const u = this.u, L = this.lyric;
    this.scene.add(quad(0, 0, W, H, paint(pictureFn({
      q: corner(), size: new THREE.Vector2(W, H), card: new THREE.Vector4(CARD.x, CARD.y, CARD.w, CARD.h), hole: new THREE.Vector4(HOLE.x, HOLE.y, HOLE.w, HOLE.h),
      runner: u.runner, time: u.time, run: u.run, night: u.night, progress: u.progress, level: u.level, look: u.look, moon: u.moon, dawn: u.dawn,
      ...map("bands", texture(bands)), ...map("body", texture(this.body)), ...map("cur", L.now), ...map("old", L.gone), ...map("marks", texture(this.marks.sheet.texture)),
      words: new THREE.Vector4(words.x, words.y, words.w, words.h), sung: L.u.sung, fresh: L.u.fresh, left: L.u.left,
    }).mul(this.fade))));
  }

  frame(v: View, dt: number) {
    const u = this.u, p = v.progress;
    this.look.x += ((v.pointer.x / W - 0.5) * 2 * v.hover - this.look.x) * Math.min(1, dt * 4);
    this.look.y += ((v.pointer.y / H - 0.5) * 2 * v.hover - this.look.y) * Math.min(1, dt * 4);
    (u.look.value as THREE.Vector2).copy(this.look);
    u.time.value = v.clock; u.run.value = v.life; u.progress.value = p; u.level.value = v.level;
    u.night.value = v.song ? smooth(0.02, 0.25, p) * (1 - smooth(0.86, 0.98, p)) : 0.35;
    u.dawn.value = v.song ? smooth(0.86, 0.97, p) : 0;
    // the moon crosses the sky once in a song
    (u.moon.value as THREE.Vector2).set(HOLE.x + 105 + 120 * p, HOLE.y + 128 - 34 * Math.sin(Math.PI * clamp(p)));
    if (this.runner.draw(v.life, performance.now() / 1000, dt, v.level)) this.body.needsUpdate = true;
    // she gains and loses a little ground, and now and then runs out over the edge of the card
    const drift = Math.sin(v.clock * 0.21) * 26 + Math.sin(v.clock * 0.083) * 22;
    const floor = HOLE.y + HOLE.h * 0.80 + 42;
    const k = RUNNER.scale;
    (u.runner.value as THREE.Vector4).set(238 + drift - RUNNER.x * k, floor - (RUNNER.y + 111) * k, RUNNER.w * k, RUNNER.h * k);
    this.lyric.frame(v, dt, 0.45, 0.8);
    this.marks.set(v);
  }

  get busy() { return this.lyric.busy || this.runner.moving; }

  hit(x: number, y: number): Zone | null {
    if (x < CARD.x || x > CARD.x + CARD.w || y < CARD.y || y > CARD.y + CARD.h) return null;
    if (Math.abs(y - RAIL.y) < 13 && x > RAIL.x0 - 8 && x < RAIL.x1 + 8) return { kind: "seek", at: clamp((x - RAIL.x0) / (RAIL.x1 - RAIL.x0)) };
    if (Math.abs(y - BUTTONS.y) < 15) for (const [kind, k] of [["previous", -1], ["play", 0], ["next", 1]] as const) if (Math.abs(x - BUTTONS.x - k * BUTTONS.gap) < 16) return { kind };
    return { kind: "drag" };
  }

  dispose() { this.body.dispose(); this.lyric.dispose(); this.marks.sheet.texture.dispose(); }
}

/** On the card: red (navy ink) the title, the buttons and the rail; green the sleepers; blue (coral) what has been sung, and the train. */
class Marks {
  readonly sheet: Sheet;
  private key = "";
  constructor(dpr: number) { this.sheet = new Sheet(W, MARKS.h, dpr); }

  set(v: View) {
    const x = RAIL.x0 + (RAIL.x1 - RAIL.x0) * clamp(v.progress);
    const key = [v.song?.id, v.line, v.title, v.artist, v.playing, Math.round(x * 2), Math.floor(v.t), v.hover > 0.5].join("|");
    if (key === this.key) return;
    this.key = key;
    this.sheet.clear();
    const g = this.sheet.canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
    const dpr = this.sheet.dpr, y = RAIL.y;
    g.setTransform(dpr, 0, 0, dpr, 0, -MARKS.y * dpr);
    // sleepers: one for each line, where it is sung
    if (v.song && v.duration) v.song.lines.forEach((l, i) => {
      if (l.time === undefined) return;
      const sx = RAIL.x0 + (RAIL.x1 - RAIL.x0) * Math.min(1, l.time / v.duration);
      g.fillStyle = i <= v.line ? "#00f" : "#0f0";
      g.fillRect(sx - 0.8, y - 4, 1.6, 8);
    });
    g.fillStyle = "#0f0"; g.fillRect(RAIL.x0, y - 0.6, RAIL.x1 - RAIL.x0, 1.2);
    g.fillStyle = "#00f"; g.fillRect(RAIL.x0, y - 0.8, x - RAIL.x0, 1.6);
    // the train, its head at this moment of the song
    for (let k = 0; k < 3; k++) {
      const w = 19, cx = x - k * (w + 1.5) - w;
      g.fillStyle = "#f00";
      g.beginPath(); g.roundRect(cx, y - 12, w, 9.5, k ? [1.5, 1.5, 1, 1] : [1.5, 5.5, 1.5, 1]); g.fill();
      g.fillStyle = "#000";
      for (let i = 0; i < 3; i++) g.fillRect(cx + 2.6 + i * 5, y - 10, 3.4, 3.4);
      g.fillStyle = "#f00";
      g.fillRect(cx + 3, y - 2.6, 3, 1.6); g.fillRect(cx + w - 6, y - 2.6, 3, 1.6);
    }
    g.fillStyle = "#f00";
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    let tx = CARD.x + 32;
    const line = (text: string, font: string, max: number) => {
      g.font = font;
      while (text.length > 2 && g.measureText(text).width > max) text = `${text.replace(/…$/, "").slice(0, -1)}…`;
      g.fillText(text, tx, BUTTONS.y + 6);
      tx += g.measureText(text).width + 10;
    };
    line(v.title, `600 17px ${MINCHO}`, 220);
    line(v.artist, `400 11px ${MINCHO}`, 110);
    g.textAlign = "right";
    if (v.hover > 0.5) this.buttons(g, v.playing);
    else if (v.duration) { g.font = `400 11.5px ${MINCHO}`; g.fillText(`${clock(v.t)}  ／  ${clock(v.duration)}`, RAIL.x1, BUTTONS.y + 5); }
    this.sheet.texture.needsUpdate = true;
  }

  private buttons(g: OffscreenCanvasRenderingContext2D, playing: boolean) {
    const { x, y, gap } = BUTTONS;
    for (const k of [-1, 1]) {
      const c = x + k * gap;
      g.beginPath();
      g.moveTo(c - 5 * k, y - 6); g.lineTo(c + 4 * k, y); g.lineTo(c - 5 * k, y + 6); g.closePath(); g.fill();
      g.fillRect(c + 5.5 * k - 1, y - 6, 2, 12);
    }
    g.beginPath();
    if (playing) { g.rect(x - 5, y - 7, 3.6, 14); g.rect(x + 1.6, y - 7, 3.6, 14); }
    else { g.moveTo(x - 5, y - 7.5); g.lineTo(x + 7, y); g.lineTo(x - 5, y + 7.5); }
    g.fill();
  }
}
