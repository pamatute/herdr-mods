import { test } from "node:test";
import { equal, deepEqual } from "node:assert/strict";
import { countTasks, parseLedger, planStatus, planLine, slugOf, normalizePr, mtimeMs, prsFor,
  mergePlans, pickPane, cardState, looseBlocked, toClean, slugMs, planMark, tracker, migrateView, prIndex, needsGh } from "./model.js";

const H = 3600e3, NOW = Date.parse("2026-11-17T12:00:00Z");
test("countTasks", () => equal(countTasks("### Task 1: A\n## x\n### Task 2: B\n### Taskless"), 2));
test("parseLedger", () => deepEqual(parseLedger(
  "Task 1: complete (orchestrator)\nTask 2: dispatched (base x)\nTask 2: complete\nMigration lock: waiting (feat/b)\nMigration lock: acquired\nTask 3: dispatched\nTask 4: dispatched"),
  { done: [1, 2], current: 3, lockWaiting: false }));
test("lock waiting", () => equal(parseLedger("Migration lock: waiting (feat/b)").lockWaiting, true));
test("planStatus", () => { equal(planStatus("---\ntitle: x\nstatus: approved\n---\n# x"), "approved"); equal(planStatus("# sin fm"), null); });
test("planLine", () => equal(planLine("Plan: ai_docs/plans/2026-11-17-a.md\n\nresto"), "ai_docs/plans/2026-11-17-a.md"));
test("planLine acepta viñeta, backticks y negrita, y rechaza prosa", () => {
  const p = "ai_docs/plans/2026-12-01-a.md";
  equal(planLine("## Resumen\n- Plan: `" + p + "`\notro"), p);
  equal(planLine("* **Plan:** `" + p + "`"), p);
  equal(planLine("Plan: " + p), p);
  equal(planLine("Planificado: x"), null);
  equal(planLine("Seguimos el plan: x y el plan de otro"), null);
  equal(planLine("Ver el Plan: " + p), null);
});
test("slugOf", () => equal(slugOf("ai_docs/plans/2026-11-17-a.md"), "2026-11-17-a"));
test("normalize real inputs", () => {
  equal(normalizePr({ mergedAt: "2026-11-15T10:00:00Z", closedAt: "" }).mergedAt, Date.parse("2026-11-15T10:00:00Z"));
  equal(normalizePr({ mergedAt: null, closedAt: null }).closedAt, null);
  equal(mtimeMs("1794672656\n"), 1794672656000); equal(mtimeMs(""), null);
});
test("prsFor by branch or body", () => deepEqual(prsFor("2026-11-17-a", [
  { number: 3, headRefName: "feat/2026-11-17-a", body: "" },
  { number: 9, headRefName: "otra", body: "Plan: ai_docs/plans/2026-11-17-a.md" },
  { number: 5, headRefName: "otra", body: "" }]).map(p => p.number), [9, 3]));
test("plan only in worktree survives", () => deepEqual(
  mergePlans([{ slug: "x", path: "/r/ai_docs/plans/x.md", text: "m" }],
    [[{ slug: "y", path: "/r/.claude/worktrees/y/ai_docs/plans/y.md", text: "w" }], [{ slug: "x", path: "/wt/x.md", text: "w" }]], [])
    .map(p => [p.slug, p.text]).sort(), [["x", "w"], ["y", "w"]]));
test("plan gone after cleanup stays in done", () => {
  const plans = mergePlans([], [], [{ number: 4, headRefName: "feat/z", body: "Plan: ai_docs/plans/z.md", state: "MERGED", mergedAt: NOW - H }]);
  deepEqual(plans.map(p => [p.slug, p.text]), [["z", null]]);
  equal(cardState({ status: null, ledgerMtime: null, prs: [{ state: "MERGED", mergedAt: NOW - H }], blocked: false }, NOW), "done");
});
test("pickPane chooses the exact worktree", () => {
  const panes = [{ pane: "p1", tab: "t1", cwd: "/r" }, { pane: "p2", tab: "t2", cwd: "/r/.claude/worktrees/a/src" }, { pane: "p3", tab: "t3", cwd: "/r/.claude/worktrees/b" }];
  equal(pickPane(panes, "/r/.claude/worktrees/b").pane, "p3");
  equal(pickPane(panes, "/r/.claude/worktrees/a").pane, "p2");
  equal(pickPane(panes, "/r/.claude/worktrees/c"), null);
});
const base = { status: "in-progress", ledgerMtime: null, prs: [], blocked: false };
test("precedence", () => {
  equal(cardState({ ...base, blocked: true, prs: [{ state: "OPEN", isDraft: false }] }, NOW), "needs");
  equal(cardState({ ...base, status: "done", prs: [{ state: "MERGED", mergedAt: NOW - 2 * 24 * H }] }, NOW), "done");
  equal(cardState({ ...base, prs: [{ state: "MERGED", mergedAt: NOW - 8 * 24 * H }] }, NOW), null);
  equal(cardState({ ...base, prs: [{ state: "OPEN", isDraft: false }] }, NOW), "merge");
  equal(cardState({ ...base, ledgerMtime: NOW - H }, NOW), "working");
  equal(cardState({ ...base, ledgerMtime: NOW - 3 * H }, NOW), "paused");
  equal(cardState({ ...base, prs: [{ state: "OPEN", isDraft: true }] }, NOW), "paused");
  equal(cardState(base, NOW), "planned");
  equal(cardState({ ...base, prs: [{ state: "CLOSED" }] }, NOW), null);
  equal(cardState({ ...base, status: null }, NOW), null);
  equal(cardState({ ...base, status: "archived" }, NOW), null);
  equal(cardState({ ...base, status: "done", prs: [{ state: "OPEN", isDraft: false }] }, NOW), "merge");
  equal(cardState({ ...base, status: null, prs: [{ state: "OPEN", isDraft: false }] }, NOW), "merge");
});
test("unassociated blocked terminal becomes loose card", () => deepEqual(
  looseBlocked([{ cwd: "/r", status: "blocked" }, { cwd: "/r/.claude/worktrees/a/src", status: "blocked" },
    { cwd: "/s", status: "error" }, { cwd: "/x", status: "working" }], ["/r/.claude/worktrees/a"]).map(p => p.cwd), ["/r", "/s"]));
test("toClean", () => deepEqual(toClean(
  [{ path: "/wt/a", branch: "feat/a" }, { path: "/wt/b", branch: "feat/b" }],
  [{ headRefName: "feat/a", state: "MERGED" }, { headRefName: "feat/b", state: "OPEN" }]), ["/wt/a"]));
import { planTitle, planDate } from "./model.js";
test("planTitle prefers frontmatter, then heading, then slug", () => {
  equal(planTitle('---\ntitle: "Rescate y retiro"\nstatus: x\n---\n# Otro', "2026-10-28-a"), "Rescate y retiro");
  equal(planTitle("# Buscador dashboard\nresto", "2026-10-06-b"), "Buscador dashboard");
  equal(planTitle(null, "2026-11-22-go-home-v1"), "Go home v1");
  equal(planTitle("# Plan: dashboard del buscador", "x"), "Dashboard del buscador");
  equal(planTitle("# Home repos fase 1, plan de implementación", "x"), "Home repos fase 1");
});
test("planDate", () => { equal(planDate("2026-10-28-a"), "28 oct"); equal(planDate("sin-fecha"), null); });
import { checksOf } from "./model.js";
test("checksOf", () => {
  equal(checksOf([]), null); equal(checksOf(undefined), null);
  equal(checksOf([{ status: "COMPLETED", conclusion: "SUCCESS" }, { state: "SUCCESS" }]), "pass");
  equal(checksOf([{ status: "IN_PROGRESS", conclusion: "" }, { status: "COMPLETED", conclusion: "SUCCESS" }]), "pending");
  equal(checksOf([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }]), "fail");
  equal(checksOf([{ state: "ERROR" }]), "fail");
  equal(normalizePr({ number: 1, statusCheckRollup: [{ state: "PENDING" }] }).checks, "pending");
  equal("statusCheckRollup" in normalizePr({ statusCheckRollup: [] }), false);
});
import { prBucket, prBlockers } from "./model.js";
test("prBucket", () => {
  const base = { isDraft: false, reviewRequests: [], author: { login: "yo" }, checks: "pass", mergeable: "MERGEABLE", reviewDecision: null };
  equal(prBucket({ ...base, isDraft: true }, "yo"), "draft");
  equal(prBucket({ ...base, author: { login: "otro" }, reviewRequests: [{ login: "yo" }] }, "yo"), "review");
  equal(prBucket({ ...base, reviewRequests: [{ login: "yo" }] }, "yo"), "ready");
  equal(prBucket({ ...base, checks: "fail" }, "yo"), "blocked");
  equal(prBucket({ ...base, mergeable: "CONFLICTING" }, "yo"), "blocked");
  equal(prBucket({ ...base, checks: "pending" }, "yo"), "running");
  equal(prBucket(base, "yo"), "ready");
  deepEqual(prBlockers({ checks: "fail", mergeable: "CONFLICTING", reviewDecision: "CHANGES_REQUESTED" }), ["checks fallando", "conflictos", "cambios pedidos"]);
});

import { parsePlan, ledgerByTask, taskTimes, taskState } from "./model.js";

test("parsePlan arma resumen, secciones y tasks con sus steps", () => {
  const plan = parsePlan("---\nstatus: approved\n---\n# Título\n\nIntro.\n\n## Contexto\nalgo\n\n### Task 1: Primera\n- [x] **Step 1**\n- [ ] **Step 2**\n### Task 2\nnada\n");
  deepEqual(plan.map((s) => [s.id, s.title]), [["intro", "Resumen"], ["sec-1", "Contexto"], ["task-1", "Primera"], ["task-2", "Task 2"]]);
  deepEqual([plan[2].steps, plan[2].stepsDone], [2, 1]);
  equal(plan[0].md, "Intro.");
});

test("parsePlan sin texto previo a las secciones no deja resumen vacío", () => {
  deepEqual(parsePlan("### Task 3: Sola").map((s) => s.id), ["task-3"]);
});

test("ledgerByTask agrupa por task y separa notas", () => {
  const l = ledgerByTask("# SDD\nTask 2: dispatched (base x)\nNota 2026-12-15: algo general\nTask 2: Ruling: se escanea solo upgrade\nTask 2: minor (deferred): test flojo\nTask 2: complete\nTask 3: dispatched\n");
  deepEqual(l.tasks.get(2).map((e) => e.kind), ["dispatch", "ruling", "minor", "done"]);
  deepEqual(l.notes, ["algo general"]);
  equal(l.tasks.get(3)[0].kind, "dispatch");
});

test("taskTimes toma brief como inicio y el último reporte o review como fin", () => {
  const r = taskTimes("100 /x/task-2-brief.md\n700 /x/task-2-report.md\n1300 /x/task-2-rereview-1.md\n2000 /x/task-3-brief.md\nbasura");
  deepEqual(r.times.get(2), { start: 100000, end: 1300000 });
  deepEqual(r.times.get(3), { start: 2000000, end: null });
  equal(r.pace, 1200000);
  equal(taskTimes("").pace, null);
});

test("taskState", () => {
  const p = { done: [1, 2], current: 3 };
  deepEqual([1, 3, 4].map((n) => taskState(n, p)), ["done", "current", "pending"]);
  equal(taskState(1, null), "pending");
  equal(taskState(5, null, { steps: 2, stepsDone: 2 }), "done");
  equal(ledgerByTask("Task 2: implementer DONE en abc. Review despachado").tasks.get(2)[0].kind, "report");
});

const DAYMS = 24 * H, MNOW = Date.parse("2026-12-16T12:00:00Z"), MO = { staleDays: 30, idleDays: 14 };
const mp = (o = {}) => ({ status: "approved", steps: { done: 0, total: 0 }, taskIds: [1, 2, 3], ledgerDone: null, ledgerMtime: null,
  prOpenUpdatedAt: null, isDraftPr: false, slug: "2026-12-10-x", gh: { merged: "no", any: "no" }, ...o });
const mark = (o) => planMark(mp(o), MNOW, MO).mark;
test("slugMs", () => { equal(slugMs("2026-10-01-x"), Date.UTC(2026, 9, 1)); equal(slugMs("sin-fecha"), null); });
test("planMark done y archived sin marca", () => {
  for (const status of ["done", "archived"]) deepEqual(planMark(mp({ status, gh: { merged: "yes", any: "yes" } }), MNOW, MO), { mark: null, noGh: false });
});
test("planMark PR mergeado", () => equal(mark({ status: "draft", gh: { merged: "yes", any: "yes" } }), "parece-hecho"));
test("planMark steps completos", () => {
  equal(mark({ steps: { done: 4, total: 4 } }), "parece-hecho");
  equal(mark({ steps: { done: 0, total: 0 } }), null);
});
test("planMark ledger completo como conjunto", () => {
  equal(mark({ ledgerDone: [3, 1, 2] }), "parece-hecho");
  equal(mark({ ledgerDone: [1, 1, 2, 3] }), "parece-hecho");
  for (const ledgerDone of [[1, 2], [1, 2, 3, 4], [1, 2, 5]]) equal(mark({ ledgerDone }), null);
  equal(mark({ taskIds: [], ledgerDone: [] }), null);
});
test("planMark auditar", () => {
  const old = { ledgerDone: [1], ledgerMtime: MNOW - 15 * DAYMS };
  equal(mark(old), "auditar");
  equal(mark({ ...old, prOpenUpdatedAt: MNOW - DAYMS }), null);
  equal(mark({ ledgerDone: [1], ledgerMtime: MNOW - 13 * DAYMS }), null);
  equal(mark({ slug: "sin-fecha" }), null);
});
test("planMark obsoleto y noGh", () => {
  const p = { slug: "2026-10-01-x" };
  equal(mark(p), "obsoleto");
  deepEqual(planMark(mp({ ...p, gh: { merged: "unknown", any: "unknown" } }), MNOW, MO), { mark: null, noGh: true });
  deepEqual(planMark(mp({ steps: { done: 3, total: 3 }, gh: { merged: "unknown", any: "unknown" } }), MNOW, MO), { mark: "parece-hecho", noGh: true });
  equal(mark({ ...p, gh: { merged: "no", any: "yes" } }), null);
  equal(mark({ slug: "2026-12-10-x" }), null);
});
test("planMark obsoleto solo en draft o approved", () => {
  for (const status of ["draft", "approved"]) equal(mark({ status, slug: "2026-10-01-x" }), "obsoleto");
  for (const status of [null, "in-progress"]) equal(mark({ status, slug: "2026-10-01-x" }), null);
});
test("planMark precedencia", () => equal(mark({ steps: { done: 1, total: 1 }, ledgerDone: [1], ledgerMtime: MNOW - 20 * DAYMS }), "parece-hecho"));

const handle = () => ({ n: 0, cancel() { this.n++; } });
test("tracker cancela cada handle una vez y descarta las generaciones viejas", () => {
  const tr = tracker(), a = tr.add(handle()), b = tr.add(handle()), c = tr.add(handle());
  tr.drop(c);
  equal(tr.current(0), true);
  const g = tr.next();
  equal(tr.current(g), true); equal(tr.current(g - 1), false);
  tr.dispose(); tr.dispose();
  deepEqual([a.n, b.n, c.n], [1, 1, 0]);
  equal(tr.current(g), false);
});
test("tracker: una carga diferida que resuelve después de next() no aplica su resultado", async () => {
  const tr = tracker(), applied = [];
  let release;
  const slow = new Promise((r) => { release = r; });
  const load = async (value, wait) => { const gen = tr.next(); const v = await wait; if (tr.current(gen)) applied.push(v ?? value); };
  const first = load("viejo", slow);
  await load("nuevo", Promise.resolve());
  release("viejo"); await first;
  deepEqual(applied, ["nuevo"]);
  const late = load("tarde", slow); tr.dispose(); await late;
  deepEqual(applied, ["nuevo"]);
});

test("migrateView", () => {
  deepEqual(migrateView("list", true), { view: "plans", plansView: "list" });
  deepEqual(migrateView("board", false), { view: "plans", plansView: "board" });
  deepEqual(migrateView(null, true), { view: "sessions", plansView: null });
  deepEqual(migrateView(null, false), { view: "plans", plansView: null });
  deepEqual(migrateView("sessions", false), { view: "plans", plansView: null });
  deepEqual(migrateView("sessions", true), { view: "sessions", plansView: null });
  deepEqual(migrateView("plans", true), { view: "plans", plansView: null });
  deepEqual(migrateView("prs", false), { view: "prs", plansView: null });
});
test("prIndex da lo mismo que prsFor para cada slug", () => {
  const prs = [{ number: 1, headRefName: "feat/a", body: "" }, { number: 3, headRefName: "x", body: "- Plan: `ai_docs/plans/a.md`" },
    { number: 2, headRefName: "feat/b", body: "Plan: ai_docs/plans/b.md" }, { number: 4, headRefName: "main", body: "" }];
  const idx = prIndex(prs);
  for (const slug of ["a", "b", "c"]) deepEqual(idx.get(slug) ?? [], prsFor(slug, prs));
});
test("needsGh: done y archived nunca van a la cola", () => {
  const sin = { listsMerged: false, localDone: false, mergedFull: false, candidate: false, mergedRead: true };
  for (const status of ["done", "archived"]) equal(needsGh({ ...sin, status, candidate: true }), false);
  equal(needsGh({ ...sin, status: "draft" }), true);
  equal(needsGh({ ...sin, status: "draft", mergedFull: true }), false);
  equal(needsGh({ ...sin, status: "draft", mergedFull: true, candidate: true }), true);
  equal(needsGh({ ...sin, status: "draft", listsMerged: true }), false);
});
test("needsGh: sin la primera lectura de mergeados no se encola", () => {
  const base = { status: "draft", listsMerged: false, localDone: false, mergedFull: false, candidate: true };
  equal(needsGh({ ...base, mergedRead: false }), false);
  equal(needsGh({ ...base, mergedRead: true }), true);
});
