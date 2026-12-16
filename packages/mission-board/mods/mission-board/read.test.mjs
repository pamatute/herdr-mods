import { test } from "node:test";
import { equal, deepEqual } from "node:assert/strict";
import { remember, readRepo, readPrs, readMerged, candidatePrs, leerFlota } from "./read.js";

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

const pr = (n, o = {}) => ({ number: n, title: "t", url: "u", isDraft: false, state: "MERGED", headRefName: "feat/otro", body: "", mergedAt: "2026-12-01T00:00:00Z", closedAt: null, ...o });
const ghRun = (head, search) => async (cmd, args) => {
  const r = args.includes("--head") ? head : search;
  return { code: 0, stdout: "[]", stderr: "", ...r, ...(r.list ? { stdout: JSON.stringify(r.list) } : {}) };
};

test("readMerged pide mergeados sin fecha y marca incompleto con 200", async () => {
  let seen;
  const run = async (cmd, args) => { seen = args; return { code: 0, stdout: JSON.stringify(Array.from({ length: 200 }, (_, i) => pr(i + 1))), stderr: "" }; };
  const r = await readMerged("/r", run, undefined, 1000);
  equal(seen.includes("merged"), true); equal(seen.some((a) => a.includes("merged:>=")), false); equal(seen.includes("--search"), false);
  equal(r.data.prs.length, 200); equal(r.data.incomplete, true);
  equal((await readMerged("/r", ghRun({ list: [pr(1)] }, {}), undefined, 1000)).data.incomplete, false);
});
test("candidatePrs: PR ajeno da no, vinculado por Plan: da merged yes", async () => {
  const otro = pr(1, { body: "Plan: ai_docs/plans/otro.md" });
  deepEqual(await candidatePrs("/r", "mi-plan", ghRun({ list: [] }, { list: [otro] })), { any: "no", merged: "no" });
  const viñeta = pr(5, { body: "- Plan: `ai_docs/plans/mi-plan.md`" });
  equal((await candidatePrs("/r", "mi-plan", ghRun({ list: [] }, { list: [viñeta] }))).merged, "yes");
  const mio = pr(2, { body: "Plan: ai_docs/plans/mi-plan.md" });
  deepEqual(await candidatePrs("/r", "mi-plan", ghRun({ list: [] }, { list: [mio] })), { any: "yes", merged: "yes" });
  deepEqual(await candidatePrs("/r", "mi-plan", ghRun({ list: [pr(3, { headRefName: "feat/mi-plan", state: "OPEN", mergedAt: null })] }, { list: [] })), { any: "yes", merged: "no" });
});
test("candidatePrs: consulta fallida o llena no descarta", async () => {
  const fail = { code: 1, stderr: "HTTP 502" };
  deepEqual(await candidatePrs("/r", "p", ghRun({ list: [] }, fail)), { any: "unknown", merged: "unknown" });
  const linked = pr(2, { headRefName: "feat/p" });
  deepEqual(await candidatePrs("/r", "p", ghRun({ list: [linked] }, fail)), { any: "yes", merged: "yes" });
  const llena = Array.from({ length: 50 }, (_, i) => pr(i + 10));
  deepEqual(await candidatePrs("/r", "p", ghRun({ list: [linked] }, { list: llena })), { any: "yes", merged: "yes" });
  deepEqual(await candidatePrs("/r", "p", ghRun({ list: [] }, { list: llena })), { any: "unknown", merged: "unknown" });
});

test("readRepo trae el owner/repo de origin una sola vez", async () => {
  let remotes = 0;
  const run = fakeRun({ "sh": (args) => ({ code: 0, stdout: args[1].startsWith("test") ? "yes\n" : "" }),
    "git": (args) => args.includes("remote") ? (remotes++, { code: 0, stdout: "git@github.com:o/r.git\n", stderr: "" }) : { code: 0, stdout: "worktree /r\nHEAD abc\nbranch refs/heads/main\n", stderr: "" } });
  const a = await readRepo("/r", run, undefined, 1000);
  equal(a.repoSlug, "o/r");
  equal((await readRepo("/r", run, a, 2000)).repoSlug, "o/r");
  equal(remotes, 1);
  equal((await readRepo("/r", fakeRun({ "sh": { code: 0, stdout: "yes\n" }, "git": { code: 128, stderr: "x" } }), undefined, 1)).repoSlug, null);
});
const ficha = JSON.stringify({ v: 1, session: "s", estado: "activa" });
const flota = (o) => fakeRun({
  sh: (args) => (args[1].startsWith("test") ? { code: o.sh ?? 0 } : o.cat ?? { code: 0, stdout: "[]" }),
  python3: o.py ?? { code: 0, stdout: JSON.stringify({ ok: true, archivos: { "a.json": ficha } }) },
});
test("leerFlota con carpeta ausente da existe false", async () => {
  equal((await leerFlota(flota({ sh: 1 }), "/f")).existe, false);
});
test("leerFlota falla por parte", async () => {
  const r = await leerFlota(flota({ cat: { code: 0, stdout: "{" } }), "/f");
  equal(r.existe, true); equal(r.fichas.ok, true); equal(r.fichas.data.length, 1); equal(r.temas.ok, false);
  const p = await leerFlota(flota({ py: { code: 0, stdout: JSON.stringify({ ok: false }) } }), "/f");
  equal(p.fichas.ok, false); equal(p.temas.ok, true); equal(p.temas.text, "[]");
});
test("leerFlota: temas.json ausente es ok con lista vacia, un error de lectura no", async () => {
  let script;
  const run = fakeRun({ sh: (args) => { if (args[1].startsWith("test")) return { code: 0 }; script = args; return { code: 0, stdout: "[]\n" }; }, python3: { code: 0, stdout: JSON.stringify({ ok: true, archivos: {} }) } });
  const r = await leerFlota(run, "/f");
  equal(r.temas.ok, true); equal(r.temas.text.trim(), "[]"); equal(script[3], "/f/temas.json");
  equal((await leerFlota(flota({ cat: { code: 1, stderr: "denegado" } }), "/f")).temas.ok, false);
});
test("readRepo no repite git remote si origin no existe", async () => {
  let remotes = 0;
  const run = fakeRun({ "sh": (args) => ({ code: 0, stdout: args[1].startsWith("test") ? "yes\n" : "" }),
    "git": (args) => args.includes("remote") ? (remotes++, { code: 128, stderr: "no remote" }) : { code: 0, stdout: "worktree /r\nHEAD abc\nbranch refs/heads/main\n", stderr: "" } });
  const a = await readRepo("/r", run, undefined, 1000);
  equal(a.repoSlug, null);
  equal((await readRepo("/r", run, a, 2000)).repoSlug, null);
  equal(remotes, 1);
});
