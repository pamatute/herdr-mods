# Mission Board

Los planes y los PRs de todos los repos que tenés abiertos en Herdr, en una sola vista. Responde tres preguntas sin abrir cada repo: qué agente me necesita, qué está listo para mergear y qué quedó a medio hacer.

## De dónde saca los datos

- **Repos.** Cada space local cuya carpeta es un checkout de git. Los worktrees de ese repo cuentan como parte del mismo repo.
- **Planes.** Los archivos `ai_docs/plans/*.md` del checkout principal y de cada worktree. Del plan lee el `status` del frontmatter, el primer título `# ` y las líneas `### Task N`.
- **Avance.** Si el repo usa el ledger de superpowers, `.superpowers/sdd/*/progress.md`, cuenta las tasks hechas y la última vez que se escribió.
- **PRs.** `gh pr list` de cada repo, con checks, review, conflictos y tamaño. El PR se une al plan por la línea `Plan: ai_docs/plans/<slug>.md` de su descripción o por el nombre de la rama.
- **Agentes.** Las terminales de Herdr. Una terminal bloqueada o con error dentro de un worktree marca su plan como "Te necesita".

Solo lee mientras se ve. Si el bloque está escondido o la ventana minimizada, deja de consultar y se pone al día cuando vuelve.

## Las tres vistas

El selector de arriba a la derecha cambia de vista y la recuerda.

**Tablero.** Una columna por estado, en este orden:

| Columna | Cuándo |
|---|---|
| Te necesita | Un agente del worktree del plan está bloqueado o con error |
| Para mergear | El plan tiene un PR abierto que no es draft |
| Trabajando | El ledger se escribió en las últimas dos horas |
| Pausado | Hay ledger pero hace más de dos horas que no se toca, o el PR es draft |
| Planificado | El plan está en `draft`, `approved` o `in-progress` y nadie lo empezó |
| Hecho | El PR se mergeó en los últimos siete días |

Las columnas vacías no se dibujan y quedan nombradas en una línea arriba. Cada tarjeta muestra el repo, el título del plan, la barra de avance, la fecha, las tasks y el PR con el color de sus checks. Un click en la tarjeta va a la terminal del worktree, o abre un space ahí si no hay ninguna. Un click en "PR #n" abre el PR.

**Lista.** Los mismos estados como secciones plegables, una fila por plan. Sirve en un bloque angosto.

**PRs.** Los PRs abiertos de todos los repos, agrupados por lo que piden de vos:

- **Te piden review:** PRs de otra persona donde te pidieron review.
- **Listos para mergear:** checks en verde, sin conflictos y sin cambios pedidos.
- **Bloqueados:** checks fallando, conflictos o cambios pedidos.
- **Checks corriendo.**
- **Borradores**, plegado al abrir.

El número del selector cuenta los PRs de las tres primeras secciones.

## Avisos de arriba

Una franja bajo el título junta lo que no es de un plan. Muestra el lock de migraciones tomado (`.superpowers/migration-lock/owner`), los datos que no se pudieron refrescar, los errores de `gh` y los worktrees cuya rama ya se mergeó, que se pueden limpiar.

## Ventana desacoplada

**⧉ Desacoplar** abre el board en una segunda ventana de Herdr, que podés llevar a otro monitor o poner en pantalla completa. Usa su propio home, `herdr-board`, al lado del home principal, y comparte herdr-core, así que ve los mismos spaces y terminales.

- La primera vez arma ese home con un layout que solo tiene el board, el tema dark del layout principal, tus temas y tu `settings.json`.
- Cada vez que se abre copia la versión actual del mod.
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
