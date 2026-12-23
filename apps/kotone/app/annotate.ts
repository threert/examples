// Annotation by the user's own coding plan, through ThreeRT's plan connector. What the agent is told, the
// tools it gets and the checker every line must pass are Kotone's; this file runs the sessions: a few in
// parallel, each taking some lines at a time from one queue, and a line is saved the moment it passes.
import { annotatorTools, BASE_INSTRUCTIONS, developerInstructions, firstPrompt, nextPrompt } from "../../../vendor/kotone/core/annotator.ts";
import { isAnnotated } from "../../../vendor/kotone/core/analyze.ts";
import { specText } from "../../../vendor/kotone/core/spec.ts";
import type { Song } from "../../../vendor/kotone/core/types.ts";
import guide from "../../../vendor/kotone/docs/annotation-guide.md";
import type { PlanConnector, PlanSession, PlanStatus } from "../../../vendor/ThreeRT/runtime/js/connect.ts";
import { connect } from "./host.ts";
import type { Library } from "./library.ts";

export type LineState = "waiting" | "writing" | "checking" | "wrong" | "saved" | "skipped";

/** Codex sessions at a time, and the least lines worth one */
const SESSIONS = 8, LEAST = 3;
/** a line that fails in this many turns is left for later rather than tried for ever */
const TURNS_PER_LINE = 2;

export interface Job {
  songId: string;
  title: string;
  lines: Map<string, LineState>;
  total: number;
  saved: number;
  model: string;
  /** what the agent, or the checker, said last */
  said: string;
  startedAt: number;
  finishedAt: number | null;
  stopped: boolean;
  failure: string | null;
}

export class Annotator {
  readonly plan: PlanConnector | null = connect.has("codex") ? connect.plan("codex") : null;
  status: PlanStatus | null = null;
  job: Job | null = null;
  fast = true;
  onChange: () => void = () => {};
  onSaved: (song: Song) => void = () => {};
  private sessions = new Set<PlanSession>();
  private asking: Promise<void> | null = null;

  constructor(private readonly library: Library) {
    this.plan?.onChange(() => void this.refresh());
  }

  get running() { return !!this.job && this.job.finishedAt === null; }

  /** read the account and its quota (starts the agent's process) */
  refresh(): Promise<void> {
    return (this.asking ??= (async () => {
      this.status = this.plan ? await this.plan.status() : null;
      this.asking = null;
      this.onChange();
    })());
  }

  async login() {
    try { await this.plan?.login(); } catch (e) { if (this.status) this.status = { ...this.status, error: (e as Error).message }; this.onChange(); }
  }

  /** Annotate the lines of a song that have none, or do the given ones over. */
  async run(song: Song, redo: string[] = []) {
    if (this.running || !this.plan) return;
    const targets = redo.length ? redo : song.lines.filter((l) => !isAnnotated(l)).map((l) => l.id);
    if (!targets.length) return;
    const job: Job = (this.job = {
      songId: song.id, title: song.title, lines: new Map(targets.map((id) => [id, "waiting"])), total: targets.length, saved: 0,
      model: "", said: "", startedAt: Date.now(), finishedAt: null, stopped: false, failure: null,
    });
    this.onChange();
    const count = Math.min(SESSIONS, Math.ceil(targets.length / LEAST));
    const batchSize = Math.ceil(targets.length / count);
    const state = { song, targets: new Set(targets), saved: new Set<string>() };
    const set = (id: string, s: LineState) => { job.lines.set(id, s); this.onChange(); };
    const tools = annotatorTools(state, {
      save: async (next) => {
        const fresh = next.lines.filter((l) => state.saved.has(l.id));
        const onDisk = this.library.saveLines(song.id, fresh);
        if (onDisk) this.onSaved(onDisk);
      },
      onEvent: (e) => {
        if (e.type === "submitted") set(e.lineId, "checking");
        else if (e.type === "rejected") { job.said = `${e.lineId} 没通过校验：${e.errors[0]}`; set(e.lineId, "wrong"); }
        else if (e.type === "saved") { job.saved++; set(e.lineId, "saved"); }
      },
    });
    const queue = [...targets];
    const tried = new Map<string, number>();
    const work = async () => {
      let session: PlanSession | null = null;
      let first = true; // the whole lyric sheet goes along once
      while (!job.stopped && !job.failure && queue.length) {
        const batch = queue.splice(0, batchSize);
        batch.forEach((id) => job.lines.set(id, "writing"));
        this.onChange();
        try {
          if (!session) {
            session = await this.plan!.session({
              role: BASE_INSTRUCTIONS,
              instructions: developerInstructions(specText(guide)),
              tools: tools.map((t) => ({ name: t.name, description: t.description, input: t.inputSchema as object, run: (a) => t.run(a) })),
            });
            this.sessions.add(session);
            job.model = session.model;
            if (job.stopped) break;
          }
          await session.turn(first ? firstPrompt(state.song, batch) : nextPrompt(state.song, batch), {
            effort: redo.length ? "high" : "medium",
            fast: this.fast,
            onText: (t) => { job.said = t; this.onChange(); },
          });
          first = false;
        } catch (e) {
          if (!job.stopped) job.failure = (e as Error).message; // quota, network, sign-in: it would hit every session
        }
        for (const id of batch) if (!state.saved.has(id)) {
          const n = (tried.get(id) ?? 0) + 1;
          tried.set(id, n);
          if (job.stopped || job.failure || n < TURNS_PER_LINE) { queue.push(id); job.lines.set(id, "waiting"); }
          else job.lines.set(id, "skipped");
        }
        this.onChange();
      }
      if (session) { this.sessions.delete(session); session.close(); }
    };
    await Promise.all(Array.from({ length: count }, work));
    job.finishedAt = Date.now();
    this.onChange();
    void this.refresh(); // the quota has moved
  }

  stop() {
    if (!this.job || !this.running) return;
    this.job.stopped = true;
    for (const s of this.sessions) s.interrupt();
    this.onChange();
  }

  quit() { if (this.plan) this.plan.stop(); }
}
