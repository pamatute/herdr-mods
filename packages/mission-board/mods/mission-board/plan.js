// La ventana de un plan: titular, línea de tiempo de tasks, agentes del worktree y el plan navegable
// con la evolución de cada task según el ledger. Se abre como overlay del mismo mod con props().plan.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { readTextFile, watchFolder, exec, run, theme, terminals, closeOverlay, props, appHome } from "herdr";
import { parsePlan, parseLedger, ledgerByTask, taskTimes, taskState, tracker } from "./model.js";
import { linkedCwds } from "./read.js";

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const inside = (cwd, dir) => !!cwd && (cwd === dir || cwd.startsWith(dir + "/"))
  && !cwd.slice(dir.length).includes("/.claude/worktrees/");
const dur = (ms) => {
  const m = Math.max(1, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : `${(m / 60).toFixed(m < 600 ? 1 : 0)} h`;
};
const STATUS = { working: "trabajando", blocked: "te necesita", error: "con error", idle: "en espera", done: "terminó" };
const ENTRY = { done: ["✓", "hecha"], dispatch: ["→", "despachada"], report: ["◆", "reporte"], review: ["◇", "review"],
  ruling: ["§", "ruling"], minor: ["·", "menor"], note: ["·", "nota"] };

export class PlanWindow {
  constructor(p, cx, opts = {}) {
    this.p = p;
    this.onClose = opts.onClose ?? null; this.onDetach = opts.onDetach ?? null;
    this.track = tracker(); this.alive = true;
    this.sections = []; this.ledger = null; this.times = { times: new Map(), pace: null };
    this.progress = null; this.selected = null; this.beat = false; this.loadedAt = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.load(cx);
    for (const dir of [this.p.ledgerDir, this.p.path.replace(/\/[^/]+$/, "")].filter(Boolean)) this.follow(dir, cx);
    // El latido de la task en curso y el estado de los agentes, que cambian sin tocar archivos.
    this.track.add(cx.timer.every(1000, (cx) => { this.beat = !this.beat; cx.notify(); }));
    this.track.add(cx.timer.every(30000, (cx) => this.load(cx)));
    this.track.add(cx.spawn(async () => { this.mainHome = (await readTextFile(appHome() + "/main-home"))?.trim() || null; }));
  }

  dispose() { this.alive = false; this.track.dispose(); this.handle.release(); }

  follow(dir, cx) {
    let task;
    task = this.track.add(cx.spawn(async (cx) => {
      try {
        while (this.alive) {
          const w = this.track.add(watchFolder(dir));
          try { await w; } finally { this.track.drop(w); }
          if (this.alive) this.load(cx);
        }
      } catch { /* la carpeta ya no está */ } finally { this.track.drop(task); }
    }));
  }

  load(cx) {
    const gen = this.track.next();
    let task;
    task = this.track.add(cx.spawn(async (cx) => {
      try {
        await cx.sleep(0);
        const text = await readTextFile(this.p.path);
        if (!this.track.current(gen)) return;
        if (text !== null) this.sections = parsePlan(text);
        if (this.p.ledgerDir) {
          const led = await readTextFile(this.p.ledgerDir + "/progress.md");
          if (!this.track.current(gen)) return;
          if (led !== null) { this.ledger = ledgerByTask(led); this.progress = parseLedger(led); }
          const st = await exec("sh", ["-c", 'stat -f "%m %N" "$1"/task-*.md 2>/dev/null', "_", this.p.ledgerDir]).catch(() => null);
          if (!this.track.current(gen)) return;
          if (st?.code === 0) this.times = taskTimes(st.stdout);
        }
        this.linked = await linkedCwds(this.p.slug, this.candidates(), (c, a) => exec(c, a, { timeout: 20000 }));
        if (!this.track.current(gen)) return;
        this.loadedAt = Date.now();
        if (!this.selected || !this.sections.some((s) => s.id === this.selected)) {
          const cur = this.progress?.current;
          this.selected = (cur !== null && cur !== undefined && this.sections.some((s) => s.id === `task-${cur}`))
            ? `task-${cur}` : this.sections[0]?.id ?? null;
        }
        cx.notify();
      } finally { this.track.drop(task); }
    }));
  }

  tasks() { return this.sections.filter((s) => s.kind === "task"); }
  state(s) { return taskState(s.n, this.progress, s); }

  // Agentes del mismo repo fuera del worktree, para buscar los que trabajan en el plan desde otra carpeta.
  candidates() {
    const { main, wt } = this.p;
    if (!main) return [];
    return [...new Set(terminals().filter((t) => t.program?.agent && !t.parent && t.cwd?.startsWith(main)
      && !(wt && inside(t.cwd, wt))).map((t) => t.cwd))];
  }

  agents() {
    const wt = this.p.wt;
    if (!wt) return [];
    const order = { blocked: 0, error: 0, working: 1, done: 2, idle: 3 };
    const linked = this.linked ?? [];
    const mine = terminals().filter((t) => (inside(t.cwd, wt) || linked.includes(t.cwd)) && t.program?.agent && !t.parent);
    return mine.map((t) => ({ ...t, subs: terminals().filter((s) => s.parent === t.address).length }))
      .sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4));
  }

  // En la ventana desacoplada el agente se muestra en la ventana principal, que es donde trabajás.
  goTo(address) {
    if (this.mainHome) exec("sh", ["-c", 'HERDR_APP_HOME="$1" herdr-app do agent.focus --terminal "$2"', "_", this.mainHome, address]);
    else run("agent.focus", { terminal: address });
  }

  close() { this.onClose ? this.onClose() : closeOverlay(props().overlay); }

  move(by, cx) {
    const i = this.sections.findIndex((s) => s.id === this.selected);
    const next = this.sections[Math.min(this.sections.length - 1, Math.max(0, i + by))];
    if (next) { this.selected = next.id; cx.notify(); }
  }

  key(e, cx) {
    const k = e.key;
    if (k === "escape") { if (this.onClose && !this.handle.is_focused()) return; cx.stop_propagation(); this.close(); }
    else if (k === "down" || k === "j") { cx.stop_propagation(); this.move(1, cx); }
    else if (k === "up" || k === "k") { cx.stop_propagation(); this.move(-1, cx); }
  }

  color(state, t) { return { done: t.done, current: t.working, pending: t.raised }[state]; }

  // Un control dentro de la ventana frena el arrastre: la ventana se arrastra con cualquier otro click.
  button(id, el, onClick) {
    return el.id(id).cursor_pointer().on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => onClick(cx));
  }

  header(t) {
    const pr = this.p.pr;
    const check = pr && { pass: ["checks ok", t.ansi2], fail: ["checks fallando", t.blocked], pending: ["checks corriendo", t.ansi3] }[pr.checks];
    return h_flex().flex_none().px(20).pt(16).pb(10).gap(10).items_center()
      .child(div().flex_none().w(8).h(8).rounded(8).bg(this.p.repoColor ?? t.accent))
      .child(div().flex_none().text_size(12).text_color(t.muted).child(this.p.repo))
      .child(div().flex_1().min_w(0).truncate().text_size(16).font_semibold().child(this.p.title))
      .when(!!pr, (e) => e.child(this.button("pr", h_flex().flex_none().gap(6).items_center().px(8).py(3).rounded(5).bg(t.raised)
        .text_size(11).text_color(t.accent).hover((s) => s.bg(t.hover))
        .child(`PR #${pr.number}${pr.isDraft ? " draft" : ""}`)
        .when(!!check, (e) => e.child(div().text_color(check[1]).child(check[0]))), () => exec("open", [pr.url]))))
      .when(!!this.onDetach, (e) => e.child(this.button("detach", div().flex_none().px(8).py(3).rounded(5).bg(t.raised)
        .text_size(11).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).child("⧉ Desacoplar"), () => this.onDetach())))
      .child(this.button("close", div().flex_none().px(8).py(3).rounded(5).text_size(12).text_color(t.muted)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).child("✕"), () => this.close()));
  }

  hero(t, now) {
    const tasks = this.tasks(), states = tasks.map((s) => this.state(s));
    const done = states.filter((s) => s === "done").length, cur = tasks.find((s, i) => states[i] === "current");
    const pending = tasks.length - done - (cur ? 1 : 0);
    const head = !tasks.length ? "Plan sin tasks" : done === tasks.length ? "Plan terminado"
      : cur ? `Va por la Task ${cur.n} de ${tasks.length}` : done ? `${done} de ${tasks.length} tasks hechas` : "Sin empezar";
    const bits = [`${done} hechas`, cur ? "1 en curso" : null, `${pending} pendientes`,
      this.times.pace ? `${dur(this.times.pace)} por task` : null,
      this.p.ledgerMtime ? `último movimiento hace ${dur(now - this.p.ledgerMtime)}` : null].filter(Boolean);
    const accent = cur ? t.working : done === tasks.length && tasks.length ? t.done : t.dim;
    return h_flex().flex_none().px(20).pb(14).gap(20).items_start()
      .child(h_flex().flex_1().min_w(0).gap(12)
        .child(div().flex_none().w(3).h(58).rounded(2).bg(accent))
        .child(v_flex().min_w(0).gap(3)
          .child(div().text_size(24).text_color(t.foreground).child(head))
          .when(!!cur, (e) => e.child(div().truncate().text_size(14).text_color(t.working).child(cur.title)))
          .child(div().text_size(12).text_color(t.dim).child(bits.join("  ·  ")))))
      .child(this.agentsBox(t));
  }

  agentsBox(t) {
    const list = this.agents();
    const dot = (s) => ({ blocked: t.blocked, error: t.blocked, working: t.working, done: t.done }[s] ?? t.dim);
    return v_flex().flex_none().w(300).gap(6)
      .child(div().text_size(11).text_color(t.dim).child(list.length ? "Agentes de este plan, click para ir" : "Sin agentes abiertos en este plan"))
      .children(list.slice(0, 4).map((a) => this.button(`agent-${a.address}`, h_flex().gap(8).items_center().px(10).py(6).rounded(6)
        .bg(t.surface).border_1().border_color(a.status === "blocked" ? t.blocked : t.border).hover((s) => s.bg(t.hover))
        .child(div().flex_none().w(7).h(7).rounded(7).bg(dot(a.status)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).child(a.labels?.where ?? a.where ?? a.title ?? a.program?.name ?? a.address))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(STATUS[a.status] ?? a.status ?? ""))
        .when(a.subs > 0, (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(`+${a.subs}`)))
        .child(div().flex_none().text_size(12).text_color(t.accent).child("→")), () => this.goTo(a.address))));
  }

  // Un segmento por task, clickeable, y abajo la duración de cada una como barras.
  timeline(t) {
    const tasks = this.tasks();
    const spans = tasks.map((s) => { const v = this.times.times.get(s.n); return v?.start && v?.end ? v.end - v.start : 0; });
    const max = Math.max(...spans);
    return v_flex().flex_none().px(20).pb(14).gap(4)
      .child(h_flex().gap(3).children(tasks.map((s) => {
        const st = this.state(s), sel = this.selected === s.id;
        const bg = st === "current" ? (this.beat ? t.working : t.accent) : this.color(st, t);
        return this.button(`seg-${s.n}`, v_flex().flex_1().min_w(0).gap(3).tooltip(`Task ${s.n}: ${s.title}`)
          .child(div().h(10).rounded(3).bg(bg).when(sel, (e) => e.border_1().border_color(t.foreground)))
          .child(div().text_size(10).text_color(sel ? t.foreground : t.dim).child(`T${s.n}`)), (cx) => { this.selected = s.id; cx.notify(); });
      })))
      .when(max > 0, (e) => e.child(h_flex().gap(3).items_end().h(34).pt(4)
        .children(spans.map((ms, i) => div().flex_1().min_w(0).rounded(2).bg(ms ? t.done : t.background)
          .h(ms ? Math.max(3, Math.round(30 * ms / max)) : 0).when(ms > 0, (b) => b.tooltip(`Task ${tasks[i].n}: ${dur(ms)}`))))))
      .when(max > 0, (e) => e.child(div().text_size(10).text_color(t.dim).child(`Duración por task, de su brief a su último reporte o review. La más larga, ${dur(max)}`)));
  }

  nav(t) {
    const icon = { done: "✓", current: this.beat ? "●" : "○", pending: "○" };
    return v_flex().id("plan-nav").flex_none().w(280).min_h(0).overflow_y_scrollbar().py(8).border_r(1).border_color(t.border)
      .children(this.sections.map((s) => {
        const st = s.kind === "task" ? this.state(s) : null, sel = this.selected === s.id;
        return this.button(`nav-${s.id}`, h_flex().mx(8).px(10).py(5).gap(8).items_center().rounded(6)
          .when(sel, (e) => e.bg(t.hover)).hover((h) => h.bg(t.hover))
          .child(div().flex_none().w(14).text_size(12).text_color(st ? this.color(st, t) === t.raised ? t.dim : this.color(st, t) : t.dim)
            .child(st ? icon[st] : "§"))
          .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(sel ? t.foreground : st === "pending" ? t.muted : t.foreground)
            .child(s.kind === "task" ? `${s.n}. ${s.title}` : s.title))
          .when(s.steps > 0, (e) => e.child(div().flex_none().text_size(10).text_color(t.dim).child(`${s.stepsDone}/${s.steps}`))),
        (cx) => { this.selected = s.id; cx.notify(); });
      }));
  }

  evolution(s, t) {
    const entries = this.ledger.tasks.get(s.n);
    const tone = { done: t.done, dispatch: t.working, report: t.accent, review: t.ansi3, ruling: t.ansi5 };
    return v_flex().gap(6).p(12).rounded(8).bg(t.surface).border_1().border_color(t.border)
      .child(div().text_size(11).font_semibold().text_color(t.muted).child("Evolución según el ledger"))
      .children(entries.map((en) => h_flex().gap(8).items_start()
        .child(div().flex_none().w(14).text_size(12).text_color(tone[en.kind] ?? t.dim).child(ENTRY[en.kind][0]))
        .child(div().flex_none().w(70).text_size(11).text_color(tone[en.kind] ?? t.dim).child(ENTRY[en.kind][1]))
        .child(div().flex_1().min_w(0).text_size(12).text_color(en.kind === "minor" || en.kind === "note" ? t.muted : t.foreground).child(en.text))));
  }

  content(t) {
    const s = this.sections.find((x) => x.id === this.selected);
    if (!s) return div().flex_1().p(20).text_color(t.dim).child(this.loadedAt ? "No se pudo leer el plan" : "Cargando el plan…");
    const st = s.kind === "task" ? this.state(s) : null;
    const v = s.kind === "task" ? this.times.times.get(s.n) : null;
    const info = [st && { done: "hecha", current: "en curso", pending: "pendiente" }[st],
      s.steps ? `${s.stepsDone} de ${s.steps} steps` : null,
      v?.start && v?.end ? `${st === "current" ? "lleva" : "tardó"} ${dur(v.end - v.start)}` : null].filter(Boolean);
    return v_flex().id("plan-body").flex_1().min_w(0).min_h(0).overflow_y_scrollbar().px(24).py(16).gap(14)
      .child(h_flex().gap(10).items_center()
        .child(div().text_size(18).font_semibold().child(s.kind === "task" ? `Task ${s.n}. ${s.title}` : s.title))
        .when(st === "current", (e) => e.child(div().text_size(12).text_color(t.working).frames(SPIN, 90))))
      .when(info.length > 0, (e) => e.child(div().text_size(12).text_color(t.dim).child(info.join("  ·  "))))
      .when(s.kind === "task" && !!this.ledger?.tasks.get(s.n)?.length, (e) => e.child(this.evolution(s, t)))
      .when(!!s.md, (e) => e.child(TextView.markdown(`plan-${this.p.slug}-${s.id}`, s.md).selectable(true)));
  }

  render(_cx) {
    const t = theme(), now = Date.now();
    return v_flex().id("plan-window").size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle).tab_index(0).tab_stop(false).on_key_down((e, cx) => this.key(e, cx))
      .child(this.header(t))
      .child(this.hero(t, now))
      .when(this.tasks().length > 0, (e) => e.child(this.timeline(t)))
      .child(h_flex().flex_1().min_h(0).border_t(1).border_color(t.border)
        .child(this.nav(t))
        .child(this.content(t)))
      .child(div().flex_none().px(20).py(6).border_t(1).border_color(t.border).text_size(10).text_color(t.dim)
        .child(`↑ ↓ para moverte entre secciones  ·  ${this.onClose ? "Esc cierra con el foco en el plan" : "Esc cierra"}  ·  se actualiza solo cuando cambia el plan o el ledger`));
  }
}
