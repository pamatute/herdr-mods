import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRegistry, reserve, complete, drop, reconcile, writeOp, fillPrompt, recoverCorrupt, pendingRetry, launchAction, pickSpace } from "./registry.js";

const req = { tipo: "audit", checkout: "/r/a", planes: ["p1", "p2"] };
const NOW = 1_000_000;

function memFile(text = null) {
  const f = {
    text,
    read: async () => f.text,
    write: async (t, expected) => {
      if (f.text !== expected) throw new Error("stale");
      f.text = t;
    },
  };
  return f;
}

test("parseRegistry: null es vacío, corrupto es null", () => {
  assert.deepEqual(parseRegistry(null), { entries: [] });
  assert.equal(parseRegistry("{"), null);
  assert.equal(parseRegistry("[]"), null);
  assert.equal(parseRegistry("null"), null);
});

test("reserve dos veces sobre el mismo checkout da conflicto con la primera", () => {
  const a = reserve({ entries: [] }, req, NOW, "a");
  assert.equal(a.conflict, null);
  const b = reserve(a.reg, req, NOW + 1, "b");
  assert.equal(b.conflict.id, "a");
  assert.equal(b.reg.entries.length, 1);
});

test("dos escritores con el mismo snapshot: uno reserva, el otro choca", async () => {
  const f = memFile(null);
  const [x, y] = await Promise.all([
    writeOp(f.read, f.write, (r) => reserve(r, req, NOW, "x")),
    writeOp(f.read, f.write, (r) => reserve(r, req, NOW, "y")),
  ]);
  assert.equal([x.conflict, y.conflict].filter(Boolean).length, 1);
  const reg = parseRegistry(f.text);
  assert.equal(reg.entries.length, 1);
  assert.equal((x.conflict ?? y.conflict).id, reg.entries[0].id);
});

test("writeOp con complete conserva un cambio ajeno escrito en el medio", async () => {
  const mine = reserve({ entries: [] }, req, NOW, "m").reg;
  const f = memFile(JSON.stringify(mine));
  const other = { id: "o", tipo: "audit", checkout: "/r/b", planes: [], items: [], persona: null, tab: null, terminal: null, desde: NOW };
  let first = true;
  const write = async (t, e) => {
    if (first) { first = false; f.text = JSON.stringify({ entries: [...mine.entries, other] }); }
    return f.write(t, e);
  };
  const entry = { ...mine.entries[0], tab: "tb1", terminal: "t1" };
  await writeOp(f.read, write, (r) => complete(r, entry));
  const reg = parseRegistry(f.text);
  assert.deepEqual(reg.entries.map((e) => e.id).sort(), ["m", "o"]);
  assert.equal(reg.entries.find((e) => e.id === "m").terminal, "t1");
});

test("writeOp con reserve sobre snapshot viejo no resucita una entrada borrada", async () => {
  const start = reserve({ entries: [] }, { ...req, checkout: "/r/b" }, NOW, "old").reg;
  const f = memFile(JSON.stringify(start));
  let first = true;
  const write = async (t, e) => {
    if (first) { first = false; f.text = JSON.stringify(drop(start, "old")); }
    return f.write(t, e);
  };
  await writeOp(f.read, write, (r) => reserve(r, req, NOW, "new"));
  assert.deepEqual(parseRegistry(f.text).entries.map((e) => e.id), ["new"]);
});

test("writeOp no escribe si la operación no cambia nada", async () => {
  const f = memFile(JSON.stringify({ entries: [] }));
  let writes = 0;
  await writeOp(f.read, async (t, e) => { writes++; return f.write(t, e); }, (r) => reconcile(r, [], true, NOW));
  assert.equal(writes, 0);
});

test("reconcile: sin inventario listo no toca nada", () => {
  const reg = reserve({ entries: [] }, req, NOW - 300e3, "a").reg;
  assert.equal(reconcile(reg, [], false, NOW), reg);
});

test("reconcile: reservas sin pestaña vencen a los 2 minutos", () => {
  const young = reserve({ entries: [] }, req, NOW - 90e3, "a").reg;
  assert.equal(reconcile(young, [], true, NOW).entries.length, 1);
  const old = reserve({ entries: [] }, req, NOW - 180e3, "a").reg;
  assert.equal(reconcile(old, [], true, NOW).entries.length, 0);
});

test("reconcile: con pestaña, viva 60 s y después solo con agente", () => {
  const e = (desde) => ({ entries: [{ id: "a", ...req, items: [], persona: null, tab: "tb", terminal: "t1", desde }] });
  assert.equal(reconcile(e(NOW - 30e3), [], true, NOW).entries.length, 1);
  const shell = [{ address: "t1", program: { agent: false } }];
  assert.equal(reconcile(e(NOW - 90e3), shell, true, NOW).entries.length, 0);
  const agent = [{ address: "t1", program: { agent: true } }];
  assert.equal(reconcile(e(NOW - 90e3), agent, true, NOW).entries.length, 1);
});

test("complete con la reserva borrada agrega la entrada completa", () => {
  const entry = { id: "a", tipo: "audit", checkout: "/r/a", planes: ["p1"], items: [], persona: null, tab: "tb", terminal: "t1", desde: NOW };
  const reg = complete({ entries: [] }, entry);
  assert.deepEqual(reg.entries, [entry]);
});

test("complete que falla tres veces queda pendiente y se escribe después sin relanzar", async () => {
  const f = memFile(null);
  let accept = false, launches = 0;
  const write = async (t, e) => {
    if (!accept && parseRegistry(t).entries.some((x) => x.terminal)) throw new Error("stale");
    return f.write(t, e);
  };
  const launch = async () => { launches++; return { tab: "tb", terminal: "t1" }; };
  const r = await launchAction({ read: f.read, write, launch }, req, NOW, "a");
  assert.equal(r.pending, true);
  let pending = [r.entry];
  pending = await pendingRetry(pending, (e) => writeOp(f.read, write, (reg) => complete(reg, e)));
  assert.equal(pending.length, 1);
  accept = true;
  pending = await pendingRetry(pending, (e) => writeOp(f.read, write, (reg) => complete(reg, e)));
  assert.equal(pending.length, 0);
  assert.equal(parseRegistry(f.text).entries[0].terminal, "t1");
  assert.equal(launches, 1);
});

test("launchAction: con conflicto no lanza, y si tab.new falla borra la reserva", async () => {
  const f = memFile(null);
  let launches = 0;
  await launchAction({ read: f.read, write: f.write, launch: async () => { launches++; return { tab: "tb", terminal: "t1" }; } }, req, NOW, "a");
  const r = await launchAction({ read: f.read, write: f.write, launch: async () => { launches++; return {}; } }, req, NOW, "b");
  assert.equal(r.conflict.id, "a");
  assert.equal(launches, 1);
  const g = memFile(null);
  const bad = await launchAction({ read: g.read, write: g.write, launch: async () => { throw new Error("no"); } }, req, NOW, "c");
  assert.equal(bad.error.message, "no");
  assert.deepEqual(parseRegistry(g.text).entries, []);
});

test("recoverCorrupt concurrente no pisa la reserva que escribió la primera", async () => {
  const f = memFile("{");
  let release;
  const gate = new Promise((r) => { release = r; });
  const backups = [];
  const backup = async (t) => { backups.push(t); };
  const slowWrite = async (t, e) => { await gate; return f.write(t, e); };
  const second = recoverCorrupt(f.read, slowWrite, backup);
  await recoverCorrupt(f.read, f.write, backup);
  await writeOp(f.read, f.write, (r) => reserve(r, req, NOW, "a"));
  release();
  await second;
  assert.deepEqual(parseRegistry(f.text).entries.map((e) => e.id), ["a"]);
  assert.equal(backups[0], "{");
});

test("fillPrompt reemplaza repo y planes", () => {
  assert.equal(fillPrompt("{repo}: {planes} ({repo})", { repo: "/r/a", planes: ["p1 (auditar)", "p2"] }),
    "/r/a: p1 (auditar), p2 (/r/a)");
});

test("pickSpace: el checkout exacto gana, después el mismo repo, si no null", () => {
  const sp = [
    { id: "wt", machine: null, folder: "/r/a/.claude/worktrees/x" },
    { id: "rem", machine: "vps", folder: "/r/a" },
    { id: "main", machine: null, folder: "/r/a" },
    { id: "other", machine: null, folder: "/r/b" },
  ];
  assert.equal(pickSpace(sp, "/r/a", { wt: "/r/a", main: "/r/a", other: "/r/b" }).id, "main");
  assert.equal(pickSpace(sp.filter((s) => s.id !== "main"), "/r/a", { wt: "/r/a" }).id, "wt");
  assert.equal(pickSpace(sp, "/r/c", { wt: "/r/a" }), null);
});

test("launchAction: desde es la hora en que llegan los ids, no la de la reserva", async () => {
  const f = memFile(null);
  const r = await launchAction({ read: f.read, write: f.write, launch: async () => ({ tab: "tb", terminal: "t1" }) }, req, NOW, "a", () => NOW + 30e3);
  assert.equal(r.entry.desde, NOW + 30e3);
  assert.equal(parseRegistry(f.text).entries[0].desde, NOW + 30e3);
  assert.equal(reconcile(parseRegistry(f.text), [], true, NOW + 30e3 + 59e3).entries.length, 1);
});
