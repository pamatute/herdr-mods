// PRs abiertos y no draft que pide la búsqueda, con sus checks y si se pueden mergear.
// La búsqueda sale de las props del bloque, por ejemplo { "query": "org:mi-org" }, y por defecto
// son los PRs donde participás.
export const QUERY_DEFAULT = "involves:@me";
const GQL = "query($q:String!){search(query:$q,type:ISSUE,first:50){nodes{... on PullRequest{number title url "
  + "repository{name} mergeable reviewDecision commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}";
const full = (query) => `${query || QUERY_DEFAULT} is:pr is:open draft:false`;
export const args = (query) => ["api", "graphql", "-f", `q=${full(query)}`, "-f", `query=${GQL}`];
export const lista = (query) => `https://github.com/pulls?q=${encodeURIComponent(full(query))}`;

const CHECKS = { SUCCESS: "ok", FAILURE: "falla", ERROR: "falla", PENDING: "corriendo", EXPECTED: "corriendo" };

// Igual que el board: listo si los checks pasan o no hay, sin conflictos y sin cambios pedidos.
export function estado(checks, mergeable, review) {
  if (checks === "falla") return "falla";
  if (mergeable === "CONFLICTING") return "conflicto";
  if (review === "CHANGES_REQUESTED") return "cambios";
  if (checks === "corriendo" || mergeable === "UNKNOWN") return "corriendo";
  return "listo";
}

export function parse(stdout) {
  return JSON.parse(stdout).data.search.nodes.filter((p) => p.url).map((p) => {
    const roll = p.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
    const checks = CHECKS[roll] ?? "sin checks";
    return { url: p.url, repo: p.repository.name, n: p.number, title: p.title, checks,
      estado: estado(checks, p.mergeable, p.reviewDecision) };
  });
}

// Los que no estaban en la vuelta anterior. En la primera vuelta no hay anterior y no avisa nada.
export function nuevos(prev, prs) {
  if (!prev) return [];
  const vistos = new Set(prev.map((p) => p.url));
  return prs.filter((p) => !vistos.has(p.url));
}

// Los que ya estaban y pasaron a listo en esta vuelta.
export function recienListos(prev, prs) {
  if (!prev) return [];
  const antes = new Map(prev.map((p) => [p.url, p.estado]));
  return prs.filter((p) => p.estado === "listo" && antes.has(p.url) && antes.get(p.url) !== "listo");
}

const ETIQUETA = { listo: "listo", falla: "checks fallando", conflicto: "con conflictos", cambios: "cambios pedidos", corriendo: "checks corriendo" };
const ORDEN = ["listo", "falla", "conflicto", "cambios", "corriendo"];

export function resumen(prs) {
  if (!prs.length) return "Sin PRs abiertos";
  if (prs.length === 1) { const p = prs[0]; return `${ETIQUETA[p.estado]} · ${p.repo} #${p.n} ${p.title}`; }
  const cuenta = (e) => prs.filter((p) => p.estado === e).length;
  return [`${prs.length} PRs`, ...ORDEN.filter(cuenta).map((e) => `${cuenta(e)} ${ETIQUETA[e]}`)].join(" · ");
}

// Color del punto: rojo si algo está trabado, amarillo si algo corre, verde si todo está listo.
export function tono(prs) {
  if (!prs.length) return "nada";
  if (prs.some((p) => ["falla", "conflicto", "cambios"].includes(p.estado))) return "mal";
  if (prs.some((p) => p.estado === "corriendo")) return "espera";
  return "bien";
}
