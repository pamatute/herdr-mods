import assert from "node:assert/strict";
import { parse, nuevos, recienListos, resumen, tono, estado } from "./prs.js";

const nodo = (n, roll, mergeable = "MERGEABLE", review = null) => ({ number: n, title: `T${n}`, url: `u${n}`,
  repository: { name: "aios" }, mergeable, reviewDecision: review,
  commits: { nodes: [{ commit: { statusCheckRollup: roll ? { state: roll } : null } }] } });
const out = (...nodes) => JSON.stringify({ data: { search: { nodes } } });

const prs = parse(out(nodo(48, "FAILURE"), nodo(9, "SUCCESS"), nodo(7, null), nodo(5, "PENDING"), nodo(4, "SUCCESS", "CONFLICTING"), {}));
assert.deepEqual(prs.map((p) => [p.n, p.estado]), [[48, "falla"], [9, "listo"], [7, "listo"], [5, "corriendo"], [4, "conflicto"]]);
assert.equal(estado("ok", "MERGEABLE", "CHANGES_REQUESTED"), "cambios");
assert.equal(estado("ok", "UNKNOWN", null), "corriendo");

assert.deepEqual(nuevos(null, prs), []);
const antes = parse(out(nodo(5, "PENDING")));
const despues = parse(out(nodo(5, "SUCCESS"), nodo(6, "SUCCESS")));
assert.deepEqual(nuevos(antes, despues).map((p) => p.n), [6]);
assert.deepEqual(recienListos(antes, despues).map((p) => p.n), [5]);
assert.deepEqual(recienListos(despues, despues), []);

assert.equal(resumen([]), "Sin PRs abiertos");
assert.equal(resumen([prs[0]]), "checks fallando · aios #48 T48");
assert.equal(resumen(prs), "5 PRs · 2 listo · 1 checks fallando · 1 con conflictos · 1 checks corriendo");
assert.equal(tono(prs), "mal");
assert.equal(tono([prs[1], prs[3]]), "espera");
assert.equal(tono([prs[1]]), "bien");
assert.equal(tono([]), "nada");
console.log("ok");

import { args, lista } from "./prs.js";
assert.equal(args()[3], "q=involves:@me is:pr is:open draft:false");
assert.equal(args("org:acme")[3], "q=org:acme is:pr is:open draft:false");
assert.ok(lista("org:acme").endsWith("org%3Aacme%20is%3Apr%20is%3Aopen%20draft%3Afalse"));
