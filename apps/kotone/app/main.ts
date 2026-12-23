// Kotone 三景: a Japanese song on one of three small stages that live on the desktop. Spotify plays it,
// the lyrics come with furigana, translation and grammar, and Codex, on the user's own plan, writes the
// annotations. The stage is all there is of the window: everything around it is the desktop.
//
//   drag the stage         move it                    scroll / click a line   the pane
//   double-click           open or close the pane     right button            the menu
//   space                  play, pause                ← →                     a line back, on
//   ⌘← ⌘→                  the song before, after     1 2 3 0                 彗星 夜行 群青, by the song
//   L                      the pane                   D                       desktop lyrics
//   F                      keep this line             T                       stay on top
//
// Frames are drawn only while something moves: a paused song costs nothing.
import * as THREE from "three/webgpu";
import type { Song } from "../../../vendor/kotone/core/types.ts";
import { Annotator } from "./annotate.ts";
import { DEMO, DEMO_LENGTH } from "./demo.ts";
import { canvas, clamp, connect, damp, desktop, now, sys } from "./host.ts";
import { Library } from "./library.ts";
import { ORDERS, Player } from "./player.ts";
import { Sound } from "./sound.ts";
import { BlueStage } from "./skins/blue.ts";
import { CometStage } from "./skins/comet.ts";
import { NightStage } from "./skins/night.ts";
import { STRIP, StripStage } from "./skins/strip.ts";
import { BANDS, dataMap, HISTORY, pixelCamera, type Stage, type StageId, type View, type Zone } from "./stage.ts";
import { lineAt, singing } from "./timing.ts";
import { Menu, Note, type Item } from "./ui/menu.ts";
import { PAGES, Panel, type Page } from "./ui/panel.ts";
import type { Card, Spot } from "./ui/card.ts";

const FULL = { w: 1180, h: 680 };
const PANE_W = 404;

interface Settings { stage: StageId | "auto"; pane: Page | null; strip: boolean; top: boolean; listen: boolean; order: string; fast: boolean; codexPath: string; links: Record<string, string> }
const DEFAULTS: Settings = { stage: "auto", pane: "lyrics", strip: false, top: false, listen: false, order: "list", fast: true, codexPath: "", links: {} };

/** A song belongs to a stage: by name for the three these were made for, by the colour of its cover for all others. */
function stageFor(title: string, cover: ImageBitmap | null): StageId {
  if (/群青|ブルー|blue|青/i.test(title)) return "blue";
  if (/夜に駆ける|夜|running/i.test(title)) return "night";
  if (/彗星|星|雨|海/.test(title)) return "comet";
  if (!cover) return "comet";
  const c = new OffscreenCanvas(16, 16), g = c.getContext("2d")!;
  g.drawImage(cover as any, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  let warm = 0, teal = 0, deep = 0;
  for (let i = 0; i < d.length; i += 4) {
    const [r, gr, b] = [d[i], d[i + 1], d[i + 2]], sat = Math.max(r, gr, b) - Math.min(r, gr, b);
    if (sat > 28) { if (r > b && r >= gr) warm += sat; else if (gr >= b * 0.92) teal += sat; else deep += sat; }
    else teal += 8;
  }
  return warm > teal && warm > deep ? "night" : deep > teal ? "blue" : "comet";
}

async function main() {
  const info = desktop.info();
  const scene = info.scene ?? ""; // "demo", "demo:night:12.5" (a stage and a moment), for tests and pictures
  const saved: Settings = { ...DEFAULTS, ...safeParse(desktop.readConfig()) };
  const dpr = window.devicePixelRatio || 1;
  let W = innerWidth, H = innerHeight;

  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(dpr);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // the stages write screen colours themselves
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  await renderer.init();

  const library = new Library();
  const player = new Player(library);
  player.links = saved.links;
  player.order = ORDERS.find((o) => o.id === saved.order)?.id ?? "list";
  const annotator = new Annotator(library);
  annotator.fast = saved.fast;
  if (annotator.plan) annotator.plan.path = saved.codexPath;
  const sound = new Sound();

  const v: View = {
    song: null, title: "", artist: "", t: 0, duration: 0, progress: 0, playing: false, line: -1, sung: 0, life: 0, clock: 0,
    bands: new Float32Array(BANDS), level: 0, history: dataMap(HISTORY), bandsMap: dataMap(BANDS), cover: null, coverKey: "", hover: 0, pointer: { x: 0, y: 0 },
  };

  // ---- the stage, and the one it dissolves from
  const make = (id: StageId): Stage => (id === "night" ? new NightStage(dpr, v.bandsMap) : id === "blue" ? new BlueStage(dpr, v.bandsMap) : new CometStage(dpr, v.history));
  const kept = new Map<StageId, Stage>();
  const stageOf = (id: StageId) => { let s = kept.get(id); if (!s) kept.set(id, (s = make(id))); return s; };
  let stage: Stage = stageOf(saved.stage === "auto" ? "comet" : saved.stage);
  let before: Stage | null = null;
  let strip: StripStage | null = null;
  function setStage(id: StageId) {
    if (strip) { if (strip.theme !== stageOf(id).theme) { strip.dispose(); stage = strip = new StripStage(dpr, stageOf(id).theme, id); } inkOf = id; return; }
    inkOf = id;
    const next = stageOf(id);
    if (next === stage) return;
    before = stage;
    stage = next;
    stage.fade.value = 0;
    placePane();
    wake();
  }
  let inkOf: StageId = stage.id as StageId;
  const wanted = () => (saved.stage === "auto" ? (v.title ? stageFor(v.title, v.cover) : inkOf) : saved.stage);

  // ---- cards over it
  const hud = new THREE.Scene();
  let camera = pixelCamera(W, H); // px from the top left, for the stage and the cards alike
  const menu = new Menu(dpr), note = new Note(dpr);
  let adding: string | null = null;
  const panel = new Panel(dpr, {
    library, player, annotator,
    get adding() { return adding; },
    seekLine: (i) => seekLine(i),
    addCurrent: () => void addCurrent(),
    close: () => setPane(null),
  });
  for (const c of [panel.card, note.card, menu.card]) hud.add(c.group);
  const cards: Card[] = [menu.card, panel.card];
  if (saved.pane) panel.page = saved.pane;
  let paneOpen = !!saved.pane;
  let paneWas: Page = saved.pane ?? "lyrics";
  function placePane() { if (!strip) panel.card.place(stage.dock.x, stage.dock.y, PANE_W, stage.dock.h); }
  function setPane(p: Page | null) {
    if (strip) return;
    if (p) { panel.show(p); paneWas = p; }
    paneOpen = !!p;
    if (paneOpen) {
      if (panel.page === "codex" && !annotator.status) void annotator.refresh();
      roomForPane();
    }
    save();
    wake();
  }
  /** the pane opens to the right: if the screen ends there, the window moves over */
  function roomForPane() {
    const f = desktop.windowFrame(), s = desktop.screen();
    if (!f || !s) return;
    const over = f[0] + panel.card.x + PANE_W + 16 - (s.visible[0] + s.visible[2]);
    if (over > 0 && f[0] >= s.visible[0]) desktop.setFrame(Math.max(s.visible[0] - 40, f[0] - over), f[1], f[2], f[3]);
  }
  placePane();

  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      Object.assign(saved, { pane: strip ? saved.pane : paneOpen ? panel.page : null, order: player.order, fast: annotator.fast, links: player.links, strip: !!strip });
      desktop.writeConfig(JSON.stringify(saved, null, 2));
    }, 400) as unknown as number;
  }
  const say = (text: string, ms?: number) => { note.say(text, now(), ms); wake(); };

  // ---- the desktop lyrics: another window shape, the same song
  let home: [number, number] | null = null;
  function setStrip(on: boolean) {
    if (on === !!strip) return;
    const f = desktop.windowFrame(), s = desktop.screen();
    if (on) {
      strip = new StripStage(dpr, stageOf(inkOf).theme, inkOf);
      stage = strip; before = null; menu.close();
      if (f) home = [f[0], f[1]];
      if (s) { const [x, y, w, h] = s.visible; desktop.setFrame(x + (w - STRIP.w) / 2, y + h - STRIP.h - 18, STRIP.w, STRIP.h); }
      desktop.setOnTop(true); // that is the point of it
    } else {
      strip!.dispose(); strip = null;
      stage = stageOf(inkOf); stage.fade.value = 1;
      if (f && s) { const at = home ?? [s.visible[0] + (s.visible[2] - FULL.w) / 2, s.visible[1] + (s.visible[3] - FULL.h) / 2]; desktop.setFrame(at[0], at[1], FULL.w, FULL.h); }
      desktop.setOnTop(saved.top);
      placePane();
    }
    save();
    wake();
  }
  addEventListener("resize", () => {
    W = innerWidth; H = innerHeight;
    renderer.setSize(W, H, false);
    camera = pixelCamera(W, H);
    wake();
  });

  // ---- the song
  let coverFor = "\0";
  function follow() {
    const what = player.what, song = player.song;
    v.song = song;
    v.title = song?.title ?? what?.title ?? "";
    v.artist = song?.artist ?? what?.artist ?? "";
    const key = song ? `song/${song.id}` : what?.artwork ? `art/${what.artwork}` : "";
    if (key !== coverFor) {
      coverFor = key;
      const got = song && song !== DEMO ? library.cover(song.id).then((c) => c ?? (what?.artwork ? library.artwork(what.artwork) : null)) : what?.artwork ? library.artwork(what.artwork) : Promise.resolve(null);
      void got.then((c) => { if (coverFor !== key) return; v.cover = c; v.coverKey = key; setStage(wanted()); wake(); });
    }
    wake();
  }
  player.onChange = () => { follow(); panel.card.dirty = true; };
  player.onLink = save;
  player.onError = (e) => {
    const code = (e as Error & { code?: string }).code;
    say(code === "permission" ? "macOS 没有允许控制 Spotify：系统设置 → 隐私与安全性 → 自动化" : code === "not-installed" ? "没有找到 Spotify" : `Spotify：${e.message}`, 6000);
  };
  annotator.onChange = () => { panel.card.dirty = true; if (annotator.job?.finishedAt && annotator.job.saved && !annotator.job.stopped && now() - lastDone > 1000) lastDone = now(); wake(); };
  let lastDone = 0;
  annotator.onSaved = (song: Song) => { player.match(); if (v.song?.id === song.id) v.song = song; panel.changed(); wake(); };

  function reload() { if (library.load(player.links)) { player.match(); follow(); panel.changed(); } }
  library.load(player.links);

  const seekLine = (i: number) => { const t = v.song?.lines[i]?.time; if (t !== undefined) void player.seek(t); };
  async function addCurrent() {
    const what = player.what;
    if (!what || adding) return;
    adding = "正在找歌词…";
    panel.card.dirty = true; wake();
    try {
      const song = await library.add(what);
      if (what.track) { player.links[song.id] = what.track; save(); }
      reload(); player.match(); follow();
      say(`「${song.title}」放进曲库了，${song.lines.length} 行。可以请 Codex 标注它`);
      setPane("codex");
    } catch (e) { say((e as Error).message, 6000); }
    adding = null;
    panel.card.dirty = true; wake();
  }

  function listen(on: boolean) {
    const why = sound.listen(on);
    saved.listen = on && !why;
    if (why) say(`听不到 Spotify 的声音：${why}`, 6000);
    else say(on ? "现在跟着 Spotify 的声音起伏" : "现在跟着歌词的节奏起伏");
    save();
  }

  // ---- frames
  let pending = false, last = now(), frames = 0, first = true;
  let scrub: number | null = null; // a place on the progress line being dragged
  let hoverGoal = 0, restAt = 0;
  function wake() { if (!pending) { pending = true; requestAnimationFrame(frame); } }

  function frame() {
    pending = false;
    const t = now(), dt = clamp((t - last) / 1000, 0.001, 0.06);
    last = t;
    player.tick();
    v.playing = player.playing;
    v.duration = player.duration;
    v.t = scrub !== null ? scrub * v.duration : player.position;
    v.progress = v.duration ? clamp(v.t / v.duration) : 0;
    v.line = v.song ? lineAt(v.song, v.t) : -1;
    v.sung = v.song && v.line >= 0 ? clamp((v.t - v.song.lines[v.line].time!) / singing(v.song, v.line, v.duration), 0, 1.2) : 0;
    const alive = v.playing ? 1 : 0;
    v.life = Math.abs(v.life - alive) < 0.004 ? alive : damp(v.life, alive, v.playing ? 2.6 : 1.7, dt);
    v.clock += dt * v.life;
    v.hover = Math.abs(v.hover - hoverGoal) < 0.01 ? hoverGoal : damp(v.hover, hoverGoal, 9, dt);
    sound.frame(v, dt, t, player.isSilent);

    if (before) {
      before.fade.value = Math.max(0, before.fade.value - dt * 2.4);
      stage.fade.value = Math.min(1, stage.fade.value + dt * 2.4);
      if (before.fade.value === 0) before = null;
    }
    stage.frame(v, dt, renderer);
    const theme = stage.theme;
    const pane = !strip && paneOpen ? 1 : 0, ps = panel.card.seen;
    ps.value = Math.abs(ps.value - pane) < 0.01 ? pane : damp(ps.value, pane, 12, dt);
    panel.card.group.visible = ps.value > 0;
    const scrolls = ps.value > 0 && panel.frame(v, theme, dt, t);
    const cards_ = menu.frame(theme, dt);
    const notes = note.frame(theme, dt, t, strip ? STRIP.w / 2 : 376, H - 6);

    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = true;
    if (before) { renderer.render(before.scene, camera); renderer.autoClear = false; }
    renderer.render(stage.scene, camera);
    renderer.autoClear = false;
    renderer.render(hud, camera);
    renderer.autoClear = true;
    // three r187 keeps a frame loop of its own running after a render: we ask for frames ourselves
    (renderer as unknown as { _animation?: { stop(): void } })._animation?.stop();
    frames++;
    if (first) { first = false; console.log(`[kotone] first frame, ${library.entries.length} songs, connectors: ${connect.list().map((c) => c.id).join(" ")}`); }

    const moving = v.playing || v.life > 0 || v.hover !== hoverGoal || !!before || stage.busy || sound.busy && v.level > 0.003 || scrolls || cards_ || notes || ps.value !== pane || scrub !== null;
    if (moving) restAt = t + 400;
    if (moving || t < restAt) wake();
  }

  // ---- the pointer
  let press: { zone: Zone | null; spot: Spot | null; x: number; y: number; t: number; frame: number[] | null } | null = null;
  let lastClick = { t: 0, x: 0, y: 0 };
  const double = (x: number, y: number) => { const t = now(), d = t - lastClick.t < 380 && Math.hypot(x - lastClick.x, y - lastClick.y) < 6; lastClick = d ? { t: 0, x: 0, y: 0 } : { t, x, y }; return d; };
  const cardAt = (x: number, y: number) => cards.find((c) => (c !== menu.card || menu.open) && c.contains(x, y)) ?? null;

  function menuItems(): (Item | null)[] {
    const auto = saved.stage === "auto";
    const pick = (id: StageId | "auto") => () => { saved.stage = id; setStage(wanted()); save(); };
    return [
      { id: "m-auto", zh: "跟着歌换", key: "0", on: auto, act: pick("auto") },
      { id: "m-comet", zh: "彗星", key: "1", on: !auto && inkOf === "comet", act: pick("comet") },
      { id: "m-night", zh: "夜行", key: "2", on: !auto && inkOf === "night", act: pick("night") },
      { id: "m-blue", zh: "群青", key: "3", on: !auto && inkOf === "blue", act: pick("blue") },
      null,
      { id: "m-strip", zh: "桌面歌词", key: "D", on: !!strip, act: () => setStrip(!strip) },
      ...(strip ? [] : [{ id: "m-pane", zh: "侧边窗格", key: "L", on: paneOpen, act: () => setPane(paneOpen ? null : paneWas) }]),
      { id: "m-top", zh: "总在最前", key: "T", on: saved.top, act: toggleTop },
      ...(connect.has("spotify") ? [{ id: "m-listen", zh: "跟着 Spotify 的声音起伏", on: sound.listening, act: () => listen(!sound.listening) }] : []),
      null,
      ...(player.what ? [] : [{ id: "m-demo", zh: "试映一首小诗", act: () => void player.run(DEMO) }]),
      { id: "m-reveal", zh: "在访达里打开曲库", act: () => library.reveal(v.song && v.song !== DEMO ? v.song.id : undefined) },
      { id: "m-quit", zh: "退出", key: "⌘Q", act: quit },
    ];
  }
  function toggleTop() { saved.top = !saved.top; desktop.setOnTop(saved.top || !!strip); save(); }
  function quit() { annotator.stop(); annotator.quit(); sound.listen(false); desktop.quit(); }

  const ratio = (z: Zone | null) => (z?.kind === "seek" ? z.at : z?.kind === "line" ? (v.duration ? (v.song!.lines[z.index].time ?? 0) / v.duration : 0) : null);
  function down(x: number, y: number, button: number) {
    if (button === 2) {
      if (menu.open && cardAt(x, y) === menu.card) return;
      if (strip) { menuInStrip(); return; }
      menu.show(x, y, menuItems(), W, H);
      wake();
      return;
    }
    if (button !== 0) return;
    const card = cardAt(x, y);
    if (menu.open && card !== menu.card) { menu.close(); wake(); if (!card) return; }
    if (card) {
      const spot = card.spotAt(x, y);
      if (card === panel.card) desktop.focus();
      if (!spot && card === panel.card && y < card.y + 44) { drag(null, x, y); return; }
      press = { zone: null, spot, x, y, t: now(), frame: null };
      return;
    }
    const zone = stage.hit(x, y);
    if (!zone) return;
    if (zone.kind === "seek" && v.duration) { press = { zone, spot: null, x, y, t: now(), frame: null }; scrub = zone.at; wake(); return; }
    if (zone.kind === "drag") { drag(zone, x, y); return; }
    press = { zone, spot: null, x, y, t: now(), frame: null };
  }
  /** AppKit moves the window from here on, and swallows the release: the button is asked for instead */
  function drag(zone: Zone | null, x: number, y: number) {
    if (double(x, y)) { press = null; if (strip) setStrip(false); else setPane(paneOpen ? null : paneWas); return; }
    press = { zone: zone ?? { kind: "drag" }, spot: null, x, y, t: now(), frame: desktop.windowFrame() };
    desktop.focus();
    desktop.dragWindow();
    const poll = () => { if (press?.zone?.kind !== "drag") return; if (desktop.mouseButtons() & 1) setTimeout(poll, 40); else press = null; };
    setTimeout(poll, 40);
  }
  function up(x: number, y: number) {
    const p = press;
    press = null;
    if (scrub !== null) { const at = scrub; scrub = null; void player.seek(at * v.duration); wake(); return; }
    if (!p) return;
    if (p.spot) {
      const card = cardAt(x, y), s = card?.spotAt(x, y);
      if (s && s.id === p.spot.id) { s.act?.({ x, y, double: double(x, y) }); if (panel.card.dirty) save(); }
      if (panel.page === "codex" && !annotator.status) void annotator.refresh();
      if (paneOpen) paneWas = panel.page;
      wake();
      return;
    }
    const z = stage.hit(x, y);
    if (!z || z.kind !== p.zone?.kind) return;
    if (z.kind === "play") void player.toggle();
    else if (z.kind === "next") void player.skip(1);
    else if (z.kind === "previous") void player.skip(-1);
    else if (z.kind === "line") seekLine(z.index);
    else if (z.kind === "back") setStrip(false);
    wake();
  }
  /** the strip has no room for a menu: the right button takes the next ink */
  function menuInStrip() {
    const ids: StageId[] = ["comet", "night", "blue"];
    saved.stage = ids[(ids.indexOf(inkOf) + 1) % 3];
    setStage(saved.stage);
    save(); wake();
  }
  function move(x: number, y: number) {
    v.pointer = { x, y };
    const card = cardAt(x, y);
    for (const c of cards) { const was = c.hover; c.point(c === card ? x : null, y); if (c.hover !== was) wake(); }
    const zone = card ? null : stage.hit(x, y);
    if (scrub !== null) {
      const at = ratio(zone);
      if (at !== null) scrub = at;
      wake();
      return;
    }
    const goal = !card && zone ? 1 : 0;
    if (goal !== hoverGoal) { hoverGoal = goal; }
    desktop.setCursor?.(card ? (card.hover ? "pointer" : "default") : zone && zone.kind !== "drag" ? "pointer" : "default");
    wake();
  }
  function leave() {
    hoverGoal = 0;
    for (const c of cards) c.point(null);
    if (scrub !== null && !press) scrub = null;
    wake();
  }

  function key(mods: number, name: string) {
    const cmd = mods & 1;
    if (cmd && /^[qw]$/i.test(name)) return quit();
    if (cmd && name === "ArrowLeft") return void player.skip(-1);
    if (cmd && name === "ArrowRight") return void player.skip(1);
    if (cmd) return;
    const step = (d: number) => { if (v.song && v.song.lines[0].time !== undefined) seekLine(clamp(v.line + d, 0, v.song.lines.length - 1)); else void player.seek(v.t + d * 5); };
    switch (name.toLowerCase()) {
      case " ": return void player.toggle();
      case "arrowleft": return step(v.t - (v.song?.lines[Math.max(0, v.line)].time ?? 0) > 1.5 ? 0 : -1);
      case "arrowright": return step(1);
      case "arrowup": panel.wheel(60, now()); return wake();
      case "arrowdown": panel.wheel(-60, now()); return wake();
      case "0": saved.stage = "auto"; setStage(wanted()); return save();
      case "1": case "2": case "3": saved.stage = (["comet", "night", "blue"] as const)[+name - 1]; setStage(saved.stage); return save();
      case "l": return setPane(paneOpen ? null : paneWas);
      case "tab": return setPane(PAGES[(PAGES.findIndex((p) => p.id === panel.page) + 1) % PAGES.length].id);
      case "d": return setStrip(!strip);
      case "t": return toggleTop();
      case "f": if (v.song && v.song !== DEMO && v.line >= 0) { library.toggleFavorite(v.song, v.song.lines[v.line]); panel.card.dirty = true; wake(); } return;
      case "escape": if (menu.open) { menu.close(); wake(); } else if (strip) setStrip(false); return;
    }
  }

  const g = globalThis as any;
  g.__desktop_hit = (x: number, y: number) => !!cardAt(x, y) || !!stage.hit(x, y);
  g.__desktop_input = (kind: string, a: number, b: number, c: number, text?: string) => {
    switch (kind) {
      case "move": move(a, b); break;
      case "near": leave(); break;
      case "leave": leave(); break;
      case "down": down(a, b, c); break;
      case "up": if (c === 0) up(a, b); break;
      case "wheel": if (cardAt(v.pointer.x, v.pointer.y) === panel.card) { panel.wheel(b, now()); wake(); } break;
      case "key": key(a, (text ?? "").split("\0")[0]); break;
      case "focus": if (a) reload(); break; // the other app may have changed the library meanwhile
      case "visibility": if (a) { last = now(); wake(); } break;
    }
  };
  g.__desktop_quit = () => { annotator.quit(); };

  // ---- begin
  if (scene.startsWith("demo")) {
    const [, id, at] = scene.split(":");
    if (id) { saved.stage = id as StageId; setStage(saved.stage); before = null; stage.fade.value = 1; }
    if (at) { void player.run(DEMO, +at); void player.toggle(); v.life = 1; } else void player.run(DEMO);
  } else player.start();
  if (saved.top) desktop.setOnTop(true);
  if (saved.listen && connect.has("spotify") && !info.headless) sound.listen(true);
  if (paneOpen && panel.page === "codex") void annotator.refresh();
  follow();
  if (saved.strip && !info.headless) setStrip(true);
  setInterval(() => { if (!v.playing) reload(); }, 15_000);

  g.__kotone = {
    v, renderer, player, library, annotator, panel, menu, sound, setStage: (id: StageId) => { saved.stage = id; setStage(id); }, setPane, setStrip, key, say,
    get stage() { return stage; }, get frames() { return frames; }, DEMO, DEMO_LENGTH, wake,
    input: g.__desktop_input, hit: g.__desktop_hit, shot: (path: string) => { sys.shot(path); wake(); },
  };
}

const safeParse = (s: string | null): Partial<Settings> => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };

(globalThis as any).__kotone_boot = main().catch((e) => { console.error("kotone could not start:", e?.stack ?? e); sys.exit(1); });
