// HQ sidebar: te necesitan, proyectos con sus sesiones descriptas por las fichas, e historial.
// La copia sin props `header`, `mini` ni `historial` es la coordinadora: lee, publica y dibuja.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, ScrollHandle } from "gpui-base";
import { exec, run, theme, watchFolder, checking, props, home, agents, terminals, spaces,
  shared, setShared, setAgentOrder, openOverlay, readTextFile, writeTextFile, appHome, layouts,
  nextCommand, notify, machines, settings } from "herdr";
import { NOMBRE, armarProyecto, reconciliar, origenDeVuelta, escribirProyecto, columnasVivas, debeReintentar, pestanaActiva, vivasElegidas } from "./layout.js";
import { sesiones, teNecesitan, proyectos, coloresFaltantes, snapshot, columnasDe, servidores, grupo, conteos, haceCuanto,
  maquinasListas, actualizarActividad, ordenar, leerFijados, fijar, soltarPin, limpiarFijados, destinoArrastre,
  congelado, aplicarLista, elegir, armarLista, refrescarDatos } from "./model.js";
import { leerFichas, historial, listarHistorial, prDeRama, pedido, avancePlan, expandir, contexto } from "./read.js";

const MOD = "hq-sidebar";
const FICHAS_CADA = 15_000;
const LENTO_CADA = 60_000;
const ARRASTRE_MIN = 5;
const BORDE_SCROLL = 24;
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
    this.filas = []; this.navegacion = []; this.datos = new Map(); this.pendiente = false;
    this.encima = false; this.ultimoMov = 0; this.verMas = false; this.ancho = Infinity;
    this.lugares = leerFijados(null); this.actividad = {};
    this.texto = ""; this.elegido = null; this.ordenBusqueda = null;
    this.drag = null; this.arrastro = false;
    try { this.desplegados = new Set(JSON.parse(localStorage.getItem("desplegados") ?? "[]")); } catch { this.desplegados = new Set(); }
    if (props()?.historial) { this.initHistorial(cx); return; }
    if (props()?.header || props()?.mini) return;
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Buscar proyecto…" });
    this.input.on("change", (_e, cx) => this.buscar(cx));
    this.input.on("submit", (_e, cx) => { this.collect(cx); if (this.elegido) this.abrir(this.elegido, cx); });
    if (checking()) return;
    localStorage.removeItem("plegados");
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "volver") await this.volver();
        if (c === "buscar") this.input.focus();
        cx.notify();
      }
    });
    cx.spawn(async (cx) => {
      const r = await exec("hostname", [], { timeout: 5_000 }).catch(() => null);
      this.host = r?.code === 0 ? r.stdout.trim() : "";
      await this.leerFichas(); this.leido = true; this.collect(cx); await this.lento(); this.collect(cx); cx.notify();
      const { flota } = conf();
      this.vigilar(`${flota}/fichas`, cx); this.vigilar(`${flota}/cerradas`, cx);
    });
    cx.timer.every(FICHAS_CADA, (cx) => { const { flota } = conf(); this.vigilar(`${flota}/fichas`, cx); this.vigilar(`${flota}/cerradas`, cx); });
    cx.timer.every(1_000, (cx) => { if (this.firmaCambio() || (this.pendiente && !this.quieta())) { this.collect(cx); cx.notify(); } });
    cx.timer.every(FICHAS_CADA, (cx) => cx.spawn(async (cx) => { await this.leerFichas(); this.collect(cx); cx.notify(); }));
    cx.timer.every(LENTO_CADA, (cx) => cx.spawn(async (cx) => { await this.lento(); this.collect(cx); cx.notify(); }));
  }

  async close() {
    this.scroll?.release();
    this.input?.release();
  }

  firmaCambio() {
    const f = JSON.stringify([agents().map((a) => [a.address, a.status, a.since]), spaces().map((s) => [s.id, s.name, s.folder, s.machine]), machines(), pestanaActiva(spaces()), shared("hq.swap") ?? null]);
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

  collect(cx, { forzar = false } = {}) {
    const { horasPausa, maquinas } = conf();
    const sps = spaces();
    const colores = shared("space.colors") ?? {};
    const ss = sesiones({ agents: agents(), terminals: terminals(), spaces: sps, fichas: this.fichas, host: this.host, maquinas });
    const necesitan = teNecesitan(ss);
    const now = Date.now(), ids = new Set(sps.map((s) => s.id)), listas = maquinasListas(machines());
    const sueltos = proyectos(ss, sps.map((s) => ({ ...s, color: colores[s.id] ?? null })), now, horasPausa, maquinas);
    const fijados = leerFijados(shared("hq.fijados")), actividad = shared("hq.actividad");
    this.lugares = limpiarFijados(fijados, ids, listas);
    this.actividad = actualizarActividad(actividad, sueltos, now, ids, listas);
    const proys = ordenar(sueltos, this.lugares, this.actividad);
    this.vista = { sesiones: ss, necesitan, proyectos: proys };
    this.rearmar({ forzar });
    if (checking()) return;
    if (this.lugares !== fijados) setShared("hq.fijados", this.lugares);
    if (this.actividad !== actividad) setShared("hq.actividad", this.actividad);
    const faltan = coloresFaltantes(sps, colores);
    if (Object.keys(faltan).length) setShared("space.colors", { ...colores, ...faltan });
    const pedidos = Object.fromEntries(ss.map((s) => [s.address, pedido(s.ficha, this.prs[s.address]?.pr)]));
    setShared("hq.snapshot", snapshot({ sesiones: ss, proyectos: proys, necesitan, prs: this.prs, pedidos,
      planes: this.planes, contexto: this.contexto, ts: Date.now(),
      origen: origenDeVuelta(leerS("origen"), layouts()) }));
    if (cx) this.reconciliarVista(proys, cx);
  }

  // Sin reemplazar las filas, los datos se actualizan pero nada cambia de lugar bajo el puntero.
  quieta() {
    return Boolean(this.drag?.activo) || congelado({ encima: this.encima, ultimoMov: this.ultimoMov, now: Date.now() });
  }

  avisos() {
    const ms = machines();
    const deMaquina = conf().maquinas.flatMap((nombre) => {
      const layout = ms.find((m) => m.name === nombre)?.layout;
      return layout === "ready" ? [] : [`${nombre}, ${layout === "loading" ? "conectando" : "sin conexión"}`];
    });
    return this.fichasOk ? deMaquina : ["fichas no disponibles", ...deMaquina];
  }

  rearmar({ forzar = false } = {}) {
    const srv = servidores(machines(), conf().maquinas);
    const nuevas = armarLista({ ...this.vista, servidores: srv, avisos: this.avisos(), verMas: this.verMas,
      desplegados: this.desplegados, pausasAbiertas: this.abiertos,
      texto: this.texto, ordenBusqueda: this.ordenBusqueda, elegido: this.elegido });
    const congelada = !forzar && !this.texto && this.leido && this.quieta();
    Object.assign(this, aplicarLista({ antes: this, nuevas, congelada }));
    this.elegido = nuevas.elegido;
    this.datos = refrescarDatos({ antes: this.datos, filas: this.filas, ...this.vista, servidores: srv });
    if (!congelada && !checking()) setAgentOrder(this.navegacion);
  }

  colorGrupo(g, t) {
    return { bloqueada: t.blocked, espera: t.ansi3, trabajando: t.ansi2, quieta: t.dim }[g];
  }

  colorEstado(s, t) {
    return this.colorGrupo(grupo(s), t);
  }

  titulo(text, n, t) {
    return h_flex().px(10).pt(12).pb(4).gap(6).items_center()
      .child(div().text_size(10).text_color(t.muted).child(text.toUpperCase()))
      .child(div().text_size(10).text_color(t.dim).child(n == null ? "" : String(n)));
  }

  fila(f, s, cerrada, t) {
    const motivo = s.ficha?.espera?.motivo ?? (s.status === "blocked" ? "bloqueada" : "");
    return v_flex().id(f.k).mx(6).px(8).py(4).rounded(6)
      .when(cerrada, (x) => x.opacity(0.45))
      .when(this.elegidas().includes(s.address), (x) => x.bg(t.selected))
      .when(!cerrada, (x) => x.cursor_pointer().hover((h) => h.bg(t.hover)).on_mouse_down("left", () => { this.arrastro = false; }).on_click((e, cx) => {
        if (this.arrastro || this.drag?.activo) return;
        if (e.modifiers?.platform) this.elegir(s.address, cx);
        else cx.spawn(async () => this.irA(s.address));
      }))
      .child(h_flex().gap(7).items_center()
        .child(div().size(7).rounded(4).flex_none().bg(this.colorEstado(s, t)))
        .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(s.titulo))
        .child(s.sinDescribir ? div().text_size(10).text_color(t.dim).child("sin describir") : div()))
      .when(f.extra, (x) => x.child(div().pl(14).h(16).truncate().text_size(11).text_color(t.muted).child(motivo)));
  }

  destino() {
    const { drag } = this;
    if (!drag?.activo) return null;
    return destinoArrastre({ visibles: this.visibles(), proys: this.vista.proyectos, lugares: this.lugares,
      actividad: this.actividad, drag: drag.id, over: drag.over });
  }

  visibles() {
    return this.filas.filter((f) => f.tipo === "proyecto").map((f) => f.id);
  }

  sesionesDe(p, t) {
    const { pausa, ...n } = conteos(p);
    const puntos = Object.entries(n).filter(([, cant]) => cant).map(([g, cant]) => h_flex().gap(3).items_center().flex_none()
      .child(div().size(7).rounded(4).bg(this.colorGrupo(g, t)))
      .child(div().text_size(11).text_color(t.muted).child(String(cant))));
    if (pausa && this.ancho >= 220) puntos.push(div().flex_none().text_size(11).text_color(t.dim).child(`${puntos.length ? "· " : ""}${pausa} en pausa`));
    return h_flex().gap(6).items_center().flex_none().children(puntos);
  }

  proyecto(f, p, cerrada, destino, t) {
    const color = p.color ? (t[p.color] ?? t.dim) : t.dim;
    const vacio = !p.activas.length && !p.pausadas.length;
    const aca = destino && this.drag.over === p.id;
    const derecha = aca
      ? div().flex_none().px(6).rounded(5).bg(t.accent).text_size(10.5).text_color(t.accent_foreground)
        .child(destino.tipo === "soltar" ? "Soltar pin" : `Fijar en ${destino.fila}`)
      : div().flex_none().text_size(10.5).text_color(t.dim)
        .child(this.ancho >= 300 ? haceCuanto(this.actividad[p.id], Date.now()) : "");
    return h_flex().id(f.k).mx(6).mt(2).px(8).py(4).gap(7).items_center().rounded(6)
      .when(cerrada || (this.drag?.activo && this.drag.id === p.id), (x) => x.opacity(0.45))
      .when(aca || this.elegido === p.id, (x) => x.bg(t.selected))
      .when(!cerrada, (x) => x.cursor_pointer().hover((h) => h.bg(t.hover))
        .on_mouse_down("left", (e) => this.apretar(p.id, e))
        .on_click((_e, cx) => { if (!this.arrastro && !this.drag?.activo) this.abrir(p.id, cx); }))
      .when(p.fijado, (x) => x.child(div().id(`pin-${p.id}`).flex_none().text_size(9).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.cambiarFijados(soltarPin(this.lugares, p.id), cx); }).child("📌")))
      .child(div().id(`pl-${p.id}`).w(10).flex_none().text_size(10).text_color(t.dim)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.desplegar(p.id, cx); })
        .child(vacio || this.texto ? "" : this.desplegados.has(p.id) ? "▾" : "▸"))
      .child(div().w(3).h(14).rounded(2).flex_none().bg(color))
      .child(h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(div().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(p.nombre))
        .child(p.maquina ? div().flex_none().text_size(11).text_color(t.dim).child(`· ${p.maquina}`) : div()))
      .child(this.sesionesDe(p, t))
      .child(derecha);
  }

  pausa(f, p, t) {
    const abierto = this.abiertos.has(p.id);
    return h_flex().id(f.k).ml(26).px(6).py(2).cursor_pointer()
      .on_click((_e, cx) => { abierto ? this.abiertos.delete(p.id) : this.abiertos.add(p.id); this.rearmar({ forzar: true }); cx.notify(); })
      .child(div().text_size(11).text_color(t.dim).child(`${abierto ? "▾" : "▸"} en pausa · ${p.pausadas.length}`));
  }

  dibujarFila(f, i, destino, t) {
    const { dato, cerrada } = this.datos.get(f.k) ?? {};
    const el = this.contenido(f, dato, cerrada, destino, t);
    const encima = f.proyecto ?? null;
    const seguir = (x) => x.on_mouse_move((_e, cx) => {
      if (!this.drag || this.drag.over === encima) return;
      this.drag.over = encima;
      if (this.drag.activo) cx.notify();
    });
    if (!f.proyecto) return seguir(div()).child(el);
    const borde = destino?.tipo === "fijar" && this.drag.over === f.proyecto && (destino.linea === "antes"
      ? f.tipo === "proyecto" && "top" : this.filas[i + 1]?.proyecto !== f.proyecto && "bottom");
    const linea = () => div().absolute().left(8).right(8).h(2).rounded(1).bg(t.accent);
    return seguir(div()).relative()
      .when(f.tipo === "sesion", (x) => x.pl(12))
      .child(el)
      .when(borde === "top", (x) => x.child(linea().top(0)))
      .when(borde === "bottom", (x) => x.child(linea().bottom(0)));
  }

  contenido(f, dato, cerrada, destino, t) {
    const aviso = (texto, color) => div().px(10).pt(8).text_size(11).text_color(color).child(texto);
    if (f.tipo === "aviso") return aviso(f.id, t.ansi3);
    if (f.tipo === "vacio") return aviso("Ningún proyecto coincide", t.muted);
    if (f.k === "t-necesitan") return this.titulo("Te necesitan", this.vista.necesitan.length, t);
    if (f.k === "t-servidores") return this.titulo("Servidores", null, t);
    if (f.k === "t-proyectos") {
      return h_flex().px(10).pt(12).pb(4).items_center()
        .child(div().flex_1().text_size(10).text_color(t.muted).child("PROYECTOS"))
        .child(div().id("nuevo-space").px(6).rounded(4).cursor_pointer().hover((x) => x.bg(t.hover)).text_color(t.muted)
          .on_click(() => run("space.new", { machine: "" })).child("＋"));
    }
    if (f.tipo === "vermas") {
      const ocultas = this.vista.necesitan.length - this.filas.filter((x) => x.k.startsWith("n-")).length;
      return h_flex().id("vermas").mx(6).px(22).py(3).rounded(6).cursor_pointer().hover((x) => x.bg(t.hover))
        .on_click((_e, cx) => { this.verMas = !this.verMas; this.rearmar({ forzar: true }); cx.notify(); })
        .child(div().text_size(11).text_color(t.muted).child(this.verMas ? "ver menos" : `ver ${Math.max(0, ocultas)} más`));
    }
    if (!dato) return div();
    if (f.tipo === "servidor") return this.servidor(dato, t);
    if (f.tipo === "pausa") return this.pausa(f, dato, t);
    return f.tipo === "proyecto" ? this.proyecto(f, dato, cerrada, destino, t) : this.fila(f, dato, cerrada, t);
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

  desplegar(id, cx) {
    this.desplegados.has(id) ? this.desplegados.delete(id) : this.desplegados.add(id);
    localStorage.setItem("desplegados", JSON.stringify([...this.desplegados]));
    this.rearmar({ forzar: true });
    cx.notify();
  }

  apretar(id, e) {
    this.arrastro = false;
    if (!this.texto) this.drag = { id, x: e.position.x, y: e.position.y, activo: false, over: id };
  }

  arrastrar(e, cx) {
    const d = this.drag;
    if (!d) return;
    if (e.pressed_button !== "left") { this.drag = null; if (d.activo) cx.notify(); return; }
    const zoom = settings().zoom || 1;
    if (!d.activo) {
      if (Math.hypot(e.position.x - d.x, e.position.y - d.y) / zoom < ARRASTRE_MIN) return;
      d.activo = true;
      cx.notify();
    }
    const { x, y } = e.local_position, { width, height } = e.bounds;
    if (x < 0 || y < 0 || x > width || y > height) {
      if (d.over !== null) { d.over = null; cx.notify(); }
    } else if (y / zoom < BORDE_SCROLL) {
      this.scroll.scroll_to_item(this.filas.findIndex((f) => f.k === "t-proyectos"));
      cx.notify();
    }
  }

  // El click puede llegar antes o después de esto: `arrastro` lo frena hasta el próximo mouse_down.
  soltar(cx) {
    const d = this.drag;
    if (!d) return;
    const destino = this.destino();
    this.drag = null;
    this.arrastro = d.activo;
    if (destino) {
      const presentes = new Set(this.vista.proyectos.map((p) => p.id));
      this.cambiarFijados(destino.tipo === "soltar" ? soltarPin(this.lugares, d.id) : fijar(this.lugares, d.id, destino.fila, presentes), cx);
    } else if (d.activo) cx.notify();
  }

  cambiarFijados(lugares, cx) {
    setShared("hq.fijados", lugares);
    this.collect(cx, { forzar: true });
    cx.notify();
  }

  buscar(cx) {
    const texto = this.input.value().trim();
    if (texto === this.texto) return;
    this.ordenBusqueda = texto ? this.ordenBusqueda ?? this.visibles() : null;
    this.texto = texto;
    this.rearmar({ forzar: true });
    if (texto) this.scroll.scroll_to_item(0);
    cx.notify();
  }

  limpiarBusqueda(cx) {
    this.input.blur();
    this.input.set_value("");
    this.buscar(cx);
  }

  teclaBusqueda(e, cx) {
    if (e.key === "escape") this.limpiarBusqueda(cx);
    else if (this.texto && (e.key === "down" || e.key === "up")) {
      const ids = this.visibles();
      this.elegido = elegir(ids, this.elegido, e.key === "down" ? 1 : -1);
      if (this.elegido) this.scroll.scroll_to_item(ids.indexOf(this.elegido));
      cx.notify();
    } else return;
    cx.stop_propagation();
  }

  abrir(id, cx) {
    const p = this.vista.proyectos.find((x) => x.id === id);
    if (!p) return;
    if (this.texto) this.limpiarBusqueda(cx);
    this.clickProyecto(p, cx);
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

  sesionDe(addr) {
    const snap = shared("hq.snapshot") ?? {};
    return { snap, s: (snap.sesiones ?? []).find((x) => x.address === addr) };
  }

  renderCabecera(addr, t) {
    const { snap, s } = this.sesionDe(addr);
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
    const { s } = this.sesionDe(addr);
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
    const destino = this.destino();
    return v_flex().id("hq").size_full()
      .on_size_change((size, cx) => { this.ancho = size.width / (settings().zoom || 1); cx.notify(); })
      .child(h_flex().id("hq-buscar").h(30).flex_none().mx(8).mt(6).px(8).gap(7).items_center().rounded(7)
        .border_1().border_color(this.texto ? t.accent : t.border).bg(t.background)
        .on_key_down((e, cx) => this.teclaBusqueda(e, cx))
        .child(svg("mods/workspace-chrome/search.svg").size(13).flex_none().text_color(t.dim))
        .child(Input.new(this.input).flex_1().h_full().text_size(12.5).text_color(t.foreground)))
      .child(div().id("hq-scroll").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_hover((encima, cx) => {
          this.encima = encima;
          this.ultimoMov = Date.now();
          if (!encima && this.pendiente) { this.collect(cx); cx.notify(); }
        })
        .on_mouse_move(() => { this.ultimoMov = Date.now(); })
        .on_window_mouse_move((e, cx) => this.arrastrar(e, cx))
        .on_window_mouse_up("left", (_e, cx) => this.soltar(cx))
        .children(this.filas.map((f, i) => this.dibujarFila(f, i, destino, t))))
      .child(h_flex().id("historial").mx(6).my(6).px(8).py(5).gap(7).rounded(6).cursor_pointer()
        .hover((x) => x.bg(t.hover)).on_click(() => this.abrirHistorial())
        .child(div().text_size(12).text_color(t.muted).child("◷ Historial"))
        .child(div().text_size(11).text_color(t.dim).child(`${this.hoy} hoy`)));
  }
}
