// What the page gets from outside itself: the desktop host (`__native.desktop`) and the connectors this
// app declares in app.json (`ThreeRT.connect`).
import type { Connect } from "../../../vendor/ThreeRT/runtime/js/connect.ts";
import { canvas, desktop as base, sys, type Desktop } from "../../helmet/app/desktop.ts";

export interface Host extends Desktop {
  windowFrame(): [number, number, number, number] | null;
  screen(): { frame: number[]; visible: number[]; scale: number } | null;
  mouseButtons(): number;
  setFrame(x: number, y: number, w: number, h: number): void;
  setOnTop(on: boolean): void;
}

export const desktop = base as Host;
export const connect: Connect = (globalThis as any).ThreeRT.connect;
export { canvas, sys };

export const now = () => performance.now();
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** frame-rate independent approach */
export const damp = (a: number, b: number, rate: number, dt: number) => b + (a - b) * Math.exp(-rate * dt);
/** xorshift: pictures come out the same every time */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
