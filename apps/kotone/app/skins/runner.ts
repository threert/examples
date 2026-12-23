// The runner of 夜行: a jointed paper figure, as in a shadow theatre. Every frame lays out her pieces for
// the moment of the stride; the hair is a rope in the wind. When the song pauses she slows down, stands
// and looks up.
import { clamp, damp, mix } from "../host.ts";

export const RUNNER = { w: 400, h: 340, x: 240, y: 196, scale: 1.2 }; // the canvas, and where her hips are in it

const C = {
  hair: "#2b7785", hairDeep: "#24506b", hairLight: "#4fa7ad", skin: "#7cc3c1", skinDeep: "#57a5aa",
  dress: "#26405e", dressLight: "#33567a", back: "#1f3650", shoe: "#fa5b73", scarf: "#fa5b73", line: "rgba(255,236,224,0.85)",
};

/** the shade a piece throws: width in px, darkness */
const SHADE = [[7.5, 0.07], [4.6, 0.11], [2, 0.16]] as const;

type P = { x: number; y: number };
const at = (p: P, angle: number, len: number): P => ({ x: p.x + Math.sin(angle) * len, y: p.y + Math.cos(angle) * len });

/** a rope of points trailing in the wind */
class Rope {
  private pts: (P & { px: number; py: number })[];
  constructor(n: number, readonly link: number) { this.pts = Array.from({ length: n }, (_, i) => ({ x: -i * link, y: i * 3, px: -i * link, py: i * 3 })); }
  step(anchor: P, wind: number, t: number, dt: number, seed: number, heavy: number) {
    const n = Math.max(1, Math.min(4, Math.round(dt * 120)));
    const h = Math.min(dt, 0.034) / n;
    for (let k = 0; k < n; k++) {
      this.pts.forEach((p, i) => {
        if (!i) { p.x = p.px = anchor.x; p.y = p.py = anchor.y; return; }
        const f = i / this.pts.length;
        const gust = Math.sin(t * 5.1 + i * 0.7 + seed) * 0.6 + Math.sin(t * 8.3 - i * 1.1 + seed * 2) * 0.4;
        const ax = -wind * (1500 + 420 * gust), ay = heavy * (1 - 0.55 * wind) + wind * gust * 900 * f;
        const vx = (p.x - p.px) * 0.965, vy = (p.y - p.py) * 0.965;
        p.px = p.x; p.py = p.y;
        p.x += vx + ax * h * h; p.y += vy + ay * h * h;
      });
      for (let it = 0; it < 6; it++) for (let i = 1; i < this.pts.length; i++) {
        const a = this.pts[i - 1], b = this.pts[i];
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, e = (d - this.link) / d;
        if (i === 1) { b.x -= dx * e; b.y -= dy * e; } else { a.x += dx * e * 0.5; a.y += dy * e * 0.5; b.x -= dx * e * 0.5; b.y -= dy * e * 0.5; }
      }
    }
  }
  get points(): P[] { return this.pts; }
}

export class Runner {
  readonly canvas: OffscreenCanvas;
  private readonly g: OffscreenCanvasRenderingContext2D;
  private phase = 0.6;
  private readonly hair = [new Rope(9, 15), new Rope(8, 14), new Rope(9, 13)];
  private readonly scarf = new Rope(7, 11);
  private pace = 0;
  private since = 0;

  constructor(readonly dpr: number) {
    this.canvas = new OffscreenCanvas(Math.round(RUNNER.w * dpr * RUNNER.scale), Math.round(RUNNER.h * dpr * RUNNER.scale));
    this.g = this.canvas.getContext("2d")!;
  }

  /** still slowing down, or her hair still falling */
  get moving() { return this.pace > 0.004; }

  /** `life`: 1 running, 0 standing. She is drawn thirty times a second, "on twos" as animators say; true
   *  when there is a new drawing. */
  draw(life: number, t: number, frame: number, level: number): boolean {
    this.since += frame;
    if (this.since < 1 / 30 - 0.004) return false;
    const dt = Math.min(0.06, this.since);
    this.since = 0;
    const { g } = this, dpr = this.dpr * RUNNER.scale;
    this.pace = damp(this.pace, life, 3, dt);
    const run = clamp(this.pace);
    this.phase += dt * (8.6 + level * 1.2) * run;
    const ph = this.phase;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = g.lineJoin = "round";

    const breath = Math.sin(t * 1.7) * 0.8;
    const hop = Math.abs(Math.sin(ph + 0.35)) * 11 * run;
    const hip: P = { x: RUNNER.x, y: RUNNER.y - hop + (1 - run) * 1 };
    const lean = mix(0.03, 0.27, run) + Math.sin(ph * 2) * 0.03 * run;
    const neck = at(hip, Math.PI - lean, 66 + breath * 0.3);
    const head = at(neck, Math.PI - mix(-0.02, 0.2, run), 22);
    const tilt = mix(-0.32, -0.02, run) + Math.sin(ph * 2 + 1) * 0.03 * run; // standing, she looks up

    const leg = (o: number) => {
      const c = Math.cos(ph + o), swing = Math.max(0, -Math.sin(ph + o));
      const thigh = mix(o ? -0.05 : 0.06, 0.24 + 0.86 * c, run);
      const knee = mix(0.02, 0.16 + 1.72 * swing ** 1.25 + 0.16 * Math.max(0, c), run);
      const k = at(hip, thigh, 51), a = at(k, thigh - knee, 53);
      return { k, a, foot: mix(1.48, thigh - knee + 1.42 + 0.5 * Math.max(0, -c), run) };
    };
    const arm = (o: number) => {
      const c = Math.cos(ph + o);
      const upper = mix(o ? -0.1 : 0.08, -0.12 + 0.98 * c, run) - lean * 0.5;
      const bend = mix(0.12, 1.5 + 0.32 * c, run);
      const s = at(neck, -lean, 11);
      const e = at(s, upper, 33);
      return { s, e, w: at(e, upper + bend, 31) };
    };

    const back = leg(Math.PI), front = leg(0);
    const armB = arm(0), armF = arm(Math.PI);

    const wind = 0.05 + run;
    const crown = at(head, Math.PI + tilt + 0.75, 15);
    this.hair[0].step({ x: crown.x - 3, y: crown.y + 3 }, wind, t, dt, 0, 900);
    this.hair[1].step({ x: crown.x - 2, y: crown.y + 13 }, wind, t, dt, 2.1, 1000);
    this.hair[2].step({ x: crown.x + 2, y: crown.y + 19 }, wind * 0.92, t, dt, 4.4, 1100);
    this.scarf.step({ x: neck.x - 6, y: neck.y + 2 }, wind * 1.05, t, dt, 1.2, 800);

    // ---- behind her: the far arm and leg
    this.limb([armB.s, armB.e, armB.w], [6.4, 5, 3.4], C.back);
    this.leg(hip, back, C.back, C.skinDeep);
    // hair that falls behind the body
    this.lock(this.hair[2].points, 13, C.hairDeep);
    this.lock(this.hair[1].points, 16, C.hair);
    // ---- the near leg and the dress
    this.leg(hip, front, C.dress, C.skin);
    this.dress(hip, neck, lean, front.k, back.k, ph, run);
    this.lock(this.scarf.points, 7.5, C.scarf);
    // neck, head, face
    this.limb([neck, at(neck, Math.PI - lean * 0.6, 12)], [5.2, 4.8], C.skinDeep);
    this.head(head, tilt);
    this.lock(this.hair[0].points, 17, C.hair, C.hairLight);
    g.beginPath();
    g.ellipse(neck.x + 1, neck.y - 1, 11.5, 6.2, -lean * 0.8, 0, Math.PI * 2);
    this.cut(C.scarf);
    // ---- the near arm in front of it all
    const cuff = { x: mix(armF.s.x, armF.e.x, 0.72), y: mix(armF.s.y, armF.e.y, 0.72) };
    this.limb([cuff, armF.e, { x: mix(armF.e.x, armF.w.x, 0.4), y: mix(armF.e.y, armF.w.y, 0.4) }, armF.w], [4.6, 4.6, 4.1, 3.1], C.skin);
    this.limb([armF.s, cuff], [7.8, 6.2], C.dressLight);
    g.fillStyle = C.skin;
    g.beginPath(); g.ellipse(armF.w.x + 1.5, armF.w.y, 5.2, 4.2, 0.4, 0, Math.PI * 2); g.fill();
    return true;
  }

  /** Lay the piece just outlined: its shade on what is beneath, then the paper. The shade is three soft
   *  strokes, because blurring a real canvas shadow for each of some twenty pieces took most of a core. */
  private cut(fill: string) {
    const { g } = this;
    for (const [w, a] of SHADE) { g.strokeStyle = `rgba(12,24,40,${a})`; g.lineWidth = w; g.stroke(); }
    g.fillStyle = fill;
    g.fill();
  }

  /** a tapered piece through points */
  private limb(p: P[], r: number[], fill: string) {
    const { g } = this;
    g.beginPath();
    const side = (s: number) => p.map((q, i) => {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: q.x - ((b.y - a.y) / d) * r[i] * s, y: q.y + ((b.x - a.x) / d) * r[i] * s };
    });
    const l = side(1), k = side(-1).reverse();
    smoothPath(g, [...l, ...k]);
    this.cut(fill);
    // round ends
    for (const [i, q] of p.entries()) if (i === 0 || i === p.length - 1) { g.beginPath(); g.arc(q.x, q.y, r[i], 0, Math.PI * 2); g.fill(); }
  }

  private leg(hip: P, l: { k: P; a: P; foot: number }, cloth: string, skin: string) {
    const { g } = this;
    const part = (a: P, b: P, f: number) => ({ x: mix(a.x, b.x, f), y: mix(a.y, b.y, f) });
    this.limb([hip, part(hip, l.k, 0.5), part(hip, l.k, 0.88), part(l.k, l.a, 0.12), part(l.k, l.a, 0.45), l.a], [10.5, 9.2, 7.2, 6.8, 6.6, 3.6], skin);
    // a sock and a shoe
    const m = { x: mix(l.k.x, l.a.x, 0.72), y: mix(l.k.y, l.a.y, 0.72) };
    this.limb([m, l.a], [5.2, 4.4], cloth);
    g.save();
    g.translate(l.a.x, l.a.y);
    g.rotate(Math.PI / 2 - l.foot);
    g.beginPath();
    g.moveTo(-6, -4); g.quadraticCurveTo(0, -7, 6, -3); g.quadraticCurveTo(15, 0, 17.5, 5); g.quadraticCurveTo(17, 8, 12, 8); g.lineTo(-6, 7.5); g.quadraticCurveTo(-9, 2, -6, -4);
    this.cut(C.shoe);
    g.fillStyle = "#fff1e6";
    g.fillRect(-7, 6.4, 24, 2.2);
    g.restore();
  }

  private dress(hip: P, neck: P, lean: number, k1: P, k2: P, ph: number, run: number) {
    const { g } = this;
    const l = k1.x < k2.x ? k1 : k2, r = k1.x < k2.x ? k2 : k1;
    const flap = Math.sin(ph * 2 + 0.5) * 5 * run;
    const hem = (k: P, f: number) => ({ x: mix(hip.x, k.x, 0.8) + f, y: mix(hip.y, k.y, 0.72) });
    const a = hem(l, -13 - 15 * run), b = hem(r, 11 + 2 * run);
    const nx = Math.cos(lean), ny = Math.sin(lean);
    const shoulder = (s: number, d: number) => ({ x: neck.x + nx * s - Math.sin(lean) * -d * -1, y: neck.y + ny * s + d });
    const waist = { x: mix(neck.x, hip.x, 0.68), y: mix(neck.y, hip.y, 0.68) };
    g.beginPath();
    const s1 = shoulder(-11, 7), s2 = shoulder(10, 8);
    g.moveTo(s1.x, s1.y);
    g.quadraticCurveTo(neck.x, neck.y + 1, s2.x, s2.y);
    g.quadraticCurveTo(waist.x + 14, waist.y - 14, waist.x + 10, waist.y);
    g.quadraticCurveTo(hip.x + 19, hip.y + 4, b.x, b.y);
    g.quadraticCurveTo(mix(a.x, b.x, 0.62), mix(a.y, b.y, 0.62) + 12 + flap, mix(a.x, b.x, 0.36), mix(a.y, b.y, 0.36) + 3 - flap);
    g.quadraticCurveTo(mix(a.x, b.x, 0.16), mix(a.y, b.y, 0.16) + 8 + flap, a.x, a.y - 5 * run + flap);
    g.quadraticCurveTo(hip.x - 24, hip.y - 2, waist.x - 9.5, waist.y);
    g.quadraticCurveTo(waist.x - 13, waist.y - 16, s1.x, s1.y);
    this.cut(C.dress);
    // folds, cut lighter
    g.save();
    g.strokeStyle = C.dressLight; g.lineWidth = 2;
    for (const f of [0.3, 0.56, 0.78]) {
      g.beginPath();
      g.moveTo(waist.x + (f - 0.5) * 14, waist.y + 6);
      g.quadraticCurveTo(hip.x + (f - 0.5) * 30, hip.y + 6, mix(a.x, b.x, f), mix(a.y, b.y, f) - 2);
      g.stroke();
    }
    g.restore();
  }

  private head(h: P, tilt: number) {
    const { g } = this;
    g.save();
    g.translate(h.x, h.y);
    g.rotate(tilt);
    // the face in profile, to the right
    g.beginPath();
    g.moveTo(1, -17);
    g.quadraticCurveTo(14, -16, 15.5, -6);
    g.quadraticCurveTo(15.5, -2.5, 16.4, -0.5);
    g.quadraticCurveTo(19.6, 3.2, 19.4, 4.4); // nose
    g.quadraticCurveTo(18, 5.6, 16.6, 5.9);
    g.quadraticCurveTo(17.6, 7.6, 16.8, 8.5); // lips
    g.quadraticCurveTo(17, 10.2, 15.8, 11);
    g.quadraticCurveTo(15.6, 15.5, 11, 16.6); // chin
    g.quadraticCurveTo(3, 17.2, -2, 12);
    g.quadraticCurveTo(-10, -4, 1, -17);
    this.cut(C.skin);
    // a closed eye
    g.save();
    g.strokeStyle = C.hairDeep; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(9.5, 0.6); g.quadraticCurveTo(12.4, 2.8, 14.6, 0.9); g.stroke();
    g.restore();
    // the hair around it: a cap, a fringe, a lock before the ear
    g.beginPath();
    g.moveTo(15.4, -7.4);
    g.quadraticCurveTo(15, -21, -1, -22.5);
    g.quadraticCurveTo(-21, -21, -21.5, -2);
    g.quadraticCurveTo(-21, 14, -11, 19);
    g.quadraticCurveTo(-3, 19, 0.5, 12);
    g.quadraticCurveTo(4.2, 4, 3.4, -3);
    g.quadraticCurveTo(9, -4.5, 11.5, -9.5);
    g.quadraticCurveTo(12.6, -6, 15.4, -7.4);
    this.cut(C.hair);
    g.save();
    g.strokeStyle = C.hairLight; g.lineWidth = 1.6;
    g.beginPath(); g.arc(-3, -3, 13.5, -2.3, -0.95); g.stroke();
    g.restore();
    g.restore();
  }

  /** a lock of hair (or the scarf): a ribbon along a rope, narrowing to its end */
  private lock(p: P[], width: number, fill: string, light?: string) {
    const { g } = this;
    const n = p.length - 1;
    const w = (i: number) => width * (0.55 + 0.6 * Math.sin(Math.min(1, (i / n) * 1.6 + 0.12) * Math.PI * 0.62)) * (1 - (i / n) ** 2.2);
    const side = (s: number) => p.map((q, i) => {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(n, i + 1)];
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: q.x - ((b.y - a.y) / d) * w(i) * s, y: q.y + ((b.x - a.x) / d) * w(i) * s };
    });
    g.beginPath();
    smoothPath(g, [...side(1), ...side(-1).reverse()]);
    this.cut(fill);
    if (!light) return;
    g.save();
    g.strokeStyle = light; g.lineWidth = 1.5; g.globalAlpha = 0.8;
    for (const s of [0.35, -0.25]) {
      const q = side(s).slice(0, n - 1);
      g.beginPath();
      g.moveTo(q[0].x, q[0].y);
      for (let i = 1; i < q.length - 1; i++) g.quadraticCurveTo(q[i].x, q[i].y, (q[i].x + q[i + 1].x) / 2, (q[i].y + q[i + 1].y) / 2);
      g.stroke();
    }
    g.restore();
  }
}

function smoothPath(g: OffscreenCanvasRenderingContext2D, p: P[]) {
  const mid = (a: P, b: P) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const s = mid(p[p.length - 1], p[0]);
  g.moveTo(s.x, s.y);
  p.forEach((q, i) => { const m = mid(q, p[(i + 1) % p.length]); g.quadraticCurveTo(q.x, q.y, m.x, m.y); });
  g.closePath();
}
