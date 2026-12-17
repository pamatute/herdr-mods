import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFicha, normHost, isoMs, sesiones, actividadMs, teNecesitan, enPausa, proyectos, orden, coloresFaltantes, snapshot, servidores, resumenPlegado, destinoMover } from "./model.js";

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
