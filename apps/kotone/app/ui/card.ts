// A piece of paper with things on it: a 2D canvas on a quad, redrawn only when what it shows changes, with
// the places on it that answer the pointer. The panes, the menu and the messages are cards.
import * as THREE from "three/webgpu";
import { texture, uniform } from "three/tsl";
import { corner, map, NOISE, paint, wgsl, type Theme } from "../stage.ts";
import type { Cell } from "../timing.ts";

export type G = OffscreenCanvasRenderingContext2D;

export interface Spot {
  id: string;
  x: number; y: number; w: number; h: number;
  act?: (e: { x: number; y: number; double: boolean }) => void;
  /** dragging inside it scrubs */
  drag?: (x: number, y: number) => void;
}

/** room around the paper for its shadow */
const EDGE = 26;

const cardFn = wgsl(/* wgsl */ `
fn card(q: vec2f, size: vec2f, seen: f32, tex: texture_2d<f32>, texS: sampler) -> vec4f {
  let t = textureSampleLevel(tex, texS, q, 0.0);
  let p = q * size;
  let grain = vnoise(p * 1.7) * 0.5 + fbm3(vec2f(p.x * 0.5, p.y * 0.09)) * 0.5;
  return vec4f(t.rgb * mix(1.0, 0.955 + 0.08 * grain, step(0.9, t.a)), t.a) * seen;
}`, NOISE);

export class Card {
  readonly group = new THREE.Group();
  spots: Spot[] = [];
  hover: string | null = null;
  dirty = true;
  x = 0; y = 0;
  /** eased by whoever shows it */
  readonly seen = uniform(0);
  private canvas!: OffscreenCanvas;
  private tex!: THREE.CanvasTexture;
  private g!: G;
  private mesh: THREE.Mesh | null = null;
  w = 0; h = 0;

  constructor(readonly dpr: number, private readonly order: number) {}

  place(x: number, y: number, w: number, h: number) {
    if (w !== this.w || h !== this.h) {
      this.w = w; this.h = h;
      this.canvas = new OffscreenCanvas(Math.round((w + EDGE * 2) * this.dpr), Math.round((h + EDGE * 2) * this.dpr));
      this.g = this.canvas.getContext("2d")!;
      this.tex?.dispose();
      this.tex = new THREE.CanvasTexture(this.canvas as unknown as HTMLCanvasElement);
      this.tex.flipY = false;
      this.tex.colorSpace = THREE.NoColorSpace;
      this.tex.premultiplyAlpha = true;
      this.tex.generateMipmaps = false;
      this.tex.minFilter = THREE.LinearFilter;
      if (this.mesh) { this.group.remove(this.mesh); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
      this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w + EDGE * 2, h + EDGE * 2), paint(cardFn({ q: corner(), size: new THREE.Vector2(w, h), seen: this.seen, ...map("tex", texture(this.tex)) })));
      this.mesh.position.set(w / 2, -h / 2, 0);
      this.mesh.renderOrder = this.order;
      this.mesh.frustumCulled = false;
      this.group.add(this.mesh);
      this.dirty = true;
    }
    this.x = x; this.y = y;
    this.group.position.set(Math.round(x), -Math.round(y), 0);
  }

  /** draw it again; `f` works in px from the paper's corner */
  draw(theme: Theme, radius: number, f: (g: G) => void) {
    const { g, dpr } = this;
    this.dirty = false;
    this.spots = [];
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.setTransform(dpr, 0, 0, dpr, EDGE * dpr, EDGE * dpr);
    g.save();
    g.shadowColor = "rgba(18,20,28,0.34)"; g.shadowBlur = 18 * dpr; g.shadowOffsetY = 6 * dpr;
    g.fillStyle = theme.paper;
    g.beginPath(); g.roundRect(0, 0, this.w, this.h, radius); g.fill();
    g.restore();
    g.save();
    g.beginPath(); g.roundRect(0, 0, this.w, this.h, radius); g.clip();
    f(g);
    g.restore();
    this.tex.needsUpdate = true;
  }

  contains(x: number, y: number) { return this.seen.value > 0.5 && x >= this.x && x <= this.x + this.w && y >= this.y && y <= this.y + this.h; }

  spotAt(x: number, y: number): Spot | null {
    const px = x - this.x, py = y - this.y;
    for (let i = this.spots.length - 1; i >= 0; i--) { const s = this.spots[i]; if (px >= s.x && px < s.x + s.w && py >= s.y && py < s.y + s.h) return s; }
    return null;
  }

  /** the pointer moved over it (null: it left) */
  point(x: number | null, y = 0): Spot | null {
    const s = x === null ? null : this.spotAt(x, y);
    if ((s?.id ?? null) !== this.hover) { this.hover = s?.id ?? null; this.dirty = true; }
    return s;
  }
}

// ------------------------------------------------------------------ text

export const font = (g: G, px: number, family: string, weight = 400) => { g.font = `${weight} ${px}px ${family}`; };

export function fit(g: G, text: string, max: number): string {
  if (g.measureText(text).width <= max) return text;
  const chars = [...text];
  let lo = 0, hi = chars.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.measureText(`${chars.slice(0, m).join("")}…`).width <= max) lo = m; else hi = m - 1; }
  return `${chars.slice(0, lo).join("")}…`;
}

export interface Laid { rows: { text: string; ruby?: string; x: number; w: number; token: number }[][]; h: number; rowH: number; size: number }

const NO_START = /^[、。，．,.!！?？」』）)…・ーぁぃぅぇぉっゃゅょァィゥェォッャュョ]/;

/** Furigana text set in rows of at most `max`. */
export function layRuby(g: G, cells: Cell[], max: number, size: number, family: string, weight = 400): Laid {
  const ruby = size * 0.5;
  const rows: Laid["rows"] = [[]];
  let x = 0;
  for (let i = 0; i < cells.length;) {
    let j = i + 1;
    while (j < cells.length && ((cells[i].token >= 0 && cells[j].token === cells[i].token) || NO_START.test(cells[j].text))) j++;
    const word = cells.slice(i, j).map((c) => {
      font(g, size, family, weight);
      let w = g.measureText(c.text).width;
      if (c.ruby) { font(g, ruby, family, 400); w = Math.max(w, g.measureText(c.ruby).width + 1); }
      return { text: c.text, ruby: c.ruby, w, token: c.token, x: 0 };
    });
    const total = word.reduce((n, c) => n + c.w, 0);
    if (x && x + total > max) { rows.push([]); x = 0; }
    if (!(x === 0 && word.length === 1 && !word[0].text.trim())) for (const c of word) {
      if (x + c.w > max && x) { rows.push([]); x = 0; }
      c.x = x;
      rows[rows.length - 1].push(c);
      x += c.w;
    }
    i = j;
  }
  const rowH = size * 1.32 + (cells.some((c) => c.ruby) ? ruby * 1.05 : 0);
  return { rows, h: rows.length * rowH, rowH, size };
}

export function drawRuby(g: G, l: Laid, x: number, y: number, family: string, color: string, rubyColor: string, weight = 400) {
  g.textAlign = "center"; g.textBaseline = "alphabetic";
  l.rows.forEach((row, i) => {
    const base = y + (i + 1) * l.rowH - l.size * 0.3;
    for (const c of row) {
      font(g, l.size, family, weight); g.fillStyle = color;
      g.fillText(c.text, x + c.x + c.w / 2, base);
      if (c.ruby) { font(g, l.size * 0.5, family, 400); g.fillStyle = rubyColor; g.fillText(c.ruby, x + c.x + c.w / 2, base - l.size * 0.96); }
    }
  });
  g.textAlign = "left";
}

/** Plain text in rows; returns the height. `draw: false` only measures. */
export function paragraph(g: G, text: string, x: number, y: number, max: number, lineH: number, draw = true): number {
  const parts = text.match(/[\p{Script=Latin}\d'’.%]+|[\s\S]/gu) ?? [];
  let row = "", n = 0;
  const flush = () => { if (draw) g.fillText(row, x, y + (n + 0.76) * lineH); n++; row = ""; };
  for (const p of parts) {
    if (p === "\n") { flush(); continue; }
    if (row && g.measureText(row + p).width > max && !/^[，。、；：！？）」』”…]$/.test(p)) flush();
    if (row || p.trim()) row += p;
  }
  if (row) flush();
  return n * lineH;
}
