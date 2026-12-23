// 彗星 — a round window of watercolour paper. A comet of old ice hangs over still water; its tail runs
// out of the frame, over the desktop. The song's sound travels out over the water as rings; night falls
// and lifts again with the length of the song. Every star on the rim is a line of the lyrics.
import * as THREE from "three/webgpu";
import { attribute, cameraPosition, normalWorld, positionLocal, positionWorld, texture, uniform } from "three/tsl";
import { ConvexHull } from "three/addons/math/ConvexHull.js";
import { damp, rng, smooth } from "../host.ts";
import { corner, Lyric, map, NOISE, paint, quad, wgsl, type Stage, type Theme, type View, type Zone } from "../stage.ts";
import { Sheet } from "../sheet.ts";

const W = 780, H = 680;
/** the window: centre, radius, and the water line */
const C = { x: 372, y: 350, r: 272, sea: 372 };
const BUTTONS = { y: C.y + 222, gap: 46 };
const MINCHO = '"Hiragino Mincho ProN", "Songti SC", serif';
const SONG = '"Songti SC", "Hiragino Mincho ProN", serif';

const THEME: Theme = {
  paper: "#f3f7f5", ink: "#164650", soft: "#5d868c", faint: "#c9dcdb", accent: "#1f8a95", wash: "#d9e9e7",
  ja: MINCHO, zh: SONG,
};

/**
 * Old ice: the solid left when planes cut a stretched ball. Its corners come from the hull of the planes'
 * dual points; every face knows how far each point is from its edge, for the bright lines there.
 */
function iceGeometry(): THREE.BufferGeometry {
  const rand = rng(2024);
  const planes: { n: THREE.Vector3; h: number }[] = [];
  const cut = (x: number, y: number, z: number, h: number) => planes.push({ n: new THREE.Vector3(x, y, z).normalize(), h });
  // spread evenly, then shaken; long towards the head (-x), a splinter towards the tail
  for (let i = 0; i < 34; i++) {
    const y = 1 - (2 * (i + 0.5)) / 34, a = i * 2.39996 + (rand() - 0.5) * 0.7, r = Math.sqrt(1 - y * y);
    const n = new THREE.Vector3(r * Math.cos(a) + (rand() - 0.5) * 0.35, y + (rand() - 0.5) * 0.35, r * Math.sin(a)).normalize();
    const reach = 1 / Math.sqrt((n.x / 1.62) ** 2 + (n.y / 0.86) ** 2 + (n.z / 0.9) ** 2);
    planes.push({ n, h: (0.55 * reach + 0.45 * (1.62 * Math.abs(n.x) ** 1.4 + 0.86 * Math.abs(n.y) + 0.9 * Math.abs(n.z)) * 0.82) * (0.9 + rand() * 0.16) });
  }
  cut(0.75, 0.62, 0.3, 0.98); cut(0.7, -0.7, 0.25, 0.92); cut(-0.8, 0.5, 0.35, 1.12); cut(-0.55, -0.8, 0.3, 0.86);
  const hull = new ConvexHull().setFromPoints(planes.map((p) => p.n.clone().divideScalar(p.h)));
  const corners = new Map<THREE.Vector3, THREE.Vector3[]>();
  for (const f of hull.faces) {
    // the dual of a face is a corner of the solid
    const c = f.normal.clone().divideScalar(f.constant);
    let e = f.edge;
    do { const k = e.head().point; corners.set(k, [...(corners.get(k) ?? []), c]); e = e.next; } while (e !== f.edge);
  }
  const position: number[] = [], normal: number[] = [], face: number[] = [];
  let index = 0;
  for (const [dual, pts] of corners) {
    const n = dual.clone().normalize();
    const mid = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length);
    const ax = pts[0].clone().sub(mid).normalize(), ay = n.clone().cross(ax);
    const ring = [...pts].sort((p, q) => Math.atan2(p.clone().sub(mid).dot(ay), p.clone().sub(mid).dot(ax)) - Math.atan2(q.clone().sub(mid).dot(ay), q.clone().sub(mid).dot(ax)));
    const tone = rand();
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const edge = q.clone().sub(p);
      const far = edge.lengthSq() < 1e-8 ? 0 : mid.clone().sub(p).cross(edge.clone().normalize()).length();
      if (!far) return;
      for (const [v, d] of [[mid, far], [p, 0], [q, 0]] as const) { position.push(v.x, v.y, v.z); normal.push(n.x, n.y, n.z); face.push(d, tone, index); }
    });
    index++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute("face", new THREE.Float32BufferAttribute(face, 3));
  return g;
}

const iceFn = wgsl(/* wgsl */ `
fn ice(n0: vec3f, view: vec3f, p: vec3f, face: vec3f, glow: f32, night: f32) -> vec4f {
  let bump = vec3f(fbm3(p.yz * 2.6 + face.z), fbm3(p.zx * 2.6), fbm3(p.xy * 2.6)) - 0.5;
  let n = normalize(n0 + bump * 0.16);
  let facing = clamp(dot(n, view), 0.0, 1.0);
  // light goes in, breaks on the far faces, and comes back in shards of tone
  let bent = refract(-view, n, 0.72);
  let far = p + bent * 1.35;
  var d1 = 9.0; var d2 = 9.0; var tone = 0.0;
  let g = far * 1.45 + face.y * 0.6;
  let gi = floor(g);
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) { for (var z = -1; z <= 1; z++) {
    let c = gi + vec3f(f32(x), f32(y), f32(z));
    let h = vec3f(hash21(c.xy + c.z * 17.0), hash21(c.yz + c.x * 31.0), hash21(c.zx + c.y * 13.0));
    let d = length(c + h - g);
    if (d < d1) { d2 = d1; d1 = d; tone = h.x; } else if (d < d2) { d2 = d; }
  } } }
  let shard = tone * 0.75 + 0.25 * face.y;
  let seam = 1.0 - smoothstep(0.0, 0.07, d2 - d1);
  let top = 0.5 + 0.5 * dot(n, normalize(vec3f(-0.42, 0.86, 0.30)));
  let cloud = fbm(far.xy * 1.6 + vec2f(far.z, 4.0));
  // pigment: most in the faces turned down and in the thick of it, none where light comes straight through
  var k = 0.05 + 0.80 * pow(1.0 - top, 1.25) + 0.50 * (shard - 0.42) * (0.35 + facing) + 0.36 * (cloud - 0.45);
  let line = 1.0 - smoothstep(0.006, 0.028, face.x);
  k = clamp(k, 0.0, 1.0);
  let pale = vec3f(0.945, 0.985, 0.978);
  let mid = vec3f(0.47, 0.765, 0.785);
  let deep = vec3f(0.05, 0.285, 0.34);
  let t = k * 2.0;
  var c = select(mix(mid, deep, smoothstep(0.0, 1.0, t - 1.0)), mix(pale, mid, smoothstep(0.0, 1.0, t)), t < 1.0);
  c = mix(c, pale, seam * 0.28);
  // wet edges: light where the facets above meet, dark pigment along the lower ones
  c = mix(c, mix(vec3f(0.10, 0.36, 0.41), vec3f(1.0), smoothstep(0.35, 0.6, top)), line * 0.62);
  let hl = pow(clamp(dot(reflect(-view, n), normalize(vec3f(-0.30, 0.82, 0.48))), 0.0, 1.0), 40.0);
  c = mix(c, vec3f(1.0), hl * 0.75);
  c = mix(c, c * vec3f(0.55, 0.78, 0.84), night * 0.5);
  // the voice lights it from within
  let core = exp(-dot(far, far) * 0.55);
  c += vec3f(0.50, 0.86, 0.82) * glow * (0.55 * core * (0.3 + 0.7 * tone) + 0.22 * seam);
  c += vec3f(0.55, 0.9, 0.88) * night * (0.30 * line * top + 0.12 * pow(1.0 - facing, 2.0));
  return vec4f(clamp(c, vec3f(0.0), vec3f(1.0)), 1.0);
}`, NOISE);

const pictureFn = wgsl(/* wgsl */ `
fn picture(q: vec2f, size: vec2f, disc: vec3f, sea: f32, head: vec2f, iceRect: vec4f, time: f32, life: f32, night: f32, dawn: f32, progress: f32, level: f32, hover: f32, busy: f32,
  ice: texture_2d<f32>, iceS: sampler, hist: texture_2d<f32>, histS: sampler,
  cur: texture_2d<f32>, curS: sampler, old: texture_2d<f32>, oldS: sampler, marks: texture_2d<f32>, marksS: sampler,
  words: vec4f, sung: f32, fresh: f32, left: f32) -> vec4f {
  let p = q * size;
  let c = disc.xy;
  let v = p - c;
  let d = length(v);
  let dir = v / max(d, 1.0);
  let ang = atan2(v.x, -v.y); // from the top, clockwise
  // paper: a brush went round once, so the edge wavers and pigment has gathered along it
  let R = disc.z + (vnoise(dir * 2.3 + 5.0) - 0.5) * 9.0 + (vnoise(dir * 9.0) - 0.5) * 2.6 + (vnoise(dir * 34.0) - 0.5) * 0.9;
  let inside = 1.0 - smoothstep(-1.0, 1.0, d - R);
  let grain = fbm3(p * 0.42) * 0.65 + hash21(floor(p * 1.5)) * 0.35;
  let wash = fbm(p * 0.0085 + vec2f(1.0, time * 0.012));
  let wash2 = fbm(p * 0.021 + 9.0);

  // ---- the sky
  let up = clamp((sea - p.y) / (sea - (c.y - disc.z)), 0.0, 1.0);
  var sky = mix(vec3f(0.972, 0.982, 0.976), vec3f(0.86, 0.935, 0.932), smoothstep(0.42, 0.78, wash) * 0.55 * (0.35 + 0.65 * up));
  sky = mix(sky, vec3f(0.99, 0.945, 0.90), dawn * (1.0 - up) * (0.45 + 0.4 * wash));
  let nightTop = vec3f(0.045, 0.185, 0.225);
  let nightLow = vec3f(0.17, 0.44, 0.475);
  var dark = mix(nightLow, nightTop, pow(up, 0.72));
  dark *= 0.80 + 0.42 * wash + 0.12 * (wash2 - 0.5);
  // stars: paper left bare
  let cell = floor(p / 23.0);
  let h = hash22(cell);
  let sp = (cell + 0.2 + 0.6 * h) * 23.0;
  let tw = 0.6 + 0.4 * sin(time * (0.6 + h.x * 1.7) + h.y * 40.0);
  let sr = 0.5 + 1.15 * h.y * h.y;
  let star = (1.0 - smoothstep(sr * 0.4, sr + 0.7, length(p - sp))) * step(0.42, h.x) * tw;
  dark += vec3f(0.85, 0.95, 0.92) * star * smoothstep(0.02, 0.35, up);
  sky = mix(sky, dark, night);

  // ---- the water, and the rings the sound makes on it
  let seaY = sea + (vnoise(vec2f(p.x * 0.013, 3.0)) - 0.5) * 2.4;
  let depth = p.y - seaY;
  let wet = smoothstep(-0.6, 0.9, depth);
  let near = clamp(depth / 200.0, 0.0, 1.0);
  let center = vec2f(head.x + 14.0, sea + 40.0);
  let flat_ = vec2f(p.x - center.x, (p.y - center.y) * (3.1 - 1.2 * near));
  let ring = length(flat_);
  let ago = ring / 330.0;
  let e = 0.012;
  let h0 = textureSampleLevel(hist, histS, vec2f(clamp(ago - e, 0.0, 1.0), 0.5), 0.0).x;
  let h1 = textureSampleLevel(hist, histS, vec2f(clamp(ago + e, 0.0, 1.0), 0.5), 0.0).x;
  let fade = exp(-ago * 2.1) * smoothstep(0.0, 22.0, depth);
  let slope = (h0 - h1) * fade * 2.6;
  let swell = (vnoise(vec2f(p.x * 0.018, p.y * 0.085 - time * 0.35)) - 0.5) + 0.6 * (vnoise(vec2f(p.x * 0.05 + 7.0, p.y * 0.21 + time * 0.5)) - 0.5);
  let bend = slope * 26.0 + swell * (1.5 + 9.0 * near);
  var sea0 = mix(vec3f(0.62, 0.845, 0.86), vec3f(0.875, 0.952, 0.945), pow(near, 0.62));
  sea0 = mix(sea0, vec3f(0.97, 0.985, 0.98), smoothstep(0.5, 0.95, near) * 0.6);
  sea0 -= vec3f(0.115, 0.05, 0.045) * (wash - 0.42) * 1.5;
  sea0 = mix(sea0, sea0 * vec3f(1.05, 0.965, 0.93), dawn * 0.6);
  var seaN = mix(vec3f(0.085, 0.31, 0.35), vec3f(0.04, 0.17, 0.205), pow(near, 0.8)) * (0.84 + 0.4 * wash);
  var water = mix(sea0, seaN, night);
  // the ice in the water: long, soft, broken by the rings
  var refl = vec4f(0.0);
  for (var i = 0; i < 6; i++) {
    let o = (f32(i) - 2.5) * (0.6 + depth * 0.028);
    let r = vec2f(p.x + bend * (0.8 + f32(i) * 0.12), sea - (depth + o) * 1.18);
    let t = (r - iceRect.xy) / iceRect.zw;
    refl += textureSampleLevel(ice, iceS, clamp(t, vec2f(0.0), vec2f(1.0)), 0.0) / 6.0;
  }
  let reflA = refl.a * exp(-max(depth, 0.0) / 118.0) * (0.72 - 0.28 * wash2);
  water = mix(water, refl.rgb / max(refl.a, 0.001) * mix(vec3f(0.93, 1.0, 1.0), vec3f(0.72, 0.92, 0.95), night), clamp(reflA, 0.0, 0.85));
  let crest = max(slope, 0.0) * (0.75 + 0.5 * wash2);
  let trough = max(-slope, 0.0);
  water += vec3f(0.55, 0.62, 0.60) * crest * mix(0.65, 0.85, night);
  water -= vec3f(0.30, 0.17, 0.15) * trough * mix(0.9, 0.35, night);
  water -= vec3f(0.10, 0.045, 0.04) * exp(-abs(depth - 0.8) * 0.9) * (1.0 - night);
  var col = mix(sky, water, wet);

  // ---- the tail: combed light, drawn over the paper and past its edge
  let axis = normalize(vec2f(0.835, -0.55));
  let rel = p - head;
  let along = dot(rel, axis) + 0.0009 * dot(rel, rel) * 0.0;
  let bow = along * along * 0.00042;
  let across = dot(rel, vec2f(-axis.y, axis.x)) - bow * 0.55;
  let width = 30.0 + max(along, 0.0) * 0.23;
  let s = across / width;
  let run = along * 0.0075 - time * 0.34;
  let hair = fbm3(vec2f(run, s * 7.0 + 3.0)) * 0.62 + fbm3(vec2f(run * 2.3, s * 21.0)) * 0.38;
  var tail = exp(-s * s * 2.3) * smoothstep(0.30, 0.78, hair) * smoothstep(-26.0, 40.0, along);
  tail *= exp(-max(along, 0.0) / 330.0) * (0.85 + 0.65 * level);
  // it thins out before the window ends
  let border = min(min(p.x, size.x - p.x), min(p.y, size.y - p.y));
  tail *= smoothstep(0.0, 70.0, border);
  // flakes of ice carried along
  var flakes = 0.0;
  for (var k = 0; k < 3; k++) {
    let fk = f32(k);
    let g = vec2f(along - time * (46.0 + 30.0 * fk), across * (1.0 + 0.25 * fk) + 90.0 * fk) / (34.0 + 13.0 * fk);
    let gi = floor(g);
    let gh = hash22(gi + fk * 17.0);
    let o = (g - gi - 0.15 - 0.7 * gh) * (34.0 + 13.0 * fk);
    let size_ = 0.6 + 2.1 * gh.x * gh.x;
    let turn = time * (1.0 + gh.y * 2.0) + gh.x * 20.0;
    let oo = vec2f(o.x * cos(turn) - o.y * sin(turn), o.x * sin(turn) + o.y * cos(turn));
    let shape = abs(oo.x) + abs(oo.y) * (1.3 + gh.y);
    flakes += (1.0 - smoothstep(size_, size_ + 1.0, shape)) * step(0.62, gh.y) * exp(-s * s * 0.9);
  }
  flakes *= smoothstep(12.0, 90.0, along) * exp(-max(along, 0.0) / 420.0) * smoothstep(0.0, 60.0, border);
  let over = 1.0 - wet;
  // by day the tail is a wash of teal on white paper; at night, and over the desktop, it is light
  let tailDay = vec3f(0.33, 0.66, 0.70);
  let tailLit = vec3f(0.83, 0.97, 0.955);
  let tailInk = mix(tailDay, tailLit, night);
  col = mix(col, tailInk, clamp(tail * over * mix(0.72, 0.8, night), 0.0, 1.0));
  col = mix(col, mix(vec3f(0.16, 0.47, 0.52), vec3f(1.0), night), clamp(flakes * over, 0.0, 1.0) * 0.9);

  // ---- the comet
  let it = (p - iceRect.xy) / iceRect.zw;
  if (all(it > vec2f(0.0)) && all(it < vec2f(1.0))) {
    let halo = exp(-dot(rel, rel) / 9500.0);
    col += tailLit * halo * night * (0.10 + 0.32 * level) * over;
    // a wet edge: the picture is sampled a little off its place
    let wob = (vec2f(vnoise(p * 0.16), vnoise(p * 0.16 + 31.0)) - 0.5) * 2.6 / iceRect.zw;
    let t = textureSampleLevel(ice, iceS, it + wob, 0.0);
    let t2 = textureSampleLevel(ice, iceS, it, 0.0);
    let body = max(t.a * 0.9, t2.a);
    var bc = mix(t.rgb, t2.rgb, 0.6) / max(mix(t.a, t2.a, 0.6), 0.001);
    let edge = body * (1.0 - smoothstep(0.55, 1.0, textureSampleLevel(ice, iceS, it + wob * 3.0, 0.0).a));
    bc *= 1.0 - 0.18 * edge * (1.0 - night);
    bc = mix(bc, bc * (0.88 + 0.24 * grain), 0.6);
    col = mix(col, bc, body);
  }

  // ---- pigment on paper
  let rim = exp(-(R - d) / 5.0) * 0.55 + exp(-(R - d) / 26.0) * 0.26;
  col = mix(col, col * mix(vec3f(0.60, 0.82, 0.84), vec3f(0.35, 0.55, 0.6), night), clamp(rim, 0.0, 1.0) * (0.55 + 0.6 * wash2));
  col *= 0.965 + 0.07 * grain;

  // ---- the words, in the water under the comet
  let ink = mix(vec3f(0.055, 0.265, 0.315), vec3f(0.955, 0.99, 0.975), smoothstep(0.35, 0.65, night));
  let wq = (p - words.xy) / words.zw;
  if (all(wq > vec2f(0.0)) && all(wq < vec2f(1.0))) {
    let flow = vec2f(fbm3(p * 0.055 + 2.0) - 0.5, fbm3(p * 0.055 + 21.0) - 0.5);
    let m0 = textureSampleLevel(cur, curS, wq, 0.0);
    let when = (m0.g * 255.0 - 4.0) / 251.0;
    let done = clamp((sung - when) * 9.0, 0.0, 1.0);
    // ink soaks in where the voice has just been, then sharpens
    let soak = (1.0 - done) * 0.0 + sin(done * 3.14159) * 5.0 + (1.0 - fresh) * (1.0 - fresh) * 14.0;
    let m = textureSampleLevel(cur, curS, wq + flow * soak / words.zw, 0.0);
    let halo = textureSampleLevel(cur, curS, wq + flow * (soak + 9.0) / words.zw, 0.0).r;
    let arrive = smoothstep(0.0, 1.0, fresh);
    let base = mix(col, ink, 0.42);
    col = mix(col, mix(base, ink, done), m.r * arrive);
    col = mix(col, mix(vec3f(0.12, 0.55, 0.60), vec3f(0.62, 0.95, 0.92), night), halo * sin(done * 3.14159) * 0.55 * arrive);
    col = mix(col, ink, m.b * arrive * 0.74);
    // the last line dissolves in the water
    if (left < 1.0) {
      let off = flow * (6.0 + 64.0 * left * left) + vec2f(10.0, -16.0) * left * left;
      let o0 = textureSampleLevel(old, oldS, wq + off / words.zw, 0.0);
      let gone = (1.0 - left) * (1.0 - left);
      col = mix(col, ink, max(o0.r, o0.b * 0.7) * gone * 0.85);
    }
  }

  // ---- the rim: a star for each line, and the comet that travels the song
  let mk = textureSampleLevel(marks, marksS, q, 0.0);
  col = mix(col, ink, mk.r * mix(0.8, 0.95, hover));
  var a = inside;
  var o = col * inside;
  // its shadow on the desktop
  let sh = length(v - vec2f(0.0, 9.0)) - R;
  let shade = exp(-max(sh, 0.0) / 13.0) * 0.30 * (1.0 - inside);
  a = max(a, shade);
  // past the paper the tail is light on the desktop
  let out = (1.0 - inside);
  let tl = clamp(tail * 0.62 + flakes * 0.95, 0.0, 1.0) * over * out;
  o = o * (1.0 - tl * out) + tailLit * tl;
  a = a + tl * (1.0 - a);
  // stars
  let bright = vec3f(0.93, 0.995, 0.985);
  let dim = vec3f(0.50, 0.74, 0.76);
  let st = max(mk.g * 0.85, 0.0);
  o = mix(o, dim, st); a = max(a, st);
  let ln = mk.b;
  o = mix(o, bright, ln); a = max(a, ln);
  // the traveller on the rim
  let turnTo = progress * 6.2831853;
  let ra = disc.z + 17.0;
  let hp = c + vec2f(sin(turnTo), -cos(turnTo)) * ra;
  var behind = turnTo - select(ang, ang + 6.2831853, ang < 0.0);
  if (behind < 0.0) { behind = 99.0; }
  let trail = exp(-pow((d - ra) / (0.7 + 1.7 * exp(-behind * 7.0)), 2.0)) * exp(-behind * 2.6) * step(0.001, progress);
  let dotd = length(p - hp);
  let glow = exp(-dotd * dotd / 90.0) * 0.55 + (1.0 - smoothstep(3.0, 4.2, dotd));
  let tr = clamp(trail * 0.9 + glow, 0.0, 1.0);
  o = mix(o, bright, tr); a = max(a, tr);
  return vec4f(o, clamp(a, 0.0, 1.0));
}`, NOISE);

export class CometStage implements Stage {
  readonly id = "comet";
  readonly name = "彗星";
  readonly theme = THEME;
  readonly scene = new THREE.Scene();
  readonly fade = uniform(1);
  readonly dock = { x: 716, y: 92, h: 520 };

  private readonly space = new THREE.Scene();
  private readonly eye = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
  private readonly target: THREE.RenderTarget;
  private readonly ice: THREE.Mesh;
  private readonly lyric: Lyric;
  private readonly marks: Marks;
  private readonly u = {
    head: uniform(new THREE.Vector2(C.x - 26, 252)), rect: uniform(new THREE.Vector4()), time: uniform(0), life: uniform(0), night: uniform(0), dawn: uniform(0),
    progress: uniform(0), level: uniform(0), hover: uniform(0), glow: uniform(0), busy: uniform(0),
  };
  private readonly hist: any;
  private night = -1;

  constructor(dpr: number, history: THREE.Texture) {
    const u = this.u;
    this.target = new THREE.RenderTarget(Math.round(360 * dpr), Math.round(300 * dpr), { samples: 4 });
    const m = new THREE.NodeMaterial();
    m.fragmentNode = iceFn({ n0: normalWorld, view: (cameraPosition as any).sub(positionWorld).normalize(), p: positionLocal, face: attribute("face", "vec3"), glow: u.glow, night: u.night });
    this.ice = new THREE.Mesh(iceGeometry(), m);
    this.space.add(this.ice);
    this.eye.aspect = 360 / 300;
    this.eye.position.set(0, 0, 9.2);
    this.eye.updateProjectionMatrix();

    const words = { x: C.x - 215, y: C.sea + 40, w: 430, h: 150 };
    this.lyric = new Lyric(words.w, words.h, dpr, { ja: MINCHO, zh: SONG, weight: 600, size: 29, tracking: 0.05 });
    this.marks = new Marks(dpr);
    this.hist = texture(history);
    const L = this.lyric;
    this.scene.add(quad(0, 0, W, H, paint(pictureFn({
      q: corner(), size: new THREE.Vector2(W, H), disc: new THREE.Vector3(C.x, C.y, C.r), sea: uniform(C.sea), head: u.head, iceRect: u.rect,
      time: u.time, life: u.life, night: u.night, dawn: u.dawn, progress: u.progress, level: u.level, hover: u.hover, busy: u.busy,
      ...map("ice", texture(this.target.texture)), ...map("hist", this.hist), ...map("cur", L.now), ...map("old", L.gone), ...map("marks", texture(this.marks.sheet.texture)),
      words: new THREE.Vector4(words.x, words.y, words.w, words.h), sung: L.u.sung, fresh: L.u.fresh, left: L.u.left,
    }).mul(this.fade))));
  }

  frame(v: View, dt: number, renderer: THREE.WebGPURenderer) {
    const u = this.u, t = v.clock;
    const p = v.progress;
    const night = v.song ? smooth(0.06, 0.3, p) * (1 - smooth(0.82, 0.97, p)) : 0;
    this.night = this.night < 0 ? night : damp(this.night, night, 1.6, dt);
    u.night.value = this.night;
    u.dawn.value = v.song ? smooth(0.84, 0.95, p) : 0;
    u.time.value = t; u.life.value = v.life; u.progress.value = p; u.level.value = v.level; u.hover.value = v.hover;
    u.glow.value = 0.12 + 0.75 * v.level;
    // it drifts, turning once in a couple of minutes, and leans a little towards the pointer
    const px = (v.pointer.x - C.x) / W * v.hover, py = (v.pointer.y - C.y) / H * v.hover;
    const x = C.x - 30 + Math.sin(t * 0.23) * 5, y = 262 + Math.sin(t * 0.37) * 5;
    (u.head.value as THREE.Vector2).set(x + 8, y);
    (u.rect.value as THREE.Vector4).set(x - 180, y - 150, 360, 300);
    this.ice.rotation.set(0.16 + Math.sin(t * 0.19) * 0.06 + py * 0.25, 0.32 + Math.sin(t * 0.05) * 0.5 + px * 0.5, 0.2 + Math.sin(t * 0.13) * 0.035);
    this.lyric.frame(v, dt, 0.55, 0.9);
    this.marks.set(v);
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.render(this.space, this.eye);
    renderer.setRenderTarget(null);
  }

  get busy() { return this.lyric.busy; }

  hit(x: number, y: number): Zone | null {
    const dx = x - C.x, dy = y - C.y, d = Math.hypot(dx, dy);
    if (d > C.r + 5 && d < C.r + 30) {
      const at = Math.atan2(dx, -dy) / (Math.PI * 2);
      const a = at < 0 ? at + 1 : at;
      const near = this.marks.near(a);
      return near >= 0 ? { kind: "line", index: near } : { kind: "seek", at: a };
    }
    if (d > C.r + 5) return null;
    if (Math.abs(y - BUTTONS.y) < 20) for (const [kind, k] of [["previous", -1], ["play", 0], ["next", 1]] as const) if (Math.abs(x - C.x - k * BUTTONS.gap) < 20) return { kind };
    return { kind: "drag" };
  }

  dispose() { this.target.dispose(); this.lyric.dispose(); this.marks.sheet.texture.dispose(); }
}

/** The thin things: red the title or the buttons, green stars to come, blue stars sung. */
class Marks {
  readonly sheet: Sheet;
  private key = "";
  private angles: number[] = [];

  constructor(dpr: number) { this.sheet = new Sheet(W, H, dpr); }

  near(a: number): number {
    let best = -1, d = 0.006;
    this.angles.forEach((x, i) => { const k = Math.abs(x - a); if (k < d) { d = k; best = i; } });
    return best;
  }

  set(v: View) {
    const buttons = v.hover > 0.5;
    const key = [v.song?.id, v.line, v.title, v.artist, buttons, v.playing, Math.round(v.duration)].join("|");
    if (key === this.key) return;
    this.key = key;
    this.sheet.clear();
    const g = this.sheet.canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
    const dpr = this.sheet.dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = "lighter";
    this.angles = v.song && v.duration ? v.song.lines.map((l) => (l.time ?? -1) / v.duration).filter((a) => a >= 0 && a <= 1) : [];
    this.angles.forEach((a, i) => {
      const t = a * Math.PI * 2, r = C.r + 17;
      const past = i <= v.line, here = i === v.line;
      star(g, C.x + Math.sin(t) * r, C.y - Math.cos(t) * r, here ? 7 : past ? 3.6 : 2.5, past ? "#00f" : "#0f0");
    });
    g.fillStyle = g.strokeStyle = "#f00";
    if (buttons) this.buttons(g, v.playing);
    else {
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      const fit = (text: string, size: number, max: number, weight: number, family: string) => {
        const wide = [...text].join(" ");
        for (; size > 7; size -= 0.5) { g.font = `${weight} ${size}px ${family}`; if (g.measureText(wide).width < max) break; }
        g.fillText(wide, C.x, 0);
      };
      g.save(); g.translate(0, C.y + 219); fit(v.title, 13.5, 190, 600, MINCHO); g.restore();
      g.save(); g.translate(0, C.y + 236); fit(v.artist, 8.5, 150, 400, MINCHO); g.restore();
    }
    this.sheet.texture.needsUpdate = true;
  }

  private buttons(g: OffscreenCanvasRenderingContext2D, playing: boolean) {
    const y = BUTTONS.y;
    g.lineWidth = 1.5; g.lineJoin = "round"; g.lineCap = "round";
    for (const k of [-1, 1]) {
      const x = C.x + k * BUTTONS.gap;
      g.beginPath();
      g.moveTo(x - 5 * k, y - 6.5); g.lineTo(x + 4.5 * k, y); g.lineTo(x - 5 * k, y + 6.5); g.closePath();
      g.moveTo(x + 6.5 * k, y - 6.5); g.lineTo(x + 6.5 * k, y + 6.5);
      g.stroke();
    }
    g.beginPath();
    g.arc(C.x, y, 16, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    if (playing) { g.moveTo(C.x - 3.5, y - 5.5); g.lineTo(C.x - 3.5, y + 5.5); g.moveTo(C.x + 3.5, y - 5.5); g.lineTo(C.x + 3.5, y + 5.5); g.lineWidth = 2.2; g.stroke(); }
    else { g.moveTo(C.x - 3.8, y - 6.2); g.lineTo(C.x + 6.2, y); g.lineTo(C.x - 3.8, y + 6.2); g.closePath(); g.fill(); }
  }
}

function star(g: OffscreenCanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const k = 0.16;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(x, y - r);
  for (let i = 0; i < 4; i++) {
    const a = (i + 1) * Math.PI / 2, m = a - Math.PI / 4;
    g.quadraticCurveTo(x + Math.sin(m) * r * k, y - Math.cos(m) * r * k, x + Math.sin(a) * r, y - Math.cos(a) * r);
  }
  g.fill();
}
