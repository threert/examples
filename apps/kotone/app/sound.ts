// The sound the stages move to. With the user's leave it is Spotify's own, as levels in 24 bands from the
// connector's tap. Without it, the rhythm of the words: a pulse on every sound as it is sung.
import type { AppAudio } from "../../../vendor/ThreeRT/runtime/js/connect.ts";
import { clamp, connect, damp } from "./host.ts";
import { cellsOf } from "./timing.ts";
import { BANDS, HISTORY, type View } from "./stage.ts";

export class Sound {
  private audio: AppAudio | null = null;
  private heardAt = -1e9;
  private readonly raw = new Float32Array(BANDS);
  private pulse = 0;
  private last = "";
  private tick = 0;
  private quiet = 0;

  get listening() { return !!this.audio; }
  /** false while the tap runs but nothing comes: paused, or macOS has not been given permission */
  hears(t: number) { return t - this.heardAt < 4000; }

  /** start or stop listening; the reason when it cannot */
  listen(on: boolean): string | null {
    this.audio?.close();
    this.audio = null;
    if (!on) return null;
    try { this.audio = connect.app("spotify").listen(); return null; } catch (e) { return (e as Error).message; }
  }

  frame(v: View, dt: number, t: number, silent: boolean) {
    let level = 0;
    const real = this.audio && !silent && v.playing;
    if (real) {
      level = clamp(this.audio!.levels(this.raw) * 1.15);
      if (level > 0.002) this.heardAt = t;
    }
    if (real && this.hears(t)) {
      for (let i = 0; i < BANDS; i++) v.bands[i] = this.raw[i] > v.bands[i] ? this.raw[i] : damp(v.bands[i], this.raw[i], 9, dt);
      v.level = level > v.level ? level : damp(v.level, level, 6, dt);
    } else {
      // the voice's rhythm: which sound is being sung now?
      const line = v.song && v.line >= 0 ? v.song.lines[v.line] : null;
      const cells = line ? cellsOf(v.song!, line) : [];
      const i = cells.findIndex((c) => v.sung >= c.a && v.sung < c.b);
      const key = i >= 0 ? `${v.line}/${i}` : "";
      if (key && key !== this.last && v.playing) this.pulse = i === 0 ? 1 : 0.55 + 0.3 * ((cells[i].text.codePointAt(0)! * 7) % 10) / 10;
      this.last = key;
      this.pulse = damp(this.pulse, 0, 4.2, dt);
      v.level = damp(v.level, this.pulse * 0.75 * v.life, 16, dt);
      const seed = (cells[i]?.text.codePointAt(0) ?? 1) * 0.37;
      for (let b = 0; b < BANDS; b++) {
        const x = b / (BANDS - 1);
        const shape = (0.35 + 0.65 * Math.abs(Math.sin(b * 1.7 + seed))) * (1 - 0.55 * x);
        v.bands[b] = damp(v.bands[b], v.level * shape * 1.25 + 0.05 * v.life * (1 - x), 11, dt);
      }
    }
    // the past seconds, for what travels: 60 steps a second whatever the frame rate
    const h = v.history.image.data as Uint8Array;
    this.tick += dt * 60;
    const n = Math.min(HISTORY, Math.floor(this.tick));
    this.tick -= n;
    if (n) {
      h.copyWithin(n * 4, 0, (HISTORY - n) * 4);
      for (let i = 0; i < n; i++) h[i * 4] = 255 * clamp(v.level);
      this.quiet = v.level > 0.004 ? 0 : this.quiet + n;
      if (this.quiet < HISTORY * 2) v.history.needsUpdate = true;
    }
    const m = v.bandsMap.image.data as Uint8Array;
    for (let b = 0; b < BANDS; b++) m[b * 4] = 255 * clamp(v.bands[b]);
    v.bandsMap.needsUpdate = true;
  }

  /** rings still on the water */
  get busy() { return this.quiet < HISTORY; }
}
