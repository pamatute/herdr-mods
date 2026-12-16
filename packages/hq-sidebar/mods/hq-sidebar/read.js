// Lecturas del HQ con un run(command, args, opts) inyectado, la misma firma que exec de Herdr.
import { parseFicha } from "./model.js";

const PY = `import json,os,sys
modo,d=sys.argv[1],sys.argv[2]
try:
  nombres=[n for n in os.listdir(d) if n.endswith('.json') and not n.endswith('.corrupt.json')]
except OSError:
  print(json.dumps({'ok':False}));sys.exit()
if modo=='stat':
  out={}
  for n in nombres:
    try: out[n]=os.stat(os.path.join(d,n)).st_mtime
    except OSError: pass
  print(json.dumps({'ok':True,'mtimes':out}))
else:
  pedidos=json.loads(sys.argv[3]) if len(sys.argv)>3 else nombres
  out={}
  for n in pedidos:
    try: out[n]=open(os.path.join(d,n),encoding='utf-8').read()
    except OSError: pass
  print(json.dumps({'ok':True,'archivos':out}))`;

const TAIL = `import sys
p=sys.argv[1]
try:
  f=open(p,'rb');f.seek(0,2);f.seek(max(0,f.tell()-400000))
  ls=f.read().decode('utf-8','replace').splitlines()
except OSError:
  sys.exit()
for l in reversed(ls):
  if '"usage"' in l and '"assistant"' in l:
    print(l);break`;

const VENTANAS = { "claude-opus-5-5": 1_000_000 };

async function py(run, args) {
  try {
    const r = await run("python3", ["-c", PY, ...args], { timeout: 10_000 });
    if (r.code !== 0) return null;
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

export async function leerFichas(run, dir) {
  const r = await py(run, ["leer", dir]);
  if (!r?.ok) return { fichas: [], ok: false };
  return { fichas: Object.values(r.archivos).map(parseFicha).filter(Boolean), ok: true };
}

export async function historial(run, dir, cache, hoyInicioMs) {
  const st = await py(run, ["stat", dir]);
  if (!st?.ok) return { hoy: 0, cache, ok: false };
  const nueva = new Map();
  const releer = [];
  for (const [n, mt] of Object.entries(st.mtimes)) {
    const c = cache.get(n);
    if (c && c.mtime === mt) nueva.set(n, c);
    else releer.push(n);
  }
  if (releer.length) {
    const r = await py(run, ["leer", dir, JSON.stringify(releer)]);
    if (!r?.ok) return { hoy: 0, cache, ok: false };
    for (const n of releer) {
      const f = parseFicha(r.archivos[n] ?? "");
      if (f) nueva.set(n, { mtime: st.mtimes[n], cerrada: Date.parse(f.cerrada ?? "") || null, ficha: f });
    }
  }
  let hoy = 0;
  for (const c of nueva.values()) if (c.cerrada !== null && c.cerrada >= hoyInicioMs) hoy++;
  return { hoy, cache: nueva, ok: true };
}

export async function listarHistorial(run, dir, desdeMs) {
  const r = await py(run, ["leer", dir]);
  if (!r?.ok) return [];
  return Object.values(r.archivos).map(parseFicha).filter(Boolean)
    .filter((f) => (Date.parse(f.cerrada ?? "") || 0) >= desdeMs)
    .sort((a, b) => (Date.parse(b.cerrada) || 0) - (Date.parse(a.cerrada) || 0));
}

export async function prDeRama(run, repo, rama, cache) {
  const clave = `${repo}#${rama}`;
  const viejo = () => ({ ...(cache.get(clave) ?? { pr: null, incompleto: false }), viejo: true });
  let r;
  try {
    r = await run("gh", ["pr", "list", "--repo", repo, "--head", rama, "--state", "all", "--limit", "30",
      "--json", "number,title,body,state,isCrossRepository,statusCheckRollup"], { timeout: 20_000 });
  } catch {
    return viejo();
  }
  if (r.code !== 0) return viejo();
  let lista;
  try { lista = JSON.parse(r.stdout); } catch { return viejo(); }
  if (!Array.isArray(lista)) return viejo();
  const propios = lista.filter((p) => !p.isCrossRepository).sort((a, b) => b.number - a.number);
  const v = { pr: propios[0] ?? null, incompleto: lista.length >= 30 };
  cache.set(clave, v);
  return { ...v, viejo: false };
}

export function pedido(ficha, pr) {
  const fuentes = [...(ficha?.decisiones ?? []).map((d) => d?.texto), ficha?.que_hace, pr?.title, pr?.body];
  for (const t of fuentes) {
    const m = typeof t === "string" && t.match(/\bPD-\d+\b/);
    if (m) return m[0];
  }
  return null;
}

export async function avancePlan(run, cwd, rama) {
  const slug = rama?.startsWith("feat/") ? rama.slice(5) : null;
  if (!slug) return null;
  try {
    const wt = await run("git", ["-C", cwd, "worktree", "list", "--porcelain"], { timeout: 5_000 });
    if (wt.code !== 0) return null;
    let dir = null, actual = null;
    for (const l of wt.stdout.split("\n")) {
      if (l.startsWith("worktree ")) actual = l.slice(9);
      if (l === `branch refs/heads/${rama}`) dir = actual;
    }
    if (!dir) return null;
    const r = await run("cat", [`${dir}/ai_docs/plans/${slug}.md`], { timeout: 5_000 });
    if (r.code !== 0) return null;
    const hechas = (r.stdout.match(/^\s*- \[x\]/gim) ?? []).length;
    const pend = (r.stdout.match(/^\s*- \[ \]/gm) ?? []).length;
    return hechas + pend ? { hechas, total: hechas + pend } : null;
  } catch {
    return null;
  }
}

export const expandir = (p, home) => (p === "~" || p?.startsWith("~/") ? home + p.slice(1) : p);

// ponytail: ventana conocida solo para el modelo verificado en el spike, sumar más cuando se midan.
export async function contexto(run, cwd, session, home) {
  const path = `${home}/.claude/projects/${String(cwd).replace(/[^A-Za-z0-9]/g, "-")}/${session}.jsonl`;
  try {
    const r = await run("python3", ["-c", TAIL, path], { timeout: 5_000 });
    if (r.code !== 0 || !r.stdout.trim()) return null;
    const m = JSON.parse(r.stdout.trim()).message;
    const ventana = VENTANAS[m?.model];
    const u = m?.usage;
    if (!ventana || !u) return null;
    return Math.round(((u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)) * 100 / ventana);
  } catch {
    return null;
  }
}
