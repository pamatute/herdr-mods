// Lecturas del panel, sin imports de herdr: `run` es exec en el mod y un falso en los tests.
import { normalizePr, prsFor, slugOf, mtimeMs } from "./model.js";
import { parseFicha, parseTemas, repoSlug } from "./sessions.js";

export function remember(prev, result, now) {
  if (result.ok) return { data: result.data, at: now, staleSince: null, err: null };
  if (!prev) return { data: null, at: null, staleSince: now, err: result.err };
  return { ...prev, staleSince: prev.staleSince ?? now, err: result.err };
}

async function attempt(fn) {
  try { return await fn(); } catch (e) { return { ok: false, err: String(e?.message || e) }; }
}

export function parseWorktrees(out) {
  return out.split("\n\n").map((block) => {
    const w = {};
    for (const line of block.split("\n")) {
      const [k, ...rest] = line.split(" "), v = rest.join(" ");
      if (k === "worktree") w.path = v;
      else if (k === "HEAD") w.head = v;
      else if (k === "branch") w.branch = v.replace(/^refs\/heads\//, "");
      else if (k === "prunable") w.prunable = true;
    }
    return w;
  }).filter((w) => w.path && !w.prunable);
}

// Un solo sh por checkout. Registros separados por \x1e, campos por \x1f. De cada plan solo viajan
// el frontmatter, el primer título, las líneas de task y los checkboxes: un repo con planes largos llenaba la memoria del mod.
const GATHER = `cd "$1" || exit 3
for f in ai_docs/plans/*.md; do [ -f "$f" ] && { printf '\\036P\\037%s\\037' "$f"; awk 'NR==1&&/^---$/{fm=1;print;next} fm{print;if(/^---$/)fm=0;next} /^# /&&!h{print;h=1;next} /^### Task [0-9]/{print} /^[ \t]*- \\[[ xX]\\]/{print substr($0,1,index($0,"]"))}' "$f"; }; done
for d in .superpowers/sdd/*/; do [ -f "$d/progress.md" ] && { printf '\\036L\\037%s\\037%s\\037%s\\037' "$d" "$(cat "$d/plan-path" 2>/dev/null)" "$(stat -f %m "$d/progress.md")"; grep -E '^(Task [0-9]+: |Migration lock:)' "$d/progress.md"; }; done
[ -f .superpowers/migration-lock/owner ] && { printf '\\036K\\037'; cat .superpowers/migration-lock/owner; }
exit 0`;

export function parseCheckout(dir, out) {
  const res = { plans: [], ledgers: [], lock: null };
  for (const rec of out.split("\x1e").slice(1)) {
    const f = rec.split("\x1f");
    if (f[0] === "P") res.plans.push({ slug: slugOf(f[1]), path: `${dir}/${f[1]}`, text: f.slice(2).join("\x1f") });
    else if (f[0] === "L") res.ledgers.push({ dir: `${dir}/${f[1]}`, planPath: f[2].trim() || null, mtime: mtimeMs(f[3]), text: f.slice(4).join("\x1f") });
    else if (f[0] === "K") res.lock = f.slice(1).join("\x1f").trim();
  }
  return res;
}

export async function readRepo(repo, run, prev, now) {
  let exists;
  try { exists = await run("sh", ["-c", 'test -d "$1" && echo yes || echo no', "_", repo]); } catch (e) { exists = { code: -1, stderr: String(e) }; }
  if (exists.code === 0 && exists.stdout.trim() === "no") return { gone: true };
  if (exists.code !== 0 || exists.stdout.trim() !== "yes") {
    const err = { ok: false, err: exists.stderr || "no se pudo leer la carpeta" };
    return { worktrees: remember(prev?.worktrees, err, now), checkouts: remember(prev?.checkouts, err, now), repoSlug: prev?.repoSlug ?? null };
  }
  const slug = prev?.repoSlug ?? await attempt(async () => {
    const r = await run("git", ["-C", repo, "remote", "get-url", "origin"]);
    return r.code === 0 ? repoSlug(r.stdout) : null;
  }).then((x) => (typeof x === "string" ? x : null));
  const wt = await attempt(async () => {
    const r = await run("git", ["-C", repo, "worktree", "list", "--porcelain"]);
    return r.code === 0 ? { ok: true, data: parseWorktrees(r.stdout) } : { ok: false, err: r.stderr.trim() };
  });
  const worktrees = remember(prev?.worktrees, wt, now);
  const co = wt.ok ? await attempt(async () => {
    const data = {};
    for (const w of wt.data) {
      const r = await run("sh", ["-c", GATHER, "_", w.path]);
      if (r.code !== 0) return { ok: false, err: r.stderr.trim() || `exit ${r.code}` };
      data[w.path] = parseCheckout(w.path, r.stdout);
    }
    return { ok: true, data };
  }) : wt;
  return { worktrees, checkouts: remember(prev?.checkouts, co, now), repoSlug: slug };
}

const FIELDS = "number,title,url,isDraft,state,headRefName,headRefOid,body,mergedAt,closedAt";
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export async function readPrs(repo, run, prev, now) {
  // Los checks solo importan en PRs abiertos, y pedirlos en los cerrados engorda la respuesta.
  const queries = [["--state", "open", "--json", FIELDS + ",statusCheckRollup,reviewDecision,reviewRequests,author,mergeable,additions,deletions,updatedAt"],
    ["--state", "merged", "--search", `merged:>=${day(now - 7 * 864e5)}`, "--json", FIELDS],
    ["--state", "closed", "--search", `closed:>=${day(now - 30 * 864e5)}`, "--json", FIELDS]];
  const result = await attempt(async () => {
    let all = [], incomplete = false;
    for (const q of queries) {
      const r = await run("gh", ["pr", "list", ...q, "--limit", "200"], { cwd: repo });
      if (r.code !== 0) return { ok: false, err: (r.stderr || r.stdout).trim() };
      const list = JSON.parse(r.stdout);
      if (list.length >= 200) incomplete = true;
      all = all.concat(list.map(normalizePr));
    }
    const seen = new Set();
    return { ok: true, data: { prs: all.filter((p) => !seen.has(p.number) && seen.add(p.number)), incomplete } };
  });
  return remember(prev, result, now);
}

export async function readMerged(repo, run, prev, now) {
  const result = await attempt(async () => {
    const r = await run("gh", ["pr", "list", "--state", "merged", "--limit", "200", "--json", FIELDS], { cwd: repo });
    if (r.code !== 0) return { ok: false, err: (r.stderr || r.stdout).trim() };
    const list = JSON.parse(r.stdout);
    return { ok: true, data: { prs: list.map(normalizePr), incomplete: list.length >= 200 } };
  });
  return remember(prev, result, now);
}

const CANDIDATES = 50;

export async function candidatePrs(repo, slug, run) {
  const queries = [["--head", `feat/${slug}`], ["--search", `${slug} in:body`]];
  const reads = await Promise.all(queries.map((q) => attempt(async () => {
    const r = await run("gh", ["pr", "list", ...q, "--state", "all", "--limit", String(CANDIDATES), "--json", FIELDS], { cwd: repo });
    if (r.code !== 0) return { ok: false, err: (r.stderr || r.stdout).trim() };
    const list = JSON.parse(r.stdout);
    return { ok: true, full: list.length >= CANDIDATES, linked: prsFor(slug, list.map(normalizePr)) };
  })));
  const verdict = (pick) => reads.some((r) => r.ok && r.linked.some(pick)) ? "yes"
    : reads.every((r) => r.ok && !r.full) ? "no" : "unknown";
  return { any: verdict(() => true), merged: verdict((p) => p.state === "MERGED") };
}

// Agentes que trabajan en un plan desde otra carpeta: el orquestador de superpowers suele correr
// fuera del worktree. Una carpeta cuenta si alguna sesión de Claude Code suya de las últimas dos
// horas menciona el slug del plan.
// ponytail: solo sesiones de Claude Code; otro agente se vincula por su carpeta, nada más.
const LINKED = `slug=$1; shift
for cwd in "$@"; do
  d="$HOME/.claude/projects/$(printf %s "$cwd" | sed 's/[^A-Za-z0-9]/-/g')"
  find "$d" -maxdepth 1 -name '*.jsonl' -mmin -120 2>/dev/null | while IFS= read -r f; do
    tail -c 3000000 "$f" | grep -qF -- "$slug" && { echo "$cwd"; break; }
  done
done | sort -u`;

export async function linkedCwds(slug, cwds, run) {
  if (!cwds.length) return [];
  const r = await run("sh", ["-c", LINKED, "_", slug, ...cwds]).catch(() => null);
  return r?.code === 0 ? r.stdout.split("\n").filter(Boolean) : [];
}

// ponytail: copia del script de hq-sidebar/read.js, cada mod lleva la suya
const PY = `import json,os,sys
d=sys.argv[1]
try:
  nombres=[n for n in os.listdir(d) if n.endswith('.json') and not n.endswith('.corrupt.json')]
except OSError:
  print(json.dumps({'ok':False}));sys.exit()
out={}
for n in nombres:
  try: out[n]=open(os.path.join(d,n),encoding='utf-8').read()
  except OSError: pass
print(json.dumps({'ok':True,'archivos':out}))`;

async function attempted(fn) {
  try { return await fn(); } catch { return { ok: false }; }
}

export async function leerFlota(run, dir) {
  const ex = await attempted(() => run("sh", ["-c", 'test -d "$1"', "_", dir]));
  if (ex.code !== 0) return { existe: false, fichas: { ok: false }, temas: { ok: false } };
  const [fichas, temas] = await Promise.all([
    attempted(async () => {
      const r = await run("python3", ["-c", PY, `${dir}/fichas`], { timeout: 10_000 });
      const j = r.code === 0 ? JSON.parse(r.stdout) : null;
      return j?.ok ? { ok: true, data: Object.values(j.archivos).map(parseFicha).filter(Boolean) } : { ok: false };
    }),
    attempted(async () => {
      const r = await run("cat", [`${dir}/temas.json`]);
      return r.code === 0 && parseTemas(r.stdout) ? { ok: true, text: r.stdout } : { ok: false };
    }),
  ]);
  return { existe: true, fichas, temas };
}
