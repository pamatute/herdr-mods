# Mission Board

Los planes y los PRs de todos los repos que tenés abiertos en Herdr, en una sola vista. Responde tres preguntas sin abrir cada repo: qué agente me necesita, qué está listo para mergear y qué quedó a medio hacer.

## De dónde saca los datos

- **Repos.** Cada space local cuya carpeta es un checkout de git. Los worktrees de ese repo cuentan como parte del mismo repo.
- **Planes.** Los archivos `ai_docs/plans/*.md` del checkout principal y de cada worktree. Del plan lee el `status` del frontmatter, el primer título `# ` y las líneas `### Task N`.
- **Avance.** Si el repo usa el ledger de superpowers, `.superpowers/sdd/*/progress.md`, cuenta las tasks hechas y la última vez que se escribió.
- **PRs.** `gh pr list` de cada repo, con checks, review, conflictos y tamaño. El PR se une al plan por la línea `Plan: ai_docs/plans/<slug>.md` de su descripción o por el nombre de la rama `feat/<slug>`. La línea `Plan:` puede estar en cualquier lugar de la descripción, con viñeta, negrita o backticks.
- **Agentes.** Las terminales de Herdr. Una terminal bloqueada o con error dentro de un worktree marca su plan como "Te necesita".

Solo lee mientras se ve. Si el bloque está escondido o la ventana minimizada, deja de consultar y se pone al día cuando vuelve.

## Las pestañas

El selector de arriba a la derecha cambia de pestaña y la recuerda. Son Sesiones, Planes y PRs. Sesiones aparece solo si existe la carpeta de flota.

**Sesiones.** Primero "Te necesitan", con los agentes bloqueados y los que esperan algo de vos, como en la barra lateral del HQ. Después una columna por tema activo con el resto de los agentes vivos, descriptos por su ficha de flota. Las sesiones cuyo tema no está activo o no tienen tema van a la columna "Sin tema". Al final, una columna de planes sin sesión: los que tienen marca y ningún agente vinculado. Si una lectura de fichas falla, se queda con las últimas buenas y avisa.

**Planes.** Tablero o lista, como se describe abajo.

**Tablero.** Una columna por estado, en este orden:

| Columna | Cuándo |
|---|---|
| Te necesita | Un agente del worktree del plan está bloqueado o con error |
| Para mergear | El plan tiene un PR abierto que no es draft |
| Trabajando | El ledger se escribió en las últimas dos horas |
| Pausado | Hay ledger pero hace más de dos horas que no se toca, o el PR es draft |
| Planificado | El plan está en `draft`, `approved` o `in-progress` y nadie lo empezó |
| Hecho | El PR se mergeó en los últimos siete días |

Las columnas vacías no se dibujan y quedan nombradas en una línea arriba. Cada tarjeta muestra el repo, el título del plan, una barra con un segmento por task (hechas, en curso y pendientes), la task en curso, la fecha y el PR con el color de sus checks.

- Un click en la tarjeta abre la ventana del plan. Si el plan no está en disco, por ejemplo uno que solo se conoce por su PR, va a la terminal del worktree.
- "N agentes →" va directo al agente del plan, el bloqueado primero.
- "PR #n" abre el PR.

**Lista.** Los mismos estados como secciones plegables, una fila por plan. Sirve en un bloque angosto.

**PRs.** Los PRs abiertos de todos los repos, agrupados por lo que piden de vos:

- **Te piden review:** PRs de otra persona donde te pidieron review.
- **Listos para mergear:** checks en verde, sin conflictos y sin cambios pedidos.
- **Bloqueados:** checks fallando, conflictos o cambios pedidos.
- **Checks corriendo.**
- **Borradores**, plegado al abrir.

El número del selector cuenta los PRs de las tres primeras secciones.

## Marcas

Un plan abierto puede traer una marca. Los planes con marca que el tablero no muestra caen en la columna Para revisar.

| Marca | Cuándo |
|---|---|
| parece hecho | Su PR se mergeó, todos sus checkboxes están marcados o el ledger cerró todas sus tasks |
| auditar | Tiene ledger o PR y hace más de `idleDays` (14) días que no se toca |
| ¿obsoleto? | Está en `draft` o `approved`, no tiene ledger ni PR, ninguna búsqueda en GitHub lo encontró y es más viejo que `staleDays` (30) días |
| auditando | Una auditoría lanzada desde el board está viva sobre su repo. Reemplaza a la marca |

Si GitHub no respondió, "¿obsoleto?" no se muestra. Esa tarjeta muestra "sin datos de GitHub". Un plan `done` o `archived` nunca tiene marca.

## Auditar

Cuando un repo tiene planes marcados y configuraste `auditPrompt`, aparece el botón "Auditar N planes". Abre una pestaña nueva en Herdr con Claude y ese prompt. El botón cambia a "auditando" mientras la sesión vive. Si el `CLAUDE.md` del repo importa archivos de fuera de su carpeta, Claude puede preguntar "Allow external CLAUDE.md file imports?" antes de empezar, y la auditoría espera tu respuesta.

## Props

Se ponen en el bloque del layout.

| Prop | Qué hace | Por defecto |
|---|---|---|
| `flota` | Carpeta con las fichas y los temas de las sesiones | `~/.local/share/flota` |
| `staleDays` | Días para "¿obsoleto?" | 30 |
| `idleDays` | Días sin tocar para "auditar" | 14 |
| `auditPrompt` | Prompt del botón Auditar. Sin él, no hay botón | ninguno |

En `auditPrompt`, `{repo}` es la carpeta del repo y `{planes}` la lista de planes marcados con su marca. Ejemplo:

```json
{ "mod": "mission-board", "props": { "auditPrompt": "Auditá los planes de {repo}. Para cada uno decí si está hecho, abandonado o sigue vigente, con evidencia del código y de los PRs, y proponé el status nuevo. Planes: {planes}" } }
```

## Ventana del plan

Con Ver plan se abre en una columna al lado del board. Su botón Desacoplar lo pasa a una ventana flotante con el plan en vivo, que se arrastra desde cualquier parte que no sea un botón. Abrir otro plan reemplaza al anterior en el mismo lugar.

- **El titular.** En qué task va, cuántas hay hechas, en curso y pendientes, cuánto tarda en promedio cada task y hace cuánto fue el último movimiento.
- **Los agentes del plan.** Los que corren dentro del worktree y los de otra carpeta del mismo repo cuya sesión de Claude Code de las últimas dos horas nombra el plan, como el orquestador de superpowers. Un click lleva a ese agente. Desde la ventana desacoplada lo muestra en la ventana principal.
- **La línea de tiempo.** Un segmento por task, la en curso late, y abajo la duración de cada una, de su brief a su último reporte o review. Un click en un segmento abre esa task.
- **El plan navegable.** A la izquierda el resumen, las secciones y las tasks con su estado y sus steps. A la derecha el contenido con formato y, en cada task, su evolución según el ledger: despacho, reportes, reviews, rulings y pendientes menores.

Una task cuenta como hecha si el ledger la cerró o si todos sus checkboxes están marcados. Se actualiza sola cuando cambia el plan o el ledger. Con ↑ y ↓ se pasa de sección en sección, y Esc la cierra.

## Avisos de arriba

Una franja bajo el título junta lo que no es de un plan. Muestra el lock de migraciones tomado (`.superpowers/migration-lock/owner`), los datos que no se pudieron refrescar, los errores de `gh` y los worktrees cuya rama ya se mergeó, que se pueden limpiar.

## Ventana desacoplada

**⧉ Desacoplar** abre el board en una segunda ventana de Herdr, que podés llevar a otro monitor o poner en pantalla completa. Usa su propio home, `herdr-board`, al lado del home principal, y comparte herdr-core, así que ve los mismos spaces y terminales.

- La primera vez arma ese home con un layout que solo tiene el board, el tema dark del layout principal, tus temas y tu `settings.json`.
- Cada vez que se abre copia la versión actual del mod y reescribe su layout con tus props actuales, tema incluido.
- **✕ Cerrar** cierra esa ventana y termina su proceso. El botón rojo de macOS cierra la ventana pero deja el proceso vivo, y Desacoplar lo termina antes de abrir una nueva.

## Sumarlo al layout

El board no se ubica solo (`"place": "none"`). Tres formas de abrirlo:

- Como panel: un bloque `{ "mod": "mission-board" }` en tu layout, por ejemplo dentro del stack del panel de la derecha.
- Desde la paleta de comandos o con una tecla en `keys.json`, con `mod.open:mission-board`.
- Desde la shell, con `herdr-app do mod.open --name mission-board`.

## Límites

- Solo macOS. Usa `stat -f`, `lsof` y `rsync`.
- Necesita `gh` con sesión iniciada para PRs y para saber tu usuario.
- Lee planes con la convención de superpowers. Sin `ai_docs/plans/` el tablero queda vacío y la vista PRs funciona igual.
