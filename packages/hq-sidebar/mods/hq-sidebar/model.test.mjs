import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFicha, normHost, isoMs, sesiones, actividadMs, teNecesitan, enPausa, proyectos, orden, coloresFaltantes, snapshot, servidores, resumenPlegado, destinoMover,
  maquinasListas, actualizarActividad, ordenar, grupo, conteos, haceCuanto,
  leerFijados, fijar, soltarPin, limpiarFijados, destinoArrastre,
  filasDe, congelado, aplicarLista, filtrar, elegir, armarLista, refrescarDatos } from "./model.js";

const H = 3600_000;
const NOW = Date.parse("2026-12-16T18:00:00-03:00");
const iso = (ms) => new Date(ms).toISOString();
const ficha = (o) => ({ v: 1, session: "s", estado: "trabajando", host: "pedros-macbook-air", terminal: null, creada: iso(NOW - H), actualizada: iso(NOW - H), toca: [], decisiones: [], espera: null, ...o });
const sp = (id, name, machine = null) => ({ id, name, machine, tabs: [{ id: `tb-${id}` }] });
const ag = (address, space, status = "idle", since = NOW - 10 * 60_000) => ({ address, space, tab: `tb-${space}`, status, since, title: `title ${address}` });
const term = (address, parent = null) => ({ address, parent, title: `t ${address}`, cwd: "/x" });

test("parseFicha valida", () => {
  assert.equal(parseFicha("{roto"), null);
  assert.equal(parseFicha("[]"), null);
  assert.equal(parseFicha(JSON.stringify({ v: 1, estado: "x" })), null);
  assert.equal(parseFicha(JSON.stringify(ficha({ session: "a" }))).session, "a");
});

test("normHost e isoMs", () => {
  assert.equal(normHost("Pedros-MacBook-Air.local"), "pedros-macbook-air");
  assert.equal(isoMs("nada"), null);
  assert.equal(isoMs(null), null);
});

test("sesiones filtra hijas, remotas y une la ficha más nueva", () => {
  const spaces = [sp("s1", "GOcelular"), sp("s2", "omarchy", "omarchy")];
  const agents = [ag("t5", "s1"), ag("t6", "s1"), ag("t7", "s2"), ag("t8", "s1", "blocked")];
  const terminals = [term("t5"), term("t6", "t5"), term("t7"), term("t8")];
  const fichas = [
    ficha({ session: "vieja", terminal: "t5", creada: iso(NOW - 5 * H), actualizada: iso(NOW), que_hace: "vieja" }),
    ficha({ session: "nueva", terminal: "t5", creada: iso(NOW - H), que_hace: "nueva" }),
  ];
  const ss = sesiones({ agents, terminals, spaces, fichas, host: "pedros-macbook-air.local" });
  assert.deepEqual(ss.map((s) => s.address).sort(), ["t5", "t8"]);
  assert.equal(ss.find((s) => s.address === "t5").titulo, "nueva");
  const t8 = ss.find((s) => s.address === "t8");
  assert.equal(t8.sinDescribir, true);
  assert.equal(t8.status, "blocked");
  assert.equal(t8.titulo, "t t8");
});

test("sin fichas todos quedan sin describir", () => {
  const ss = sesiones({ agents: [ag("t1", "s1")], terminals: [term("t1")], spaces: [sp("s1", "A")], fichas: [], host: "h" });
  assert.equal(ss[0].sinDescribir, true);
});

test("enPausa", () => {
  const base = { status: "idle", since: NOW - 3 * H, ficha: null };
  assert.equal(enPausa(base, NOW, 2), true);
  assert.equal(enPausa({ ...base, ficha: ficha({ espera: { motivo: "m", desde: iso(NOW) }, actualizada: iso(NOW - 3 * H) }) }, NOW, 2), false);
  assert.equal(enPausa({ status: "idle", since: null, ficha: null }, NOW, 2), false);
  assert.equal(enPausa({ ...base, status: "working" }, NOW, 2), false);
});

test("teNecesitan pone primero las bloqueadas", () => {
  const conEspera = { address: "a", status: "idle", since: NOW - 3 * H, ficha: ficha({ espera: { motivo: "merge", desde: iso(NOW - H) } }) };
  const bloq = { address: "b", status: "blocked", since: NOW, ficha: null };
  const nada = { address: "c", status: "idle", since: NOW, ficha: null };
  assert.deepEqual(teNecesitan([conEspera, nada, bloq]).map((s) => s.address), ["b", "a"]);
});

test("proyectos y orden sin repetidos", () => {
  const spaces = [sp("s1", "A"), sp("s2", "B")];
  const ss = [
    { address: "t1", space: "s1", status: "blocked", since: NOW, ficha: null },
    { address: "t2", space: "s1", status: "idle", since: NOW - 3 * H, ficha: null },
    { address: "t3", space: "s1", status: "working", since: NOW, ficha: null },
  ];
  const ps = proyectos(ss, spaces, NOW, 2);
  assert.deepEqual(ps.map((p) => p.id), ["s1", "s2"]);
  assert.deepEqual(ps[0].activas.map((s) => s.address), ["t1", "t3"]);
  assert.deepEqual(ps[0].pausadas.map((s) => s.address), ["t2"]);
  assert.deepEqual(orden(teNecesitan(ss), ps), ["t1", "t3", "t2"]);
});

test("coloresFaltantes solo agrega locales y no toca remotos", () => {
  const spaces = [sp("s1", "A"), sp("s2", "B"), sp("r1", "R", "omarchy")];
  const nuevos = coloresFaltantes(spaces, { s1: "ansi6", remoto: "ansi3" });
  assert.deepEqual(Object.keys(nuevos), ["s2"]);
  assert.equal(nuevos.s2, "ansi4");
});

test("actividadMs usa la más nueva", () => {
  assert.equal(actividadMs({ since: NOW - H, ficha: ficha({ actualizada: iso(NOW) }) }), NOW);
  assert.equal(actividadMs({ since: null, ficha: null }), null);
});

test("snapshot tiene todas las claves", () => {
  const s = snapshot({ sesiones: [], ts: 1 });
  for (const k of ["sesiones", "proyectos", "necesitan", "prs", "pedidos", "planes", "contexto", "ts"]) assert.ok(k in s, k);
  assert.deepEqual(s.prs, {});
});

test("titulo sin etiquetas hc", () => {
  const ss = sesiones({ agents: [ag("t1", "s1")], terminals: [term("t1")], spaces: [sp("s1", "A")],
    fichas: [ficha({ terminal: "t1", primer_pedido: '<hc from="t93">decí hola</hc>' })], host: "pedros-macbook-air" });
  assert.equal(ss[0].titulo, "decí hola");
});

test("columnasDe usa activas, si no pausadas", async () => {
  const { columnasDe } = await import("./model.js");
  assert.deepEqual(columnasDe({ activas: [{ address: "a" }], pausadas: [{ address: "b" }] }), ["a"]);
  assert.deepEqual(columnasDe({ activas: [], pausadas: [{ address: "b" }] }), ["b"]);
  assert.deepEqual(columnasDe({ activas: [], pausadas: [] }), []);
});

test("una máquina en maquinas muestra sus spaces y sesiones como proyectos, el resto queda afuera", () => {
  const sps = [{ id: "s1", name: "A", machine: null }, { id: "o/s2", name: "B", machine: "omarchy" }, { id: "v/s3", name: "C", machine: "vps" }];
  const ags = [{ address: "t1", space: "s1" }, { address: "omarchy/t2", space: "o/s2", title: "remota" }, { address: "vps/t3", space: "v/s3" }];
  const ss = sesiones({ agents: ags, terminals: [], spaces: sps, fichas: [], host: "h", maquinas: ["omarchy"] });
  assert.deepEqual(ss.map((s) => s.address), ["t1", "omarchy/t2"]);
  const ps = proyectos(ss, sps, Date.now(), 2, ["omarchy"]);
  assert.deepEqual(ps.map((p) => [p.id, p.maquina]), [["s1", null], ["o/s2", "omarchy"]]);
  assert.deepEqual(proyectos(ss, sps, Date.now(), 2).map((p) => p.id), ["s1"]);
});

test("servidores son las máquinas remotas que no van como proyectos, con su estado", () => {
  const ms = [{ name: null, layout: "ready" }, { name: "omarchy", layout: "ready" }, { name: "vps", layout: "unavailable" }];
  assert.deepEqual(servidores(ms, ["omarchy"]), [{ nombre: "vps", conectada: false }]);
});

test("resumenPlegado cuenta activas y en pausa", () => {
  assert.equal(resumenPlegado({ activas: [1, 2], pausadas: [1] }), "2 · 1 en pausa");
  assert.equal(resumenPlegado({ activas: [1], pausadas: [] }), "1");
  assert.equal(resumenPlegado({ activas: [], pausadas: [1] }), "1 en pausa");
  assert.equal(resumenPlegado({ activas: [], pausadas: [] }), "");
});

test("destinoMover da la posición 1-based del space sobre el que se suelta, o null", () => {
  const sps = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.equal(destinoMover(sps, "c", "a"), 1);
  assert.equal(destinoMover(sps, "a", "c"), 3);
  assert.equal(destinoMover(sps, "a", "a"), null);
  assert.equal(destinoMover(sps, "a", "x"), null);
});

const P = (id, extra = {}) => ({ id, nombre: id, carpeta: "", maquina: null, actividad: null, activas: [], pausadas: [], ...extra });
const VACIO = [null, null, null];
const ids = (ps) => ps.map((p) => p.id);

test("proyectos suma carpeta y actividad", () => {
  const ss = [{ address: "t1", space: "s1", status: "idle", since: NOW - H, ficha: null }, { address: "t2", space: "s1", status: "idle", since: NOW, ficha: null }];
  const [a, b] = proyectos(ss, [{ ...sp("s1", "A"), folder: "/x/a" }, sp("s2", "B")], NOW, 2);
  assert.deepEqual([a.carpeta, a.actividad], ["/x/a", NOW]);
  assert.deepEqual([b.carpeta, b.actividad], ["", null]);
});

test("una fecha futura o inválida no cuenta y no tapa a una válida", () => {
  const act = (...sinces) => proyectos(sinces.map((since, i) => ({ address: `t${i}`, space: "s1", status: "idle", since, ficha: null })), [sp("s1", "A")], NOW, 2)[0].actividad;
  assert.equal(act(NOW + H, NOW - H), NOW - H);
  assert.equal(act(NaN, Infinity, NOW - H), NOW - H);
  assert.equal(act(NOW + H), null);
});

test("una fecha futura constante no renueva la actividad", () => {
  const futura = NOW + 5 * H, todos = new Set(["a"]), listas = new Set([null]);
  let g = { a: NOW - H };
  for (const now of [NOW, NOW + H, NOW + 4 * H]) {
    const ps = proyectos([{ address: "t", space: "a", status: "idle", since: futura, ficha: null }], [sp("a", "A")], now, 2);
    g = actualizarActividad(g, ps, now, todos, listas);
    assert.deepEqual(g, { a: NOW - H });
  }
});

test("la actividad guardada con forma inválida se descarta sin perder lo válido", () => {
  const con = (g) => actualizarActividad(g, [], NOW, new Set(["a", "b"]), new Set([null]));
  for (const g of [null, undefined, "x", 3, [NOW]]) assert.deepEqual(con(g), {});
  for (const malo of ["x", NaN, Infinity, null, NOW + H]) assert.deepEqual(con({ a: NOW - H, b: malo }), { a: NOW - H });
});

test("la actividad guardada nunca retrocede", () => {
  const todos = new Set(["a"]), listas = new Set([null]);
  const g = { a: NOW - H };
  assert.equal(actualizarActividad(g, [P("a", { actividad: NOW - 2 * H })], NOW, todos, listas), g);
  assert.equal(actualizarActividad(g, [P("a")], NOW, todos, listas), g);
  assert.deepEqual(actualizarActividad(g, [P("a", { actividad: NOW })], NOW, todos, listas), { a: NOW });
});

test("la actividad de un space cerrado se borra solo con su máquina en ready", () => {
  const g = { a: 1, "omarchy/b": 2 };
  assert.deepEqual(actualizarActividad(g, [], NOW, new Set(), new Set([null])), { "omarchy/b": 2 });
  assert.equal(actualizarActividad(g, [], NOW, new Set(), new Set()), g);
  assert.deepEqual([...maquinasListas([{ name: null, layout: "ready" }, { name: "omarchy", layout: "loading" }])], [null]);
});

test("ordenar va por actividad, con empates en el orden de Herdr y sin fecha al final", () => {
  const ps = [P("sin1"), P("vieja"), P("e1"), P("e2"), P("sin2"), P("nueva")];
  assert.deepEqual(ids(ordenar(ps, VACIO, { vieja: 1, e1: 5, e2: 5, nueva: 9 })), ["nueva", "e1", "e2", "vieja", "sin1", "sin2"]);
});

test("ordenar respeta los lugares, los ausentes y menos de tres proyectos", () => {
  const act = { a: 9, b: 8, c: 7, d: 6 };
  const ps = ["a", "b", "c", "d"].map((x) => P(x));
  assert.deepEqual(ids(ordenar(ps, [null, null, "d"], act)), ["a", "b", "d", "c"]);
  assert.deepEqual(ids(ordenar(ps, ["d", "omarchy/x", "c"], act)), ["d", "a", "c", "b"]);
  assert.deepEqual(ids(ordenar([P("a"), P("d")], [null, null, "d"], act)), ["a", "d"]);
  assert.deepEqual(ordenar(ps, ["d", null, null], act).map((p) => p.fijado), [true, false, false, false]);
});

test("grupo y conteos", () => {
  const s = (status, espera = null) => ({ status, ficha: { espera } });
  assert.equal(grupo(s("blocked", {})), "bloqueada");
  assert.equal(grupo(s("working", {})), "trabajando");
  assert.equal(grupo(s("idle", {})), "espera");
  assert.equal(grupo(s("done")), "espera");
  assert.equal(grupo({ status: "idle", ficha: null }), "quieta");
  assert.deepEqual(conteos(P("a", { activas: [s("working"), s("done"), s("idle")], pausadas: [s("idle")] })),
    { bloqueada: 0, espera: 1, trabajando: 1, quieta: 1, pausa: 1 });
});

test("haceCuanto", () => {
  const casos = [[0, "ahora"], [59_000, "ahora"], [60_000, "1 min"], [59 * 60_000, "59 min"], [H, "1 h"], [23 * H, "23 h"], [24 * H, "1 d"], [-H, "ahora"]];
  for (const [d, r] of casos) assert.equal(haceCuanto(NOW - d, NOW), r);
  assert.equal(haceCuanto(undefined, NOW), "");
});

test("fijar sigue la tabla de la spec", () => {
  const casos = [
    [["A", null, "C"], "X", 2, ["A", "X", "C"]],
    [["A", null, "C"], "X", 1, ["X", "A", "C"]],
    [[null, "B", null], "X", 2, [null, "X", "B"]],
    [["A", "B", "C"], "X", 1, ["X", "A", "B"]],
    [["A", "B", "C"], "X", 3, ["A", "B", "X"]],
    [["A", "B", "C"], "A", 3, ["B", "C", "A"]],
    [[null, "B", "C"], "X", 3, ["B", "C", "X"]],
  ];
  const presentes = new Set(["A", "B", "C", "X"]);
  for (const [antes, id, fila, despues] of casos) assert.deepEqual(fijar(antes, id, fila, presentes), despues);
  assert.deepEqual(soltarPin(["A", "B", "C"], "A"), [null, "B", "C"]);
});

test("un ausente conserva su lugar hasta que otro lo ocupa", () => {
  const presentes = new Set(["A", "X"]);
  assert.deepEqual(fijar(["A", "omarchy/b", null], "X", 3, presentes), ["A", "omarchy/b", "X"]);
  assert.deepEqual(fijar(["A", "omarchy/b", null], "X", 2, presentes), ["A", "X", null]);
  assert.deepEqual(fijar(["A", "omarchy/b", null], "X", 1, presentes), ["X", "A", null]);
});

test("limpiarFijados borra solo con la máquina en ready", () => {
  const l = ["a", "omarchy/b", null];
  assert.equal(limpiarFijados(l, new Set(["a"]), new Set([null])), l);
  assert.deepEqual(limpiarFijados(l, new Set(["a"]), new Set([null, "omarchy"])), ["a", null, null]);
  assert.equal(limpiarFijados(l, new Set(), new Set()), l);
});

test("leerFijados tolera valores inválidos", () => {
  for (const v of [undefined, null, "x", {}, [1, {}]]) assert.deepEqual(leerFijados(v), VACIO);
  assert.deepEqual(leerFijados(["a"]), ["a", null, null]);
  assert.deepEqual(leerFijados(["a", "a", "b", "c"]), ["a", null, "b"]);
});

test("destinoArrastre", () => {
  const actividad = { a: 9, b: 8, c: 7, d: 6, e: 5 };
  const proys = ["a", "b", "c", "d", "e"].map((x) => P(x));
  const con = (lugares, drag, over) => destinoArrastre({ visibles: ids(ordenar(proys, lugares, actividad)), proys, lugares, actividad, drag, over });
  assert.deepEqual(con(VACIO, "e", "b"), { tipo: "fijar", fila: 2, linea: "antes" });
  assert.deepEqual(con(["a", "b", "c"], "a", "c"), { tipo: "fijar", fila: 3, linea: "despues" });
  assert.deepEqual(con(VACIO, "a", "a"), { tipo: "fijar", fila: 1, linea: "antes" });
  assert.equal(con(["a", null, null], "a", "a"), null);
  assert.equal(con(VACIO, "e", "d"), null);
  assert.deepEqual(con(["a", null, null], "a", "d"), { tipo: "soltar" });
  assert.equal(con(VACIO, "cerrado", "a"), null);
  assert.equal(con(VACIO, "a", null), null);
});

test("destinoArrastre usa la fila que se ve aunque la actividad haya cambiado", () => {
  const visibles = ["a", "b", "c", "d"], actividad = { a: 1, b: 2, c: 3, d: 9 };
  const proys = visibles.map((x) => P(x));
  assert.equal(destinoArrastre({ visibles, proys, lugares: VACIO, actividad, drag: "d", over: "b" }).fila, 2);
  assert.equal(destinoArrastre({ visibles, proys: proys.filter((p) => p.id !== "b"), lugares: VACIO, actividad, drag: "d", over: "b" }).fila, 2);
});

const S = (address, o = {}) => ({ address, status: "idle", ficha: null, ...o });
const base = { necesitan: [], proyectos: [], servidores: [], avisos: [], verMas: false, desplegados: new Set(), pausasAbiertas: new Set(), buscando: false };
const claves = (o) => filasDe({ ...base, ...o }).map((f) => f.k);

test("filasDe arranca plegado y muestra tres de te necesitan", () => {
  const necesitan = ["1", "2", "3", "4"].map((x) => S(x, { status: "blocked" }));
  const proyectos = [P("a", { activas: [S("1")], pausadas: [S("9")] }), P("b")];
  assert.deepEqual(claves({ necesitan, proyectos }), ["t-necesitan", "n-1", "n-2", "n-3", "vermas", "t-proyectos", "p-a", "p-b"]);
  assert.ok(claves({ necesitan, proyectos, verMas: true }).includes("n-4"));
  assert.ok(!claves({ necesitan: necesitan.slice(0, 3) }).includes("vermas"));
});

test("filasDe despliega sesiones y pausadas con claves únicas", () => {
  const p = P("a", { activas: [S("1")], pausadas: [S("9")] });
  const o = { necesitan: [S("1")], proyectos: [p], desplegados: new Set(["a"]), pausasAbiertas: new Set(["a"]) };
  const ks = claves(o);
  assert.deepEqual(ks.slice(-4), ["p-a", "s-1", "pz-a", "s-9"]);
  assert.equal(new Set(ks).size, ks.length);
  assert.ok(filasDe({ ...base, ...o }).slice(-4).every((f) => f.proyecto === "a"));
});

test("filasDe marca la segunda línea solo en te necesitan", () => {
  const s = S("1", { status: "blocked" });
  const f = filasDe({ ...base, necesitan: [s, S("2", { ficha: { espera: { motivo: "merge" } } }), S("3", { ficha: { espera: {} } })] });
  assert.deepEqual(f.filter((x) => x.tipo === "sesion").map((x) => x.extra), [true, true, false]);
});

test("buscando deja solo proyectos plegados o el aviso de vacío", () => {
  const o = { buscando: true, necesitan: [S("1")], servidores: [{ nombre: "vps" }], avisos: ["x"], desplegados: new Set(["a"]) };
  assert.deepEqual(claves({ ...o, proyectos: [P("a", { activas: [S("1")] })] }), ["p-a"]);
  assert.deepEqual(claves({ ...o, proyectos: [] }), ["vacio"]);
});

test("congelado y aplicarLista", () => {
  assert.equal(congelado({ encima: true, ultimoMov: NOW - 29_999, now: NOW }), true);
  assert.equal(congelado({ encima: true, ultimoMov: NOW - 30_000, now: NOW }), false);
  assert.equal(congelado({ encima: false, ultimoMov: NOW, now: NOW }), false);
  const lista = (o) => armarLista({ ...base, texto: "", ordenBusqueda: null, elegido: null, ...o });
  const antes = lista({ proyectos: [P("a"), P("b")] });
  const alta = lista({ necesitan: [S("1")], proyectos: [P("a"), P("b")] });
  const baja = lista({ proyectos: [P("b")] });
  for (const nuevas of [alta, baja]) {
    assert.deepEqual(aplicarLista({ antes, nuevas, congelada: true }), { filas: antes.filas, navegacion: antes.navegacion, pendiente: true });
    assert.deepEqual(aplicarLista({ antes, nuevas, congelada: false }), { filas: nuevas.filas, navegacion: nuevas.navegacion, pendiente: false });
  }
  assert.equal(aplicarLista({ antes, nuevas: structuredClone(antes), congelada: true }).pendiente, false);
});

test("una sesión que pasa a pausa en un proyecto plegado no cambia la navegación congelada", () => {
  const lista = (activas, pausadas) => armarLista({ ...base, proyectos: [P("a", { activas, pausadas })], texto: "", ordenBusqueda: null, elegido: null });
  const antes = lista([S("1"), S("2")], []), nuevas = lista([S("2")], [S("1")]);
  assert.deepEqual(antes.filas, nuevas.filas);
  assert.deepEqual(aplicarLista({ antes, nuevas, congelada: true }), { filas: antes.filas, navegacion: ["1", "2"], pendiente: true });
});

test("filtrar mira nombre, carpeta y máquina sin acentos ni mayúsculas", () => {
  const ps = [P("1", { nombre: "Cobranzas útiles" }), P("2", { carpeta: "/x/GOschool" }), P("3", { maquina: "omarchy" })];
  assert.deepEqual(ids(filtrar(ps, " UTILES ")), ["1"]);
  assert.deepEqual(ids(filtrar(ps, "goschool")), ["2"]);
  assert.deepEqual(ids(filtrar(ps, "Omár")), ["3"]);
  assert.deepEqual(filtrar(ps, "nada"), []);
});

test("elegir sigue al id y frena en los extremos", () => {
  assert.equal(elegir(["a", "b"], null, 0), "a");
  assert.equal(elegir(["a", "b"], "b", 0), "b");
  assert.equal(elegir(["a", "b"], "b", 1), "b");
  assert.equal(elegir(["a", "b"], "a", -1), "a");
  assert.equal(elegir(["a", "b"], "a", 1), "b");
  assert.equal(elegir(["a", "b"], "cerrado", 0), "a");
  assert.equal(elegir([], "a", 0), null);
});

test("buscar no cambia la navegación, y el elegido se revalida con datos nuevos", () => {
  const ps = [P("a", { nombre: "gobot", activas: [S("1")], pausadas: [S("9")] }), P("b", { nombre: "go-home", activas: [S("2")] })];
  const con = (proyectos, texto, elegido = null) => armarLista({ ...base, necesitan: [S("2")], proyectos, texto, ordenBusqueda: texto ? ["a", "b"] : null, elegido });
  for (const texto of ["", "gobot", "nada"]) assert.deepEqual(con(ps, texto).navegacion, ["2", "1", "9"]);
  assert.equal(con(ps, "").elegido, null);
  assert.equal(con(ps, "go", "b").elegido, "b");
  assert.equal(con([ps[0]], "go", "b").elegido, "a");
  assert.equal(con([ps[0], { ...ps[1], nombre: "otro" }], "go", "b").elegido, "a");
  assert.equal(con(ps, "nada", "b").elegido, null);
  assert.deepEqual(con([ps[1], ps[0]], "go").filas.map((f) => f.id), ["a", "b"]);
});

test("refrescarDatos conserva lo cerrado y se limpia con las filas", () => {
  const filas = filasDe({ ...base, necesitan: [S("1", { status: "blocked" })], proyectos: [P("a")] });
  const m1 = refrescarDatos({ antes: new Map(), filas, sesiones: [S("1", { status: "blocked" })], proyectos: [P("a")], servidores: [] });
  assert.equal(m1.get("n-1").cerrada, false);
  const sigue = refrescarDatos({ antes: m1, filas, sesiones: [S("1")], proyectos: [P("a")], servidores: [] });
  assert.deepEqual([sigue.get("n-1").dato.status, sigue.get("n-1").cerrada], ["idle", false]);
  const m2 = refrescarDatos({ antes: m1, filas, sesiones: [], proyectos: [], servidores: [] });
  assert.deepEqual([m2.get("n-1").dato.status, m2.get("n-1").cerrada, m2.get("p-a").cerrada], ["blocked", true, true]);
  assert.equal(refrescarDatos({ antes: m2, filas: [], sesiones: [], proyectos: [], servidores: [] }).size, 0);
});

test("orden publica todo con los proyectos en el orden de la lista", () => {
  const ps = ordenar([P("a", { activas: [S("1")], pausadas: [S("9")] }), P("b", { activas: [S("2")] })], VACIO, { a: 1, b: 2 });
  assert.deepEqual(orden([S("9")], ps), ["9", "2", "1"]);
});
