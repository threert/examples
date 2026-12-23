// The song library, shared with the Kotone app: the same folder, the same files. This app may be open
// next to it, so every write reads the file again first and changes only what it means to.
import { fetchLyrics, searchLyrics, sourceNote, type Http } from "../../../vendor/kotone/core/lyrics/index.ts";
import { downloadCover, findCover } from "../../../vendor/kotone/core/lyrics/cover.ts";
import { baseTitle } from "../../../vendor/kotone/core/lyrics/index.ts";
import { coverAt, lyricsFor, sure } from "../../../vendor/kotone/core/catalog.ts";
import { skeletonLines } from "../../../vendor/kotone/core/lrc.ts";
import { isAnnotated } from "../../../vendor/kotone/core/analyze.ts";
import type { Favorites, Line, Song } from "../../../vendor/kotone/core/types.ts";
import { connect } from "./host.ts";

export interface Entry {
  song: Song;
  annotated: number;
  spotify: string | null;
  duration: number | null;
}

/** What identifies something that is playing */
export interface Playing { title: string; artist: string; duration: number; track: string | null; artwork: string | null }

const folder = connect.has("library") ? connect.folder("library") : null;
const http: Http = async (r) => connect.service("lyrics").request(r);
const parse = <T,>(text: string | null, or: T): T => { try { return text ? JSON.parse(text) : or; } catch { return or; } };

export class Library {
  entries: Entry[] = [];
  favorites = new Set<string>();
  private stamp = "";
  private covers = new Map<string, Promise<ImageBitmap | null>>();
  private backedUp = new Set<string>();

  /** Read what changed on disk; true when something did. `links`: tracks this app has learnt itself */
  load(links: Record<string, string>): boolean {
    if (!folder) return false;
    let stamp = "";
    const dirs = safe(() => folder.entries("songs"), []).filter((d) => d.dir);
    const files = dirs.map((d) => ({ id: d.name, file: safe(() => folder.entries(`songs/${d.name}`), []).find((f) => f.name === "song.json") })).filter((d) => d.file);
    const rest = safe(() => folder.entries(""), []).filter((f) => !f.dir);
    stamp = [...files.map((f) => `${f.id}:${f.file!.modified}:${f.file!.size}`), ...rest.map((f) => `${f.name}:${f.modified}`)].join("|") + JSON.stringify(links);
    if (stamp === this.stamp) return false;
    this.stamp = stamp;
    const state = parse<{ spotify?: Record<string, string> }>(folder.text("state.json"), {});
    const known = new Map(this.entries.map((e) => [e.song.id, e]));
    this.entries = [];
    for (const { id } of files) {
      const song = parse<Song | null>(folder.text(`songs/${id}/song.json`), null) ?? known.get(id)?.song;
      if (!song?.lines?.length || !song.title) continue;
      this.entries.push({ song, annotated: song.lines.filter(isAnnotated).length, spotify: links[song.id] ?? state.spotify?.[song.id] ?? null, duration: known.get(id)?.duration ?? null });
    }
    this.entries.sort((a, b) => a.song.artist.localeCompare(b.song.artist, "ja") || a.song.title.localeCompare(b.song.title, "ja"));
    this.favorites = new Set(parse<Favorites>(folder.text("favorites.json"), { version: 1, lines: [] }).lines.map((l) => `${l.songId}/${l.lineId}`));
    return true;
  }

  get(id: string): Entry | undefined { return this.entries.find((e) => e.song.id === id); }

  cover(id: string): Promise<ImageBitmap | null> {
    let c = this.covers.get(id);
    if (!c) {
      const bytes = folder && (safe(() => folder.bytes(`songs/${id}/cover.jpg`), null) ?? safe(() => folder.bytes(`songs/${id}/cover.png`), null));
      c = bytes ? decode(new Uint8Array(bytes)) : Promise.resolve(null);
      this.covers.set(id, c);
    }
    return c;
  }

  /** the art of something that is not in the library */
  async artwork(url: string): Promise<ImageBitmap | null> {
    const c = await downloadCover(http, url, "spotify").catch(() => null);
    return c && decode(c.bytes);
  }

  toggleFavorite(song: Song, line: Line) {
    if (!folder) return;
    const f = parse<Favorites>(folder.text("favorites.json"), { version: 1, lines: [] });
    const key = `${song.id}/${line.id}`;
    const has = f.lines.some((l) => `${l.songId}/${l.lineId}` === key);
    f.lines = has ? f.lines.filter((l) => `${l.songId}/${l.lineId}` !== key) : [...f.lines, { songId: song.id, lineId: line.id, ja: line.ja, addedAt: new Date().toISOString() }];
    folder.write("favorites.json", JSON.stringify(f, null, 2) + "\n");
    if (has) this.favorites.delete(key); else this.favorites.add(key);
  }

  /** Save annotated lines into the song as it is on disk now. */
  saveLines(songId: string, lines: Line[]): Song | null {
    if (!folder) return null;
    const path = `songs/${songId}/song.json`;
    const before = folder.text(path);
    const song = parse<Song | null>(before, null) ?? this.get(songId)?.song;
    if (!song) return null;
    if (before && !this.backedUp.has(songId)) { folder.write(`${path}.bak`, before); this.backedUp.add(songId); }
    const fresh = new Map(lines.map((l) => [l.id, l]));
    // the text is what identifies a line: if the lyrics were replaced meanwhile, the annotation does not apply
    const next: Song = { ...song, lines: song.lines.map((l) => { const n = fresh.get(l.id); return n && n.ja === l.ja ? { ...n, ...(l.time !== undefined ? { time: l.time } : {}) } : l; }) };
    folder.write(path, JSON.stringify(next, null, 2) + "\n");
    const e = this.get(songId);
    if (e) { e.song = next; e.annotated = next.lines.filter(isAnnotated).length; }
    return next;
  }

  /** Find the lyrics and the cover of what is playing, and keep them. Throws with words for the user. */
  async add(want: Playing): Promise<Song> {
    if (!folder) throw new Error("这台电脑上没有可写的曲库");
    const title = baseTitle(want.title) || want.title;
    const { hits, failed } = await searchLyrics(http, `${title} ${want.artist}`);
    const found = lyricsFor(hits, want).filter((h) => sure(h, want));
    if (!found.length) throw new Error(failed.length && !hits.length ? "歌词服务都没有回应，稍后再试" : "没有找到这首歌的歌词");
    let last: unknown = null;
    // the best hit may be a version without timing: look for one with it, keep the first otherwise
    let lyrics: Awaited<ReturnType<typeof fetchLyrics>> | null = null;
    let from = found[0];
    for (const hit of found.slice(0, 6)) {
      try {
        const l = await fetchLyrics(http, `${hit.source}:${hit.id}`);
        if (!lyrics || (l.synced && !lyrics.synced)) { lyrics = l; from = hit; }
        if (lyrics.synced) break;
      } catch (e) { last = e; }
    }
    if (!lyrics) throw last instanceof Error ? last : new Error("歌词下载失败");
    const id = `${from.source}-${from.id}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const existing = this.get(id)?.song;
    const song: Song = { version: 1, id, title, artist: from.artist || want.artist, source: sourceNote(lyrics), lines: skeletonLines(lyrics.lines, existing?.lines ?? []).lines };
    const cover = (want.artwork && (await downloadCover(http, want.artwork, "spotify"))) || (from.cover && (await downloadCover(http, coverAt(from.cover, 640), from.source))) ||
      (await findCover(http, { title, artist: want.artist, duration: want.duration, ref: lyrics.ref } as Parameters<typeof findCover>[1]).catch(() => null));
    if (cover) folder.write(`songs/${id}/cover.${cover.type}`, cover.bytes);
    folder.write(`songs/${id}/song.json`, JSON.stringify(song, null, 2) + "\n");
    this.covers.delete(id);
    this.stamp = "";
    return song;
  }

  reveal(id?: string) { folder?.reveal(id ? `songs/${id}` : ""); }
}

const safe = <T,>(f: () => T, or: T): T => { try { return f(); } catch { return or; } };
const decode = (b: Uint8Array): Promise<ImageBitmap | null> => createImageBitmap(new Blob([b as BlobPart])).catch(() => null);
