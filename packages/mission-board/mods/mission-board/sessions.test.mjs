import { test } from "node:test";
import { equal, deepEqual } from "node:assert/strict";
import { sesiones, repoSlug, parseTemas, columnas, vinculada, sinSesion, keepGood } from "./sessions.js";

const ficha = (o) => ({ v: 1, session: "s" + o.terminal, estado: "activa", host: "mac", ...o });
const montar = (agents, fichas, terminals = []) => sesiones({
  agents, fichas, host: "mac",
  terminals: terminals.length ? terminals : agents.map((a) => ({ address: a.address, cwd: a.cwd })),
  spaces: [{ id: "sp", machine: null }],
});
const ag = (address, status = "idle", cwd) => ({ address, space: "sp", tab: "t", status, cwd });
const temas = [{ slug: "x", nombre: "Tema X", estado: "activo" }, { slug: "v", nombre: "Viejo", estado: "archivado" }];

test("parseTemas devuelve null si no es una lista", () => {
  equal(parseTemas("{"), null);
  equal(parseTemas("{}"), null);
  equal(parseTemas('[{"slug":"x"}]').length, 1);
});
test("tema archivado, desconocido o sin ficha cae en Sin tema", () => {
  const ss = montar([ag("a"), ag("b"), ag("c")], [ficha({ terminal: "a", tema: "v" }), ficha({ terminal: "b", tema: "x" })]);
  const cols = columnas(ss, temas);
  deepEqual(cols.map((c) => c.nombre), ["Tema X", "Sin tema"]);
  deepEqual(cols[0].sesiones.map((s) => s.address), ["b"]);
  deepEqual(cols[1].sesiones.map((s) => s.address).sort(), ["a", "c"]);
});
test("las sesiones bloqueadas o que esperan van primero a Te necesitan, fuera de su tema", () => {
  const ss = montar([ag("a", "working"), ag("b"), ag("c"), ag("d", "blocked")], [
    ficha({ terminal: "a", tema: "x" }),
    ficha({ terminal: "b", tema: "x", espera: { motivo: "m", desde: "2026-12-16T10:00:00Z" } }),
    ficha({ terminal: "c", espera: { motivo: "m", desde: "2026-12-16T09:00:00Z" } }),
    ficha({ terminal: "d", tema: "x" }),
  ]);
  const cols = columnas(ss, temas);
  deepEqual(cols.map((c) => c.nombre), ["Te necesitan", "Tema X"]);
  deepEqual(cols[0].sesiones.map((s) => s.address), ["d", "c", "b"]);
  deepEqual(cols[1].sesiones.map((s) => s.address), ["a"]);
});
test("vinculada recorre sesiones() con rama y repo, o con cwd", () => {
  const ss = montar([ag("a")], [ficha({ terminal: "a", rama: "feat/2026-12-16-a", repo: "o/r" })]);
  equal(vinculada(ss[0], { slug: "2026-12-16-a", repoSlug: "o/r" }), true);
  equal(vinculada(ss[0], { slug: "2026-12-16-a", repoSlug: "otro/r" }), false);
  const sin = montar([ag("b", "idle", "/r/.claude/worktrees/p/sub")], []);
  equal(vinculada(sin[0], { slug: "p", repoSlug: "o/r", wt: "/r/.claude/worktrees/p" }), true);
  equal(vinculada(sin[0], { slug: "p", repoSlug: "o/r", wt: "/r/.claude/worktrees/pp" }), false);
});
test("repoSlug lee https y ssh", () => {
  equal(repoSlug("git@github.com:o/r.git"), "o/r");
  equal(repoSlug("https://github.com/o/r"), "o/r");
  equal(repoSlug("https://github.com/o/r.git\n"), "o/r");
  equal(repoSlug(""), null);
});
test("sinSesion saca los vinculados y ordena por marca", () => {
  const ss = montar([ag("a")], [ficha({ terminal: "a", rama: "feat/p1", repo: "o/r" })]);
  const items = [
    { slug: "p1", repoSlug: "o/r", mark: "parece-hecho" },
    { slug: "p2", repoSlug: "o/r", mark: "obsoleto" },
    { slug: "p3", repoSlug: "o/r", mark: "parece-hecho" },
    { slug: "p4", repoSlug: "o/r", mark: null },
  ];
  deepEqual(sinSesion(items, ss).map((i) => i.slug), ["p3", "p2"]);
});
test("keepGood conserva la última lectura buena de cada parte", () => {
  const buena = keepGood(undefined, { fichas: { ok: true, data: [1] }, temas: { ok: true, text: '[{"slug":"x"}]' } });
  equal(buena.aviso, null);
  const t = keepGood(buena, { fichas: { ok: true, data: [2] }, temas: { ok: false } });
  deepEqual(t.temas, buena.temas); deepEqual(t.fichas, [2]); equal(t.aviso, "temas");
  const f = keepGood(buena, { fichas: { ok: false }, temas: { ok: true, text: "[]" } });
  deepEqual(f.fichas, [1]); deepEqual(f.temas, []); equal(f.aviso, "fichas");
});
test("vinculada no une por rama si no hay repo", () => {
  const ss = montar([ag("a", "idle", "/x")], [ficha({ terminal: "a", rama: "feat/x", repo: null })]);
  equal(vinculada(ss[0], { slug: "x", repoSlug: null }), false);
  equal(vinculada(ss[0], { slug: "x", repoSlug: null, wt: "/x" }), true);
});
test("parseTemas descarta lo que no es objeto", () => {
  deepEqual(parseTemas('[null, 1, {"slug":"a","nombre":"A","estado":"activo"}]'), [{ slug: "a", nombre: "A", estado: "activo" }]);
});
