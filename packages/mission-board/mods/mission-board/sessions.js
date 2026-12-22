// Sesiones por tema desde las fichas del flota, sin imports de herdr: los tests la usan directo.

// ponytail: copia de hq-sidebar/model.js, cada mod lleva la suya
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

// ponytail: copia de hq-sidebar/model.js, cada mod lleva la suya
export const normHost = (h) => String(h ?? "").toLowerCase().split(".")[0];

const isoMs = (s) => {
  if (!s) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
};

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

// ponytail: copia de hq-sidebar/model.js, cada mod lleva la suya
export function sesiones({ agents, terminals, spaces, fichas, host }) {
  const locales = new Set(spaces.filter((s) => s.machine == null).map((s) => s.id));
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
      cwd: t?.cwd ?? null, repo: ficha?.repo ?? null,
    });
  }
  return out;
}

export const repoSlug = (url) => String(url ?? "").trim().match(/[:/]([^/:]+\/[^/:]+?)(?:\.git)?\/?$/)?.[1] ?? null;

export function parseTemas(text) {
  try {
    const t = JSON.parse(text);
    return Array.isArray(t) ? t.filter((x) => x && typeof x === "object") : null;
  } catch {
    return null;
  }
}

export function columnas(ss, temas) {
  const activos = (temas ?? []).filter((t) => t.estado === "activo");
  const conocido = new Set(activos.map((t) => t.slug));
  const necesita = (s) => s.status === "blocked" || !!s.ficha?.espera;
  const espera = (s) => (s.status === "blocked" ? -Infinity : isoMs(s.ficha.espera.desde) ?? 0);
  const urgentes = ss.filter(necesita).sort((a, b) => espera(a) - espera(b));
  const resto = ss.filter((s) => !necesita(s));
  const cols = urgentes.length ? [{ slug: "necesitan", nombre: "Te necesitan", sesiones: urgentes }] : [];
  for (const t of activos) {
    const sesiones = resto.filter((s) => s.ficha?.tema === t.slug);
    if (sesiones.length) cols.push({ slug: t.slug, nombre: t.nombre, sesiones });
  }
  const sinTema = resto.filter((s) => !conocido.has(s.ficha?.tema));
  if (sinTema.length) cols.push({ slug: null, nombre: "Sin tema", sesiones: sinTema });
  return cols;
}

export function vinculada(sesion, item) {
  if (item.repoSlug != null && sesion.ficha?.rama === "feat/" + item.slug && sesion.repo === item.repoSlug) return true;
  return !!(sesion.cwd && item.wt && (sesion.cwd === item.wt || sesion.cwd.startsWith(item.wt.replace(/\/$/, "") + "/")));
}

const ORDEN = { "parece-hecho": 0, auditar: 1, obsoleto: 2 };

export function sinSesion(items, ss) {
  return items.filter((i) => i.mark && !ss.some((s) => vinculada(s, i))).sort((a, b) => ORDEN[a.mark] - ORDEN[b.mark]);
}

export function keepGood(prev, r) {
  const temas = r.temas.ok ? parseTemas(r.temas.text) : null;
  const fichas = r.fichas.ok ? r.fichas.data : (prev?.fichas ?? []);
  return {
    fichas, temas: temas ?? prev?.temas ?? null,
    aviso: !r.fichas.ok ? "fichas" : temas ? null : "temas",
  };
}
