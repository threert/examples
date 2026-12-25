// The desk pets on ThreeRT's widget host (docs/WIDGETS.md in meshy-dev/ThreeRT), their pages unchanged: what they ask of
// hosts/desktop (`__native.desktop`, `__desktop_hit`, `__desktop_input`) said with `ThreeRT.widget`, `fetch` and `localStorage`.
//
//   await pet({ files: ["ferris.glb"] });   // read before the page starts, for its synchronous readBinary
//   await import("./app/main.ts");
//
// Different here: size, "above other windows" and Quit are in the menu of the right click, which every widget has, and a pet
// never takes the keyboard. `keys` puts the ones that matter into that menu.
interface Options { name: string; files?: string[]; keys?: Record<string, string> }

export async function pet({ name, files = [], keys = {} }: Options) {
  const g = globalThis as any, widget = ThreeRT.widget!;
  const read = new Map(await Promise.all(files.map(async (f) => {
    const answer = await fetch(`assets/${f}`);
    if (!answer.ok) throw new Error(`assets/${f}: ${answer.status}`);
    return [f, await answer.arrayBuffer()] as const;
  })));
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  g.__threertGpuCanvas = canvas;

  let held = false, over = false, near = { x: -1e4, y: -1e4 };
  const send = (kind: string, a = 0, b = 0, c = 0, text = "") => g.__desktop_input?.(kind, a, b, c, text), hit = (x: number, y: number) => !!g.__desktop_hit?.(x, y);
  /** The page's place and size on the screen, from the screen's upper left corner. A pet that moves itself does so many times
   *  a second, and the host's word on where it is comes a turn later: while it moves, what the page asked for counts. */
  let at: number[] | null = null, moved = 0;
  const frame = () => {
    const s = widget.screen, k = widget.scale;
    if (s && (!at || performance.now() - moved > 150)) at = [-s.left * k, -s.top * k];
    return at && [...at, innerWidth, innerHeight];
  };
  const screen = () => { const s = widget.screen, k = widget.scale, all = s && [0, 0, (s.right - s.left) * k, (s.bottom - s.top) * k]; return all && { frame: all, visible: all, scale: devicePixelRatio }; };
  // (`__native` is ThreeRT's own here: added to, not replaced)
  Object.assign(g.__native.sys, { exit: (code = 0) => { if (code) throw new Error(`${name} stopped (${code})`); widget.close(); }, shot() {} });
  g.__native.desktop = {
    info: () => ({ app: name, version: "", home: "", dataDir: "", resources: "", locale: navigator.language, headless: false, test: false, pid: 0, bench: null, scene: null, window: "pet", args: [] }),
    readConfig: () => localStorage.getItem("config"), writeConfig: (text: string) => { localStorage.setItem("config", text); return true; },
    readBinary: (f: string) => read.get(f) ?? null,
    dragWindow: () => widget.pickUp(), mouseButtons: () => +held,
    windowFrame: frame, cursor: () => { const f = frame(); return f && [near.x * widget.scale + f[0], near.y * widget.scale + f[1]]; }, screen,
    setFrame(x: number | null, y: number | null, w: number, h: number) {
      const f = frame(), k = widget.scale;
      if (Math.abs(w - innerWidth) > 0.5 || Math.abs(h - innerHeight) > 0.5) widget.resize(w, h);
      if (f && x !== null && y !== null) { widget.moveBy((x - f[0]) / k, (y - f[1]) / k); at = [x, y]; moved = performance.now(); }
    },
    setFps: (fps: number) => widget.frameRate(fps), setOnTop: (on: boolean) => widget.pin(on), setCursor: (kind: string) => { canvas.style.cursor = kind; },
    setHitTest() {}, focus() {}, show() {}, quit: () => widget.close(),
  };

  widget.shape((x, y) => hit(x, y) ? "press" : "none");
  const button = (e: PointerEvent) => e.button === 2 ? 2 : e.button === 1 ? 1 : 0, up = (x: number, y: number, b = 0) => { if (held) { held = false; send("up", x, y, b); } };
  addEventListener("pointerdown", (e) => { held = true; send("down", e.clientX, e.clientY, button(e)); });
  addEventListener("pointermove", (e) => { if (held) send("move", e.clientX, e.clientY); });
  addEventListener("pointerup", (e) => up(e.clientX, e.clientY, button(e)));
  addEventListener("pointercancel", () => up(near.x, near.y));
  addEventListener("wheel", (e) => send("wheel", e.deltaX, e.deltaY));
  // (picked up, the thing has the pointer until it is put down)
  widget.on("drag", (on) => { if (!on) up(near.x, near.y); });
  widget.on("near", (p) => {
    near = p;
    const inside = p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight;
    if (held) return;
    if (inside) send(hit(p.x, p.y) ? "move" : "near", p.x, p.y);
    else if (over) send("leave");
    over = inside;
  });
  document.addEventListener("visibilitychange", () => send("visibility", +!document.hidden));
  addEventListener("pagehide", () => g.__desktop_quit?.());
  if (Object.keys(keys).length) { widget.menu(Object.entries(keys).map(([id, title]) => ({ id, title }))); widget.on("menu", (id) => send("key", 0, 0, 0, `${id}\0${id}`)); }
}
