const RESERVA_VENCE = 120e3, ARRANQUE = 60e3;

export function parseRegistry(text) {
  if (text === null || text === undefined) return { entries: [] };
  try {
    const o = JSON.parse(text);
    return Array.isArray(o?.entries) ? { entries: o.entries.filter((e) => e && typeof e === "object") } : null;
  } catch { return null; }
}

export function reserve(reg, { tipo, checkout, planes }, now, id) {
  const conflict = reg.entries.find((e) => e.tipo === tipo && e.checkout === checkout) ?? null;
  if (conflict) return { reg, conflict };
  const entry = { id, tipo, checkout, planes, items: [], persona: null, tab: null, terminal: null, desde: now };
  return { reg: { ...reg, entries: [...reg.entries, entry] }, conflict: null };
}

export function complete(reg, entry) {
  const has = reg.entries.some((e) => e.id === entry.id);
  return { ...reg, entries: has ? reg.entries.map((e) => (e.id === entry.id ? entry : e)) : [...reg.entries, entry] };
}

export function drop(reg, id) {
  const entries = reg.entries.filter((e) => e.id !== id);
  return entries.length === reg.entries.length ? reg : { ...reg, entries };
}

export function reconcile(reg, terms, ready, now) {
  if (!ready) return reg;
  const agents = new Set(terms.filter((t) => t.program?.agent).map((t) => t.address));
  const entries = reg.entries.filter((e) => (!e.tab ? now - e.desde < RESERVA_VENCE : now - e.desde < ARRANQUE || agents.has(e.terminal)));
  return entries.length === reg.entries.length ? reg : { ...reg, entries };
}

export async function writeOp(read, write, op, tries = 3) {
  let err;
  for (let i = 0; i < tries; i++) {
    const text = await read();
    const reg = parseRegistry(text);
    if (!reg) throw Object.assign(new Error("registro de acciones corrupto"), { corrupt: true });
    const out = op(reg);
    const { reg: next, conflict = null } = out && "reg" in out ? out : { reg: out };
    if (conflict || next === reg) return { reg: next, conflict };
    try { await write(JSON.stringify(next), text); return { reg: next, conflict }; } catch (e) { err = e; }
  }
  throw err;
}

export async function recoverCorrupt(read, write, backup = async () => {}) {
  for (let i = 0; i < 3; i++) {
    const text = await read();
    if (parseRegistry(text) !== null) return;
    await backup(text).catch(() => {});
    try { await write('{"entries":[]}', text); return; } catch {}
  }
}

export async function pendingRetry(pending, op) {
  const left = [];
  for (const e of pending) {
    try { await op(e); } catch { left.push(e); }
  }
  return left;
}

export async function launchAction({ read, write, launch }, req, now, id, clock = Date.now) {
  const { conflict } = await writeOp(read, write, (r) => reserve(r, req, now, id));
  if (conflict) return { conflict };
  let ids;
  try { ids = await launch(); } catch (error) {
    await writeOp(read, write, (r) => drop(r, id)).catch(() => {});
    return { error };
  }
  const entry = { id, tipo: req.tipo, checkout: req.checkout, planes: req.planes, items: [], persona: null,
    tab: ids.tab, terminal: ids.terminal, desde: clock() };
  try { await writeOp(read, write, (r) => complete(r, entry)); return { entry }; } catch { return { entry, pending: true }; }
}

export function pickSpace(spaces, main, spaceRepo = {}) {
  const local = spaces.filter((s) => s.machine === null);
  return local.find((s) => s.folder === main) ?? local.find((s) => spaceRepo[s.id] === main) ?? null;
}

export const fillPrompt = (tpl, { repo, planes }) => tpl.replace(/\{repo\}|\{planes\}/g, (m) => (m === "{repo}" ? repo : planes.join(", ")));
