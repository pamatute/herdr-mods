import { test } from "node:test";
import { equal, deepEqual } from "node:assert/strict";
import { countTasks, parseLedger, planStatus, planLine, slugOf, normalizePr, mtimeMs, prsFor,
  mergePlans, pickPane, cardState, looseBlocked, toClean } from "./model.js";

const H = 3600e3, NOW = Date.parse("2026-11-17T12:00:00Z");
test("countTasks", () => equal(countTasks("### Task 1: A\n## x\n### Task 2: B\n### Taskless"), 2));
test("parseLedger", () => deepEqual(parseLedger(
  "Task 1: complete (orchestrator)\nTask 2: dispatched (base x)\nTask 2: complete\nMigration lock: waiting (feat/b)\nMigration lock: acquired\nTask 3: dispatched\nTask 4: dispatched"),
  { done: [1, 2], current: 3, lockWaiting: false }));
test("lock waiting", () => equal(parseLedger("Migration lock: waiting (feat/b)").lockWaiting, true));
test("planStatus", () => { equal(planStatus("---\ntitle: x\nstatus: approved\n---\n# x"), "approved"); equal(planStatus("# sin fm"), null); });
test("planLine", () => equal(planLine("Plan: ai_docs/plans/2026-11-17-a.md\n\nresto"), "ai_docs/plans/2026-11-17-a.md"));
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
