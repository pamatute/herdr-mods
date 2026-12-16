import { test } from "node:test";
import assert from "node:assert/strict";
import { armarProyecto, reconciliar, origenDeVuelta, hash, escribirProyecto, pestanaActiva, vivasElegidas } from "./layout.js";

const base = { id: "root", type: "row", background: "x", children: [
  { id: "sidebar", type: "column", children: [] },
  { id: "work", type: "column", children: [{ id: "main", type: "block", content: { tab: "active" } }, { id: "panel", type: "block" }] },
] };
const buscar = (n, id) => n.id === id ? n : (n.children ?? []).map((c) => buscar(c, id)).find(Boolean);

test("armarProyecto reemplaza main y respeta max_columnas", () => {
  const out = armarProyecto(base, ["t1", "t2", "t3", "t4", "t5"], { flota: "/f", max_columnas: 4 });
  const main = buscar(out, "main");
  const grandes = main.children.find((c) => c.id === "hq-columnas").children;
  assert.equal(grandes.length, 4);
  assert.deepEqual(grandes[0].children[1].content, { terminal: "t1" });
  assert.equal(grandes[0].children[0].content.props.header, "t1");
  const minis = main.children.find((c) => c.id === "hq-minis").children;
  assert.deepEqual(minis.map((m) => m.content.props.mini), ["t5"]);
  assert.equal(out.background, "x");
  assert.deepEqual(buscar(out, "panel"), { id: "panel", type: "block" });
  assert.deepEqual(buscar(base, "main").content, { tab: "active" });
});

test("reconciliar", () => {
  assert.deepEqual(reconciliar(["a", "b"], ["b", "c"]), ["b", "c"]);
  assert.equal(reconciliar(["a"], ["a"]), null);
  assert.deepEqual(reconciliar(["a"], []), []);
});

test("origenDeVuelta", () => {
  assert.equal(origenDeVuelta(null, ["main", "main-edited"]), "main-edited");
  assert.equal(origenDeVuelta("hq-proyecto", ["main"]), "main");
  assert.equal(origenDeVuelta("mio", ["main", "mio"]), "mio");
  assert.equal(origenDeVuelta("borrado", ["main"]), "main");
});

test("hash es estable", () => {
  assert.equal(hash("abc"), hash("abc"));
  assert.notEqual(hash("abc"), hash("abd"));
});

test("escribirProyecto respeta la propiedad del archivo", async () => {
  const io = (contenido, guardado, rechaza = false) => {
    const e = { escrito: null, hash: guardado, toast: null };
    return [e, {
      leer: async () => contenido,
      escribir: async (json, expected) => { if (rechaza) throw new Error("changed"); assert.equal(expected, contenido); e.escrito = json; },
      hashGuardado: () => e.hash,
      guardarHash: (h) => { e.hash = h; },
      toast: (m) => { e.toast = m; },
    }];
  };
  let [e, f] = io(null, null);
  assert.equal(await escribirProyecto(f, "{1}"), true);
  assert.equal(e.hash, hash("{1}"));
  [e, f] = io("{ajeno}", hash("{mio}"));
  assert.equal(await escribirProyecto(f, "{2}"), false);
  assert.equal(e.escrito, null);
  assert.ok(e.toast);
  [e, f] = io("{mio}", hash("{mio}"), true);
  assert.equal(await escribirProyecto(f, "{3}"), false);
  assert.equal(e.hash, hash("{mio}"));
});

test("columnasVivas según cómo se abrió la vista", async () => {
  const { columnasVivas } = await import("./layout.js");
  const p = { activas: [{ address: "a" }], pausadas: [{ address: "b" }, { address: "c" }] };
  assert.deepEqual(columnasVivas(p, "activas"), ["a"]);
  assert.deepEqual(columnasVivas(p, "todas"), ["a", "b", "c"]);
  assert.deepEqual(columnasVivas({ activas: [], pausadas: [] }, "todas"), []);
});

test("no reintenta una escritura rechazada con las mismas columnas", async () => {
  const { debeReintentar } = await import("./layout.js");
  assert.equal(debeReintentar(null, ["a", "b"]), true);
  assert.equal(debeReintentar("a,b", ["a", "b"]), false);
  assert.equal(debeReintentar("a,b", ["a"]), true);
});

test("el toast de propiedad dice cómo salir", async () => {
  let msg = "";
  const ok = await escribirProyecto({ leer: async () => "{x}", escribir: async () => {}, hashGuardado: () => null,
    guardarHash: () => {}, toast: (m) => { msg = m; } }, "{y}");
  assert.equal(ok, false);
  assert.match(msg, /borr/i);
});

test("pestanaActiva da space y tab activos, o null sin space activo", () => {
  const sp = [
    { id: "a", active: false, tabs: [{ id: "a1", active: true }] },
    { id: "b", active: true, tabs: [{ id: "b1", active: false }, { id: "b2", active: true }] },
  ];
  assert.equal(pestanaActiva(sp), "b/b2");
  assert.equal(pestanaActiva([{ id: "a", active: false, tabs: [] }]), null);
  assert.equal(pestanaActiva([{ id: "a", active: true, tabs: [] }]), "a/");
});

test("vivasElegidas conserva el orden elegido y saca las sesiones cerradas, de cualquier proyecto", () => {
  const proys = [
    { activas: [{ address: "t1" }], pausadas: [{ address: "t2" }] },
    { activas: [{ address: "t9" }], pausadas: [] },
  ];
  assert.deepEqual(vivasElegidas(["t9", "t1", "t5", "t2"], proys), ["t9", "t1", "t2"]);
});
