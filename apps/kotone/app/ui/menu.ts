// The menu under the right button, and the small notes the app leaves at the foot of a stage.
import type { Theme } from "../stage.ts";
import { clamp, damp } from "../host.ts";
import { Card, font } from "./card.ts";

export interface Item { id: string; zh: string; key?: string; on?: boolean; act: () => void }

const ROW = 27;

export class Menu {
  readonly card: Card;
  private items: (Item | null)[] = [];
  open = false;
  constructor(dpr: number) { this.card = new Card(dpr, 40); }

  show(x: number, y: number, items: (Item | null)[], W: number, H: number) {
    this.items = items;
    const h = items.reduce((n, i) => n + (i ? ROW : 11), 14), w = 214;
    this.card.place(clamp(x, 6, W - w - 6), clamp(y, 6, H - h - 6), w, h);
    this.card.hover = null;
    this.card.dirty = true;
    this.open = true;
  }
  close() { this.open = false; }

  frame(t: Theme, dt: number): boolean {
    const goal = this.open ? 1 : 0;
    const s = (this.card.seen.value = Math.abs(this.card.seen.value - goal) < 0.01 ? goal : damp(this.card.seen.value, goal, 22, dt));
    this.card.group.visible = s > 0;
    if (s > 0 && this.card.dirty) this.card.draw(t, 9, (g) => {
      let y = 7;
      for (const i of this.items) {
        if (!i) { g.fillStyle = t.faint; g.fillRect(14, y + 5, this.card.w - 28, 0.7); y += 11; continue; }
        const hot = this.card.hover === i.id;
        if (hot) { g.fillStyle = t.wash; g.beginPath(); g.roundRect(6, y, this.card.w - 12, ROW, 5); g.fill(); }
        if (i.on) { g.fillStyle = t.accent; g.beginPath(); g.ellipse(18, y + 13.5, 3.6, 2.6, -0.4, 0, 7); g.fill(); }
        font(g, 13, t.zh); g.fillStyle = hot ? t.accent : t.ink; g.textAlign = "left"; g.textBaseline = "alphabetic";
        g.fillText(i.zh, 30, y + 18);
        if (i.key) { font(g, 11, '"Hoefler Text", serif'); g.fillStyle = t.soft; g.textAlign = "right"; g.fillText(i.key, this.card.w - 16, y + 17.5); g.textAlign = "left"; }
        this.card.spots.push({ id: i.id, x: 0, y, w: this.card.w, h: ROW, act: () => { this.close(); i.act(); } });
        y += ROW;
      }
    });
    return s !== goal;
  }
}

export class Note {
  readonly card: Card;
  private text = "";
  private until = 0;
  constructor(dpr: number) { this.card = new Card(dpr, 30); }
  say(text: string, t: number, ms = 4200) { this.text = text; this.until = t + ms; this.card.dirty = true; }
  frame(theme: Theme, dt: number, t: number, cx: number, bottom: number): boolean {
    const goal = this.text && t < this.until ? 1 : 0;
    const s = (this.card.seen.value = Math.abs(this.card.seen.value - goal) < 0.01 ? goal : damp(this.card.seen.value, goal, 10, dt));
    this.card.group.visible = s > 0;
    if (s > 0 && this.card.dirty) {
      const m = new OffscreenCanvas(4, 4).getContext("2d")!;
      font(m, 12.5, theme.zh);
      const w = Math.ceil(Math.min(460, m.measureText(this.text).width + 36));
      this.card.place(cx - w / 2, bottom - 32, w, 32);
      this.card.draw(theme, 16, (g) => { font(g, 12.5, theme.zh); g.fillStyle = theme.ink; g.textAlign = "center"; g.textBaseline = "alphabetic"; g.fillText(this.text, w / 2, 20.5, w - 24); g.textAlign = "left"; });
    }
    return s !== goal || goal === 1;
  }
}
