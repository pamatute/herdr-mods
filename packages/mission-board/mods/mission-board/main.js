// Mission Board: sesiones por tema, planes por estado con sus marcas, y PRs de todos los repos abiertos.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, terminals, agents, exec, run, theme, watchFolder, checking, layout, props, appHome, home,
  readTextFile, writeTextFile, machines, openOverlay, window as app } from "herdr";
import { countTasks, parseLedger, planStatus, slugOf, prIndex, mergePlans, pickPane, cardState, looseBlocked, toClean,
  planTitle, planDate, prBucket, parsePlan, taskState, planMark, migrateView, needsGh } from "./model.js";
import { PlanWindow } from "./plan.js";
import { readRepo, readPrs, readMerged, candidatePrs, leerFlota, linkedCwds } from "./read.js";
import { sesiones, columnas, vinculada, sinSesion, keepGood } from "./sessions.js";
import { complete, reconcile, writeOp, fillPrompt, recoverCorrupt, pendingRetry, launchAction, pickSpace } from "./registry.js";

const COLS = [["needs", "Te necesita"], ["merge", "Para mergear"], ["working", "Trabajando"],
  ["paused", "Pausado"], ["planned", "Planificado"], ["done", "Hecho"], ["review", "Para revisar"]];
const VIEW_KEY = "mission-board.view", PLANS_KEY = "mission-board.plansView";
const MARKS = { "parece-hecho": ["parece hecho", "done"], auditar: ["auditar", "ansi3"], obsoleto: ["¿obsoleto?", "dim"], auditando: ["auditando", "working"] };
const STATUS = { working: "trabajando", blocked: "te necesita", error: "con error", idle: "en espera", done: "terminó" };
// Segunda ventana de Herdr con su propio home y un layout que solo tiene el board. Comparte
// herdr-core, así que ve los mismos spaces y terminales, y se puede llevar a otro monitor.
// $1 la carpeta del mod, $2 el home desacoplado, $3 el home principal, $4 las props del bloque en JSON.
// Cada vez reescribe el layout con las props actuales, también si la ventana ya corre, antes de salir.
const DETACH_SH = `export HERDR_APP_HOME="$2"
mkdir -p "$2/layouts" "$2/mods/mission-board" "$2/themes" || exit 4
lay=$(sed -n 's/.*"layout": *"\\([^"]*\\)".*/\\1/p' "$3/shared.json" 2>/dev/null | head -1)
th=$(grep -A3 '"theme"' "$3/layouts/.state/\${lay:-main}.json" 2>/dev/null | sed -n 's/.*"dark": *"\\([^"]*\\)".*/\\1/p' | head -1)
printf '{"id":"root","type":"column",%s"children":[{"id":"board","type":"block","content":{"mod":"mission-board","props":%s}}]}\\n' "\${th:+\\"theme\\":\\"$th\\",}" "$4" > "$2/layouts/board.json" || exit 4
herdr-app status >/dev/null 2>&1 && exit 0
pid=$(lsof -t "$2/herdr-app.sock" 2>/dev/null | head -1)
[ -n "$pid" ] && kill "$pid" && sleep 1
printf '%s' "$3" > "$2/main-home"
rsync -a --delete --exclude "*.d.ts" --exclude jsconfig.json "$1/" "$2/mods/mission-board/" || exit 1
cp -n "$3"/themes/*.json "$2/themes/" 2>/dev/null
[ -f "$2/settings.json" ] || cp "$3/settings.json" "$2/settings.json" 2>/dev/null
[ -f "$2/shared.json" ] || printf '{"layout":"board","frame.welcomed":"finished"}\\n' > "$2/shared.json"
nohup herdr-app >/dev/null 2>&1 &`;
const PR_GROUPS = [["review", "Te piden review"], ["ready", "Listos para mergear"], ["blocked", "Bloqueados"],
  ["running", "Checks corriendo"], ["draft", "Borradores"]];
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const MOD = "mission-board", REPOS_EVERY = 10000, PRS_EVERY = 60000, MERGED_EVERY = 600e3;
const CAND_FRESH = 24 * 3600e3, CAND_RETRY = 600e3;
const runner = (cmd, args, opts) => exec(cmd, args, { cwd: opts?.cwd, timeout: opts?.timeout ?? 20000 });
// ponytail: copia de expandir de hq-sidebar/read.js, cada mod lleva la suya
const expandir = (p, h) => (p === "~" || p?.startsWith("~/") ? h + p.slice(1) : p);
const conf = () => {
  const p = props() ?? {};
  return { flota: expandir(p.flota || "~/.local/share/flota", home()), staleDays: Number(p.staleDays ?? 30), idleDays: Number(p.idleDays ?? 14),
    auditPrompt: p.auditPrompt || null };
};
const fresh = (c, now) => !!c && now - c.at < (c.any === "unknown" || c.merged === "unknown" ? CAND_RETRY : CAND_FRESH);
const checkboxes = (text) => ({ total: (text.match(/^[ \t]*- \[[ xX]\]/gm) || []).length, done: (text.match(/^[ \t]*- \[[xX]\]/gm) || []).length });
const base = (p) => p.split("/").pop();
const inside = (cwd, dir) => !!cwd && (cwd === dir || cwd.startsWith(dir + "/"));
// Dentro del worktree y no en un worktree anidado (.claude/worktrees/ del checkout principal).
const within = (cwd, dir) => inside(cwd, dir) && !cwd.slice(dir.length).includes("/.claude/worktrees/");
const ago = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} d`;
};

// Si el board está en el layout, si ningún bloque o stack lo esconde. Abierto como overlay no
// aparece en el layout y cuenta como visible mientras esté abierto (idea de herdr-powertools).
function visible() {
  const walk = (node, shown) => {
    if (!node || typeof node !== "object") return null;
    const here = shown && !node.hidden;
    if (node.content?.mod === MOD) return here;
    let found = null;
    for (const child of node.children ?? []) {
      const r = walk(child, here && (node.type !== "stack" || node.active === child.id));
      if (r) return true;
      if (r === false) found = false;
    }
    return found;
  };
  return walk(layout(), true) !== false;
}

async function discoverRepos() {
  const out = new Set(), bySpace = {};
  for (const s of spaces()) {
    if (s.machine !== null || !s.folder) continue;
    const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: s.folder }).catch(() => null);
    if (r?.code === 0) { const m = r.stdout.trim().replace(/\/\.git\/?$/, ""); out.add(m); bySpace[s.id] = m; }
  }
  return { mains: [...out].filter((p) => !p.endsWith(".git")), bySpace };
}

export default class MissionBoard extends View {
  init(_props, cx) {
    this.cx = cx; this.side = null;
    if (props()?.plan) { this.planWin = new PlanWindow(props().plan, cx); return; }
    this.detached = !!props()?.detached;
    this.repos = {}; this.prs = {}; this.merged = {}; this.mergedAt = {}; this.watched = new Set();
    this.items = []; this.headers = []; this.planDirs = [];
    this.cand = new Map(); this.candQueue = [];
    this.flotaExiste = false; this.flota = null; this.sess = { cols: [], sin: [], aviso: null };
    this.host = ""; this.mainHome = null; this.firma = "";
    this.stored = localStorage.getItem(VIEW_KEY);
    const legacy = migrateView(this.stored, false).plansView;
    this.plansView = legacy || localStorage.getItem(PLANS_KEY) || "board";
    this.collapsed = new Set(["planned", "draft"]);
    this.me = null;
    this.reg = { entries: [] }; this.pending = []; this.live = new Map(); this.auditing = new Set();
    this.marked = {}; this.auditUi = {}; this.homeReady = false; this.regErr = null; this.spaceRepo = {};
    if (checking()) return;
    if (legacy) { this.stored = "plans"; localStorage.setItem(VIEW_KEY, "plans"); localStorage.setItem(PLANS_KEY, legacy); }
    cx.spawn(async (cx) => {
      const r = await exec("gh", ["api", "user", "--jq", ".login"], { timeout: 20000 }).catch(() => null);
      if (r?.code === 0) { this.me = r.stdout.trim(); cx.notify(); }
    });
    cx.spawn(async (cx) => {
      const r = await exec("hostname", [], { timeout: 5000 }).catch(() => null);
      this.host = r?.code === 0 ? r.stdout.trim() : "";
      this.mainHome = (await readTextFile(appHome() + "/main-home").catch(() => null))?.trim() || null;
      this.homeReady = true;
      this.collectSess(); cx.notify();
    });
    this.lastRepos = 0; this.lastPrs = 0; this.lastFlota = 0;
    this.poll(cx);
    cx.timer.every(3000, (cx) => this.poll(cx));
  }

  // Con la ventana tapada o minimizada, o el board oculto, no se lee nada. Al volver, lee en el acto.
  // No mira si Herdr es la app activa: en un monitor dedicado el board se ve sin estar activo.
  poll(cx) {
    // Una copia abierta como overlay o en la ventana desacoplada se ve siempre que esté abierta.
    const own = this.detached || !!props()?.overlay;
    if (app()?.visible === false || (!own && !visible())) { this.away = true; return; }
    const now = Date.now(), back = this.away;
    this.away = false;
    if (back || now - this.lastRepos >= REPOS_EVERY) this.tick(cx);
    // Un repo recién descubierto pide sus PRs en el acto: al arrancar, los spaces llegan tarde.
    const missing = Object.keys(this.repos).some((m) => !this.prs[m]);
    if (missing || back || now - this.lastPrs >= PRS_EVERY) this.tickPrs(cx);
    if (back || now - this.lastFlota >= REPOS_EVERY) { this.lastFlota = now; this.readFlota(cx); this.askCand(cx); }
    const firma = JSON.stringify(agents().map((a) => [a.address, a.status, a.space]));
    if (firma !== this.firma) { this.firma = firma; this.collectSess(); cx.notify(); }
    this.syncReg(cx);
  }

  regIo() {
    const home = this.mainHome ?? appHome(), path = home + "/mission-board-actions.json";
    return { home, read: () => readTextFile(path), write: (text, expected) => writeTextFile(path, text, expected),
      backup: (text) => writeTextFile(home + "/mission-board-actions.corrupt.json", text, null) };
  }

  syncReg(cx) {
    if (!this.homeReady || this.regBusy) return;
    this.regBusy = true;
    cx.spawn(async (cx) => {
      try {
        const io = this.regIo();
        await recoverCorrupt(io.read, io.write, io.backup);
        const tried = this.pending;
        const left = await pendingRetry(tried, (e) => writeOp(io.read, io.write, (r) => complete(r, e)));
        this.pending = this.pending.filter((e) => !tried.includes(e) || left.includes(e));
        const ready = machines().find((m) => m.name === null)?.layout === "ready", terms = terminals();
        this.reg = (await writeOp(io.read, io.write, (r) => reconcile(r, terms, ready, Date.now()))).reg;
        this.regErr = null; this.liveAudits(); cx.notify();
      } catch (e) { this.regErr = String(e?.message || e); cx.notify(); } finally { this.regBusy = false; }
    });
  }

  liveAudits() {
    const live = new Map(), auditing = new Set();
    for (const e of [...this.reg.entries, ...this.pending]) {
      if (e.tipo !== "audit") continue;
      live.set(e.checkout, e);
      for (const s of e.planes ?? []) auditing.add(`${e.checkout}:${s}`);
    }
    this.live = live; this.auditing = auditing;
  }

  audit(main, cx) {
    const ui = (this.auditUi[main] ??= {});
    if (ui.busy || !this.homeReady) return;
    const live = this.live.get(main);
    if (live) { if (live.terminal) this.focusAgent(live.terminal); return; }
    const marked = this.marked[main] ?? [], tpl = conf().auditPrompt;
    if (!marked.length || !tpl) return;
    ui.busy = true; ui.msg = null; cx.notify();
    const io = this.regIo(), repo = base(main);
    const space = pickSpace(spaces(), main, this.spaceRepo);
    const prompt = fillPrompt(tpl, { repo: main, planes: marked.map((m) => `${m.slug} (${MARKS[m.mark][0]})`) });
    const launch = async () => {
      const r = await exec("env", [`HERDR_APP_HOME=${io.home}`, "herdr-app", "do", "tab.new", ...(space ? ["--space", space.id] : []),
        "--name", `auditoría ${repo}`, "--folder", main, "--argv", '["claude"]', "--task", prompt, "--focus", "false"], { timeout: 30000 });
      let out = null;
      try { out = JSON.parse(r.stdout); } catch {}
      if (r.code !== 0 || !out?.terminal) throw new Error(out?.error || r.stderr?.trim() || "no se pudo abrir la pestaña");
      return out;
    };
    cx.spawn(async (cx) => {
      try {
        await recoverCorrupt(io.read, io.write, io.backup);
        const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        const r = await launchAction({ read: io.read, write: io.write, launch },
          { tipo: "audit", checkout: main, planes: marked.map((m) => m.slug) }, Date.now(), id);
        if (r.conflict) { this.reg = complete(this.reg, r.conflict); if (r.conflict.terminal) this.focusAgent(r.conflict.terminal); }
        else if (r.error) ui.msg = String(r.error?.message || r.error);
        else if (r.pending) this.pending.push(r.entry);
        else this.reg = complete(this.reg, r.entry);
        this.liveAudits();
      } catch (e) { ui.msg = String(e?.message || e); }
      finally { ui.busy = false; cx.notify(); }
    });
  }

  tab() { return migrateView(this.stored, this.flotaExiste).view; }

  readFlota(cx) {
    if (this.flotaBusy) return;
    this.flotaBusy = true;
    cx.spawn(async (cx) => {
      try {
        const dir = conf().flota;
        const ex = await runner("sh", ["-c", 'test -d "$1"', "_", dir]).catch(() => null);
        if (ex) this.flotaExiste = ex.code === 0;
        if (this.flotaExiste && this.tab() === "sessions") {
          const r = await leerFlota(runner, dir);
          if (r.existe) this.flota = keepGood(this.flota, r);
        }
        this.collectSess(); cx.notify();
      } catch {} finally { this.flotaBusy = false; }
    });
  }

  askCand(cx) {
    if (this.candBusy || !this.candQueue.length) return;
    const { main, slug } = this.candQueue.shift();
    this.candBusy = true;
    cx.spawn(async (cx) => {
      try {
        const r = await candidatePrs(main, slug, runner);
        this.cand.set(`${main}:${slug}`, { ...r, at: Date.now() });
        this.collect(); cx.notify();
      } catch {} finally { this.candBusy = false; }
    });
  }

  tick(cx) {
    if (this.busy) return;
    this.busy = true; this.lastRepos = Date.now();
    cx.spawn(async (cx) => {
      try {
        const { mains, bySpace } = await discoverRepos();
        this.spaceRepo = bySpace;
        for (const m of Object.keys(this.repos)) if (!mains.includes(m)) delete this.repos[m];
        for (const main of mains) {
          const r = await readRepo(main, runner, this.repos[main], Date.now());
          if (r.gone) { delete this.repos[main]; delete this.prs[main]; delete this.merged[main]; continue; }
          this.repos[main] = r;
          for (const w of r.worktrees.data || []) this.watch(`${w.path}/.superpowers/sdd`, cx);
        }
      } finally {
        this.busy = false; this.collect(); cx.notify();
        cx.spawn(async (cx) => { if (await this.relink()) cx.notify(); });
        if (Object.keys(this.repos).some((m) => !this.prs[m])) this.tickPrs(cx);
      }
    });
  }

  tickPrs(cx) {
    if (this.prsBusy) return;
    this.prsBusy = true; this.lastPrs = Date.now();
    cx.spawn(async (cx) => {
      try {
        for (const main of Object.keys(this.repos)) {
          this.prs[main] = await readPrs(main, runner, this.prs[main], Date.now());
          if (Date.now() - (this.mergedAt[main] ?? 0) >= MERGED_EVERY) {
            this.mergedAt[main] = Date.now();
            this.merged[main] = await readMerged(main, runner, this.merged[main], Date.now());
          }
          this.collect(); cx.notify();
        }
        this.prsErr = null;
      } catch (e) { this.prsErr = String(e?.message || e); cx.notify(); }
      finally { this.prsBusy = false; }
    });
  }

  // Agentes de otra carpeta del mismo repo vinculados a planes con movimiento en las últimas dos horas.
  async relink() {
    const now = Date.now();
    if (this.linking || now - (this.lastLinked ?? 0) < 30000) return false;
    this.linking = true; this.lastLinked = now;
    try {
      const agents = terminals().filter((t) => t.program?.agent && !t.parent && t.cwd);
      const linked = {};
      for (const it of this.items) {
        if (!it.ledgerMtime || now - it.ledgerMtime > 2 * 3600e3) continue;
        const wt = it.wt ?? it.main;
        const cands = [...new Set(agents.filter((t) => inside(t.cwd, it.main) && !within(t.cwd, wt)).map((t) => t.cwd))];
        linked[`${it.main}:${it.slug}`] = await linkedCwds(it.slug, cands, runner);
      }
      this.linked = linked;
      return true;
    } finally { this.linking = false; }
  }

  // Refresco extra, solo local. El polling de 10 s sigue siendo la fuente.
  watch(dir, cx) {
    if (this.watched.has(dir)) return;
    this.watched.add(dir);
    cx.spawn(async (cx) => {
      try { for (;;) { await watchFolder(dir); if (!this.away) this.tick(cx); } } catch { this.watched.delete(dir); }
    });
  }

  // Lo pesado (regex sobre planes y PRs) corre cuando cambian los datos, no en cada render.
  collect() {
    const items = [], headers = [], planDirs = [], queue = [], marked = {}, now = Date.now(), o = conf();
    for (const [main, cache] of Object.entries(this.repos)) {
      const wts = cache.worktrees.data || [], cos = cache.checkouts.data || {}, prE = this.prs[main], mE = this.merged[main];
      const seen = new Set();
      const prs = [...(prE?.data?.prs || []), ...(mE?.data?.prs || [])].filter((p) => !seen.has(p.number) && seen.add(p.number));
      const idx = prIndex(prs);
      const mergedFull = !!mE?.data && !mE.staleSince && !mE.data.incomplete;
      const others = wts.filter((w) => w.path !== main).map((w) => cos[w.path]?.plans || []);
      const ledgers = Object.values(cos).flatMap((c) => c.ledgers);
      for (const plan of mergePlans(cos[main]?.plans || [], others, prs)) {
        const wt = wts.find((w) => w.branch === "feat/" + plan.slug)?.path ?? null;
        if (wt) planDirs.push(wt);
        const ledger = ledgers.filter((l) => l.planPath && slugOf(l.planPath) === plan.slug).sort((a, b) => b.mtime - a.mtime)[0];
        const mine = idx.get(plan.slug) ?? [];
        const status = plan.text === null ? null : planStatus(plan.text);
        const parsed = ledger ? parseLedger(ledger.text) : null;
        let mark = null, noGh = false;
        if (plan.text !== null) {
          const open = mine.filter((p) => p.state === "OPEN" && p.updatedAt).map((p) => Date.parse(p.updatedAt));
          const input = { status, slug: plan.slug, steps: checkboxes(plan.text),
            taskIds: [...plan.text.matchAll(/^### Task (\d+)/gm)].map((m) => +m[1]), ledgerDone: parsed?.done ?? null,
            ledgerMtime: ledger?.mtime ?? null, prOpenUpdatedAt: open.length ? Math.max(...open) : null };
          const key = `${main}:${plan.slug}`, c = this.cand.get(key);
          const listsMerged = mine.some((p) => p.state === "MERGED");
          const localDone = planMark({ ...input, gh: { merged: null, any: null } }, now, o).mark === "parece-hecho";
          const merged = listsMerged || c?.merged === "yes" ? "yes" : localDone ? null : mergedFull ? "no" : c?.merged ?? "unknown";
          const candidate = !localDone && !mine.length && planMark({ ...input, gh: { merged: "no", any: "no" } }, now, o).mark === "obsoleto";
          const any = mine.length || c?.any === "yes" ? "yes" : candidate ? c?.any ?? "unknown" : null;
          ({ mark, noGh } = planMark({ ...input, gh: { merged, any } }, now, o));
          if (!mE) noGh = false;
          if (needsGh({ status, listsMerged, localDone, mergedFull, candidate, mergedRead: !!mE }) && !fresh(c, now)) queue.push({ main, slug: plan.slug });
        }
        if (mark) (marked[main] ??= []).push({ slug: plan.slug, mark });
        items.push({
          repo: base(main), main, slug: plan.slug, wt, prs: mine, pr: mine[0], repoSlug: cache.repoSlug ?? null, mark, noGh,
          title: plan.text ? planTitle(plan.text, plan.slug) : mine[0]?.title || planTitle(null, plan.slug),
          date: planDate(plan.slug),
          status,
          ledgerMtime: ledger?.mtime ?? null,
          progress: parsed && plan.text ? { ...parsed, total: countTasks(plan.text) } : null,
          tasks: plan.text ? parsePlan(plan.text).filter((x) => x.kind === "task") : [],
          planPath: plan.text !== null && plan.path.startsWith("/") ? plan.path : null,
          ledgerDir: ledger?.dir?.replace(/\/$/, "") ?? null,
        });
      }
      const stale = [cache.worktrees, cache.checkouts, prE, mE].filter((e) => e?.staleSince && e.data !== null);
      headers.push({ repo: base(main), lock: cos[main]?.lock ?? null, toClean: toClean(wts, prs).map(base),
        stale: stale.length ? Math.min(...stale.map((e) => e.staleSince)) : null,
        unknown: [cache.worktrees, cache.checkouts, prE, mE].filter((e) => e && e.data === null).map((e) => e.err),
        loading: !prE, incomplete: !!prE?.data?.incomplete });
    }
    this.items = items; this.headers = headers; this.planDirs = planDirs; this.candQueue = queue; this.marked = marked;
    this.collectSess();
  }

  collectSess() {
    const f = this.flota;
    const ss = sesiones({ agents: agents(), terminals: terminals(), spaces: spaces(), fichas: f?.fichas ?? [], host: this.host });
    const side = (i) => ({ ...i, wt: i.wt ?? i.main });
    const withPlan = ss.map((s) => {
      const it = this.items.find((i) => i.planPath && vinculada(s, i));
      return { ...s, plan: it ? side(it) : null };
    });
    this.sess = { cols: columnas(withPlan, f?.temas), sin: sinSesion(this.items, ss).map(side), aviso: f?.aviso ?? null };
  }

  // Lo único que depende de las terminales son los bloqueos. Barato, corre en cada render.
  cards(now) {
    const terms = terminals().map((t) => ({ address: t.address, cwd: t.cwd ?? null, status: t.status,
      where: t.labels?.where ?? null, agent: !!t.program?.agent && !t.parent }));
    const out = [];
    for (const it of this.items) {
      const blocked = !!it.wt && terms.some((t) => (t.status === "blocked" || t.status === "error") && inside(t.cwd, it.wt));
      const state = cardState({ status: it.status, ledgerMtime: it.ledgerMtime, prs: it.prs, blocked }, now) ?? (it.mark ? "review" : null);
      const wt = it.wt ?? it.main;
      const linked = this.linked?.[`${it.main}:${it.slug}`] ?? [];
      const agents = terms.filter((t) => t.agent && (within(t.cwd, wt) || linked.includes(t.cwd)))
        .sort((a, b) => (a.status === "blocked" ? -1 : 0) - (b.status === "blocked" ? -1 : 0));
      if (state) out.push({ ...it, state, wt, agents });
    }
    const mains = Object.keys(this.repos);
    for (const t of looseBlocked(terms, this.planDirs)) {
      const main = mains.find((m) => inside(t.cwd, m));
      out.push({ state: "needs", repo: main ? base(main) : "otros", main, slug: t.address, loose: true, key: t.address,
        title: t.status === "error" ? "Terminal con error" : "Agente esperando respuesta", date: null,
        where: t.where, wt: t.cwd ?? main ?? null });
    }
    return out.sort((a, b) => (b.ledgerMtime ?? 0) - (a.ledgerMtime ?? 0) || (b.slug > a.slug ? 1 : -1));
  }

  open(card) {
    if (card.loose && card.key) { run("terminal.peek", { terminal: card.key }); return; }
    if (!card.wt) return;
    const pane = pickPane(panes(), card.wt);
    const space = pane && spaces().find((s) => s.tabs.some((tb) => tb.id === pane.tab));
    if (space) run("space.select", { id: space.id });
    else run("space.new", { folder: card.wt });
  }

  // La ventana del plan, una sola: abrir otro plan la reemplaza en el mismo lugar.
  sidePlan(c) {
    const pr = c.pr;
    return { repo: c.repo, slug: c.slug, title: c.title, path: c.planPath, wt: c.wt, main: c.main, ledgerDir: c.ledgerDir,
      ledgerMtime: c.ledgerMtime, repoColor: this.repoColor(c.repo, theme()),
      pr: pr ? { number: pr.number, url: pr.url, checks: pr.checks, isDraft: pr.isDraft, state: pr.state } : null };
  }

  openPlan(c) {
    openOverlay({ mod: MOD, kind: "window", key: "mission-board-plan", width: 0.82, height: 0.86, props: { plan: this.sidePlan(c) } });
  }

  // El plan en una columna a la derecha del board. Abrir otro reemplaza al anterior y libera sus recursos.
  openSide(c) {
    this.side?.dispose();
    this.sideCard = c;
    this.side = new PlanWindow(this.sidePlan(c), this.cx, { onClose: () => this.closeSide(), onDetach: () => this.detachSide() });
    this.cx.notify();
  }

  closeSide() {
    this.side?.dispose();
    this.side = null; this.sideCard = null;
    this.cx.notify();
  }

  detachSide() {
    const c = this.sideCard;
    this.closeSide();
    if (c) this.openPlan(c);
  }

  click(c) { c.planPath ? this.openSide(c) : this.open(c); }

  // Al agente: el bloqueado primero.
  goAgent(c) { if (c.agents?.length) run("agent.focus", { terminal: c.agents[0].address }); }

  // Abre el board en una segunda ventana de Herdr, con el home herdr-board junto al principal.
  // Copia el mod antes de abrir: Herdr no recarga un mod que llega por symlink.
  // Cerrar esa ventana deja su proceso vivo y sin responder: se termina por el PID de su socket.
  detach() {
    const home = appHome();
    const json = JSON.stringify({ ...(props() ?? {}), detached: true });
    this.detachErr = null;
    exec("sh", ["-c", DETACH_SH, "_", home + "/mods/mission-board", home.replace(/[^/]+\/?$/, "herdr-board"), home, json])
      .then((r) => { if (r.code === 4) this.detachErr = "No se pudo escribir el layout desacoplado"; else if (r.code) this.detachErr = r.stderr?.trim() || `Desacoplar falló (${r.code})`; })
      .catch((e) => { this.detachErr = String(e?.message || e); })
      .finally(() => this.cx.notify());
  }

  // window.close deja el proceso vivo y sin ventana, así que la copia desacoplada termina su propio proceso.
  closeDetached() {
    exec("sh", ["-c", 'kill $(lsof -t "$1/herdr-app.sock" | head -1)', "_", appHome()]);
  }

  setView(v, cx) {
    this.stored = v; localStorage.setItem(VIEW_KEY, v);
    if (v === "sessions") this.readFlota(cx);
    cx.notify();
  }

  setPlansView(v, cx) { this.plansView = v; localStorage.setItem(PLANS_KEY, v); cx.notify(); }

  focusAgent(address) {
    if (this.mainHome) exec("env", [`HERDR_APP_HOME=${this.mainHome}`, "herdr-app", "do", "agent.focus", "--terminal", address]);
    else run("agent.focus", { terminal: address });
  }

  stateColor(state, t) {
    return { needs: t.blocked, merge: t.ansi3, working: t.working, paused: t.dim, planned: t.ansi4, done: t.done, review: t.ansi5 }[state] ?? t.muted;
  }

  repoColor(repo, t) {
    const pal = [t.ansi4, t.ansi5, t.ansi6, t.ansi2, t.ansi3, t.ansi1, t.ansi12, t.ansi13, t.ansi14];
    let h = 0;
    for (const ch of repo) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return pal[h % pal.length];
  }

  dot(color, size = 7) { return div().flex_none().w(size).h(size).rounded(size).bg(color); }

  prLink(c, t) {
    const check = { pass: t.ansi2, fail: t.blocked, pending: t.ansi3 }[c.pr.checks];
    return h_flex().id(`pr-${c.repo}-${c.pr.number}`).flex_none().gap(5).items_center().px(6).rounded(4).bg(t.raised)
      .text_size(11).text_color(t.accent).cursor_pointer().hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => { cx.stop_propagation(); exec("open", [c.pr.url]); })
      .child(div().child(`PR #${c.pr.number}`))
      .when(!!check, (e) => e.child(this.dot(check, 6)));
  }

  meta(c, now) {
    const p = c.progress, bits = [];
    if (c.date) bits.push(c.date);
    if (p && p.total > 0) bits.push(p.current ? `task ${p.current} de ${p.total}` : `${p.done.length} de ${p.total} tasks`);
    if (c.ledgerMtime && (c.state === "working" || c.state === "paused")) bits.push(`hace ${ago(now - c.ledgerMtime)}`);
    if (c.loose && c.where) bits.push(c.where);
    if (c.pr?.state === "OPEN") bits.push({ pass: "checks ok", fail: "checks fallando", pending: "checks corriendo" }[c.pr.checks] ?? "");
    return bits.filter(Boolean).join("  ·  ");
  }

  card(c, t, now) {
    const p = c.progress, color = this.stateColor(c.state, t);
    const pct = p && p.total > 0 ? Math.min(100, Math.round(100 * p.done.length / p.total)) : null;
    const segs = !!p && c.tasks?.length > 1 && c.tasks.length <= 40;
    const cur = p?.current != null ? c.tasks?.find((x) => x.n === p.current) : null;
    return v_flex().id(`card-${c.repo}-${c.slug}`).w_full().p(10).gap(6).rounded(8).border_1()
      .border_color(c.state === "needs" ? t.blocked : t.border).bg(t.surface)
      .cursor_pointer().hover((s) => s.bg(t.hover).border_color(color)).on_click(() => this.click(c))
      .child(h_flex().gap(6).items_center()
        .child(this.dot(this.repoColor(c.repo, t)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(c.repo))
        .when(!!c.pr, (e) => e.child(this.prLink(c, t))))
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child(c.title))
      .when(!!this.markOf(c) || c.noGh, (e) => e.child(this.marks(c, t)))
      .when(segs, (e) => e.child(h_flex().gap(2).w_full().children(c.tasks.map((x) => {
        const st = taskState(x.n, p, x);
        return div().flex_1().h(4).rounded(2).bg(st === "done" ? (c.state === "paused" ? t.muted : color) : st === "current" ? t.working : t.raised);
      }))))
      .when(!segs && pct !== null, (e) => e.child(div().h(4).w_full().rounded(2).bg(t.raised)
        .child(div().h_full().rounded(2).bg(color).w(`${pct}%`))))
      .when(!!cur, (e) => e.child(div().truncate().text_size(11).text_color(t.working).child(`▸ Task ${cur.n} · ${cur.title}`)))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).text_size(11).text_color(t.dim).child(this.meta(c, now)))
        .when(c.agents?.length > 0, (e) => e.child(this.agentChip(c, t))))
      .when(!!p?.lockWaiting, (e) => e.child(div().text_size(11).text_color(t.blocked).child("Esperando lock de migraciones")));
  }

  agentChip(c, t) {
    const blocked = c.agents.some((a) => a.status === "blocked" || a.status === "error");
    const busy = c.agents.some((a) => a.status === "working");
    const n = c.agents.length;
    return h_flex().id(`agents-${c.repo}-${c.slug}`).flex_none().gap(5).items_center().px(6).rounded(4).bg(t.raised)
      .text_size(11).text_color(blocked ? t.blocked : t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); this.goAgent(c); })
      .child(this.dot(blocked ? t.blocked : busy ? t.working : t.dim, 6))
      .child(div().child(`${n} agente${n > 1 ? "s" : ""} →`));
  }

  colHeader(id, label, n, t, color = this.stateColor(id, t)) {
    return h_flex().flex_1().gap(6).items_center()
      .child(this.dot(color, 8))
      .child(div().flex_1().truncate().text_size(12).font_semibold().text_color(n ? t.foreground : t.dim).child(label))
      .child(div().px(6).rounded(8).bg(t.raised).text_size(11).text_color(t.muted).child(String(n)));
  }

  boardView(cards, t, now) {
    const full = COLS.filter(([id]) => cards.some((c) => c.state === id));
    const empty = COLS.filter(([id]) => !cards.some((c) => c.state === id)).map(([, l]) => l);
    const column = ([id, label]) => {
      const list = cards.filter((c) => c.state === id);
      return v_flex().flex_none().w(260).gap(8)
        .child(h_flex().pb(6).child(this.colHeader(id, label, list.length, t)))
        .children(list.map((c) => this.card(c, t, now)));
    };
    return v_flex().flex_1().min_h(0)
      .when(empty.length > 0, (e) => e.child(div().flex_none().px(14).pt(8).text_size(11).text_color(t.dim)
        .child(`Vacías: ${empty.join(", ")}`)))
      .child(h_flex().id("board-x").flex_1().min_h(0).overflow_x_scrollbar()
        .child(v_flex().id("board-scroll").flex_none().h_full().overflow_y_scrollbar()
          .child(h_flex().flex_none().items_start().gap(14).p(12).children(full.map(column)))));
  }

  listView(cards, t, now) {
    const section = ([id, label]) => {
      const list = cards.filter((c) => c.state === id);
      if (!list.length) return null;
      const open = !this.collapsed.has(id);
      return v_flex().gap(2)
        .child(h_flex().id(`sec-${id}`).gap(6).items_center().px(6).py(4).rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { open ? this.collapsed.add(id) : this.collapsed.delete(id); cx.notify(); })
          .child(div().w(10).text_size(10).text_color(t.dim).child(open ? "▾" : "▸"))
          .child(this.colHeader(id, label, list.length, t)))
        .when(open, (e) => e.children(list.map((c) => this.row(c, t))));
    };
    return div().id("list-scroll").flex_1().min_h(0).overflow_y_scrollbar()
      .child(v_flex().gap(10).p(10).children(COLS.map(section).filter(Boolean)));
  }

  row(c, t) {
    const p = c.progress;
    return h_flex().id(`row-${c.repo}-${c.slug}`).gap(8).items_center().pl(22).pr(6).py(6).rounded(6)
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => this.click(c))
      .child(this.dot(this.repoColor(c.repo, t)))
      .child(div().w(90).flex_none().truncate().text_size(11).text_color(t.muted).child(c.repo))
      .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(c.title))
      .when(!!p && p.total > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(`${p.done.length}/${p.total}`)))
      .when(!p && !!c.date, (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(c.date)))
      .when(!!this.markOf(c), (e) => e.child(this.markChip(this.markOf(c), t)))
      .when(!!c.pr, (e) => e.child(this.prLink(c, t)));
  }

  toggle(t, tab) {
    const btn = (id, on, label, click) => div().id(id).px(10).py(3).rounded(5).text_size(11).cursor_pointer()
      .bg(on ? t.selected : t.raised).text_color(on ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click(click).child(label);
    const tabBtn = (v, label) => btn(`view-${v}`, tab === v, label, (_e, cx) => this.setView(v, cx));
    const n = this.openPrs().filter((p) => ["review", "ready", "blocked"].includes(p.bucket)).length;
    return h_flex().flex_none().gap(8)
      .when(tab === "plans", (e) => e.child(h_flex().gap(2).p(2).rounded(7).bg(t.raised)
        .child(btn("plans-board", this.plansView === "board", "Tablero", (_e, cx) => this.setPlansView("board", cx)))
        .child(btn("plans-list", this.plansView === "list", "Lista", (_e, cx) => this.setPlansView("list", cx)))))
      .child(h_flex().gap(2).p(2).rounded(7).bg(t.raised)
        .when(this.flotaExiste, (e) => e.child(tabBtn("sessions", "Sesiones")))
        .child(tabBtn("plans", "Planes"))
        .child(tabBtn("prs", n ? `PRs ${n}` : "PRs")));
  }

  markChip(mark, t) {
    const [label, color] = MARKS[mark];
    return div().flex_none().px(6).rounded(4).border_1().border_color(t[color]).text_size(11).text_color(t[color]).child(label);
  }

  markOf(c) { return this.auditing.has(`${c.main}:${c.slug}`) ? "auditando" : c.mark; }

  marks(c, t) {
    const m = this.markOf(c);
    return h_flex().gap(6).items_center()
      .when(!!m, (e) => e.child(this.markChip(m, t)))
      .when(c.noGh, (e) => e.child(div().text_size(11).text_color(t.dim).child("sin datos de GitHub")));
  }

  planButton(c, t, owner = "") {
    return div().id(`ver-${owner}-${c.repo}-${c.slug}`).flex_none().px(8).py(2).rounded(4).bg(t.raised).text_size(11).text_color(t.muted)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); this.openSide(c); }).child("Ver plan");
  }

  sessionCard(s, t) {
    const color = s.ficha?.espera ? t.ansi3 : { working: t.working, blocked: t.blocked, error: t.blocked, done: t.done }[s.status] ?? t.idle;
    const repo = s.repo?.split("/").pop() ?? (s.cwd ? base(s.cwd) : null);
    const where = [repo, s.ficha?.rama].filter(Boolean).join("  ·  ");
    const espera = s.ficha?.espera, p = s.plan?.progress;
    const pct = p && p.total > 0 ? Math.min(100, Math.round(100 * p.done.length / p.total)) : null;
    return v_flex().id(`ses-${s.address}`).w_full().p(10).gap(6).rounded(8).border_1()
      .border_color(s.status === "blocked" || espera ? color : t.border).bg(t.surface)
      .cursor_pointer().hover((e) => e.bg(t.hover).border_color(color)).on_click(() => this.focusAgent(s.address))
      .child(h_flex().gap(6).items_center()
        .child(this.dot(color))
        .child(div().flex_1().min_w(0).text_size(13).font_semibold().text_color(t.foreground).child(s.titulo)))
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(where))
        .child(div().flex_none().text_size(11).text_color(color).child(STATUS[s.status] ?? "")))
      .when(!!s.ficha?.ahora, (e) => e.child(div().text_size(11).text_color(t.dim).child(`ahora: ${s.ficha.ahora}`)))
      .when(!!espera, (e) => e.child(div().text_size(11).text_color(t.ansi3).child(`⏳ espera${espera?.motivo ? `: ${espera.motivo}` : ""}`)))
      .when(pct !== null, (e) => e.child(h_flex().gap(6).items_center()
        .child(div().flex_1().h(4).rounded(2).bg(t.raised).child(div().h_full().rounded(2).bg(t.working).w(`${pct}%`)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(`${p.done.length}/${p.total}`))))
      .when(!!s.plan, (e) => e.child(h_flex().child(this.planButton(s.plan, t, s.address))));
  }

  loosePlanCard(c, t) {
    return v_flex().id(`sin-${c.repo}-${c.slug}`).w_full().p(10).gap(6).rounded(8).border_1().border_color(t.border).bg(t.surface)
      .cursor_pointer().hover((e) => e.bg(t.hover)).on_click(() => this.click(c))
      .child(div().text_size(13).font_semibold().text_color(t.foreground).child(c.title))
      .child(h_flex().gap(6).items_center()
        .child(this.dot(this.repoColor(c.repo, t)))
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child([c.repo, c.date].filter(Boolean).join("  ·  "))))
      .child(this.marks(c, t))
      .when(!!c.planPath, (e) => e.child(h_flex().child(this.planButton(c, t))));
  }

  sessionsView(t) {
    const { cols, sin, aviso } = this.sess;
    const column = (key, label, n, color, cards) => v_flex().flex_none().w(260).gap(8)
      .child(h_flex().pb(6).child(this.colHeader(key, label, n, t, color)))
      .children(cards);
    const all = cols.map((c) => column(`tema-${c.slug ?? "sin"}`, c.nombre, c.sesiones.length, c.slug === "necesitan" ? t.blocked : c.slug ? t.accent : t.dim,
      c.sesiones.map((s) => this.sessionCard(s, t))));
    if (sin.length) all.push(column("sin-sesion", "Planes sin sesión", sin.length, t.ansi5, sin.map((c) => this.loosePlanCard(c, t))));
    return v_flex().flex_1().min_h(0)
      .when(!!aviso, (e) => e.child(div().flex_none().px(14).pt(8).text_size(11).text_color(t.ansi3)
        .child(aviso === "fichas" ? "No se pudieron leer las fichas" : "No se pudieron leer los temas")))
      .child(h_flex().id("sessions-x").flex_1().min_h(0).overflow_x_scrollbar()
        .child(v_flex().id("sessions-scroll").flex_none().h_full().overflow_y_scrollbar()
          .child(all.length ? h_flex().flex_none().items_start().gap(14).p(12).children(all)
            : div().p(12).text_size(12).text_color(t.dim).child("No hay sesiones vivas"))));
  }

  auditBar(t) {
    if (!conf().auditPrompt) return null;
    const repos = Object.keys(this.repos).filter((m) => this.marked[m]?.length || this.live.has(m));
    if (!repos.length && !this.regErr) return null;
    return h_flex().flex_none().flex_wrap().gap(6).px(14).py(6).border_b(1).border_color(t.border)
      .children(repos.map((m) => this.auditButton(m, t)))
      .when(!!this.regErr, (e) => e.child(div().text_size(11).text_color(t.ansi3).child("No se pudo leer el registro de auditorías")));
  }

  auditButton(main, t) {
    const ui = this.auditUi[main] ?? {}, live = this.live.get(main), n = this.marked[main]?.length ?? 0;
    const label = this.pending.some((e) => e.checkout === main) ? "auditoría sin registrar"
      : live ? (live.terminal ? "auditando →" : "lanzando") : ui.busy ? "lanzando" : `Auditar ${n} plan${n === 1 ? "" : "es"}`;
    return h_flex().id(`audit-${main}`).flex_none().gap(6).items_center().px(8).py(3).rounded(5).bg(t.raised)
      .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => this.audit(main, cx))
      .child(this.dot(this.repoColor(base(main), t), 6))
      .child(div().child(base(main)))
      .child(div().text_color(live ? t.working : t.foreground).child(label))
      .when(!!ui.msg, (e) => e.child(div().max_w(320).truncate().text_color(t.blocked).child(ui.msg)));
  }

  plansTab(cards, t, now) {
    const bar = this.auditBar(t);
    return v_flex().flex_1().min_h(0).when(!!bar, (e) => e.child(bar))
      .child(this.plansView === "list" ? this.listView(cards, t, now) : this.boardView(cards, t, now));
  }

  openPrs() {
    const out = [];
    for (const [main, e] of Object.entries(this.prs))
      for (const pr of e?.data?.prs || [])
        if (pr.state === "OPEN") out.push({ ...pr, repo: base(main), bucket: prBucket(pr, this.me) });
    return out.sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0));
  }

  chip(text, color, t) {
    return h_flex().flex_none().gap(4).items_center().px(6).rounded(4).bg(t.raised).text_size(11).text_color(t.muted)
      .child(this.dot(color, 6)).child(div().child(text));
  }

  prRow(pr, t, now) {
    const checks = { pass: ["checks ok", t.ansi2], fail: ["checks fallando", t.blocked], pending: ["checks corriendo", t.ansi3] }[pr.checks];
    const review = { APPROVED: ["aprobado", t.ansi2], CHANGES_REQUESTED: ["cambios pedidos", t.blocked], REVIEW_REQUIRED: ["falta review", t.ansi3] }[pr.reviewDecision];
    const meta = [`#${pr.number}`, pr.author?.login && pr.author.login !== this.me ? `por ${pr.author.login}` : null,
      pr.additions != null ? `+${pr.additions} −${pr.deletions}` : null, pr.updatedAt ? `hace ${ago(now - Date.parse(pr.updatedAt))}` : null];
    return v_flex().id(`pr-row-${pr.repo}-${pr.number}`).gap(5).pl(22).pr(8).py(7).rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(() => exec("open", [pr.url]))
      .child(h_flex().gap(8).items_center()
        .child(this.dot(this.repoColor(pr.repo, t)))
        .child(div().w(90).flex_none().truncate().text_size(11).text_color(t.muted).child(pr.repo))
        .child(div().flex_1().min_w(0).truncate().text_size(13).font_semibold().text_color(t.foreground).child(pr.title)))
      .child(h_flex().pl(15).gap(6).items_center().flex_wrap()
        .when(!!checks, (e) => e.child(this.chip(checks[0], checks[1], t)))
        .when(!!review, (e) => e.child(this.chip(review[0], review[1], t)))
        .when(pr.mergeable === "CONFLICTING", (e) => e.child(this.chip("conflictos", t.blocked, t)))
        .child(div().text_size(11).text_color(t.dim).child(meta.filter(Boolean).join("  ·  "))));
  }

  prsView(t, now) {
    const prs = this.openPrs();
    const section = ([id, label]) => {
      const list = prs.filter((p) => p.bucket === id);
      if (!list.length) return null;
      const open = !this.collapsed.has(id);
      return v_flex().gap(2)
        .child(h_flex().id(`prsec-${id}`).gap(6).items_center().px(6).py(4).rounded(6).cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { open ? this.collapsed.add(id) : this.collapsed.delete(id); cx.notify(); })
          .child(div().w(10).text_size(10).text_color(t.dim).child(open ? "▾" : "▸"))
          .child(this.colHeader(id === "review" ? "needs" : id === "ready" ? "merge" : id === "blocked" ? "needs" : id === "running" ? "working" : "paused",
            label, list.length, t)))
        .when(open, (e) => e.children(list.map((p) => this.prRow(p, t, now))));
    };
    const body = prs.length ? PR_GROUPS.map(section).filter(Boolean)
      : [div().p(12).text_size(12).text_color(t.dim).child(Object.keys(this.prs).length ? "No hay PRs abiertos en tus repos" : "Cargando PRs")];
    return div().id("prs-scroll").flex_1().min_h(0).overflow_y_scrollbar()
      .child(v_flex().gap(10).p(10).children(body));
  }

  // Una línea por problema real. "Cargando PRs" ya no ocupa una fila por repo.
  problems(t, now) {
    const lines = [];
    for (const h of this.headers) {
      if (h.lock) lines.push([t.blocked, h.repo, `lock de migraciones, ${h.lock.split("\n")[0]}`]);
      if (h.unknown.length) lines.push([t.ansi1, h.repo, `sin datos, ${h.unknown[0]}`]);
      if (h.stale) lines.push([t.ansi3, h.repo, `datos de hace ${ago(now - h.stale)}`]);
      if (h.incomplete) lines.push([t.dim, h.repo, "lista de PRs incompleta"]);
    }
    const clean = this.headers.filter((h) => h.toClean.length).map((h) => `${h.repo} ${h.toClean.length}`);
    if (clean.length) lines.push([t.dim, "Worktrees para limpiar", clean.join(", ")]);
    if (this.prsErr) lines.push([t.ansi1, "PRs", this.prsErr]);
    if (!lines.length) return null;
    return v_flex().flex_none().gap(2).px(14).py(6).border_b(1).border_color(t.border).text_size(11)
      .children(lines.map(([color, repo, msg], i) => h_flex().id(`prob-${i}`).gap(6).items_center()
        .child(this.dot(color, 6)).child(div().font_semibold().text_color(t.foreground).child(repo))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(msg))));
  }

  render(cx) {
    if (this.planWin) return this.planWin.render(cx);
    const t = theme(), now = Date.now(), cards = this.cards(now), probs = this.problems(t, now), tab = this.tab();
    const total = this.headers.length, loading = this.headers.filter((h) => h.loading).length;
    const needs = cards.filter((c) => c.state === "needs").length;
    const summary = total === 0 ? "Buscando repos" :
      `${total} repos  ·  ${cards.length} planes${loading ? `  ·  PRs ${total - loading} de ${total}` : ""}`;
    return v_flex().id("root").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .child(h_flex().h(44).flex_none().px(14).gap(10).items_center().border_b(1).border_color(t.border)
        .child(div().flex_none().font_semibold().child("Mission Board"))
        .when(needs > 0, (e) => e.child(div().flex_none().px(8).rounded(8).bg(t.blocked).text_size(11).text_color(t.background)
          .child(`${needs} te necesita${needs > 1 ? "n" : ""}`)))
        .child(div().flex_1())
        .when(loading > 0 || total === 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).frames(SPIN, 90)))
        .child(div().min_w(0).truncate().text_size(11).text_color(this.detachErr ? t.blocked : t.dim).child(this.detachErr || summary))
        .child(this.toggle(t, tab))
        .when(!this.detached, (e) => e.child(div().id("detach").flex_none().px(8).py(3).rounded(5).bg(t.raised)
          .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.detach()).child("⧉ Desacoplar")))
        .when(this.detached, (e) => e.child(div().id("close").flex_none().px(8).py(3).rounded(5).bg(t.raised)
          .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.closeDetached()).child("✕ Cerrar"))))
      .when(!!probs, (e) => e.child(probs))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().flex_1().min_w(0).min_h(0).h_full()
          .child(tab === "sessions" ? this.sessionsView(t) : tab === "prs" ? this.prsView(t, now) : this.plansTab(cards, t, now)))
        .when(!!this.side, (e) => e.child(div().flex_none().w("55%").h_full().min_h(0).border_l(1).border_color(t.border).child(this.side.render(cx)))));
  }
}
