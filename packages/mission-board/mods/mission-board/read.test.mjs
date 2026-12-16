import { test } from "node:test";
import { equal, deepEqual } from "node:assert/strict";
import { remember, readRepo, readPrs } from "./read.js";

const fakeRun = (table) => async (cmd, args) => {
  const r = table[cmd];
  if (typeof r === "function") return r(args);
  return { code: 0, stdout: "", stderr: "", ...(r || {}) };
};

test("read failure keeps last good result", () => {
  const a = remember(undefined, { ok: true, data: [1] }, 1000);
  const b = remember(a, { ok: false, err: "network" }, 2000);
  deepEqual(b.data, [1]); equal(b.staleSince, 2000); equal(b.err, "network");
  equal(remember(b, { ok: false, err: "x" }, 3000).staleSince, 2000);
  const d = remember(b, { ok: true, data: [] }, 4000);
  deepEqual(d.data, []); equal(d.staleSince, null);
});
test("first failure is unknown, not empty", () => {
  const e = remember(undefined, { ok: false, err: "gh: not logged in" }, 1000);
  equal(e.data, null); equal(e.staleSince, 1000);
});
test("reader with failing runner marks stale", async () => {
  const ok = fakeRun({ "gh": { code: 0, stdout: "[]" } });
  const first = await readPrs("/r", ok, undefined, 1000);
  const bad = fakeRun({ "gh": { code: 1, stderr: "HTTP 502" } });
  const second = await readPrs("/r", bad, first, 2000);
  deepEqual(second.data, first.data); equal(second.staleSince, 2000);
});
test("repo folder gone is removed, git failure is stale", async () => {
  deepEqual(await readRepo("/r", fakeRun({ "sh": { code: 0, stdout: "no\n" } }), undefined, 1000), { gone: true });
  const r = await readRepo("/r", fakeRun({ "sh": { code: 0, stdout: "yes\n" }, "git": { code: 128, stderr: "fatal" } }), undefined, 1000);
  equal(r.gone, undefined); equal(r.worktrees.staleSince, 1000);
  const prev = await readRepo("/r", fakeRun({ "sh": { code: 0, stdout: "yes\n" }, "git": { code: 0, stdout: "worktree /r\nHEAD abc\nbranch refs/heads/master\n" } }), undefined, 1000);
  const rej = await readRepo("/r", () => Promise.reject(new Error("spawn failed")), prev, 2000);
  equal(rej.gone, undefined); deepEqual(rej.worktrees.data, prev.worktrees.data); equal(rej.worktrees.staleSince, 2000);
});
test("prunable worktree is skipped, not stale", async () => {
  const wt = "worktree /r\nHEAD abc\nbranch refs/heads/master\n\nworktree /r/.claude/worktrees/gone\nHEAD def\nbranch refs/heads/feat/gone\nprunable gitdir file points to non-existent location\n";
  const r = await readRepo("/r", fakeRun({ "sh": (args) => ({ code: 0, stdout: args.length === 4 && args[1].startsWith("test") ? "yes\n" : "" }), "git": { code: 0, stdout: wt } }), undefined, 1000);
  deepEqual(r.worktrees.data.map(w => w.path), ["/r"]); equal(r.checkouts.staleSince, null);
});

import { linkedCwds } from "./read.js";
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

test("linkedCwds encuentra la carpeta cuya sesión reciente nombra el plan", async () => {
  const home = mkdtempSync(tmpdir() + "/lc-");
  const proj = (cwd) => `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, "-")}`;
  mkdirSync(proj("/r/A B/wt-1"), { recursive: true });
  mkdirSync(proj("/r/A B"), { recursive: true });
  writeFileSync(proj("/r/A B/wt-1") + "/s.jsonl", '{"x":"lee ai_docs/plans/2026-12-09-plan-x.md"}\n');
  writeFileSync(proj("/r/A B") + "/s.jsonl", '{"x":"otra cosa"}\n');
  const run = (cmd, args) => new Promise((ok) => execFile(cmd, args, { env: { ...process.env, HOME: home } },
    (e, stdout, stderr) => ok({ code: e ? e.code : 0, stdout, stderr })));
  deepEqual(await linkedCwds("2026-12-09-plan-x", ["/r/A B", "/r/A B/wt-1", "/r/nada"], run), ["/r/A B/wt-1"]);
  deepEqual(await linkedCwds("x", [], run), []);
});
