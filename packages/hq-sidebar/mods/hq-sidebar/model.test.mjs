import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFicha, normHost, isoMs, sesiones, actividadMs, teNecesitan, enPausa, proyectos, orden, coloresFaltantes, snapshot, servidores, resumenPlegado, destinoMover,
  maquinasListas, actualizarActividad, ordenar, grupo, conteos, haceCuanto } from "./model.js";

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
