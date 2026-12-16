// HQ sidebar: te necesitan, proyectos con sus sesiones descriptas por las fichas, e historial.
// La copia sin props `header`, `mini` ni `historial` es la coordinadora: lee, publica y dibuja.
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, run, theme, watchFolder, checking, props, home, agents, terminals, spaces,
  shared, setShared, setAgentOrder, openOverlay, readTextFile, writeTextFile, appHome, layouts,
  nextCommand, notify, machines } from "herdr";
import { NOMBRE, armarProyecto, reconciliar, origenDeVuelta, escribirProyecto, columnasVivas, debeReintentar, pestanaActiva, vivasElegidas } from "./layout.js";
import { sesiones, teNecesitan, proyectos, orden, coloresFaltantes, snapshot, columnasDe, servidores, resumenPlegado, destinoMover } from "./model.js";
import { leerFichas, historial, listarHistorial, prDeRama, pedido, avancePlan, expandir, contexto } from "./read.js";

const MOD = "hq-sidebar";
const FICHAS_CADA = 15_000;
const LENTO_CADA = 60_000;
const runner = (command, args, opts) => exec(command, args, opts);

const conf = () => {
  const p = props() ?? {};
  return {
    flota: expandir(p.flota || "~/.local/share/flota", home()),
    horasPausa: Number(p.horas_pausa ?? 2),
    maxColumnas: Number(p.max_columnas ?? 4),
    maquinas: Array.isArray(p.maquinas_proyectos) ? p.maquinas_proyectos : [],
  };
};

// Estado de la vista en shared y no en localStorage: localStorage es por mod y props, y un cambio de props lo perdería.
const leerS = (k) => shared(`hq.${k}`) ?? null;
const ponerS = (k, v) => setShared(`hq.${k}`, v);

const medianoche = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

export default class HqSidebar extends View {
  init(_p, cx) {
    this.fichas = []; this.fichasOk = true; this.hoy = 0; this.histCache = new Map();
    this.prCache = new Map(); this.prs = {}; this.planes = {}; this.contexto = {};
    this.host = ""; this.firma = ""; this.abiertos = new Set(); this.vistos = new Set();
    this.vista = { sesiones: [], necesitan: [], proyectos: [] };
    this.leido = false;
    this.drag = null; this.over = null;
    try { this.plegados = new Set(JSON.parse(localStorage.getItem("plegados") ?? "[]")); } catch { this.plegados = new Set(); }
    if (props()?.historial) { this.initHistorial(cx); return; }
    if (props()?.header || props()?.mini) return;
    if (checking()) return;
    cx.spawn(async (cx) => { for (;;) { const c = await nextCommand(); if (c === "volver") await this.volver(); cx.notify(); } });
    cx.spawn(async (cx) => {
      const r = await exec("hostname", [], { timeout: 5_000 }).catch(() => null);
      this.host = r?.code === 0 ? r.stdout.trim() : "";
      await this.leerFichas(); this.leido = true; this.collect(cx); await this.lento(); this.collect(cx); cx.notify();
      const { flota } = conf();
      this.vigilar(`${flota}/fichas`, cx); this.vigilar(`${flota}/cerradas`, cx);
    });
    cx.timer.every(FICHAS_CADA, (cx) => { const { flota } = conf(); this.vigilar(`${flota}/fichas`, cx); this.vigilar(`${flota}/cerradas`, cx); });
    cx.timer.every(1_000, (cx) => { if (this.firmaCambio()) { this.collect(cx); cx.notify(); } });
    cx.timer.every(FICHAS_CADA, (cx) => cx.spawn(async (cx) => { await this.leerFichas(); this.collect(cx); cx.notify(); }));
    cx.timer.every(LENTO_CADA, (cx) => cx.spawn(async (cx) => { await this.lento(); this.collect(cx); cx.notify(); }));
  }

  firmaCambio() {
    const f = JSON.stringify([agents().map((a) => [a.address, a.status, a.since]), spaces().map((s) => s.id), pestanaActiva(spaces()), shared("hq.swap") ?? null]);
    if (f === this.firma) return false;
    this.firma = f;
    return true;
  }

  vigilar(dir, cx) {
    if (this.vistos.has(dir)) return;
    this.vistos.add(dir);
    cx.spawn(async (cx) => {
      try {
        for (;;) { await watchFolder(dir); await this.leerFichas(); this.collect(cx); cx.notify(); }
      } catch { this.vistos.delete(dir); }
    });
  }

  async leerFichas() {
    if (this.leyendo) return;
    this.leyendo = true;
    try {
      const { flota } = conf();
      const r = await leerFichas(runner, `${flota}/fichas`);
      this.fichasOk = r.ok;
      if (r.ok) this.fichas = r.fichas;
      const h = await historial(runner, `${flota}/cerradas`, this.histCache, medianoche());
      if (h.ok) { this.hoy = h.hoy; this.histCache = h.cache; }
    } finally { this.leyendo = false; }
  }

  // PRs, planes y contexto: solo de las sesiones vivas con ficha, cada 60 s.
  async lento() {
    if (this.lentoCorriendo) return;
    this.lentoCorriendo = true;
    try {
      const prs = {}, planes = {}, ctx = {};
      for (const s of this.vista.sesiones) {
        const f = s.ficha;
        if (!f) continue;
        if (f.repo && f.rama && f.repo.includes("/") && !f.repo.startsWith("~")) prs[s.address] = await prDeRama(runner, f.repo, f.rama, this.prCache);
        if (f.cwd && f.rama) planes[s.address] = await avancePlan(runner, f.cwd, f.rama);
        if (f.cwd && f.session) ctx[s.address] = await contexto(runner, f.cwd, f.session, home());
      }
      this.prs = prs; this.planes = planes; this.contexto = ctx;
    } finally { this.lentoCorriendo = false; }
  }

  collect(cx) {
    const { horasPausa, maquinas } = conf();
    const sps = spaces();
    const colores = shared("space.colors") ?? {};
    const ss = sesiones({ agents: agents(), terminals: terminals(), spaces: sps, fichas: this.fichas, host: this.host, maquinas });
    const necesitan = teNecesitan(ss);
    const proys = proyectos(ss, sps.map((s) => ({ ...s, color: colores[s.id] ?? null })), Date.now(), horasPausa, maquinas);
    this.vista = { sesiones: ss, necesitan, proyectos: proys };
    if (checking()) return;
    const faltan = coloresFaltantes(sps, colores);
    if (Object.keys(faltan).length) setShared("space.colors", { ...colores, ...faltan });
    setAgentOrder(orden(necesitan, proys));
    const pedidos = Object.fromEntries(ss.map((s) => [s.address, pedido(s.ficha, this.prs[s.address]?.pr)]));
    setShared("hq.snapshot", snapshot({ sesiones: ss, proyectos: proys, necesitan, prs: this.prs, pedidos,
      planes: this.planes, contexto: this.contexto, ts: Date.now(),
      origen: origenDeVuelta(leerS("origen"), layouts()) }));
    if (cx) this.reconciliarVista(proys, cx);
  }

  colorEstado(s, t) {
    if (s.status === "blocked") return t.blocked;
    if (s.status === "working") return t.ansi2;
    if (s.status === "done" || s.ficha?.espera) return t.ansi3;
    return t.dim;
  }

  titulo(text, n, t) {
    return h_flex().px(10).pt(12).pb(4).gap(6).items_center()
      .child(div().text_size(10).text_color(t.muted).child(text.toUpperCase()))
      .child(div().text_size(10).text_color(t.dim).child(n == null ? "" : String(n)));
  }

  fila(s, t, extra) {
    return v_flex().id(`s-${s.address}`).mx(6).px(8).py(4).rounded(6).cursor_pointer()
      .when(this.elegidas().includes(s.address), (x) => x.bg(t.selected))
      .hover((x) => x.bg(t.hover)).on_click((e, cx) => e.modifiers?.platform
        ? this.elegir(s.address, cx)
        : cx.spawn(async () => this.irA(s.address)))
      .child(h_flex().gap(7).items_center()
        .child(div().size(7).rounded(4).flex_none().bg(this.colorEstado(s, t)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(s.titulo))
        .child(s.sinDescribir ? div().text_size(10).text_color(t.dim).child("sin describir") : div()))
      .child(extra ? div().pl(14).truncate().text_size(11).text_color(t.muted).child(extra) : div());
  }

  proyecto(p, t) {
    const color = p.color ? (t[p.color] ?? t.dim) : t.dim;
    const abierto = this.abiertos.has(p.id);
    const plegado = this.plegados.has(p.id);
    const vacio = !p.activas.length && !p.pausadas.length;
    const out = [h_flex().id(`p-${p.id}`).mx(6).mt(2).px(8).py(4).gap(7).items_center().rounded(6).cursor_pointer()
      .when(this.over === p.id, (x) => x.bg(t.selected))
      .hover((x) => x.bg(t.hover))
      .on_mouse_down("left", () => { this.drag = p.id; this.over = null; })
      .on_mouse_move((_e, cx) => { if (this.drag && this.drag !== p.id && this.over !== p.id) { this.over = p.id; cx.notify(); } })
      .on_mouse_up("left", (_e, cx) => this.soltar(p, cx))
      .child(div().id(`pl-${p.id}`).w(10).flex_none().text_size(10).text_color(t.dim)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { this.plegar(p.id); cx.notify(); })
        .child(vacio ? "" : plegado ? "▸" : "▾"))
      .child(div().w(3).h(14).rounded(2).flex_none().bg(color))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(p.nombre))
      .child(div().text_size(11).text_color(t.dim).child(plegado ? resumenPlegado(p) : p.activas.length ? String(p.activas.length) : ""))];
    if (plegado) return out;
    for (const s of p.activas) out.push(div().pl(12).child(this.fila(s, t)));
    if (p.pausadas.length) {
      out.push(h_flex().id(`pz-${p.id}`).ml(26).px(6).py(2).cursor_pointer()
        .on_click((_e, cx) => { abierto ? this.abiertos.delete(p.id) : this.abiertos.add(p.id); cx.notify(); })
        .child(div().text_size(11).text_color(t.dim).child(`${abierto ? "▾" : "▸"} en pausa · ${p.pausadas.length}`)));
      if (abierto) for (const s of p.pausadas) out.push(div().pl(12).child(this.fila(s, t)));
    }
    return out;
  }

  // pane.focus cambia de space y tab (agent.focus solo elige el agente de un bloque agent).
  // En la vista de proyecto el área principal son columnas fijas: primero se vuelve al origen.
  async irA(address) {
    if (shared("layout") === NOMBRE) await this.volver();
    try { await run("pane.focus", { terminal: address }); } catch { /* terminal cerrada */ }
  }

  elegidas() {
    const v = leerS("vista");
    return v?.modo === "elegidas" && shared("layout") === NOMBRE ? v.columnas : [];
  }

  // cmd+click suma o saca una sesión de la vista lado a lado, sin cambiar de space.
  elegir(address, cx) {
    const antes = this.elegidas();
    const cols = antes.includes(address) ? antes.filter((a) => a !== address) : [...antes, address];
    cx.spawn(async (cx) => {
      if (!cols.length) await this.volver();
      else await this.entrar("*", cols, "elegidas", leerS("vista")?.pestana);
      cx.notify();
    });
  }

  plegar(id) {
    this.plegados.has(id) ? this.plegados.delete(id) : this.plegados.add(id);
    localStorage.setItem("plegados", JSON.stringify([...this.plegados]));
  }

  // Soltar sobre otro proyecto de la misma máquina lo mueve ahí. Soltar donde se apretó es un click.
  soltar(p, cx) {
    const d = this.drag, o = this.over;
    this.drag = null; this.over = null;
    if (!d) return;
    if (d === p.id && !o) { this.clickProyecto(p, cx); return; }
    const sps = spaces();
    const mq = (id) => sps.find((x) => x.id === id)?.machine ?? null;
    const at = o === p.id && mq(d) === mq(o) ? destinoMover(sps, d, o) : null;
    if (at) run("space.move", { id: d, index: at });
    cx.notify();
  }

  // Un servidor abre su space, o uno nuevo en esa máquina.
  abrirServidor(nombre) {
    const sp = spaces().find((x) => x.machine === nombre);
    run(sp ? "space.select" : "space.new", sp ? { id: sp.id } : { machine: nombre });
  }

  servidor(m, t) {
    const st = shared("machine-stats")?.machines?.[m.nombre];
    const fresco = st && typeof st.at === "number" && Date.now() - st.at < 180_000;
    const pct = (v) => (v == null ? "–" : `${Math.round(v)}%`);
    return h_flex().id(`srv-${m.nombre}`).mx(6).px(8).py(4).gap(7).items_center().rounded(6).cursor_pointer()
      .hover((x) => x.bg(t.hover)).on_click(() => this.abrirServidor(m.nombre))
      .child(div().size(7).rounded(4).flex_none().bg(m.conectada ? t.ansi2 : t.blocked))
      .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(m.nombre))
      .child(div().text_size(10.5).text_color(t.dim).child(!m.conectada ? "desconectada" : fresco ? `CPU ${pct(st.cpu)} · RAM ${pct(st.ram)}` : ""));
  }

  clickProyecto(p, cx) {
    const cols = columnasDe(p);
    if (!cols.length) { run("space.select", { id: p.id }); return; }
    // Primero el space, así la barra de tabs muestra las del proyecto.
    cx.spawn(async (cx) => {
      try { await run("space.select", { id: p.id }); } catch { /* space cerrado */ }
      await this.entrar(p.id, cols, p.activas.length ? "activas" : "todas"); cx.notify();
    });
  }

  io() {
    const path = `${appHome()}/layouts/${NOMBRE}.json`;
    return {
      leer: async () => { try { return await readTextFile(path); } catch { return null; } },
      escribir: (json, expected) => writeTextFile(path, json, expected),
      hashGuardado: () => leerS("hash"),
      guardarHash: (h) => ponerS("hash", h),
      toast: (m) => notify({ title: "HQ", body: m, level: "warning", timeout: 8_000 }),
    };
  }

  async escribirVista(columnas) {
    const origen = origenDeVuelta(leerS("origen"), layouts());
    let base;
    try { base = JSON.parse(await readTextFile(`${appHome()}/layouts/${origen}.json`)); } catch { return false; }
    const { maxColumnas } = conf();
    const json = JSON.stringify(armarProyecto(base, columnas, { flota: props()?.flota, max_columnas: maxColumnas }), null, 2);
    return escribirProyecto(this.io(), json);
  }

  // Guarda origen y vista recién después de escribir bien, y los repone si el switch falla.
  async entrar(space, columnas, modo, pestana) {
    if (checking()) return;
    const act = shared("layout");
    const antes = { origen: leerS("origen"), vista: leerS("vista") };
    if (act !== NOMBRE) ponerS("origen", act);
    if (!(await this.escribirVista(columnas))) { ponerS("origen", antes.origen); return; }
    ponerS("vista", { space, columnas, modo, pestana, ts: Date.now() });
    try {
      await run("layout.switch", { name: NOMBRE });
    } catch {
      ponerS("origen", antes.origen); ponerS("vista", antes.vista);
    }
  }

  async volver() {
    if (checking()) return;
    ponerS("vista", null);
    try {
      if (shared("layout") === NOMBRE) await run("layout.switch", { name: origenDeVuelta(leerS("origen"), layouts()) });
    } catch (e) {
      notify({ title: "HQ", body: `No pude volver: ${e?.message ?? e}`, level: "warning", timeout: 8_000 });
    }
  }

  // En hq-proyecto: restaura, reconcilia o vuelve. Fuera: borra una vista vieja si se cambió de layout a mano.
  reconciliarVista(proys, cx) {
    const vista = leerS("vista");
    if (shared("layout") !== NOMBRE) {
      if (vista && Date.now() - vista.ts > 10_000) ponerS("vista", null);
      return;
    }
    if (!this.leido || machines().find((m) => m.name === null)?.layout !== "ready" || this.reconciliando) return;
    const p = vista && (vista.modo === "elegidas" ? {} : proys.find((x) => x.id === vista.space));
    if (!vista || !p) { cx.spawn(async () => this.volver()); return; }
    // Elegir otra tab o space sale de la vista, sin botón de volver.
    const activa = pestanaActiva(spaces());
    if (!vista.pestana) { ponerS("vista", { ...vista, pestana: activa }); return; }
    if (activa !== vista.pestana) { cx.spawn(async () => this.volver()); return; }
    let cols = vista.columnas;
    const swap = shared("hq.swap");
    if (swap && cols.includes(swap)) { cols = [swap, ...cols.filter((c) => c !== swap)]; setShared("hq.swap", null); }
    const r = reconciliar(cols, vista.modo === "elegidas" ? vivasElegidas(cols, proys) : columnasVivas(p, vista.modo));
    const nuevas = r ?? (cols !== vista.columnas ? cols : null);
    if (nuevas === null) return;
    if (!nuevas.length) { cx.spawn(async () => this.volver()); return; }
    if (!debeReintentar(this.rechazado, nuevas)) return;
    this.reconciliando = true;
    cx.spawn(async () => {
      try {
        if (await this.escribirVista(nuevas)) { this.rechazado = null; ponerS("vista", { ...vista, columnas: nuevas, ts: Date.now() }); }
        else this.rechazado = nuevas.join(",");
      } finally { this.reconciliando = false; }
    });
  }

  abrirHistorial() {
    openOverlay({ mod: MOD, kind: "window", key: "hq-historial", width: 0.6, height: 0.7,
      props: { historial: true, flota: props()?.flota } });
  }

  initHistorial(cx) {
    this.rango = "hoy"; this.lista = [];
    if (checking()) return;
    this.cargarHistorial(cx);
  }

  cargarHistorial(cx) {
    const desde = { hoy: medianoche(), semana: Date.now() - 7 * 864e5, mes: Date.now() - 30 * 864e5 }[this.rango];
    cx.spawn(async (cx) => { this.lista = await listarHistorial(runner, `${conf().flota}/cerradas`, desde); cx.notify(); });
  }

  renderHistorial(t) {
    const tab = (k, label) => div().id(`h-${k}`).px(10).py(3).rounded(5).text_size(11).cursor_pointer()
      .bg(this.rango === k ? t.raised : t.background).text_color(this.rango === k ? t.foreground : t.muted)
      .on_click((_e, cx) => { this.rango = k; this.cargarHistorial(cx); }).child(label);
    return v_flex().size_full().p(14).gap(8).bg(t.background)
      .child(h_flex().gap(6).child(tab("hoy", "Hoy")).child(tab("semana", "7 días")).child(tab("mes", "30 días")))
      .child(div().id("h-scroll").flex_1().min_h(0).overflow_y_scrollbar().children(this.lista.map((f) =>
        v_flex().py(6).gap(2).border_b_1().border_color(t.border)
          .child(h_flex().gap(8).child(div().size(7).rounded(4).bg(t.ansi4))
            .child(div().text_size(12).text_color(t.foreground).child(f.que_hace || f.primer_pedido || f.session)))
          .child(div().pl(15).text_size(11).text_color(t.muted)
            .child(f.resumen_final || `${f.que_hace || ""} · sin resumen`)))));
  }

  datos(addr) {
    const snap = shared("hq.snapshot") ?? {};
    return { snap, s: (snap.sesiones ?? []).find((x) => x.address === addr) };
  }

  renderCabecera(addr, t) {
    const { snap, s } = this.datos(addr);
    if (!s) return div().size_full().p(8).text_size(11).text_color(t.dim).child("Sesión cerrada");
    const pr = snap.prs?.[addr], plan = snap.planes?.[addr], ctx = snap.contexto?.[addr], ped = snap.pedidos?.[addr];
    const etiquetas = [];
    if (ped) etiquetas.push(ped);
    if (pr?.pr) etiquetas.push(`PR #${pr.pr.number}${pr.pr.state === "MERGED" ? " mergeado" : ""}`);
    if (pr?.incompleto) etiquetas.push("PR posiblemente incompleto");
    if (pr?.viejo) etiquetas.push("datos viejos");
    if (plan) etiquetas.push(`plan ${plan.hechas}/${plan.total}`);
    const chip = (x) => div().px(7).rounded(9).border_1().border_color(t.border).text_size(10.5).text_color(t.muted).child(x);
    return v_flex().size_full().px(10).py(7).gap(4).bg(t.raised)
      .child(h_flex().gap(7).items_center()
        .child(div().size(8).rounded(4).flex_none().bg(this.colorEstado(s, t)))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(s.titulo))
        .child(ctx == null ? div() : div().text_size(10.5).text_color(ctx > 80 ? t.blocked : ctx > 50 ? t.ansi3 : t.ansi2).child(`${ctx}%`)))
      .child(div().truncate().text_size(11).text_color(t.muted).child(s.ficha?.espera?.motivo || s.ficha?.ahora || ""))
      .child(h_flex().gap(5).children(etiquetas.map(chip)))
      .child(plan ? h_flex().h(3).gap(2).children(Array.from({ length: plan.total }, (_, i) =>
        div().flex_1().h(3).rounded(2).bg(i < plan.hechas ? t.ansi5 : t.border))) : div());
  }

  renderMini(addr, t) {
    const { s } = this.datos(addr);
    return h_flex().id(`mini-${addr}`).size_full().px(8).gap(6).items_center().cursor_pointer().hover((x) => x.bg(t.hover))
      .on_click(() => setShared("hq.swap", addr))
      .child(div().size(7).rounded(4).bg(s ? this.colorEstado(s, t) : t.dim))
      .child(div().truncate().text_size(11).text_color(t.foreground).child(s?.titulo ?? addr));
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    if (p.historial) return this.renderHistorial(t);
    if (p.header) return this.renderCabecera(p.header, t);
    if (p.mini) return this.renderMini(p.mini, t);
    const { necesitan, proyectos: proys } = this.vista;
    const filas = [];
    if (!this.fichasOk) filas.push(div().px(10).pt(8).text_size(11).text_color(t.ansi3).child("fichas no disponibles"));
    filas.push(this.titulo("Te necesitan", necesitan.length, t));
    for (const s of necesitan) filas.push(this.fila(s, t, s.ficha?.espera?.motivo ?? (s.status === "blocked" ? "bloqueada" : "")));
    filas.push(h_flex().px(10).pt(12).pb(4).items_center()
      .child(div().flex_1().text_size(10).text_color(t.muted).child("PROYECTOS"))
      .child(div().id("nuevo-space").px(6).rounded(4).cursor_pointer().hover((x) => x.bg(t.hover)).text_color(t.muted)
        .on_click(() => run("space.new", { machine: "" })).child("＋")));
    for (const pr of proys.filter((x) => !x.maquina)) filas.push(...this.proyecto(pr, t));
    const ms = machines();
    for (const nombre of conf().maquinas) {
      const m = ms.find((x) => x.name === nombre);
      filas.push(h_flex().px(10).pt(12).pb(4).gap(6).items_center()
        .child(div().size(6).rounded(3).bg(m?.layout === "ready" ? t.ansi2 : t.blocked))
        .child(div().text_size(10).text_color(t.muted).child(nombre.toUpperCase())));
      for (const pr of proys.filter((x) => x.maquina === nombre)) filas.push(...this.proyecto(pr, t));
    }
    const srv = servidores(ms, conf().maquinas);
    if (srv.length) {
      filas.push(this.titulo("Servidores", null, t));
      for (const m of srv) filas.push(this.servidor(m, t));
    }
    return v_flex().size_full()
      .child(div().id("hq-scroll").flex_1().min_h(0).overflow_y_scrollbar().children(filas))
      .child(h_flex().id("historial").mx(6).my(6).px(8).py(5).gap(7).rounded(6).cursor_pointer()
        .hover((x) => x.bg(t.hover)).on_click(() => this.abrirHistorial())
        .child(div().text_size(12).text_color(t.muted).child("◷ Historial"))
        .child(div().text_size(11).text_color(t.dim).child(`${this.hoy} hoy`)));
  }
}
