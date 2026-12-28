// Lógica pura del HQ: sin imports de herdr, así los tests la usan directo.

const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

export function parseFicha(text) {
  try {
    const f = JSON.parse(text);
    if (!f || typeof f !== "object" || Array.isArray(f)) return null;
    if (f.v == null || typeof f.session !== "string" || typeof f.estado !== "string") return null;
    return f;
  } catch {
    return null;
  }
}

export const normHost = (h) => String(h ?? "").toLowerCase().split(".")[0];

export function isoMs(s) {
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

function fichaDe(address, fichas, host) {
  let mejor = null;
  for (const f of fichas) {
    if (f.terminal !== address || normHost(f.host) !== host) continue;
    if (!mejor) { mejor = f; continue; }
    const a = isoMs(f.creada) ?? 0, b = isoMs(mejor.creada) ?? 0;
    if (a > b || (a === b && f.session > mejor.session)) mejor = f;
  }
  return mejor;
}

const sinEtiquetas = (x) => String(x).replace(/<[^>]*>/g, "").trim();

export const columnasDe = (p) => (p.activas.length ? p.activas : p.pausadas).map((s) => s.address);

// Spaces de esta computadora y de las máquinas que van como proyectos.
const visible = (sp, maquinas) => sp.machine == null || maquinas.includes(sp.machine);

export function sesiones({ agents, terminals, spaces, fichas, host, maquinas = [] }) {
  const locales = new Set(spaces.filter((s) => visible(s, maquinas)).map((s) => s.id));
  const terms = new Map(terminals.map((t) => [t.address, t]));
  const h = normHost(host);
  const out = [];
  for (const a of agents) {
    const t = terms.get(a.address);
    if (!a.space || !locales.has(a.space) || t?.parent) continue;
    const ficha = fichaDe(a.address, fichas, h);
    out.push({
      address: a.address, space: a.space, tab: a.tab, status: a.status, since: a.since ?? null,
      titulo: sinEtiquetas(ficha?.que_hace || ficha?.primer_pedido || t?.title || a.title || a.address),
      sinDescribir: !ficha?.que_hace, ficha,
    });
  }
  return out;
}

export function actividadMs(s) {
  const xs = [isoMs(s.ficha?.actualizada), s.since].filter((x) => typeof x === "number");
  return xs.length ? Math.max(...xs) : null;
}

// Una fecha futura no vale: con el reloj de otra máquina adelantado, su proyecto quedaría siempre primero.
const fechaValida = (ms, now) => Number.isFinite(ms) && ms <= now;

const masNueva = (fechas, now) => {
  const xs = fechas.filter((x) => fechaValida(x, now));
  return xs.length ? Math.max(...xs) : null;
};

export function teNecesitan(ss) {
  const bloq = ss.filter((s) => s.status === "blocked");
  const esperan = ss.filter((s) => s.status !== "blocked" && s.ficha?.espera)
    .sort((a, b) => (isoMs(a.ficha.espera.desde) ?? 0) - (isoMs(b.ficha.espera.desde) ?? 0));
  return [...bloq, ...esperan];
}

export function enPausa(s, now, horas) {
  if (s.status !== "idle" || s.ficha?.espera) return false;
  const act = actividadMs(s);
  return act !== null && now - act > horas * 3600_000;
}

export function proyectos(ss, spaces, now, horas, maquinas = []) {
  return spaces.filter((s) => visible(s, maquinas)).map((sp) => {
    const mias = ss.filter((s) => s.space === sp.id);
    return {
      id: sp.id, nombre: sp.name, color: sp.color ?? null, maquina: sp.machine ?? null,
      carpeta: sp.folder ?? "",
      actividad: masNueva(mias.flatMap((s) => [isoMs(s.ficha?.actualizada), s.since]), now),
      activas: mias.filter((s) => !enPausa(s, now, horas)),
      pausadas: mias.filter((s) => enPausa(s, now, horas)),
    };
  });
}

export const maquinasListas = (ms) => new Set(ms.filter((m) => m.layout === "ready").map((m) => m.name));

// Los ids de otra máquina llevan "<máquina>/" adelante.
const maquinaDe = (id) => (id.includes("/") ? id.slice(0, id.indexOf("/")) : null);
const borrado = (id, idsSpaces, listas) => !idsSpaces.has(id) && listas.has(maquinaDe(id));

export function actualizarActividad(guardada, proys, now, idsSpaces, listas) {
  const previa = guardada && typeof guardada === "object" && !Array.isArray(guardada) ? guardada : null;
  const out = Object.fromEntries(Object.entries(previa ?? {})
    .filter(([id, ms]) => fechaValida(ms, now) && !borrado(id, idsSpaces, listas)));
  let cambio = !previa || Object.keys(out).length !== Object.keys(previa).length;
  for (const p of proys) {
    if (p.actividad === null || p.actividad <= (out[p.id] ?? -Infinity)) continue;
    out[p.id] = p.actividad;
    cambio = true;
  }
  return cambio ? out : previa;
}

export function ordenar(proys, lugares, actividad) {
  const porId = new Map(proys.map((p) => [p.id, p]));
  const resto = proys.filter((p) => !lugares.includes(p.id))
    .sort((a, b) => (actividad[b.id] ?? 0) - (actividad[a.id] ?? 0))
    .map((p) => ({ ...p, fijado: false }));
  const arriba = lugares.flatMap((id) => (porId.has(id) ? [{ ...porId.get(id), fijado: true }] : resto.splice(0, 1)));
  return [...arriba, ...resto];
}

export function grupo(s) {
  if (s.status === "blocked") return "bloqueada";
  if (s.status === "working") return "trabajando";
  return s.status === "done" || s.ficha?.espera ? "espera" : "quieta";
}

export function conteos(p) {
  const n = { bloqueada: 0, espera: 0, trabajando: 0, quieta: 0, pausa: p.pausadas.length };
  for (const s of p.activas) n[grupo(s)]++;
  return n;
}

export function haceCuanto(ms, now) {
  if (ms == null) return "";
  const min = Math.floor((now - ms) / 60_000);
  if (min < 1) return "ahora";
  if (min < 60) return `${min} min`;
  return min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} d`;
}

export function orden(necesitan, proys) {
  const vistos = new Set();
  const out = [];
  const add = (a) => { if (!vistos.has(a)) { vistos.add(a); out.push(a); } };
  necesitan.forEach((s) => add(s.address));
  proys.forEach((p) => p.activas.forEach((s) => add(s.address)));
  proys.forEach((p) => p.pausadas.forEach((s) => add(s.address)));
  return out;
}

// ponytail: copia de la regla de spaces-sidebar (assignColors), sin el borrado de ausentes.
export function coloresFaltantes(spaces, actuales) {
  const counts = new Map(PALETTE.map((c) => [c, 0]));
  for (const c of Object.values(actuales ?? {})) if (counts.has(c)) counts.set(c, counts.get(c) + 1);
  const nuevos = {};
  for (const sp of spaces) {
    if (sp.machine != null || (actuales ?? {})[sp.id] || sp.name === "~") continue;
    let color = PALETTE[0];
    for (const [c, n] of counts) if (n < counts.get(color)) color = c;
    nuevos[sp.id] = color;
    counts.set(color, counts.get(color) + 1);
  }
  return nuevos;
}

export function snapshot(o) {
  return {
    sesiones: [], proyectos: [], necesitan: [], prs: {}, pedidos: {}, planes: {}, contexto: {}, ts: Date.now(),
    ...Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)),
  };
}

// Máquinas remotas que no van como proyectos: se muestran como servidores, con su estado.
export const servidores = (ms, maquinas) => ms.filter((m) => m.name != null && !maquinas.includes(m.name))
  .map((m) => ({ nombre: m.name, conectada: m.layout === "ready" }));

export function resumenPlegado(p) {
  const a = p.activas.length, z = p.pausadas.length;
  return [a ? String(a) : "", z ? `${z} en pausa` : ""].filter(Boolean).join(" · ");
}

// Posición (1 = primera) para space.move al soltar `drag` sobre `over`.
export function destinoMover(sps, drag, over) {
  if (drag === over) return null;
  const i = sps.findIndex((s) => s.id === over);
  return i < 0 ? null : i + 1;
}
