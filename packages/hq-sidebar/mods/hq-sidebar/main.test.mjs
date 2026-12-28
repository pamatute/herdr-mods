import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Dobles mínimos de los módulos de la app: alcanzan para correr init, render y los handlers.
const st = globalThis.__hq = { props: {}, shared: {}, spaces: [], agents: [], scroll: [] };
const herdr = `const S = globalThis.__hq;
export const exec = async () => ({ code: 0, stdout: "" }), run = async () => {}, theme = () => new Proxy({}, { get: (_, k) => String(k) }),
  watchFolder = () => new Promise(() => {}), checking = () => false, props = () => S.props, home = () => "/h", agents = () => S.agents,
  terminals = () => [], spaces = () => S.spaces, shared = (k) => S.shared[k], setShared = (k, v) => { S.shared[k] = v; },
  setAgentOrder = () => {}, openOverlay = () => {}, readTextFile = async () => "{}", writeTextFile = async () => {}, appHome = () => "/a",
  layouts = () => [], nextCommand = () => new Promise(() => {}), notify = () => {}, machines = () => [{ name: null, layout: "ready" }],
  settings = () => ({ zoom: 1 });`;
const kit = `export class View {}
const mk = () => {
  const n = { kids: [], h: {} };
  const p = new Proxy(n, { get: (_, k) => k === "n" ? n
    : k === "when" ? (c, f) => (c ? f(p) : p)
    : k === "child" ? (x) => { n.kids.push(x); return p; }
    : k === "children" ? (x) => { n.kids.push(...x); return p; }
    : (...a) => { if (String(k).startsWith("on_")) n.h[k] = a.at(-1); if (k === "id") n.id = a[0]; return p; } });
  return p;
};
export const div = mk, svg = mk, v_flex = mk, h_flex = mk, Input = { new: mk };
export const ScrollHandle = { new: () => ({ scroll_to_item: (i) => globalThis.__hq.scroll.push(i), release() {} }) };
export const InputState = { new: () => {
  let v = ""; const h = {};
  return { on: (e, f) => { h[e] = f; }, value: () => v, set_value: (x) => { v = x; }, focus() {}, blur() {}, escribir: (x, cx) => { v = x; h.change({}, cx); } };
} };`;
const url = (s) => `data:text/javascript,${encodeURIComponent(s)}`;
registerHooks({ resolve: (s, c, n) => (s === "herdr" ? { url: url(herdr), shortCircuit: true }
  : s === "gpui-kit" || s === "gpui-base" ? { url: url(kit), shortCircuit: true } : n(s, c)) });
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { default: Hq } = await import("./main.js");

let tareas = 0;
const cx = { notify() {}, spawn() { tareas++; }, stop_propagation() {}, timer: { every() {} } };
const space = (id) => ({ id, name: id, folder: "", machine: null, tabs: [] });
const nueva = (props = {}) => { st.props = props; const v = new Hq(); v.init(props, cx); return v; };
const lista = () => {
  Object.assign(st, { shared: {}, scroll: [], spaces: ["a", "b", "c", "d", "e"].map(space), agents: [{ address: "t1", space: "a", status: "blocked", since: 1 }] });
  const v = nueva();
  v.collect(cx);
  return v;
};
const buscar = (el, f) => {
  const n = el?.n;
  if (!n) return null;
  if (f(n)) return n;
  for (const k of n.kids) { const r = buscar(k, f); if (r) return r; }
  return null;
};
const porId = (v, id) => buscar(v.render(cx), (n) => n.id === id);
const raton = (y) => ({ position: { x: 10, y }, local_position: { x: 10, y }, bounds: { width: 300, height: 800 }, pressed_button: "left" });
const claves = (v) => v.filas.map((f) => f.k);

function arrastrar(v, id, hasta) {
  porId(v, `p-${id}`).h.on_mouse_down(raton(300), cx);
  porId(v, "hq-scroll").h.on_window_mouse_move(raton(200), cx);
  for (const k of hasta) {
    const hijo = porId(v, "hq-scroll").kids[v.filas.findIndex((f) => f.k === k)];
    hijo.n.h.on_mouse_move?.({}, cx);
  }
  porId(v, "hq-scroll").h.on_window_mouse_up(raton(200), cx);
}

test("las copias header, mini e historial se dibujan", () => {
  lista();
  for (const p of [{ header: "t1" }, { mini: "t1" }, { historial: true }]) assert.doesNotThrow(() => nueva(p).render(cx), JSON.stringify(p));
});

test("arrastrar a la fila 2 fija, y el click siguiente en una sesión anda", () => {
  const v = lista();
  arrastrar(v, "e", ["p-b"]);
  assert.deepEqual(st.shared["hq.fijados"], [null, "e", null]);
  const antes = tareas, fila = porId(v, "n-t1");
  fila.h.on_mouse_down?.(raton(50), cx);
  fila.h.on_click({ modifiers: {} }, cx);
  assert.equal(tareas, antes + 1);
});

test("soltar sobre te necesitan no fija", () => {
  const v = lista();
  arrastrar(v, "e", ["p-b", "t-necesitan"]);
  assert.equal(st.shared["hq.fijados"], undefined);
});

test("una copia que nace con el puntero encima no queda vacía", () => {
  lista();
  const v = nueva();
  porId(v, "hq-scroll").h.on_hover(true, cx);
  v.collect(cx);
  assert.ok(claves(v).includes("p-a"));
});

test("buscar encuentra un proyecto que todavía no se veía, y muestra el primero", () => {
  const v = lista();
  porId(v, "hq-scroll").h.on_hover(true, cx);
  v.leido = true;
  st.spaces.push(space("nuevo"));
  v.collect(cx);
  assert.ok(!claves(v).includes("p-nuevo"));
  v.input.escribir("nuevo", cx);
  assert.deepEqual(claves(v), ["p-nuevo"]);
  assert.equal(v.elegido, "nuevo");
  assert.equal(st.scroll.at(-1), 0);
});
