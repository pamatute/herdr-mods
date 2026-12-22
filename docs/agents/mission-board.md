# mission-board

Notas para agentes. Lo que ve la persona está en `docs/mission-board.md`.

## Archivos

| Archivo | Qué hace |
|---|---|
| `main.js` | La vista. Encuentra repos, programa las lecturas, junta los datos en tarjetas y dibuja las pestañas Sesiones, Planes (tablero o lista) y PRs. También abre y cierra la ventana desacoplada |
| `plan.js` | La ventana del plan. La misma vista del mod la usa cuando recibe `props().plan`: titular, agentes, línea de tiempo, navegación y evolución por task |
| `model.js` | Funciones puras: estado de cada tarjeta, título y fecha del plan, unión de planes con PRs, grupos de PRs y bloqueos |
| `read.js` | Lecturas con un `run` inyectado: un `sh` por checkout que junta planes, ledgers y el lock, `git worktree list`, `gh pr list` y `linkedCwds`, que vincula agentes de otra carpeta con un plan. No importa `herdr`, así los tests le pasan un falso |
| `sessions.js` | Funciones puras de Sesiones: fichas (`parseFicha`), sesiones vivas (`sesiones`), columnas "Te necesitan" y por tema (`columnas`), vínculo sesión-plan (`vinculada`), planes sin sesión (`sinSesion`) y `keepGood`, que conserva las últimas fichas y temas buenos si una lectura falla. Cada mod lleva su copia de lo que comparte con `hq-sidebar` |
| `registry.js` | Registro de acciones con `read` y `write` inyectados: reservar, completar, borrar, vencer entradas (`reconcile`), escritura condicional con reintentos (`writeOp`), recuperación de JSON corrupto y el lanzamiento completo (`launchAction`) |
| `model.test.mjs`, `read.test.mjs`, `registry.test.mjs`, `sessions.test.mjs` | Tests de los módulos puros |
| `board.svg` | Ícono para un botón que abra el board |

## Estado

- `localStorage` `mission-board.view`: la pestaña (`sessions`, `plans` o `prs`), y `mission-board.plansView`: `board` o `list` dentro de Planes. Un `board` o `list` viejo en `view` pasa a `plans` con ese `plansView` (`migrateView`). Sin preferencia, Sesiones si existe la carpeta de flota. Sin la carpeta, la pestaña Sesiones no aparece y un `sessions` guardado se ve como Planes sin borrarse.
- Props: `flota` (carpeta de fichas y temas, `~/.local/share/flota` por defecto, con `~` expandido), `staleDays` (30) y `idleDays` (14), los umbrales de las marcas, y `auditPrompt` (sin valor por defecto), el prompt de "Auditar N planes" con `{repo}` (ruta del checkout principal) y `{planes}` (slugs con su marca). Sin `auditPrompt` el botón no aparece.
- `mission-board-actions.json` en el home principal (el de `main-home`, o `appHome()` en la copia principal) guarda las auditorías vivas, una por checkout. Las dos ventanas lo leen cada 3 s y escriben solo con `writeTextFile` condicional por `writeOp`. Un JSON corrupto se copia a `mission-board-actions.corrupt.json` solo si ese archivo todavía no existe (queda la primera copia) y se reemplaza por uno vacío con escritura condicional. Las entradas se vencen solo con la máquina local en `ready` en `machines()`.
- `this.pending` guarda en memoria las auditorías lanzadas cuyo `complete` no se pudo escribir. Cada 3 s se reintentan sin relanzar Claude, y mientras tanto el botón dice "auditoría sin registrar". `this.live` y `this.auditing` salen del registro más `this.pending`, y los planes de una auditoría viva muestran "auditando" en vez de su marca.
- Cada item lleva `mark` y `noGh` de `planMark`, solo si tiene archivo del plan, y `repoSlug` del `origin` de su repo. Los que `cardState` oculta y tienen marca van a la columna Para revisar.
- `this.merged` guarda por repo los PRs mergeados sin fecha (`readMerged`, tope de 200). `collect()` los une con los de `readPrs` por número. Hecho y las marcas salen de esa unión.
- `this.cand` guarda por `<checkout>:<slug>` el resultado de `candidatePrs`: 24 h si respondió todo, 10 min si quedó algo `unknown`. La cola se arma en `collect()` con los planes sin mergeado conocido (la lista de mergeados llegó a 200 o falló) y los candidatos a "¿obsoleto?".
- `this.flota` es el resultado de `keepGood`: últimas fichas y temas buenos, y el aviso de lectura fallida. `this.sess` tiene las columnas por tema y los planes sin sesión, calculados en `collect()` y cuando cambian los agentes.
- Las secciones plegadas viven en memoria y arrancan con Planificado y Borradores plegados.
- La prop `plan` marca una copia abierta como ventana del plan (`openOverlay` con `kind: "window"` y `key: "mission-board-plan"`). Trae ruta del plan, worktree, checkout principal, carpeta del ledger y el PR. Esa copia no lee repos, solo su plan y su ledger.
- `this.linked` guarda, por `<checkout>:<slug>`, las carpetas de agentes vinculados. Se recalcula cada 30 s y solo para planes con movimiento en las últimas dos horas.
- El home desacoplado guarda en `main-home` la ruta del home principal. La ventana del plan la usa para llevar al agente en la ventana principal.
- `this.side` es la `PlanWindow` embebida: Ver plan la abre en una columna a la derecha del board (`openSide`), con Cerrar y Desacoplar (`closeSide`, `detachSide`, que abre la ventana con `openPlan`). Con `onClose` la ventana libera con `dispose()` todo lo que registró en `tracker()` (timers, tareas, watchers) y cada `load` descarta su resultado si cambió su `gen`.
- La prop `detached: true` marca la copia de la ventana desacoplada. Esa copia no muestra Desacoplar y sí Cerrar.
- El home desacoplado es la carpeta hermana `herdr-board` del home principal (`appHome()`), con `layouts/board.json`, `shared.json`, `settings.json` y `themes/`, que `DETACH_SH` crea si faltan.

## Ritmo de lectura

- Un timer cada 3 s decide. Lee repos cada 10 s y PRs abiertos y cerrados cada 60 s, y además cuando cambia algo en una carpeta vigilada con `watchFolder`. Los mergeados, cada 10 minutos por repo, dentro de la lectura de PRs.
- Cada 10 s mira si existe la carpeta de flota, aunque Sesiones no se vea. Fichas y temas se leen en ese mismo paso solo con Sesiones a la vista, y al elegir la pestaña.
- Cada 10 s sale una consulta de la cola de `candidatePrs`, de a una, por el tope de búsquedas de GitHub.
- Si el bloque no se ve, nada se lee (`this.away`). Se ve si la ventana es visible y, cuando el board es parte del layout, si ningún nodo lo esconde. Una copia abierta como overlay o desacoplada cuenta siempre como visible.
- Un repo sin PRs leídos dispara la lectura de PRs aunque no hayan pasado 60 s. Los spaces llegan unos segundos después de abrir la ventana y la primera lectura puede no ver ningún repo.

## Comportamiento a conservar

- **Nada pesado en `render`.** Títulos, estados y ledgers se calculan en `collect()` cuando cambian los datos. `cards(now)` solo cruza con las terminales. Con regex en el render Herdr cortaba la vista con "This view could not be re-rendered".
- **El `sh` de `read.js` recorta los planes.** Solo viajan frontmatter, el primer título, las líneas de task y la marca de cada checkbox. Con los planes completos un repo grande llenaba la memoria del mod.
- **Desacoplar copia, no enlaza.** El mod se copia con `rsync` al home desacoplado porque Herdr no recarga un mod que llega por symlink.
- **Desacoplar lleva las props.** `detach()` pasa `{...props(), detached: true}` como `$4` de `DETACH_SH`, que reescribe `layouts/board.json` en cada Desacoplar, antes del `exit 0` por ventana ya abierta. Si no puede escribirlo sale con 4 y el header muestra el error. Herdr recarga los layouts en vivo, así que la ventana ya abierta toma las props cuando recarga ese layout. Desacoplar reescribe todo el layout desacoplado, tema incluido.
- **Cerrar mata por PID.** `window.close` deja el proceso de la segunda instancia vivo y sin ventana, y ese proceso no deja abrir otra. Cerrar y Desacoplar terminan el proceso dueño del socket del home desacoplado, por su PID exacto (`lsof -t`), nunca por nombre.
- **Las marcas no se calculan en `render`.** `planMark` corre en `collect()` y `render` solo lee `mark`, `noGh` y `this.sess`. Las consultas a GitHub de las marcas salen de a una cada 10 s y no más.
- **`Plan:` se lee flexible.** `planLine` acepta `Plan:` en cualquier línea del cuerpo del PR, con viñeta, negrita y backticks opcionales. Un PR sin referencia al plan y con una rama que no es `feat/<slug>` no se vincula a ningún plan.
- **La auditoría abre con `tab.new` en el home principal.** Si el `CLAUDE.md` del repo importa archivos de fuera de su carpeta, Claude puede frenar en "Allow external CLAUDE.md file imports?" antes del prompt, y la auditoría espera a la persona.
- **Los checkboxes viajan sin texto.** El `sh` imprime de cada step solo `- [x]` o `- [ ]`, para contar steps sin traer el plan completo. Con el texto, AI OS solo pesaba 1,2 MB.
- **Controles que frenan el arrastre.** La ventana del plan se arrastra con cualquier click que el mod no frene, así que cada botón llama a `cx.stop_propagation()` en `on_mouse_down` (`PlanWindow.button`).
- **Vínculo por sesión, no por carpeta.** El orquestador de superpowers suele correr en otra carpeta que el worktree del plan. `linkedCwds` busca el slug en las sesiones recientes de Claude Code de cada carpeta candidata. Codex y otros agentes solo se vinculan por carpeta.
- **Te necesitan va primero.** Una sesión bloqueada o con `ficha.espera` va a la columna "Te necesitan" y no a la de su tema, igual que en `hq-sidebar`. Las bloqueadas van primero y después las que esperan, por `espera.desde`.
- **Scroll en dos áreas anidadas.** El board y Sesiones escrolean con un `overflow_x_scrollbar` afuera y un `overflow_y_scrollbar` adentro. Con un solo `overflow_scrollbar` en los dos ejes, el contenido medía lo mismo que el área visible y las columnas largas no escroleaban.
- **Un PR ready gana sobre el status del plan.** El plan suele cerrarse en la rama antes del merge, así que un PR abierto y no draft pone la tarjeta en Para mergear.

## Cómo probar

- `node --test packages/mission-board/mods/mission-board/*.test.mjs`.
- `scripts/sync.sh`, `herdr-app check ~/.config/herdr-app/mods/mission-board` y `herdr-app do mod.open --name mission-board`, después `herdr-app shot`.
- Para la ventana desacoplada, `HERDR_APP_HOME=<home>/../herdr-board herdr-app status` y `herdr-app shot` con ese mismo home.
