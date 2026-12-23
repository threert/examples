// node apps/kotone/tests/run.mjs [--no-build]: build the app and run tests/app.js headless, with a scratch library and data
// folder and the stand-in Codex. Shots land in /tmp/threert-kotone/. The program inside the .app, because that one is signed
// with allow-jit: without it JavaScriptCore only interprets.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname, root = join(here, "../../..");
if (!process.argv.includes("--no-build")) execFileSync("node", ["build.mjs", "kotone", "--app", "--release"], { cwd: root, stdio: "inherit" });
mkdirSync("/tmp/threert-kotone", { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), "kotone-test-"));
mkdirSync(join(scratch, "library")); mkdirSync(join(scratch, "data"));
writeFileSync(join(scratch, "data/config.json"), JSON.stringify({ codexPath: join(here, "codex") }));
const r = spawnSync(join(root, "out/KotoneSankei.app/Contents/MacOS/kotone"), [
  "--resources", "out/kotone", "--data-dir", join(scratch, "data"), "--headless", "1180x680@2", "--scene", "demo:comet:12.8", "--timeout", "90", "--test", join(here, "app.js"),
], { cwd: root, stdio: "inherit", env: { ...process.env, KOTONE_HOME: join(scratch, "library") } });
rmSync(scratch, { recursive: true, force: true });
process.exit(r.status ?? 1);
