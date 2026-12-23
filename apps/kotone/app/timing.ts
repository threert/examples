// When each sound of a line is sung. A song file only times the start of a line, so the sounds inside it
// are spread by mora, the unit Japanese is sung in: 「夜(よる)」 lasts twice as long as 「に」.
import { analysisOf } from "../../../vendor/kotone/core/library.ts";
import { hasKanji } from "../../../vendor/kotone/core/kana.ts";
import type { Line, Song } from "../../../vendor/kotone/core/types.ts";

/** One piece of a line that is drawn, read and sung as a unit. */
export interface Cell {
  text: string;
  ruby?: string;
  /** which token it belongs to, -1 for spaces and lines without annotation */
  token: number;
  /** when it is sung, 0..1 of the line's singing time */
  a: number;
  b: number;
}

const SMALL = /[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]/;
const SILENT = /[\s　、。，．,.!！?？「」『』（）()…・〜～"“”'’\-—]/;

/** Morae in kana; a kanji without a reading counts two, a Latin word by its vowels. */
export function morae(s: string): number {
  if (/^[\p{Script=Latin}'’]+$/u.test(s)) return Math.max(1, (s.match(/[aeiouy]+/gi) ?? []).length);
  let n = 0;
  for (const ch of s) n += SILENT.test(ch) || SMALL.test(ch) ? 0 : hasKanji(ch) ? 2 : 1;
  return n;
}

const cache = new WeakMap<Line, Cell[]>();

export function cellsOf(song: Song, line: Line): Cell[] {
  const known = cache.get(line);
  if (known) return known;
  const cells: Cell[] = [];
  const add = (text: string, token: number, ruby?: string) => {
    if (ruby) return void cells.push({ text, ruby, token, a: 0, b: 0 });
    // Latin words stay whole; everything else is a cell a character
    for (const part of text.match(/[\p{Script=Latin}\d'’]+|[\s\S]/gu) ?? []) cells.push({ text: part, token, a: 0, b: 0 });
  };
  const tokens = line.tokens?.length ? analysisOf(song, line).tokens.filter((t) => t.start >= 0) : [];
  let at = 0;
  for (const t of tokens) {
    if (t.start > at) add(line.ja.slice(at, t.start), -1);
    for (const r of t.ruby) add(r.text, t.index, r.ruby);
    at = t.end;
  }
  if (at < line.ja.length) add(line.ja.slice(at), -1);

  const total = cells.reduce((n, c) => n + morae(c.ruby ?? c.text), 0) || 1;
  let sung = 0;
  for (const c of cells) {
    c.a = sung / total;
    sung += morae(c.ruby ?? c.text);
    c.b = sung / total;
  }
  cache.set(line, cells);
  return cells;
}

/** The slowest a mora is sung before the rest of the gap must be a pause (s) */
const SLOWEST = 0.3;

/** How long the singing of a line takes: up to the next line, unless a break follows. */
export function singing(song: Song, i: number, duration: number): number {
  const line = song.lines[i];
  const next = song.lines.slice(i + 1).find((l) => l.time !== undefined)?.time ?? duration;
  const gap = Math.max(0.4, (next || (line.time ?? 0) + 6) - (line.time ?? 0));
  const n = cellsOf(song, line).reduce((k, c) => k + morae(c.ruby ?? c.text), 0);
  return Math.min(gap * 0.96, n * SLOWEST + 0.35);
}

/** The line being sung at `t`: the last that has begun, -1 before the first. */
export function lineAt(song: Song, t: number): number {
  let at = -1;
  for (let i = 0; i < song.lines.length; i++) {
    const s = song.lines[i].time;
    if (s === undefined) return -1;
    if (s <= t + 0.02) at = i;
    else break;
  }
  return at;
}
