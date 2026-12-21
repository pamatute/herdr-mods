// Armado y reconciliación del layout de la vista de proyecto. Puro: la E/S llega por parámetro.

export const NOMBRE = "hq-proyecto";

function reemplazar(n, id, nuevo) {
  if (n.id === id) return nuevo;
  if (!n.children) return n;
  return { ...n, children: n.children.map((c) => reemplazar(c, id, nuevo)) };
}

export function armarProyecto(base, columnas, props = {}) {
  const max = Number(props.max_columnas ?? 4);
  const p = { ...props };
  delete p.max_columnas;
  const grandes = columnas.slice(0, max).map((addr) => ({
    id: `hq-col-${addr}`, type: "column", children: [
      { id: `hq-hdr-${addr}`, type: "block", size: { px: 74 }, content: { mod: "hq-sidebar", props: { ...p, header: addr } } },
      { id: `hq-term-${addr}`, type: "block", content: { terminal: addr } },
    ] }));
  const minis = columnas.slice(max).map((addr) => ({
    id: `hq-mini-${addr}`, type: "block", content: { mod: "hq-sidebar", props: { ...p, mini: addr } } }));
  const hijos = [];
  if (minis.length) hijos.push({ id: "hq-minis", type: "row", size: { px: 34 }, children: minis });
  hijos.push({ id: "hq-columnas", type: "row", children: grandes });
  return reemplazar(base, "main", { id: "main", type: "column", children: hijos });
}

export function reconciliar(actuales, vivas) {
  const set = new Set(vivas);
  const quedan = actuales.filter((a) => set.has(a));
  const nuevas = vivas.filter((v) => !actuales.includes(v));
  const out = [...quedan, ...nuevas];
  if (out.length === actuales.length && out.every((a, i) => a === actuales[i])) return null;
  return out;
}

export function origenDeVuelta(guardado, disponibles) {
  if (guardado && guardado !== NOMBRE && disponibles.includes(guardado)) return guardado;
  if (disponibles.includes("main-edited")) return "main-edited";
  return "main";
}

const canonico = (v) => {
  if (Array.isArray(v)) return v.filter((x) => !x?.content?.terminal).map(canonico);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonico(v[k])]));
};

// Hash del layout sin sus bloques de terminal ni el formato: al cerrarse una terminal, Herdr saca
// su bloque y reescribe el archivo, y eso no es una edición de la persona.
export function huella(text) {
  try { text = JSON.stringify(canonico(JSON.parse(text))); } catch { /* no es JSON: se compara crudo */ }
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

export async function escribirProyecto({ leer, escribir, hashGuardado, guardarHash, toast }, json) {
  const actual = await leer();
  if (actual !== null && huella(actual) !== hashGuardado()) {
    toast(`${NOMBRE}.json lo cambió otra cosa y no lo piso. Para destrabar la vista, borrá ~/.config/herdr-app/layouts/${NOMBRE}.json`);
    return false;
  }
  try {
    await escribir(json, actual);
  } catch (e) {
    toast(`No pude escribir ${NOMBRE}.json: ${e?.message ?? e}`);
    return false;
  }
  guardarHash(huella(json));
  return true;
}

export const columnasVivas = (p, modo) => (modo === "todas" ? [...p.activas, ...p.pausadas] : p.activas).map((s) => s.address);

export const debeReintentar = (rechazado, columnas) => rechazado !== columnas.join(",");

// "space/tab" activos, para salir de la vista de proyecto cuando se elige otra tab o space.
export const pestanaActiva = (sp) => {
  const s = sp.find((x) => x.active);
  return s ? `${s.id}/${s.tabs?.find((t) => t.active)?.id ?? ""}` : null;
};

// Vista armada con cmd+click: quedan las elegidas que siguen vivas, en cualquier proyecto.
export const vivasElegidas = (cols, proys) => {
  const vivas = new Set(proys.flatMap((p) => [...p.activas, ...p.pausadas].map((s) => s.address)));
  return cols.filter((a) => vivas.has(a));
};
