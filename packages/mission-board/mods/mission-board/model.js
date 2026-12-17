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
  const m = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Plan:(?:\*\*)?[ \t]*`?([^\s`*]+)/m.exec(body || "");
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

export function prIndex(prs) {
  const out = new Map();
  for (const p of prs) {
    const line = planLine(p.body);
    const slugs = new Set([p.headRefName?.startsWith("feat/") ? p.headRefName.slice(5) : null, line ? slugOf(line) : null]);
    for (const s of slugs) if (s) (out.get(s) ?? out.set(s, []).get(s)).push(p);
  }
  for (const list of out.values()) list.sort((a, b) => b.number - a.number);
  return out;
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

// El plan en secciones navegables: lo de antes del primer "## " es el resumen, cada "## " es una
// sección y cada "### Task N" una task. steps cuenta los checkboxes de cada una.
export function parsePlan(text) {
  const body = (text || "").replace(/^---\n[\s\S]*?\n---\n?/, "");
  const out = [];
  let cur = { id: "intro", kind: "section", title: "Resumen", lines: [] };
  for (const line of body.split("\n")) {
    const task = /^### Task (\d+)\s*[:.-]?\s*(.*)$/.exec(line);
    const sec = !task && /^## (.+)$/.exec(line);
    if (task || sec) {
      out.push(cur);
      cur = task ? { id: `task-${task[1]}`, kind: "task", n: +task[1], title: task[2].trim() || `Task ${task[1]}`, lines: [] }
        : { id: `sec-${out.length}`, kind: "section", title: sec[1].trim(), lines: [] };
    } else if (!(cur.id === "intro" && /^# /.test(line))) cur.lines.push(line);
  }
  out.push(cur);
  return out.map(({ lines, ...s }) => {
    const md = lines.join("\n").trim();
    return { ...s, md, steps: (md.match(/^\s*- \[[ xX]\]/gm) || []).length, stepsDone: (md.match(/^\s*- \[[xX]\]/gm) || []).length };
  }).filter((s) => s.kind === "task" || s.md);
}

const KINDS = [["done", /: complete/], ["dispatch", /: dispatched/], ["ruling", /Ruling/], ["minor", /minor/i],
  ["report", /DONE/], ["review", /review/i]];

// Las líneas del ledger por task, en orden, con su tipo. Las que empiezan con "Nota" son generales.
export function ledgerByTask(text) {
  const tasks = new Map(), notes = [];
  for (const line of (text || "").split("\n")) {
    const m = /^Task (\d+):\s*(.*)$/.exec(line);
    if (m) {
      const kind = KINDS.find(([, re]) => re.test(line))?.[0] ?? "note";
      if (!tasks.has(+m[1])) tasks.set(+m[1], []);
      tasks.get(+m[1]).push({ kind, text: m[2] });
    } else if (/^Nota\b/.test(line)) notes.push(line.replace(/^Nota[^:]*:\s*/, ""));
  }
  return { tasks, notes };
}

// De `stat -f '%m %N'` sobre task-N-*.md: cuándo arrancó cada task (su brief) y cuándo tuvo su
// último reporte o review. pace es el promedio de las que tienen los dos.
export function taskTimes(out) {
  const times = new Map();
  for (const line of (out || "").split("\n")) {
    const m = /^(\d+) .*\/task-(\d+)-([a-z-]+?)(?:-\d+)?\.md$/.exec(line.trim());
    if (!m) continue;
    const at = +m[1] * 1000, n = +m[2], t = times.get(n) ?? { start: null, end: null };
    if (m[3] === "brief") t.start = t.start === null ? at : Math.min(t.start, at);
    else t.end = Math.max(t.end ?? 0, at);
    times.set(n, t);
  }
  const spans = [...times.values()].filter((t) => t.start !== null && t.end !== null && t.end > t.start).map((t) => t.end - t.start);
  return { times, pace: spans.length ? spans.reduce((a, b) => a + b, 0) / spans.length : null };
}

// Hecha si el ledger la cerró o si tiene todos sus checkboxes marcados (tasks fuera del alcance del ledger).
export function taskState(n, progress, task) {
  if (progress?.done.includes(n) || (task?.steps > 0 && task.stepsDone === task.steps)) return "done";
  if (progress?.current === n) return "current";
  return "pending";
}

export function slugMs(slug) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(slug || "");
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}

export function planMark(p, now, o) {
  if (p.status === "done" || p.status === "archived") return { mark: null, noGh: false };
  const { merged, any } = p.gh;
  const noGh = merged === "unknown" || any === "unknown";
  const hasLedger = p.ledgerDone !== null, hasPr = p.prOpenUpdatedAt !== null;
  const ids = new Set(p.taskIds), ledger = new Set(p.ledgerDone || []);
  const ledgerComplete = ids.size > 0 && ids.size === ledger.size && [...ids].every((n) => ledger.has(n));
  if (merged === "yes" || (p.steps.total > 0 && p.steps.done === p.steps.total) || ledgerComplete) return { mark: "parece-hecho", noGh };
  const times = [p.ledgerMtime, p.prOpenUpdatedAt].filter((t) => t !== null);
  const last = times.length ? Math.max(...times) : slugMs(p.slug);
  const age = last === null ? null : now - last;
  if ((hasLedger || hasPr) && age !== null && age > o.idleDays * DAY) return { mark: "auditar", noGh };
  if ((p.status === "draft" || p.status === "approved") && !hasLedger && !hasPr && any === "no" && age !== null && age > o.staleDays * DAY) return { mark: "obsoleto", noGh };
  return { mark: null, noGh };
}

export function needsGh({ status, listsMerged, localDone, mergedFull, candidate, mergedRead }) {
  if (status === "done" || status === "archived" || !mergedRead) return false;
  return (!listsMerged && !localDone && !mergedFull) || candidate;
}

export function migrateView(stored, flotaExiste) {
  if (stored === "board" || stored === "list") return { view: "plans", plansView: stored };
  if (stored === "plans" || stored === "prs") return { view: stored, plansView: null };
  return { view: flotaExiste ? "sessions" : "plans", plansView: null };
}

// Los handles de timers, tareas y watchers de una vista, para cancelarlos juntos, y la generación
// de cada carga para descartar las que resuelven después de otra más nueva o de dispose().
export function tracker() {
  const handles = new Set();
  let gen = 0;
  return {
    add(h) { handles.add(h); return h; },
    drop(h) { handles.delete(h); },
    next() { return ++gen; },
    current(g) { return g === gen; },
    dispose() { gen++; for (const h of handles) h.cancel(); handles.clear(); },
  };
}
