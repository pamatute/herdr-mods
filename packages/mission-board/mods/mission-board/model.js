// Lógica pura del panel mission-board. Sin imports de herdr, se testea con node --test.
const H = 3600e3, DAY = 24 * H;

export const countTasks = (text) => (text.match(/^### Task \d+/gm) || []).length;

export function parseLedger(text) {
  const done = [...text.matchAll(/^Task (\d+): complete/gm)].map((m) => +m[1]);
  const doneSet = new Set(done);
  const pending = [...text.matchAll(/^Task (\d+): dispatched/gm)].map((m) => +m[1]).filter((n) => !doneSet.has(n));
  const locks = text.split("\n").filter((l) => l.startsWith("Migration lock:"));
  return {
    done: [...doneSet].sort((a, b) => a - b),
    current: pending.length ? Math.min(...pending) : null,
    lockWaiting: locks.length > 0 && /waiting/.test(locks[locks.length - 1]),
  };
}

export function planStatus(text) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  const m = fm && /^status:\s*(\S+)/m.exec(fm[1]);
  return m ? m[1].replace(/["']/g, "") : null;
}

export function planLine(body) {
  const m = /^Plan:\s*(\S+)/m.exec(body || "");
  return m ? m[1] : null;
}

export const slugOf = (path) => path.split("/").pop().replace(/\.md$/, "");

const ms = (iso) => (iso ? Date.parse(iso) : null);
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
export function checksOf(rollup) {
  if (!rollup?.length) return null;
  if (rollup.some((c) => FAILED.has(c.conclusion) || FAILED.has(c.state))) return "fail";
  if (rollup.some((c) => (c.status && c.status !== "COMPLETED") || c.state === "PENDING" || c.state === "EXPECTED")) return "pending";
  return "pass";
}

export const normalizePr = ({ statusCheckRollup, ...raw }) =>
  ({ ...raw, mergedAt: ms(raw.mergedAt), closedAt: ms(raw.closedAt), checks: checksOf(statusCheckRollup) });

export function mtimeMs(out) {
  const s = parseInt((out || "").trim(), 10);
  return Number.isFinite(s) ? s * 1000 : null;
}

export function prsFor(slug, prs) {
  return prs
    .filter((p) => p.headRefName === "feat/" + slug || (planLine(p.body) && slugOf(planLine(p.body)) === slug))
    .sort((a, b) => b.number - a.number);
}

export function mergePlans(main, worktrees, prs) {
  const bySlug = new Map(main.map((p) => [p.slug, p]));
  for (const list of worktrees) for (const p of list) bySlug.set(p.slug, p);
  for (const pr of prs) {
    const line = planLine(pr.body);
    if (line && !bySlug.has(slugOf(line))) bySlug.set(slugOf(line), { slug: slugOf(line), path: line, text: null });
  }
  return [...bySlug.values()];
}

const inside = (cwd, dir) => !!cwd && (cwd === dir || cwd.startsWith(dir.replace(/\/$/, "") + "/"));

export function pickPane(panes, worktree) {
  const hits = panes.filter((p) => inside(p.cwd, worktree));
  // ponytail: un worktree anidado dentro de otro se detecta por la ruta, no por la lista de worktrees
  const own = hits.filter((p) => !p.cwd.slice(worktree.length).includes("/.claude/worktrees/"));
  return own[0] || hits[0] || null;
}

export function cardState(plan, now) {
  const pr = plan.prs[0];
  if (plan.blocked) return "needs";
  if (pr && pr.state === "MERGED") return pr.mergedAt && now - pr.mergedAt <= 7 * DAY ? "done" : null;
  // Un PR ready gana sobre el status del plan: el plan se cierra en la rama antes del merge.
  if (pr && pr.state === "OPEN" && !pr.isDraft) return "merge";
  if (plan.status === null) return null;
  if (pr && pr.state === "CLOSED") return null;
  if (plan.status === "done" || plan.status === "archived") return null;
  if (plan.ledgerMtime !== null && now - plan.ledgerMtime < 2 * H) return "working";
  if (plan.ledgerMtime !== null || (pr && pr.isDraft)) return "paused";
  return ["draft", "approved", "in-progress"].includes(plan.status) ? "planned" : null;
}

export function looseBlocked(terms, worktrees) {
  return terms.filter((t) => (t.status === "blocked" || t.status === "error") && !worktrees.some((w) => inside(t.cwd, w)));
}

export function toClean(worktrees, prs) {
  const merged = new Set(prs.filter((p) => p.state === "MERGED").map((p) => p.headRefName));
  return worktrees.filter((w) => merged.has(w.branch)).map((w) => w.path);
}

const tidy = (s) => s.replace(/^plan\s*[:·-]\s*/i, "").replace(/,?\s*plan de implementaci[oó]n$/i, "").trim();

export function planTitle(text, slug) {
  const t = rawTitle(text, slug), c = tidy(t);
  return c ? c.charAt(0).toUpperCase() + c.slice(1) : t;
}

function rawTitle(text, slug) {
  const fm = text && /^---\n([\s\S]*?)\n---/.exec(text);
  const t = fm && /^title:\s*["']?(.+?)["']?\s*$/m.exec(fm[1]);
  if (t) return t[1];
  const h = text && /^# (.+)$/m.exec(text);
  if (h) return h[1].trim();
  const s = slug.replace(/^\d{4}-\d{2}-\d{2}-/, "").replace(/-/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export function planDate(slug) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(slug);
  return m ? `${+m[3]} ${MESES[+m[2] - 1]}` : null;
}

// En qué grupo de la vista PRs cae un PR abierto, mirado desde `me` (el login de gh).
export function prBucket(pr, me) {
  if (pr.isDraft) return "draft";
  const asked = (pr.reviewRequests || []).some((r) => r.login && r.login === me);
  if (asked && pr.author?.login !== me) return "review";
  if (prBlockers(pr).length) return "blocked";
  if (pr.checks === "pending") return "running";
  return "ready";
}

export function prBlockers(pr) {
  const out = [];
  if (pr.checks === "fail") out.push("checks fallando");
  if (pr.mergeable === "CONFLICTING") out.push("conflictos");
  if (pr.reviewDecision === "CHANGES_REQUESTED") out.push("cambios pedidos");
  return out;
}
