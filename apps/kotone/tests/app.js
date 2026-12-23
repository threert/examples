// Headless check of Kotone 三景, with shots in /tmp/threert-kotone/. It plays the app's own sample song and
// works in a scratch library; Spotify is never touched and Codex is a stand-in (tests/codex).
//   1. each stage: the pixels around it click through, its buttons, progress line and lyrics answer
//   2. the pane: four pages, a click on a line moves the song there
//   3. keys, the menu, a paused song draws no frames
//   4. the library: a bare song is found, annotated line by line through the plan connector (one line is
//      refused first and corrected), saved with a backup and its timing kept; a line is kept as favourite
//   5. the desktop lyrics
//   node apps/kotone/tests/run.mjs
(async () => {
  await __kotone_boot;
  const K = __kotone, out = "/tmp/threert-kotone/";
  let failed = 0;
  const check = (what, ok, more = "") => { console.log(`[test] ${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` ${more}`}`); if (!ok) failed++; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (what, f, ms = 5000) => { const t = Date.now(); while (!f() && Date.now() - t < ms) await wait(30); check(what, !!f()); };
  const shot = async (n) => { K.shot(`${out}${n}.png`); await wait(250); };
  const click = async (x, y) => { K.input("move", x, y, 0); await wait(40); K.input("down", x, y, 0); await wait(30); K.input("up", x, y, 0); await wait(60); };
  const key = (k, cmd = 0) => K.input("key", cmd, 0, 0, `${k}\0${k}`);
  /** where a stage answers as `kind`, from its own hit test */
  const find = (kind) => { const at = []; for (let y = 2; y < innerHeight; y += 5) for (let x = 2; x < innerWidth; x += 5) if (K.stage.hit(x, y)?.kind === kind) at.push([x, y]); return at; };
  const middle = (at) => at[at.length >> 1];
  const folder = ThreeRT.connect.folder("library");
  if (K.library.entries.length || folder.entries("").length) { console.error("[test] this is somebody's library: run it with tests/run.mjs"); return __native.sys.exit(1); }

  // ---- 1. stages
  key("l"); await wait(400);
  if (K.v.playing) await K.player.toggle();
  for (const [id, k, t] of [["comet", "1", 8.6], ["night", "2", 19.4], ["blue", "3", 41]]) {
    key(k);
    await K.player.seek(t);
    await wait(id === "blue" ? 2500 : 900);
    check(`${id}: on stage`, K.stage.id === id);
    check(`${id}: the corners belong to the desktop`, !K.hit(3, 3) && !K.hit(innerWidth - 3, innerHeight - 3) && !K.hit(innerWidth - 60, 340));
    check(`${id}: can be dragged by its body`, find("drag").length > 800);
    const play = find("play"), next = find("next"), back = find("previous"), seek = find("seek");
    check(`${id}: has its buttons and a progress line`, play.length > 0 && next.length > 0 && back.length > 0 && seek.length > 8, `${play.length} ${next.length} ${back.length} ${seek.length}`);
    await click(...middle(play)); check(`${id}: play`, K.player.playing);
    await wait(400);
    await shot(id);
    await click(...middle(play)); check(`${id}: pause`, !K.player.playing);
    const [x, y] = middle(seek), at = K.stage.hit(x, y).at;
    await click(x, y);
    check(`${id}: a click on the progress line goes there`, Math.abs(K.player.position - at * K.player.duration) < 0.6, `${K.player.position} ${at * K.player.duration}`);
  }

  // ---- 2. the pane
  key("1"); key("l"); await wait(700);
  check("the pane is open on the lyrics", K.hit(K.panel.card.x + 200, 340) && K.panel.page === "lyrics");
  const line = K.panel.card.spots.filter((s) => /^line-/.test(s.id))[1];
  check("its lines can be clicked", !!line, K.panel.card.spots.map((s) => s.id).join(" "));
  if (line) { const was = K.v.line; await click(K.panel.card.x + line.x + 40, K.panel.card.y + line.y + line.h / 2); await wait(100); check("a click on a line plays from it", K.v.line !== was || K.player.position !== 0, `${was} ${K.v.line}`); }
  await K.player.seek(8.6);
  for (const p of ["lyrics", "line", "songs", "codex"]) { K.setPane(p); await wait(500); await shot(`pane-${p}`); }

  // ---- 3. menu, keys, rest
  K.input("down", 300, 250, 2); await wait(300);
  check("the right button opens the menu", K.menu.open);
  await shot("menu");
  const item = K.menu.card.spots.find((s) => s.id === "m-night");
  await click(K.menu.card.x + 60, K.menu.card.y + item.y + 12);
  check("an item acts and closes it", !K.menu.open && K.stage.id === "night");
  const p0 = K.player.position; key("ArrowRight"); await wait(80);
  check("→ goes to the next line", K.player.position > p0);
  key(" "); await wait(200); check("space plays", K.player.playing);
  key(" "); K.input("leave", 0, 0, 0); await wait(3500);
  const f0 = K.frames; await wait(1500);
  check("a paused song draws nothing", K.frames - f0 <= 1, `${K.frames - f0} frames in 1.5 s`);

  // ---- 4. the library and the plan
  const bare = { ...K.DEMO, id: "bare", title: "夜明けの便り", lines: K.DEMO.lines.map(({ id, time, ja }) => ({ id, time, ja })) };
  folder.write("songs/bare/song.json", JSON.stringify(bare));
  K.input("focus", 1, 0, 0);
  check("a new song in the folder is found", K.library.entries.length === 1 && K.library.get("bare").annotated === 0);
  await K.player.playSong("bare"); await K.player.toggle(); await K.player.seek(3);
  K.setPane("codex");
  await K.annotator.refresh();
  check("the plan connector found the stand-in", K.annotator.status.version === "codex-cli 0.0.0-test", JSON.stringify(K.annotator.status));
  if (K.annotator.status.version === "codex-cli 0.0.0-test") {
    const states = new Set(); const heard = K.annotator.onChange;
    K.annotator.onChange = () => { heard(); for (const s of K.annotator.job?.lines.values() ?? []) states.add(s); };
    await wait(300); await shot("annotate-0");
    void K.annotator.run(K.library.get("bare").song);
    await wait(120); await shot("annotate-1");
    await until("Codex finishes", () => K.annotator.job?.finishedAt, 15000);
    check("a refused line was corrected", states.has("wrong") && !K.annotator.job.failure, `${[...states]} ${K.annotator.job.failure}`);
    const saved = JSON.parse(folder.text("songs/bare/song.json"));
    check("all lines are annotated on disk", saved.lines.every((l) => l.tokens?.length && l.zh));
    check("text and timing are untouched", saved.lines.every((l, i) => l.ja === bare.lines[i].ja && l.time === bare.lines[i].time));
    check("the file as it was is kept", JSON.parse(folder.text("songs/bare/song.json.bak")).lines.every((l) => !l.tokens));
    await wait(500); check("and on the stage", !!K.v.song.lines[0].zh);
    await shot("annotate-2");
  }
  K.annotator.quit();
  key("f"); await wait(50);
  check("F keeps the line", JSON.parse(folder.text("favorites.json")).lines.length === 1);
  key("f"); check("F again lets it go", JSON.parse(folder.text("favorites.json")).lines.length === 0);

  // ---- 5. desktop lyrics
  key("d"); await wait(900); check("D: desktop lyrics", K.stage.id === "strip");
  await shot("strip");
  key("d"); await wait(200); check("D: back on the stage", K.stage.id === "night");

  console.log(failed ? `[test] ${failed} FAILED` : "[test] all passed");
  __native.sys.exit(failed ? 1 : 0);
})().catch((e) => { console.error("[test]", e?.stack ?? e); __native.sys.exit(1); });
