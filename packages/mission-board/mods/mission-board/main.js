// Mission Board: planes y PRs de todos los repos abiertos, por estado. Vista tablero, lista o PRs.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, panes, terminals, exec, run, theme, watchFolder, checking, layout, props, appHome, openOverlay, window as app } from "herdr";
import { countTasks, parseLedger, planStatus, slugOf, prsFor, mergePlans, pickPane,
  cardState, looseBlocked, toClean, planTitle, planDate, prBucket, prBlockers, parsePlan, taskState } from "./model.js";
import { PlanWindow } from "./plan.js";
import { readRepo, readPrs, linkedCwds } from "./read.js";

const COLS = [["needs", "Te necesita"], ["merge", "Para mergear"], ["working", "Trabajando"],
  ["paused", "Pausado"], ["planned", "Planificado"], ["done", "Hecho"]];
const VIEW_KEY = "mission-board.view";
// Segunda ventana de Herdr con su propio home y un layout que solo tiene el board. Comparte
// herdr-core, así que ve los mismos spaces y terminales, y se puede llevar a otro monitor.
// $1 la carpeta del mod, $2 el home desacoplado, $3 el home principal. La primera vez arma el home
// desacoplado: el layout con solo el board, el tema dark del layout principal, settings y temas.
const DETACH_SH = `export HERDR_APP_HOME="$2"
herdr-app status >/dev/null 2>&1 && exit 0
pid=$(lsof -t "$2/herdr-app.sock" 2>/dev/null | head -1)
[ -n "$pid" ] && kill "$pid" && sleep 1
mkdir -p "$2/mods/mission-board" "$2/layouts" "$2/themes" || exit 1
printf '%s' "$3" > "$2/main-home"
rsync -a --delete --exclude "*.d.ts" --exclude jsconfig.json "$1/" "$2/mods/mission-board/" || exit 1
cp -n "$3"/themes/*.json "$2/themes/" 2>/dev/null
[ -f "$2/settings.json" ] || cp "$3/settings.json" "$2/settings.json" 2>/dev/null
[ -f "$2/shared.json" ] || printf '{"layout":"board","frame.welcomed":"finished"}\\n' > "$2/shared.json"
if [ ! -f "$2/layouts/board.json" ]; then
  lay=$(sed -n 's/.*"layout": *"\\([^"]*\\)".*/\\1/p' "$3/shared.json" | head -1)
  th=$(grep -A3 '"theme"' "$3/layouts/.state/\${lay:-main}.json" 2>/dev/null | sed -n 's/.*"dark": *"\\([^"]*\\)".*/\\1/p' | head -1)
  printf '{"id":"root","type":"column",%s"children":[{"id":"board","type":"block","content":{"mod":"mission-board","props":{"detached":true}}}]}\\n' "\${th:+\\"theme\\":\\"$th\\",}" > "$2/layouts/board.json"
fi
nohup herdr-app >/dev/null 2>&1 &`;
const PR_GROUPS = [["review", "Te piden review"], ["ready", "Listos para mergear"], ["blocked", "Bloqueados"],
  ["running", "Checks corriendo"], ["draft", "Borradores"]];
const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const MOD = "mission-board", REPOS_EVERY = 10000, PRS_EVERY = 60000;
const runner = (cmd, args, opts) => exec(cmd, args, { cwd: opts?.cwd, timeout: 20000 });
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
  const out = new Set();
  for (const s of spaces()) {
    if (s.machine !== null || !s.folder) continue;
    const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: s.folder }).catch(() => null);
    if (r?.code === 0) out.add(r.stdout.trim().replace(/\/\.git\/?$/, ""));
  }
  return [...out].filter((p) => !p.endsWith(".git"));
}

export default class MissionBoard extends View {
  init(_props, cx) {
    this.cx = cx; this.side = null;
    if (props()?.plan) { this.planWin = new PlanWindow(props().plan, cx); return; }
    this.detached = !!props()?.detached;
    this.repos = {}; this.prs = {}; this.watched = new Set();
    this.items = []; this.headers = []; this.planDirs = [];
    this.view = localStorage.getItem(VIEW_KEY) || "board";
    this.collapsed = new Set(["planned", "draft"]);
    this.me = null;
    if (checking()) return;
    cx.spawn(async (cx) => {
      const r = await exec("gh", ["api", "user", "--jq", ".login"], { timeout: 20000 }).catch(() => null);
      if (r?.code === 0) { this.me = r.stdout.trim(); cx.notify(); }
    });
    this.lastRepos = 0; this.lastPrs = 0;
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
  }

  tick(cx) {
    if (this.busy) return;
    this.busy = true; this.lastRepos = Date.now();
    cx.spawn(async (cx) => {
      try {
        const mains = await discoverRepos();
        for (const m of Object.keys(this.repos)) if (!mains.includes(m)) delete this.repos[m];
        for (const main of mains) {
          const r = await readRepo(main, runner, this.repos[main], Date.now());
          if (r.gone) { delete this.repos[main]; delete this.prs[main]; continue; }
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
    const items = [], headers = [], planDirs = [];
    for (const [main, cache] of Object.entries(this.repos)) {
      const wts = cache.worktrees.data || [], cos = cache.checkouts.data || {}, prE = this.prs[main];
      const prs = prE?.data?.prs || [];
      const others = wts.filter((w) => w.path !== main).map((w) => cos[w.path]?.plans || []);
      const ledgers = Object.values(cos).flatMap((c) => c.ledgers);
      for (const plan of mergePlans(cos[main]?.plans || [], others, prs)) {
        const wt = wts.find((w) => w.branch === "feat/" + plan.slug)?.path ?? null;
        if (wt) planDirs.push(wt);
        const ledger = ledgers.filter((l) => l.planPath && slugOf(l.planPath) === plan.slug).sort((a, b) => b.mtime - a.mtime)[0];
        const mine = prsFor(plan.slug, prs);
        items.push({
          repo: base(main), main, slug: plan.slug, wt, prs: mine, pr: mine[0],
          title: plan.text ? planTitle(plan.text, plan.slug) : mine[0]?.title || planTitle(null, plan.slug),
          date: planDate(plan.slug),
          status: plan.text === null ? null : planStatus(plan.text),
          ledgerMtime: ledger?.mtime ?? null,
          progress: ledger && plan.text ? { ...parseLedger(ledger.text), total: countTasks(plan.text) } : null,
          tasks: plan.text ? parsePlan(plan.text).filter((x) => x.kind === "task") : [],
          planPath: plan.text !== null && plan.path.startsWith("/") ? plan.path : null,
          ledgerDir: ledger?.dir?.replace(/\/$/, "") ?? null,
        });
      }
      const stale = [cache.worktrees, cache.checkouts, prE].filter((e) => e?.staleSince && e.data !== null);
      headers.push({ repo: base(main), lock: cos[main]?.lock ?? null, toClean: toClean(wts, prs).map(base),
        stale: stale.length ? Math.min(...stale.map((e) => e.staleSince)) : null,
        unknown: [cache.worktrees, cache.checkouts, prE].filter((e) => e && e.data === null).map((e) => e.err),
        loading: !prE, incomplete: !!prE?.data?.incomplete });
    }
    this.items = items; this.headers = headers; this.planDirs = planDirs;
  }

  // Lo único que depende de las terminales son los bloqueos. Barato, corre en cada render.
  cards(now) {
    const terms = terminals().map((t) => ({ address: t.address, cwd: t.cwd ?? null, status: t.status,
      where: t.labels?.where ?? null, agent: !!t.program?.agent && !t.parent }));
    const out = [];
    for (const it of this.items) {
      const blocked = !!it.wt && terms.some((t) => (t.status === "blocked" || t.status === "error") && inside(t.cwd, it.wt));
      const state = cardState({ status: it.status, ledgerMtime: it.ledgerMtime, prs: it.prs, blocked }, now);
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
    exec("sh", ["-c", DETACH_SH, "_", home + "/mods/mission-board", home.replace(/[^/]+\/?$/, "herdr-board"), home]);
  }

  // window.close deja el proceso vivo y sin ventana, así que la copia desacoplada termina su propio proceso.
  closeDetached() {
    exec("sh", ["-c", 'kill $(lsof -t "$1/herdr-app.sock" | head -1)', "_", appHome()]);
  }

  setView(v, cx) { this.view = v; localStorage.setItem(VIEW_KEY, v); cx.notify(); }

  stateColor(state, t) {
    return { needs: t.blocked, merge: t.ansi3, working: t.working, paused: t.dim, planned: t.ansi4, done: t.done }[state] ?? t.muted;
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

  colHeader(id, label, n, t) {
    return h_flex().flex_1().gap(6).items_center()
      .child(this.dot(this.stateColor(id, t), 8))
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
      .child(div().id("board-scroll").flex_1().min_h(0).overflow_scrollbar()
        .child(h_flex().items_start().gap(14).p(12).children(full.map(column))));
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
      .when(!!c.pr, (e) => e.child(this.prLink(c, t)));
  }

  toggle(t) {
    const btn = (v, label) => div().id(`view-${v}`).px(10).py(3).rounded(5).text_size(11).cursor_pointer()
      .bg(this.view === v ? t.selected : t.raised).text_color(this.view === v ? t.foreground : t.muted)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.setView(v, cx)).child(label);
    const n = this.openPrs().filter((p) => ["review", "ready", "blocked"].includes(p.bucket)).length;
    return h_flex().flex_none().gap(2).p(2).rounded(7).bg(t.raised).child(btn("board", "Tablero")).child(btn("list", "Lista"))
      .child(btn("prs", n ? `PRs ${n}` : "PRs"));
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
    const t = theme(), now = Date.now(), cards = this.cards(now), probs = this.problems(t, now);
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
        .child(div().min_w(0).truncate().text_size(11).text_color(t.dim).child(summary))
        .child(this.toggle(t))
        .when(!this.detached, (e) => e.child(div().id("detach").flex_none().px(8).py(3).rounded(5).bg(t.raised)
          .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.detach()).child("⧉ Desacoplar")))
        .when(this.detached, (e) => e.child(div().id("close").flex_none().px(8).py(3).rounded(5).bg(t.raised)
          .text_size(11).text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(() => this.closeDetached()).child("✕ Cerrar"))))
      .when(!!probs, (e) => e.child(probs))
      .child(h_flex().flex_1().min_h(0)
        .child(v_flex().flex_1().min_w(0).min_h(0).h_full()
          .child(this.view === "prs" ? this.prsView(t, now) : this.view === "list" ? this.listView(cards, t, now) : this.boardView(cards, t, now)))
        .when(!!this.side, (e) => e.child(div().flex_none().w("55%").h_full().min_h(0).border_l(1).border_color(t.border).child(this.side.render(cx)))));
  }
}
