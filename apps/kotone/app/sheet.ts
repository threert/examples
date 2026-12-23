// A lyric line as a texture the stages can paint with. Not coloured letters but three masks:
//   red    the line and its furigana
//   green  when each point of it is sung (0..1 of the line), so a shader can let ink run, light up or
//          brush the words in at the voice's pace without redrawing anything
//   blue   the translation
import * as THREE from "three/webgpu";
import type { Cell } from "./timing.ts";

export interface SheetStyle {
  vertical?: boolean;
  /** CSS font families */
  ja: string;
  zh: string;
  weight?: number;
  /** px of the lyric; furigana and translation follow from it */
  size: number;
  zhSize?: number;
  align?: "left" | "center";
  /** extra space between characters, in em */
  tracking?: number;
}

/** A row (a column when vertical) of placed cells. */
interface Row { cells: { c: Cell; at: number; w: number }[]; length: number }

const RUBY = 0.46;
const NO_START = /^[、。，．,.!！?？」』）)…・ーぁぃぅぇぉっゃゅょァィゥェォッャュョ]/;
const TURNED = /[ー〜～…―—\-「」『』（）()＜＞=~]/;
const HANGING = /[、。，．]/;
const SMALL_KANA = /[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ]/;

export class Sheet {
  readonly canvas: OffscreenCanvas;
  readonly texture: THREE.CanvasTexture;
  private readonly g: OffscreenCanvasRenderingContext2D;
  /** what the text really covers, px */
  box = { x: 0, y: 0, w: 0, h: 0 };
  key = "";

  constructor(readonly w: number, readonly h: number, readonly dpr: number) {
    this.canvas = new OffscreenCanvas(Math.round(w * dpr), Math.round(h * dpr));
    this.g = this.canvas.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(this.canvas as unknown as HTMLCanvasElement);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.flipY = false; // every picture here has its origin at the top left
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.clear();
  }

  clear() {
    const { g } = this;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.fillStyle = "#000";
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.box = { x: 0, y: 0, w: 0, h: 0 };
    this.key = "";
    this.texture.needsUpdate = true;
  }

  /** Draw a line, smaller if it would not fit. */
  set(key: string, cells: Cell[], zh: string, style: SheetStyle) {
    if (key === this.key) return;
    this.clear();
    this.key = key;
    this.g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.g.globalCompositeOperation = "lighter";
    for (let size = style.size; ; size *= 0.93) {
      const done = style.vertical ? this.vertical(cells, zh, { ...style, size }) : this.horizontal(cells, zh, { ...style, size });
      if (done || size < style.size * 0.45) break;
    }
    this.texture.needsUpdate = true;
  }

  private font(px: number, family: string, weight = 400) {
    this.g.font = `${weight} ${px}px ${family}`;
  }

  /** Break cells into rows no longer than `max`: between words if possible, never before a comma. */
  private rows(cells: Cell[], max: number, width: (c: Cell) => number): Row[] {
    // even rows read better than a full one and a leftover
    const total = cells.reduce((n, c) => n + width(c), 0);
    const count = Math.max(1, Math.ceil(total / max - 1e-6));
    const goal = Math.min(max, (total / count) * 1.04);
    const rows: Row[] = [];
    let row: Row = { cells: [], length: 0 };
    let i = 0;
    while (i < cells.length) {
      let j = i + 1; // the whole word
      while (j < cells.length && ((cells[j].token === cells[i].token && cells[i].token >= 0) || NO_START.test(cells[j].text))) j++;
      const word = cells.slice(i, j);
      const w = word.reduce((n, c) => n + width(c), 0);
      const space = /^\s+$/.test(word[0].text) && j === i + 1;
      if (row.length && (row.length + w > max || (row.length + w * 0.5 > goal && rows.length < count - 1))) {
        rows.push(row);
        row = { cells: [], length: 0 };
      }
      if (!(space && !row.length)) for (const c of word) {
        const cw = width(c);
        row.cells.push({ c, at: row.length, w: cw });
        row.length += cw;
      }
      i = j;
    }
    if (row.cells.length) rows.push(row);
    return rows;
  }

  private horizontal(cells: Cell[], zh: string, s: SheetStyle): boolean {
    const { g } = this;
    const track = (s.tracking ?? 0.04) * s.size, pad = s.size * 0.5;
    const ruby = s.size * RUBY, rowH = s.size * 1.24 + ruby * 1.05;
    const width = (c: Cell) => {
      this.font(s.size, s.ja, s.weight);
      const w = g.measureText(c.text).width + track * [...c.text].length;
      if (!c.ruby) return w;
      this.font(ruby, s.ja, s.weight);
      return Math.max(w, g.measureText(c.ruby).width + 2);
    };
    const rows = this.rows(cells, this.w - pad * 2, width);
    const zhSize = s.zhSize ?? s.size * 0.52;
    this.font(zhSize, s.zh);
    const zhRows = wrapText(zh, this.w - pad * 2, (t) => g.measureText(t).width);
    const zhH = zhRows.length ? zhSize * 0.7 + zhRows.length * zhSize * 1.45 : 0;
    const height = rows.length * rowH + zhH;
    const widest = Math.max(0, ...rows.map((r) => r.length));
    if (height > this.h - 2 || widest > this.w - pad) return false;

    const left = (len: number) => (s.align === "left" ? pad : (this.w - len) / 2);
    let y = (this.h - height) / 2;
    g.textBaseline = "alphabetic";
    g.textAlign = "center";
    for (const r of rows) {
      const x0 = left(r.length);
      const base = y + ruby * 1.05 + s.size * 0.98;
      for (const { c, at, w } of r.cells) {
        this.when(x0 + at, y, w, rowH, c, false);
        g.fillStyle = "#f00";
        this.font(s.size, s.ja, s.weight);
        if (c.text.length > 1 && track) this.spaced(c.text, x0 + at + w / 2, base, track);
        else g.fillText(c.text, x0 + at + w / 2, base);
        if (c.ruby) {
          this.font(ruby, s.ja, 600);
          g.fillText(c.ruby, x0 + at + w / 2, base - s.size * 0.96);
        }
      }
      y += rowH;
    }
    g.fillStyle = "#00f";
    this.font(zhSize, s.zh);
    y += zhSize * 0.7;
    for (const t of zhRows) {
      const w = g.measureText(t).width;
      g.fillText(t, left(w) + w / 2, y + zhSize * 0.95);
      y += zhSize * 1.45;
    }
    const w = Math.max(widest, ...zhRows.map((t) => g.measureText(t).width));
    this.box = { x: left(w), y: (this.h - height) / 2, w, h: height };
    return true;
  }

  private vertical(cells: Cell[], zh: string, s: SheetStyle): boolean {
    const { g } = this;
    const ruby = s.size * RUBY, track = (s.tracking ?? 0.06) * s.size, colW = s.size * 1.18 + ruby * 1.15;
    const latin = (t: string) => /^[\p{Script=Latin}\d'’]+$/u.test(t);
    const length = (c: Cell) => {
      this.font(s.size, s.ja, s.weight);
      const n = [...c.text].length;
      const h = latin(c.text) ? g.measureText(c.text).width + track : /^\s+$/.test(c.text) ? s.size * 0.5 : n * (s.size + track);
      return c.ruby ? Math.max(h, [...c.ruby].length * ruby * 1.02 + 2) : h;
    };
    const cols = this.rows(cells, this.h - 8, length);
    const zhSize = s.zhSize ?? s.size * 0.5;
    const zhMax = Math.max(1, Math.floor((this.h - 8 - s.size * 0.9) / (zhSize * 1.16))); // it starts lower than the line
    const zhCols = wrapText(zh, zhMax, (t) => [...t].length);
    const zhW = zhCols.length * zhSize * 1.5 + (zhCols.length ? s.size * 0.4 : 0);
    const width = cols.length * colW + zhW;
    if (width > this.w || cols.some((c) => c.length > this.h)) return false;

    g.textBaseline = "middle";
    g.textAlign = "center";
    let right = this.w;
    let tallest = 0;
    cols.forEach((col, k) => {
      const cx = right - ruby * 1.15 - s.size * 0.59;
      // each column starts a little lower than the last, as a poem is written on a card
      const y0 = 4 + Math.min(k * s.size * 0.9, Math.max(0, this.h - 8 - col.length));
      for (const { c, at, w: h } of col.cells) {
        this.when(right - colW, y0 + at, colW, h, c, true);
        g.fillStyle = "#f00";
        this.font(s.size, s.ja, s.weight);
        if (latin(c.text)) this.turned(c.text, cx, y0 + at + h / 2);
        else {
          const chars = [...c.text], step = s.size + track;
          let y = y0 + at + (h - chars.length * step) / 2 + step / 2;
          for (const ch of chars) {
            if (TURNED.test(ch)) this.turned(ch, cx, y);
            else if (HANGING.test(ch)) g.fillText(ch, cx + s.size * 0.6, y - s.size * 0.55);
            else if (SMALL_KANA.test(ch)) g.fillText(ch, cx + s.size * 0.08, y - s.size * 0.08);
            else g.fillText(ch, cx, y);
            y += step;
          }
        }
        if (c.ruby) {
          const chars = [...c.ruby], step = Math.min(ruby * 1.3, h / chars.length);
          this.font(ruby, s.ja, 600);
          chars.forEach((ch, i) => g.fillText(ch, cx + s.size * 0.59 + ruby * 0.52, y0 + at + h / 2 + (i - (chars.length - 1) / 2) * step));
        }
      }
      tallest = Math.max(tallest, y0 + col.length);
      right -= colW;
    });
    right -= s.size * 0.4;
    g.fillStyle = "#00f";
    this.font(zhSize, s.zh);
    for (const t of zhCols) {
      [...t].forEach((ch, i) => {
        const y = 4 + s.size * 0.9 + (i + 0.5) * zhSize * 1.16;
        if (TURNED.test(ch)) this.turned(ch, right - zhSize * 0.75, y);
        else if (HANGING.test(ch)) g.fillText(ch, right - zhSize * 0.2, y - zhSize * 0.5);
        else g.fillText(ch, right - zhSize * 0.75, y);
        tallest = Math.max(tallest, y + zhSize * 0.6);
      });
      right -= zhSize * 1.5;
    }
    this.box = { x: right, y: 0, w: this.w - right, h: tallest };
    return true;
  }

  /** the green channel over a cell: when it is sung, running along the reading direction */
  private when(x: number, y: number, w: number, h: number, c: Cell, down: boolean) {
    const { g } = this;
    const f = down ? g.createLinearGradient(0, y, 0, y + h) : g.createLinearGradient(x, 0, x + w, 0);
    const v = (t: number) => `rgb(0,${Math.round(4 + t * 251)},0)`;
    f.addColorStop(0, v(c.a));
    f.addColorStop(1, v(c.b));
    g.fillStyle = f;
    g.fillRect(x, y, w, h);
  }

  private spaced(text: string, cx: number, y: number, track: number) {
    const { g } = this;
    const chars = [...text];
    const widths = chars.map((c) => g.measureText(c).width + track);
    let x = cx - widths.reduce((a, b) => a + b, 0) / 2;
    chars.forEach((c, i) => { g.fillText(c, x + widths[i] / 2, y); x += widths[i]; });
  }

  private turned(text: string, x: number, y: number) {
    const { g } = this;
    g.save();
    g.translate(x, y);
    g.rotate(Math.PI / 2);
    g.fillText(text, 0, 0);
    g.restore();
  }
}

const CLOSING = /[，。、；：！？…」』）”’,.!?;:]/;

/** Chinese text in lines of at most `max`, evenly filled, breaking after punctuation where it can. */
export function wrapText(text: string, max: number, measure: (t: string) => number): string[] {
  text = text.trim();
  if (!text) return [];
  if (measure(text) <= max) return [text];
  const chars = text.match(/[\p{Script=Latin}\d'’]+|[\s\S]/gu) ?? [];
  const goal = Math.min(max, (measure(text) / Math.ceil(measure(text) / max)) * 1.08);
  const out: string[] = [];
  let row = "";
  chars.forEach((ch, i) => {
    const fits = measure(row + ch) <= max;
    if (row && !CLOSING.test(ch) && (!fits || (measure(row) >= goal * 0.8 && CLOSING.test(chars[i - 1] ?? "")) || (measure(row + ch) > goal && measure(chars.slice(i).join("")) > goal * 0.3 && !fits))) {
      out.push(row.trim());
      row = "";
    }
    row += ch;
  });
  if (row.trim()) out.push(row.trim());
  return out;
}
