// The pane beside a stage. Four pages, as players used to have them: the scrolling lyrics, the list, one
// line taken apart, and the annotation desk with the state of the user's Codex plan.
import { analysisOf } from "../../../../vendor/kotone/core/library.ts";
import { isAnnotated, POS_ZH } from "../../../../vendor/kotone/core/analyze.ts";
import { STEP_INFO } from "../../../../vendor/kotone/core/conjugate.ts";
import type { Line, Song } from "../../../../vendor/kotone/core/types.ts";
import { clamp, clock, damp } from "../host.ts";
import { cellsOf } from "../timing.ts";
import type { Theme, View } from "../stage.ts";
import type { Library } from "../library.ts";
import { ORDERS, type Player } from "../player.ts";
import type { Annotator, LineState } from "../annotate.ts";
import { Card, drawRuby, fit, font, layRuby, paragraph, type G, type Laid, type Spot } from "./card.ts";

export type Page = "lyrics" | "songs" | "line" | "codex";
export const PAGES: { id: Page; zh: string }[] = [{ id: "lyrics", zh: "歌词" }, { id: "songs", zh: "曲目" }, { id: "line", zh: "解析" }, { id: "codex", zh: "标注" }];

export interface Desk {
  library: Library;
  player: Player;
  annotator: Annotator;
  adding: string | null;
  seekLine(i: number): void;
  addCurrent(): void;
  close(): void;
}

const HEAD = 44, FOOT = 28, PAD = 20;
const LATIN = '"Hoefler Text", "Hiragino Mincho ProN", serif';

export class Panel {
  readonly card: Card;
  page: Page = "lyrics";
  /** the line under study, when it is not simply the one being sung */
  pinned: number | null = null;
  private scroll: Record<Page, number> = { lyrics: 0, songs: 0, line: 0, codex: 0 };
  private goal: Record<Page, number> = { lyrics: 0, songs: 0, line: 0, codex: 0 };
  private max: Record<Page, number> = { lyrics: 0, songs: 0, line: 0, codex: 0 };
  private touched = -1e9;
  private selected: string | null = null;
  private laid = new Map<string, { l: Laid; zh: number; h: number }>();
  private laidFor = "";
  private key = "";
  private lastLine = -2;
  private view!: View;

  constructor(dpr: number, private readonly desk: Desk) { this.card = new Card(dpr, 20); }

  show(page: Page) { if (page !== this.page) { this.page = page; this.card.dirty = true; } }
  wheel(dy: number, t: number) {
    const p = this.page;
    this.goal[p] = clamp(this.goal[p] - dy, 0, this.max[p]);
    this.scroll[p] = this.goal[p]; // the trackpad already has its own inertia
    this.touched = t;
    this.card.dirty = true;
  }

  /** redraw if anything on it changed; true while it scrolls */
  frame(v: View, theme: Theme, dt: number, t: number): boolean {
    this.view = v;
    const p = this.page, d = this.desk;
    const line = p === "line" ? this.studied(v) : v.line;
    if (v.line !== this.lastLine) { this.lastLine = v.line; if (p === "line" && this.pinned === null) this.goal.line = this.scroll.line = 0; }
    const pl = d.player;
    const key = [p, theme.paper, v.song?.id, line, this.pinned, v.playing, v.title, this.selected, d.library.entries.length, d.library.favorites.size, d.adding,
      pl.order, pl.isSilent, Math.floor(v.t), Math.round(v.duration), pl.spotify?.state.permission, pl.spotify?.state.running].join("|");
    if (key !== this.key) { this.key = key; this.card.dirty = true; }
    if (p === "lyrics" && t - this.touched > 4500) this.goal.lyrics = this.centre(v);
    const s = this.scroll[p], g = clamp(this.goal[p], 0, this.max[p]);
    let moving = false;
    if (Math.abs(s - g) > 0.4) { this.scroll[p] = damp(s, g, 7, dt); this.card.dirty = moving = true; }
    if (this.card.dirty) this.draw(theme);
    return moving;
  }

  changed() { this.card.dirty = true; this.laid.clear(); }
  private studied(v: View) { return this.pinned !== null && v.song && this.pinned < v.song.lines.length ? this.pinned : Math.max(0, v.line); }

  private draw(t: Theme) {
    const { card } = this;
    card.draw(t, 9, (g) => {
      const body = { y: HEAD, h: card.h - HEAD - FOOT };
      g.save();
      g.beginPath(); g.rect(0, body.y, card.w, body.h); g.clip();
      g.translate(0, body.y);
      ({ lyrics: () => this.lyrics(g, t, body.h), songs: () => this.songs(g, t, body.h), line: () => this.line(g, t, body.h), codex: () => this.codex(g, t, body.h) })[this.page]();
      g.restore();
      // the page runs out softly under the head and the foot
      const more = [this.scroll[this.page], this.max[this.page] - this.scroll[this.page]];
      for (const [k, y] of [[0, body.y], [1, body.y + body.h]] as const) {
        const deep = Math.min(26, more[k]);
        if (deep < 1) continue;
        const f = g.createLinearGradient(0, y, 0, y + (k ? -deep : deep));
        f.addColorStop(0, t.paper);
        f.addColorStop(1, `${t.paper}00`);
        g.fillStyle = f;
        g.fillRect(0, k ? y - deep : y, card.w, deep);
      }
      // spots scrolled out of the body do not answer
      card.spots = card.spots.map((s) => ({ ...s, y: s.y + body.y })).filter((s) => s.y + s.h > body.y && s.y < body.y + body.h)
        .map((s) => { const y0 = Math.max(s.y, body.y); return { ...s, y: y0, h: Math.min(s.y + s.h, body.y + body.h) - y0 }; });
      const m = this.max[this.page];
      if (m > 1) {
        const k = body.h / (m + body.h), bar = Math.max(24, body.h * k);
        g.fillStyle = t.faint;
        g.beginPath(); g.roundRect(card.w - 5, body.y + (body.h - bar) * (this.scroll[this.page] / m), 2.5, bar, 1.2); g.fill();
      }
      this.head(g, t);
      this.foot(g, t);
    });
  }

  private spot(s: Spot) { this.card.spots.push(s); }
  private hot(id: string) { return this.card.hover === id; }

  private head(g: G, t: Theme) {
    const w = this.card.w;
    let x = PAD;
    g.textBaseline = "alphabetic"; g.textAlign = "left";
    for (const p of PAGES) {
      const on = p.id === this.page;
      font(g, 14, t.ja, on ? 600 : 400);
      g.fillStyle = on ? t.ink : this.hot(`page-${p.id}`) ? t.accent : t.soft;
      g.fillText(p.zh, x, 28);
      const tw = g.measureText(p.zh).width;
      if (on) { g.fillStyle = t.accent; g.beginPath(); g.ellipse(x + tw / 2, 36.5, tw / 2 + 1, 1.1, -0.012, 0, 7); g.fill(); }
      this.spot({ id: `page-${p.id}`, x: x - 8, y: 6, w: tw + 16, h: 34, act: () => this.show(p.id) });
      x += tw + 22;
    }
    if (this.desk.annotator.running) { g.fillStyle = t.accent; g.beginPath(); g.arc(x - 16, 18, 2.4, 0, 7); g.fill(); }
    g.strokeStyle = this.hot("close") ? t.accent : t.soft; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(w - 27, 18); g.lineTo(w - 18, 27); g.moveTo(w - 18, 18); g.lineTo(w - 27, 27); g.stroke();
    this.spot({ id: "close", x: w - 36, y: 8, w: 28, h: 28, act: () => this.desk.close() });
    g.fillStyle = t.faint; g.fillRect(PAD, HEAD - 1, w - PAD * 2, 0.7);
  }

  /** the information line, for those who like one */
  private foot(g: G, t: Theme) {
    const { w, h } = this.card, v = this.view, d = this.desk, y = h - 10;
    g.fillStyle = t.faint; g.fillRect(PAD, h - FOOT, w - PAD * 2, 0.7);
    font(g, 10.5, t.zh);
    g.fillStyle = t.soft;
    const s = d.player.spotify?.state;
    const from = d.player.isSilent ? "试映 · 无声" : !d.player.spotify ? "没有 Spotify" : !s?.running ? "Spotify 没有打开" : s.permission !== "granted" ? "等你允许控制 Spotify" : s.playing ? "Spotify 播放中" : "Spotify 已暂停";
    const parts = [from, v.duration ? `${clock(v.t)} / ${clock(v.duration)}` : "", v.song && v.line >= 0 ? `${v.line + 1} / ${v.song.lines.length} 行` : ""].filter(Boolean);
    g.textAlign = "left";
    g.fillText(parts.join("　·　"), PAD, y);
    const a = d.annotator, q = a.status?.quota[0];
    g.textAlign = "right";
    g.fillText(a.running ? `Codex ${a.job!.saved}/${a.job!.total}` : a.status?.signedIn ? `Codex${q ? ` 已用 ${Math.round(q.used * 100)}%` : ""}` : "", w - PAD, y);
    g.textAlign = "left";
  }

  /** words in the middle of an empty page */
  private empty(g: G, t: Theme, h: number, title: string, text: string, action?: { id: string; zh: string; act: () => void; busy?: boolean }) {
    const w = this.card.w;
    g.textAlign = "center";
    font(g, 17, t.ja, 600); g.fillStyle = t.ink;
    g.fillText(fit(g, title, w - 60), w / 2, h * 0.36);
    font(g, 12.5, t.zh); g.fillStyle = t.soft;
    const rows = text.split("\n");
    rows.forEach((r, i) => g.fillText(r, w / 2, h * 0.36 + 28 + i * 20));
    g.textAlign = "left";
    if (action) this.button(g, t, action.id, action.zh, w / 2, h * 0.36 + 40 + rows.length * 20, action.act, { centre: true, busy: action.busy });
  }

  private button(g: G, t: Theme, id: string, text: string, x: number, y: number, act: () => void, o: { centre?: boolean; quiet?: boolean; busy?: boolean } = {}): number {
    font(g, 12.5, t.zh, 400);
    const w = g.measureText(text).width + 26, h = 27;
    if (o.centre) x -= w / 2;
    const hot = this.hot(id) && !o.busy;
    g.beginPath(); g.roundRect(x, y, w, h, h / 2);
    if (o.quiet || o.busy) { g.strokeStyle = hot ? t.accent : t.faint; g.lineWidth = 1; g.stroke(); g.fillStyle = hot ? t.accent : t.soft; }
    else { g.fillStyle = hot ? t.accent : t.ink; g.fill(); g.fillStyle = t.paper; }
    g.textAlign = "center"; g.fillText(text, x + w / 2, y + 18); g.textAlign = "left";
    if (!o.busy) this.spot({ id, x, y, w, h, act });
    return w;
  }

  private heart(g: G, x: number, y: number, on: boolean, color: string) {
    g.beginPath();
    g.moveTo(x, y + 4.6); g.bezierCurveTo(x - 8.4, y - 1.2, x - 4.6, y - 6.8, x, y - 2.6); g.bezierCurveTo(x + 4.6, y - 6.8, x + 8.4, y - 1.2, x, y + 4.6);
    if (on) { g.fillStyle = color; g.fill(); } else { g.strokeStyle = color; g.lineWidth = 1; g.stroke(); }
  }

  // ---------------------------------------------------------------- 歌词

  private lay(g: G, song: Song, t: Theme) {
    const key = `${song.id}/${t.ja}/${this.card.w}`;
    if (key !== this.laidFor) { this.laidFor = key; this.laid.clear(); }
    const max = this.card.w - PAD * 2 - 30;
    let y = 0;
    return song.lines.map((line) => {
      const k = `${line.id}/${line.tokens?.length ?? 0}/${line.zh ?? ""}`;
      let e = this.laid.get(k);
      if (!e) {
        const l = layRuby(g, cellsOf(song, line), max, 17, t.ja, 400);
        font(g, 12, t.zh);
        const zh = line.zh ? paragraph(g, line.zh, 0, 0, max, 18, false) : 0;
        this.laid.set(k, (e = { l, zh, h: l.h + zh + 15 }));
      }
      const at = y;
      y += e.h;
      return { ...e, y: at };
    });
  }

  private rows: { y: number; h: number }[] = [];
  private centre(v: View): number {
    const r = this.rows[Math.max(0, v.line)], h = this.card.h - HEAD - FOOT;
    return r ? clamp(r.y + r.h / 2 - h * 0.42 + 24, 0, this.max.lyrics) : 0;
  }

  private lyrics(g: G, t: Theme, h: number) {
    const v = this.view, song = v.song;
    if (!song) return this.noSong(g, t, h);
    const rows = (this.rows = this.lay(g, song, t));
    const top = 24;
    this.max.lyrics = Math.max(0, rows[rows.length - 1].y + rows[rows.length - 1].h + top * 2 - h);
    const sc = this.scroll.lyrics;
    rows.forEach((r, i) => {
      const y = r.y + top - sc;
      if (y > h || y + r.h < 0) return;
      const line = song.lines[i], on = i === v.line, id = `line-${i}`, hot = this.hot(id) || this.hot(`fav-${i}`);
      if (on) { g.fillStyle = t.wash; g.beginPath(); g.roundRect(PAD - 10, y - 3, this.card.w - PAD * 2 + 20, r.h - 4, 7); g.fill(); }
      const past = i < v.line;
      drawRuby(g, r.l, PAD, y, t.ja, on ? t.ink : hot ? t.accent : past ? t.soft : t.ink, on ? t.accent : t.soft, on ? 600 : 400);
      if (line.zh) { font(g, 12, t.zh); g.fillStyle = on ? t.ink : t.soft; paragraph(g, line.zh, PAD, y + r.l.h, this.card.w - PAD * 2 - 30, 18); }
      this.spot({ id, x: 0, y, w: this.card.w, h: r.h, act: (e) => { if (e.double) { this.pinned = i; this.show("line"); } else this.desk.seekLine(i); } });
      const fav = this.desk.library.favorites.has(`${song.id}/${line.id}`);
      if (fav || hot) {
        const hx = this.card.w - PAD - 6, hy = y + r.l.rowH - 8;
        this.heart(g, hx, hy, fav, this.hot(`fav-${i}`) || fav ? t.accent : t.soft);
        this.spot({ id: `fav-${i}`, x: hx - 13, y: hy - 13, w: 26, h: 26, act: () => { this.desk.library.toggleFavorite(song, line); this.card.dirty = true; } });
      }
    });
    if (sc < 4 && !song.lines.some((l) => l.time !== undefined)) { font(g, 11, t.zh); g.fillStyle = t.soft; g.fillText("这份歌词没有时间轴，不会跟着滚动", PAD, 14); }
  }

  private noSong(g: G, t: Theme, h: number) {
    this.max[this.page] = 0;
    const d = this.desk, s = d.player.spotify?.state, what = d.player.what;
    if (what) this.empty(g, t, h, `「${what.title}」`, "曲库里还没有它的歌词", { id: "add", zh: d.adding ?? "取歌词和封面，放进曲库", act: () => d.addCurrent(), busy: !!d.adding });
    else if (s?.permission === "ask") this.empty(g, t, h, "连接 Spotify", "macOS 会问一次，是否允许控制它", { id: "ask", zh: "连接", act: () => void d.player.spotify!.authorize() });
    else if (s?.permission === "denied") this.empty(g, t, h, "没有获得允许", "在系统设置 → 隐私与安全性 → 自动化里\n允许本应用控制 Spotify");
    else this.empty(g, t, h, "没有在放歌", "在 Spotify 里放一首，或者从曲目里选", { id: "go-songs", zh: "看看曲目", act: () => this.show("songs") });
  }

  // ---------------------------------------------------------------- 曲目

  private songs(g: G, t: Theme, h: number) {
    const d = this.desk, w = this.card.w, now = this.view.song?.id, sc = this.scroll.songs;
    const what = d.player.what;
    let y = 10 - sc;
    if (what && !this.view.song) {
      g.fillStyle = t.wash; g.beginPath(); g.roundRect(PAD - 10, y, w - PAD * 2 + 20, 62, 7); g.fill();
      font(g, 13.5, t.ja, 600); g.fillStyle = t.ink; g.fillText(fit(g, what.title, 190), PAD, y + 25);
      font(g, 11, t.zh); g.fillStyle = t.soft; g.fillText(fit(g, `${what.artist} · 正在播放，不在曲库`, 200), PAD, y + 45);
      const label = d.adding ?? "取歌词";
      font(g, 12.5, t.zh);
      this.button(g, t, "add", label, w - PAD - g.measureText(label).width - 22, y + 17, () => d.addCurrent(), { busy: !!d.adding });
      y += 76;
    }
    // columns
    const cx = { n: PAD, title: PAD + 26, artist: 208, done: w - PAD - 62, time: w - PAD };
    font(g, 10.5, t.zh); g.fillStyle = t.soft;
    g.fillText("曲名", cx.title, y + 12); g.fillText("歌手", cx.artist, y + 12); g.fillText("标注", cx.done - 34, y + 12); g.textAlign = "right"; g.fillText("时长", cx.time, y + 12); g.textAlign = "left";
    g.fillStyle = t.faint; g.fillRect(PAD, y + 19, w - PAD * 2, 0.7);
    y += 22;
    const list = d.library.entries;
    list.forEach((e, i) => {
      const id = `song-${e.song.id}`, playing = e.song.id === now, sel = this.selected === e.song.id;
      if (playing || sel || this.hot(id)) { g.fillStyle = t.wash; g.globalAlpha = playing || sel ? 1 : 0.55; g.fillRect(PAD - 10, y, w - PAD * 2 + 20, 27); g.globalAlpha = 1; }
      font(g, 10.5, LATIN); g.fillStyle = playing ? t.accent : t.soft;
      if (playing) { g.beginPath(); g.moveTo(cx.n + 2, y + 8.5); g.lineTo(cx.n + 11, y + 13.5); g.lineTo(cx.n + 2, y + 18.5); g.fill(); }
      else g.fillText(String(i + 1).padStart(2, "0"), cx.n, y + 17.5);
      font(g, 13, t.ja, playing ? 600 : 400); g.fillStyle = playing ? t.accent : t.ink;
      g.fillText(fit(g, e.song.title, cx.artist - cx.title - 10), cx.title, y + 18);
      font(g, 11.5, t.ja); g.fillStyle = t.soft;
      g.fillText(fit(g, e.song.artist, cx.done - 44 - cx.artist), cx.artist, y + 18);
      const k = e.annotated / e.song.lines.length;
      g.fillStyle = t.faint; g.fillRect(cx.done - 34, y + 12.5, 36, 2.5);
      g.fillStyle = k >= 1 ? t.accent : t.soft; g.fillRect(cx.done - 34, y + 12.5, 36 * k, 2.5);
      const dur = e.duration ?? 0;
      font(g, 11, LATIN); g.textAlign = "right"; g.fillStyle = t.soft;
      g.fillText(dur ? clock(dur) : "–", cx.time, y + 17.5);
      g.textAlign = "left";
      this.spot({ id, x: 0, y, w, h: 27, act: (ev) => { this.selected = e.song.id; this.card.dirty = true; if (ev.double) void d.player.playSong(e.song.id, 0); } });
      y += 27;
    });
    if (!list.length) { font(g, 12.5, t.zh); g.fillStyle = t.soft; g.fillText("曲库还是空的：在 Spotify 里放一首日语歌试试", PAD, y + 26); y += 40; }
    const sel = list.find((e) => e.song.id === this.selected);
    y += 14;
    let x = PAD;
    const order = ORDERS.findIndex((o) => o.id === d.player.order);
    x += this.button(g, t, "order", ORDERS[order].zh, x, y, () => { d.player.order = ORDERS[(order + 1) % ORDERS.length].id; this.card.dirty = true; }, { quiet: true }) + 8;
    if (sel) {
      x += this.button(g, t, "play-sel", sel.spotify ? "播放" : "试映", x, y, () => void d.player.playSong(sel.song.id, 0)) + 8;
      if (sel.annotated < sel.song.lines.length) x += this.button(g, t, "annotate-sel", `标注余下 ${sel.song.lines.length - sel.annotated} 行`, x, y, () => { void d.annotator.run(sel.song); this.show("codex"); }, { quiet: true, busy: d.annotator.running }) + 8;
    }
    y += 40;
    if (sel && !sel.spotify) { font(g, 11, t.zh); g.fillStyle = t.soft; y += paragraph(g, "还不知道它在 Spotify 里是哪一首：在 Spotify 里放一次就会记住。现在可以无声试映。", PAD, y, w - PAD * 2, 17); }
    this.max.songs = Math.max(0, y + sc - h);
  }

  // ---------------------------------------------------------------- 解析

  private line(g: G, t: Theme, h: number) {
    const v = this.view, song = v.song;
    if (!song) return this.noSong(g, t, h);
    const i = this.studied(v), line = song.lines[i], d = this.desk, w = this.card.w, max = w - PAD * 2, sc = this.scroll.line;
    let y = 16 - sc;
    // which line, and what can be done with it
    font(g, 11, t.zh); g.fillStyle = t.soft;
    g.fillText(`第 ${i + 1} 行${line.time !== undefined ? ` · ${clock(line.time)}` : ""}`, PAD, y + 11);
    let x = w - PAD;
    const link = (id: string, text: string, act: () => void, on = false) => {
      font(g, 11.5, t.zh); const tw = g.measureText(text).width; x -= tw;
      g.fillStyle = on || this.hot(id) ? t.accent : t.soft; g.fillText(text, x, y + 11);
      this.spot({ id, x: x - 5, y: y - 5, w: tw + 10, h: 24, act }); x -= 16;
    };
    link("pin", this.pinned === null ? "停在这句" : "跟着歌走", () => { this.pinned = this.pinned === null ? i : null; this.card.dirty = true; }, this.pinned !== null);
    if (isAnnotated(line) && !d.annotator.running) link("redo", "重新标注", () => { void d.annotator.run(song, [line.id]); this.show("codex"); });
    const fav = d.library.favorites.has(`${song.id}/${line.id}`);
    x -= 7; this.heart(g, x, y + 7, fav, fav || this.hot("fav") ? t.accent : t.soft);
    this.spot({ id: "fav", x: x - 12, y: y - 5, w: 24, h: 24, act: () => { d.library.toggleFavorite(song, line); this.card.dirty = true; } });
    y += 22;
    const l = layRuby(g, cellsOf(song, line), max, 23, t.ja, 600);
    drawRuby(g, l, PAD, y, t.ja, t.ink, t.accent, 600);
    this.spot({ id: "say", x: 0, y, w, h: l.h, act: () => d.seekLine(i) });
    y += l.h + 5;
    if (line.zh) { font(g, 14, t.zh); g.fillStyle = t.ink; y += paragraph(g, line.zh, PAD, y, max, 22); }
    y += 10;
    if (!isAnnotated(line)) {
      font(g, 12.5, t.zh); g.fillStyle = t.soft;
      y += paragraph(g, "这一句还没有标注。让 Codex 写好读音、词义、句子结构和语法。", PAD, y, max, 20) + 10;
      this.button(g, t, "do-line", "标注整首", PAD, y, () => { void d.annotator.run(song); this.show("codex"); }, { busy: d.annotator.running });
      this.max.line = Math.max(0, y + 50 + sc - h);
      return;
    }
    const a = analysisOf(song, line);
    const title = (text: string) => { y += 8; font(g, 11, t.zh); g.fillStyle = t.accent; g.fillText(text, PAD, y + 11); const tw = g.measureText(text).width; g.fillStyle = t.faint; g.fillRect(PAD + tw + 10, y + 7, max - tw - 10, 0.7); y += 24; };

    title("词");
    let cx = PAD;
    for (const r of a.tokens) {
      const k = r.token;
      if (k.pos === "symbol") continue;
      font(g, 16, t.ja, 600); const w1 = g.measureText(k.text).width;
      font(g, 9.5, t.ja); const rd = k.reading && k.reading !== k.text ? k.reading : ""; const w2 = g.measureText(rd).width;
      font(g, 11.5, t.zh); const gl = fit(g, k.gloss ?? "", 120); const w3 = g.measureText(gl).width;
      font(g, 9.5, t.zh); const pos = `${POS_ZH[k.pos]}${k.jlpt ? ` ${k.jlpt}` : ""}`; const w4 = g.measureText(pos).width;
      const cw = Math.max(w1, w2, w3, w4) + 14;
      if (cx + cw > w - PAD && cx > PAD) { cx = PAD; y += 70; }
      g.strokeStyle = t.faint; g.lineWidth = 1; g.beginPath(); g.roundRect(cx, y, cw, 62, 6); g.stroke();
      g.textAlign = "center";
      const m = cx + cw / 2;
      font(g, 9.5, t.ja); g.fillStyle = t.accent; g.fillText(rd, m, y + 12);
      font(g, 16, t.ja, 600); g.fillStyle = t.ink; g.fillText(k.text, m, y + 28.5);
      font(g, 11.5, t.zh); g.fillStyle = t.ink; g.fillText(gl, m, y + 43.5);
      font(g, 9.5, t.zh); g.fillStyle = t.soft; g.fillText(pos, m, y + 56);
      g.textAlign = "left";
      cx += cw + 6;
    }
    y += 72;

    if (a.chunks.length) {
      title("句子怎么搭起来的");
      for (const c of a.chunks) {
        font(g, 10, t.zh); const rw = g.measureText(c.chunk.role).width + 12;
        g.fillStyle = t.wash; g.beginPath(); g.roundRect(PAD, y, rw, 17, 4); g.fill();
        g.fillStyle = t.accent; g.fillText(c.chunk.role, PAD + 6, y + 12.3);
        font(g, 14, t.ja, 600); g.fillStyle = t.ink; const jw = g.measureText(c.chunk.ja).width;
        g.fillText(fit(g, c.chunk.ja, max - rw - 10), PAD + rw + 9, y + 13.5);
        const zh = ([] as string[]).concat(c.chunk.zh ?? []).join("…");
        font(g, 12.5, t.zh); g.fillStyle = t.soft;
        if (zh) { if (rw + jw + 24 + g.measureText(zh).width < max) g.fillText(zh, PAD + rw + jw + 20, y + 13); else { y += 20; g.fillText(fit(g, zh, max), PAD, y + 13); } }
        y += 22;
        if (c.chunk.note) { font(g, 12, t.zh); g.fillStyle = t.soft; y += paragraph(g, c.chunk.note, PAD, y, max, 19) + 5; }
      }
    }
    const inflected = a.tokens.filter((r) => r.derivation?.ok && r.derivation.steps.length);
    if (inflected.length) {
      title("变形");
      for (const r of inflected) {
        font(g, 13.5, t.ja); g.fillStyle = t.ink;
        let dx = PAD;
        const put = (s: string, color: string, px = 13.5, f = t.ja) => { font(g, px, f); g.fillStyle = color; const tw = g.measureText(s).width; if (dx + tw > w - PAD && dx > PAD) { dx = PAD + 14; y += 21; } g.fillText(s, dx, y + 14); dx += tw + 6; };
        put(r.token.lemma!.text, t.soft);
        for (const s of r.derivation!.steps) { put("→", t.faint, 12, t.zh); put(s.text, t.ink); put(STEP_INFO[s.step].zh, t.accent, 10.5, t.zh); }
        y += 24;
      }
    }
    const points = a.grammar.filter((p) => p.point);
    if (points.length) {
      title("语法");
      for (const p of points) {
        font(g, 13.5, t.ja, 600); g.fillStyle = t.ink; g.fillText(p.point!.title, PAD, y + 13);
        const tw = g.measureText(p.point!.title).width;
        font(g, 11, t.zh); g.fillStyle = t.accent; g.fillText(fit(g, `${p.point!.zh}　${p.point!.level}`, max - tw - 12), PAD + tw + 10, y + 13);
        y += 21;
        font(g, 12, t.zh); g.fillStyle = t.soft;
        y += paragraph(g, p.note ?? p.point!.summary, PAD, y, max, 19) + 7;
      }
    }
    if (line.note) { title("还有"); font(g, 12.5, t.zh); g.fillStyle = t.ink; y += paragraph(g, line.note, PAD, y, max, 20); }
    this.max.line = Math.max(0, y + 16 + sc - h);
  }

  // ---------------------------------------------------------------- 标注

  private codex(g: G, t: Theme, h: number) {
    const d = this.desk, a = d.annotator, s = a.status, w = this.card.w, max = w - PAD * 2, sc = this.scroll.codex;
    let y = 16 - sc;
    if (!a.plan) return this.empty(g, t, h, "Codex", "这个系统上还没有它的 connector");
    // the plan
    font(g, 15, t.ja, 600); g.fillStyle = t.ink; g.fillText("Codex", PAD, y + 14);
    font(g, 11, t.zh); g.fillStyle = t.soft;
    const what = !s ? "正在查看…" : !s.installed ? "没有找到" : !s.signedIn ? "还没有登录" : `用你自己的套餐${s.plan ? `（${s.plan}）` : ""}`;
    g.fillText(what, PAD + 56, y + 13.5);
    y += 26;
    if (s && !s.installed) { y += paragraph(g, `先安装它：${a.plan.info.install ?? a.plan.info.get ?? ""}`, PAD, y, max, 19) + 8; this.button(g, t, "retry", "再看一次", PAD, y, () => void a.refresh()); y += 42; }
    else if (s && !s.signedIn) {
      if (s.error) { y += paragraph(g, s.error, PAD, y, max, 19) + 8; }
      this.button(g, t, "login", "在浏览器里登录", PAD, y, () => void a.login()); y += 42;
    }
    for (const q of s?.quota ?? []) {
      const name = !q.windowMinutes ? "额度" : q.windowMinutes >= 10080 ? "一周" : q.windowMinutes >= 1440 ? `${Math.round(q.windowMinutes / 1440)} 天` : `${Math.round(q.windowMinutes / 60)} 小时`;
      font(g, 11, t.zh); g.fillStyle = t.soft; g.fillText(name, PAD, y + 9);
      const bx = PAD + 50, bw = max - 50 - 122;
      g.fillStyle = t.faint; g.beginPath(); g.roundRect(bx, y + 3, bw, 4, 2); g.fill();
      g.fillStyle = t.accent; g.beginPath(); g.roundRect(bx, y + 3, Math.max(3, bw * clamp(q.used)), 4, 2); g.fill();
      g.textAlign = "right"; g.fillStyle = t.soft;
      const when = q.resetsAt ? new Date(q.resetsAt) : null;
      const at = when ? `${when.toDateString() === new Date().toDateString() ? "" : `${when.getMonth() + 1}/${when.getDate()} `}${when.getHours()}:${String(when.getMinutes()).padStart(2, "0")} 重置` : "";
      g.fillText(`${Math.round(q.used * 100)}%　${at}`, w - PAD, y + 9); g.textAlign = "left";
      y += 19;
    }
    y += 12;
    g.fillStyle = t.faint; g.fillRect(PAD, y, max, 0.7); y += 16;

    // the song, a dab for each line
    const job = a.job, song: Song | null = (job && a.running ? d.library.get(job.songId)?.song : this.view.song) ?? null;
    if (!song) { font(g, 12.5, t.zh); g.fillStyle = t.soft; paragraph(g, "放一首歌，或者在曲目里选一首，这里就能请 Codex 标注它：读音、翻译、分词、句子结构和语法，每一句都要通过 Kotone 的校验才会保存。", PAD, y, max, 21); this.max.codex = 0; return; }
    font(g, 15, t.ja, 600); g.fillStyle = t.ink; g.fillText(fit(g, song.title, 230), PAD, y + 13);
    const done = song.lines.filter(isAnnotated).length;
    font(g, 11.5, t.zh); g.fillStyle = t.soft; g.textAlign = "right"; g.fillText(`${done} / ${song.lines.length} 行`, w - PAD, y + 13); g.textAlign = "left";
    y += 28;
    const states = job?.songId === song.id ? job.lines : null;
    const per = 16, gap = 5, cell = (max + gap) / per - gap;
    song.lines.forEach((line: Line, i) => {
      const cx = PAD + (i % per) * (cell + gap), cy = y + Math.floor(i / per) * (cell + gap);
      const st: LineState | "old" | "none" = (states?.get(line.id) as LineState | undefined) ?? (isAnnotated(line) ? "old" : "none");
      this.dab(g, t, cx, cy, cell, st, i);
      this.spot({ id: `dab-${i}`, x: cx, y: cy, w: cell, h: cell, act: () => { this.pinned = i; this.show("line"); } });
    });
    y += Math.ceil(song.lines.length / per) * (cell + gap) + 8;
    const hovered = /^dab-(\d+)$/.exec(this.card.hover ?? "");
    font(g, 12, t.ja); g.fillStyle = t.soft;
    if (hovered && song.lines[+hovered[1]]) g.fillText(fit(g, song.lines[+hovered[1]].ja, max), PAD, y + 12);
    else if (job && job.songId === song.id && job.said) { font(g, 11.5, t.zh); g.fillText(fit(g, job.said.replace(/\s+/g, " "), max), PAD, y + 12); }
    y += 28;
    if (a.running) this.button(g, t, "stop", job!.stopped ? "正在停下…" : "停下", PAD, y, () => a.stop(), { quiet: true, busy: job!.stopped });
    else {
      let x = PAD;
      if (done < song.lines.length && song.id !== "yoake-no-tayori") x += this.button(g, t, "go", `标注${done ? "余下 " : "整首 "}${song.lines.length - done} 行`, x, y, () => void a.run(song), { busy: !s?.signedIn }) + 8;
      this.button(g, t, "fast", a.fast ? "快速 · 开" : "快速 · 关", x, y, () => { a.fast = !a.fast; this.card.dirty = true; }, { quiet: true });
    }
    y += 40;
    if (job && !a.running && job.songId === song.id) {
      const secs = Math.round((job.finishedAt! - job.startedAt) / 1000);
      font(g, 12, t.zh); g.fillStyle = job.failure ? t.accent : t.soft;
      y += paragraph(g, job.failure ? `停下了：${job.failure}` : `${job.stopped ? "已停下，" : ""}写好 ${job.saved} 行，用了 ${secs} 秒${job.saved < job.total && !job.stopped ? `；${job.total - job.saved} 行两次都没通过校验，留着下次` : ""}。`, PAD, y, max, 19) + 6;
    }
    font(g, 11, t.zh); g.fillStyle = t.soft; g.globalAlpha = 0.8;
    y += paragraph(g, "Codex 只能调用本应用给它的三个工具，不能读写文件、执行命令或上网。译文都是它自己写的。", PAD, y, max, 17);
    g.globalAlpha = 1;
    this.max.codex = Math.max(0, y + 14 + sc - h);
  }

  private dab(g: G, t: Theme, x: number, y: number, s: number, st: LineState | "old" | "none", i: number) {
    const hot = this.hot(`dab-${i}`);
    const wob = ((i * 7919) % 13) / 13 - 0.5;
    g.save();
    g.translate(x + s / 2, y + s / 2); g.rotate(wob * 0.5);
    g.beginPath(); g.ellipse(0, 0, s * (0.44 + wob * 0.05), s * (0.38 - wob * 0.05), 0, 0, 7);
    if (st === "old" || st === "saved") { g.fillStyle = st === "saved" ? t.accent : t.ink; g.globalAlpha = st === "old" ? 0.82 : 1; g.fill(); }
    else if (st === "writing" || st === "checking") { g.fillStyle = t.wash; g.fill(); g.strokeStyle = t.accent; g.lineWidth = 1.6; g.stroke(); }
    else if (st === "wrong" || st === "skipped") { g.strokeStyle = t.accent; g.lineWidth = 1.2; g.setLineDash([2, 2]); g.stroke(); }
    else { g.strokeStyle = t.faint; g.lineWidth = 1.2; g.stroke(); }
    if (hot) { g.globalAlpha = 1; g.strokeStyle = t.accent; g.lineWidth = 1.4; g.setLineDash([]); g.stroke(); }
    g.restore();
  }
}
