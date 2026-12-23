// What is playing, as this app sees it: Spotify, followed through its connector, or a song from the
// library run silently on a clock of our own (no Spotify, or a song it has not played yet).
import { songForTrack } from "../../../vendor/kotone/core/spotify.ts";
import type { Song } from "../../../vendor/kotone/core/types.ts";
import type { PlayerConnector } from "../../../vendor/ThreeRT/runtime/js/connect.ts";
import { connect, clamp, now } from "./host.ts";
import { DEMO, DEMO_LENGTH } from "./demo.ts";
import type { Library, Playing } from "./library.ts";
import { singing } from "./timing.ts";

export type Order = "list" | "one" | "shuffle";
export const ORDERS: { id: Order; zh: string }[] = [{ id: "list", zh: "顺序播放" }, { id: "one", zh: "单曲循环" }, { id: "shuffle", zh: "随机播放" }];

interface Silent { song: Song; duration: number; base: number; at: number; playing: boolean }

export class Player {
  readonly spotify: PlayerConnector | null = connect.has("spotify") ? connect.player("spotify") : null;
  song: Song | null = null;
  order: Order = "list";
  /** tracks learnt by hearing them: song id → spotify:track:… */
  links: Record<string, string> = {};
  onChange: () => void = () => {};
  onLink: () => void = () => {};
  onError: (e: Error) => void = () => {};
  private silent: Silent | null = null;
  /** the library song we asked Spotify for: only then is the next one ours to choose */
  private ours: string | null = null;
  private turning = 0;

  constructor(private readonly library: Library) {}

  start() {
    this.spotify?.follow(() => this.heard());
    if (!this.spotify) this.onChange();
  }

  /** Spotify told us something */
  private heard() {
    const s = this.spotify!.state;
    if (s.playing && this.silent) this.silent = null; // sound wins over the silent run
    this.match();
    if (s.running && this.ours && this.song?.id !== this.ours && s.track) this.ours = null; // the user chose something else there
    this.onChange();
  }

  /** find the playing track in the library */
  match() {
    if (this.silent) { this.song = this.library.get(this.silent.song.id)?.song ?? this.silent.song; return; }
    const s = this.spotify?.state;
    if (!s?.track) { this.song = null; return; }
    const refs = this.library.entries.map((e) => ({ id: e.song.id, title: e.song.title, artist: e.song.artist, spotify: e.spotify }));
    const hit = songForTrack(refs, { trackId: s.track, name: s.title, artist: s.artist, duration: s.duration });
    const entry = hit && this.library.get(hit.id);
    this.song = entry ? entry.song : null;
    if (!entry) return;
    entry.duration = s.duration;
    if (!hit.linked && entry.spotify !== s.track) {
      entry.spotify = s.track;
      this.links[entry.song.id] = s.track;
      this.onLink();
    }
  }

  get isSilent() { return !!this.silent; }
  get playing(): boolean { return this.silent ? this.silent.playing : !!this.spotify?.state.playing; }
  get duration(): number { return this.silent ? this.silent.duration : (this.spotify?.state.duration ?? 0); }
  get position(): number {
    const s = this.silent;
    if (!s) return this.spotify?.position() ?? 0;
    return clamp(s.base + (s.playing ? (now() - s.at) / 1000 : 0), 0, s.duration);
  }
  get what(): Playing | null {
    if (this.silent) return { title: this.silent.song.title, artist: this.silent.song.artist, duration: this.silent.duration, track: null, artwork: null };
    const s = this.spotify?.state;
    return s?.track ? { title: s.title, artist: s.artist, duration: s.duration, track: s.track, artwork: s.artwork } : null;
  }

  /** called every frame while something plays: what to do at the end of a song */
  tick() {
    if (!this.playing || !this.duration) return;
    const left = this.duration - this.position;
    if (this.silent) {
      if (left <= 0.01) void this.follow(1);
      return;
    }
    // a moment before Spotify would go on to something of its own
    if (this.ours && this.song?.id === this.ours && left < 0.7 && now() - this.turning > 5000) {
      this.turning = now();
      setTimeout(() => void this.follow(1), Math.max(0, left * 1000 - 250));
    }
  }

  /** the song after (or before) this one, by the order chosen */
  private follow(step: 1 | -1, asked = false): Promise<void> {
    const list = this.library.entries;
    const id = this.song?.id ?? this.ours;
    const i = list.findIndex((e) => e.song.id === id);
    if (this.silent && (i < 0 || !list.length)) return this.run(this.silent.song, 0);
    if (!list.length) return Promise.resolve();
    if (this.order === "one" && !asked) return this.playSong(list[Math.max(0, i)].song.id);
    let k = (i + step + list.length) % list.length;
    if (this.order === "shuffle" && list.length > 1) do k = Math.floor(Math.random() * list.length); while (k === i);
    return this.playSong(list[k].song.id);
  }

  /** Play a library song: in Spotify if we know its track there, silently otherwise. */
  async playSong(id: string, at?: number) {
    const e = this.library.get(id);
    if (!e) return;
    if (e.spotify && this.spotify) {
      this.silent = null;
      this.ours = id;
      await this.try(this.spotify.play(e.spotify, at));
    } else await this.run(e.song, at ?? 0);
  }

  /** a song without sound, at the pace of its lyrics */
  async run(song: Song, at = 0) {
    if (this.spotify?.state.playing) await this.try(this.spotify.pause());
    const last = song.lines.length - 1;
    const duration = song === DEMO ? DEMO_LENGTH : this.library.get(song.id)?.duration ?? (song.lines[last].time ?? 0) + singing(song, last, 0) + 8;
    this.silent = { song, duration, base: at, at: now(), playing: true };
    this.match();
    this.onChange();
  }

  async toggle() {
    const s = this.silent;
    if (s) {
      s.base = this.position; s.at = now(); s.playing = !s.playing;
      this.onChange();
    } else if (this.spotify) await this.try(this.spotify.toggle());
  }

  async seek(t: number) {
    t = clamp(t, 0, Math.max(0, this.duration - 0.5));
    if (this.silent) { this.silent.base = t; this.silent.at = now(); this.onChange(); }
    else if (this.spotify) await this.try(this.spotify.seek(t));
  }

  /** within the library while we are in it, else Spotify's own queue */
  async skip(step: 1 | -1) {
    if (step < 0 && this.position > 3.5) return this.seek(0);
    if (this.silent || this.ours) return this.follow(step, true);
    if (this.spotify) await this.try(step > 0 ? this.spotify.next() : this.spotify.previous());
  }

  private async try(p: Promise<unknown>) {
    try { await p; } catch (e) { this.onError(e as Error); }
  }
}
