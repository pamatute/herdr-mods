import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leerFichas, historial, prDeRama, pedido, avancePlan, expandir, contexto } from "./read.js";

const ficha = (o) => ({ v: 1, session: "s", estado: "trabajando", decisiones: [], ...o });
const real = (command, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(command, args, { cwd: opts.cwd, timeout: opts.timeout ?? 10_000 }, (err, stdout) => {
    if (err && typeof err.code !== "number") return reject(err);
    resolve({ code: err ? err.code : 0, stdout: stdout ?? "" });
  });
});

test("leerFichas con exec real, JSON multilínea, espacios y apóstrofe", async () => {
  const base = mkdtempSync(join(tmpdir(), "hq 'flota' "));
  mkdirSync(join(base, "fichas"));
  writeFileSync(join(base, "fichas", "a.json"), JSON.stringify(ficha({ session: "a" }), null, 2));
  writeFileSync(join(base, "fichas", "b.json"), JSON.stringify(ficha({ session: "b" }), null, 2));
  writeFileSync(join(base, "fichas", "a.corrupt.json"), "{roto");
  writeFileSync(join(base, "fichas", "c.json"), "{roto");
  const r = await leerFichas(real, join(base, "fichas"));
  assert.equal(r.ok, true);
  assert.deepEqual(r.fichas.map((f) => f.session).sort(), ["a", "b"]);
  mkdirSync(join(base, "cerradas"));
  writeFileSync(join(base, "cerradas", "x.json"), JSON.stringify(ficha({ session: "x", cerrada: new Date().toISOString() })));
  const h = await historial(real, join(base, "cerradas"), new Map(), new Date().setHours(0, 0, 0, 0));
  assert.equal(h.hoy, 1);
  rmSync(base, { recursive: true });
});

test("leerFichas con carpeta ausente", async () => {
  const r = await leerFichas(real, join(tmpdir(), "no-existe-hq-" + Date.now()));
  assert.equal(r.ok, false);
});

test("historial usa la caché y borra los que desaparecen", async () => {
  const hoy = Date.parse("2026-12-16T00:00:00-03:00");
  let lecturas = 0;
  let mt = { "a.json": 1, "b.json": 2 };
  const contenido = { "a.json": ficha({ session: "a", cerrada: "2026-12-15T10:00:00-03:00" }), "b.json": ficha({ session: "b", cerrada: "2026-12-16T10:00:00-03:00" }) };
  const run = async (_c, args) => {
    if (args.includes("stat")) return { code: 0, stdout: JSON.stringify({ ok: true, mtimes: mt }) };
    const pedidos = JSON.parse(args[args.length - 1]);
    lecturas += pedidos.length;
    return { code: 0, stdout: JSON.stringify({ ok: true, archivos: Object.fromEntries(pedidos.map((n) => [n, JSON.stringify(contenido[n])])) }) };
  };
  let r = await historial(run, "/x", new Map(), hoy);
  assert.equal(r.hoy, 1);
  assert.equal(lecturas, 2);
  r = await historial(run, "/x", r.cache, hoy);
  assert.equal(lecturas, 2);
  mt = { "a.json": 1 };
  r = await historial(run, "/x", r.cache, hoy);
  assert.equal(r.hoy, 0);
  const malo = await historial(async () => ({ code: 1, stdout: "" }), "/x", r.cache, hoy);
  assert.equal(malo.ok, false);
  assert.equal(malo.cache, r.cache);
});

test("prDeRama: forks, incompleto, fallos y ausencia", async () => {
  const prs = [{ number: 7, isCrossRepository: false }, { number: 9, isCrossRepository: true }, { number: 8, isCrossRepository: false }];
  const cache = new Map();
  let r = await prDeRama(async () => ({ code: 0, stdout: JSON.stringify(prs) }), "o/r", "feat/x", cache);
  assert.equal(r.pr.number, 8);
  assert.equal(r.viejo, false);
  const treinta = Array.from({ length: 30 }, (_, i) => ({ number: i, isCrossRepository: false }));
  assert.equal((await prDeRama(async () => ({ code: 0, stdout: JSON.stringify(treinta) }), "o/r", "feat/y", new Map())).incompleto, true);
  for (const run of [async () => ({ code: 1, stdout: "" }), async () => { throw new Error("x"); }, async () => ({ code: 0, stdout: "no" })]) {
    r = await prDeRama(run, "o/r", "feat/x", cache);
    assert.equal(r.pr.number, 8);
    assert.equal(r.viejo, true);
  }
  r = await prDeRama(async () => ({ code: 0, stdout: "[]" }), "o/r", "feat/x", cache);
  assert.equal(r.pr, null);
  assert.equal(r.viejo, false);
});

test("pedido sigue el orden de fuentes", () => {
  const f = ficha({ decisiones: [{ texto: "Pedro: es el PD-42" }], que_hace: "algo PD-1" });
  assert.equal(pedido(f, { title: "PD-7", body: "" }), "PD-42");
  assert.equal(pedido(ficha({}), { title: "fix PD-7", body: "" }), "PD-7");
  assert.equal(pedido(ficha({}), null), null);
});

test("avancePlan busca el worktree de la rama", async () => {
  const porcelain = "worktree /r\nHEAD a\nbranch refs/heads/main\n\nworktree /r/wt\nHEAD b\nbranch refs/heads/feat/plan-x\n";
  const run = async (c, args) => {
    if (c === "git") return { code: 0, stdout: porcelain };
    assert.equal(args[args.length - 1], "/r/wt/ai_docs/plans/plan-x.md");
    return { code: 0, stdout: "- [x] a\n- [ ] b\n- [x] c\n" };
  };
  assert.deepEqual(await avancePlan(run, "/r", "feat/plan-x"), { hechas: 2, total: 3 });
  assert.equal(await avancePlan(run, "/r", "feat/otra"), null);
  assert.equal(await avancePlan(run, "/r", "main"), null);
});

test("expandir y contexto", async () => {
  assert.equal(expandir("~/x", "/Users/a"), "/Users/a/x");
  assert.equal(expandir("/y", "/Users/a"), "/y");
  const linea = JSON.stringify({ type: "assistant", message: { model: "claude-opus-5-5", usage: { input_tokens: 100, cache_read_input_tokens: 499_900, cache_creation_input_tokens: 0 } } });
  assert.equal(await contexto(async () => ({ code: 0, stdout: linea }), "/Users/a/p q", "s1", "/Users/a"), 50);
  const otro = linea.replace("claude-opus-5-5", "modelo-raro");
  assert.equal(await contexto(async () => ({ code: 0, stdout: otro }), "/c", "s1", "/Users/a"), null);
});
