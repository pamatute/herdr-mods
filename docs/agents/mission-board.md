# mission-board

Notas para agentes. Lo que ve la persona está en `docs/mission-board.md`.

## Archivos

| Archivo | Qué hace |
|---|---|
| `main.js` | La vista. Encuentra repos, programa las lecturas, junta los datos en tarjetas y dibuja tablero, lista y PRs. También abre y cierra la ventana desacoplada |
| `plan.js` | La ventana del plan. La misma vista del mod la usa cuando recibe `props().plan`: titular, agentes, línea de tiempo, navegación y evolución por task |
| `model.js` | Funciones puras: estado de cada tarjeta, título y fecha del plan, unión de planes con PRs, grupos de PRs y bloqueos |
| `read.js` | Lecturas con un `run` inyectado: un `sh` por checkout que junta planes, ledgers y el lock, `git worktree list`, `gh pr list` y `linkedCwds`, que vincula agentes de otra carpeta con un plan. No importa `herdr`, así los tests le pasan un falso |
| `model.test.mjs`, `read.test.mjs` | Tests de los dos módulos puros |
| `board.svg` | Ícono para un botón que abra el board |

## Estado

- `localStorage` `mission-board.view`: la vista elegida (`board`, `list` o `prs`).
- Las secciones plegadas viven en memoria y arrancan con Planificado y Borradores plegados.
- La prop `plan` marca una copia abierta como ventana del plan (`openOverlay` con `kind: "window"` y `key: "mission-board-plan"`). Trae ruta del plan, worktree, checkout principal, carpeta del ledger y el PR. Esa copia no lee repos, solo su plan y su ledger.
- `this.linked` guarda, por `<checkout>:<slug>`, las carpetas de agentes vinculados. Se recalcula cada 30 s y solo para planes con movimiento en las últimas dos horas.
- El home desacoplado guarda en `main-home` la ruta del home principal. La ventana del plan la usa para llevar al agente en la ventana principal.
- `this.side` es la `PlanWindow` embebida: Ver plan la abre en una columna a la derecha del board (`openSide`), con Cerrar y Desacoplar (`closeSide`, `detachSide`, que abre la ventana con `openPlan`). Con `onClose` la ventana libera con `dispose()` todo lo que registró en `tracker()` (timers, tareas, watchers) y cada `load` descarta su resultado si cambió su `gen`.
- La prop `detached: true` marca la copia de la ventana desacoplada. Esa copia no muestra Desacoplar y sí Cerrar.
- El home desacoplado es la carpeta hermana `herdr-board` del home principal (`appHome()`), con `layouts/board.json`, `shared.json`, `settings.json` y `themes/`, que `DETACH_SH` crea si faltan.

## Ritmo de lectura

- Un timer cada 3 s decide. Lee repos cada 10 s y PRs cada 60 s, y además cuando cambia algo en una carpeta vigilada con `watchFolder`.
- Si el bloque no se ve, nada se lee (`this.away`). Se ve si la ventana es visible y, cuando el board es parte del layout, si ningún nodo lo esconde. Una copia abierta como overlay o desacoplada cuenta siempre como visible.
- Un repo sin PRs leídos dispara la lectura de PRs aunque no hayan pasado 60 s. Los spaces llegan unos segundos después de abrir la ventana y la primera lectura puede no ver ningún repo.

## Comportamiento a conservar

- **Nada pesado en `render`.** Títulos, estados y ledgers se calculan en `collect()` cuando cambian los datos. `cards(now)` solo cruza con las terminales. Con regex en el render Herdr cortaba la vista con "This view could not be re-rendered".
- **El `sh` de `read.js` recorta los planes.** Solo viajan frontmatter, el primer título, las líneas de task y la marca de cada checkbox. Con los planes completos un repo grande llenaba la memoria del mod.
- **Desacoplar copia, no enlaza.** El mod se copia con `rsync` al home desacoplado porque Herdr no recarga un mod que llega por symlink.
- **Cerrar mata por PID.** `window.close` deja el proceso de la segunda instancia vivo y sin ventana, y ese proceso no deja abrir otra. Cerrar y Desacoplar terminan el proceso dueño del socket del home desacoplado, por su PID exacto (`lsof -t`), nunca por nombre.
- **Los checkboxes viajan sin texto.** El `sh` imprime de cada step solo `- [x]` o `- [ ]`, para contar steps sin traer el plan completo. Con el texto, AI OS solo pesaba 1,2 MB.
- **Controles que frenan el arrastre.** La ventana del plan se arrastra con cualquier click que el mod no frene, así que cada botón llama a `cx.stop_propagation()` en `on_mouse_down` (`PlanWindow.button`).
- **Vínculo por sesión, no por carpeta.** El orquestador de superpowers suele correr en otra carpeta que el worktree del plan. `linkedCwds` busca el slug en las sesiones recientes de Claude Code de cada carpeta candidata. Codex y otros agentes solo se vinculan por carpeta.
- **Un PR ready gana sobre el status del plan.** El plan suele cerrarse en la rama antes del merge, así que un PR abierto y no draft pone la tarjeta en Para mergear.

## Cómo probar

- `node --test packages/mission-board/mods/mission-board/*.test.mjs`.
- `scripts/sync.sh`, `herdr-app check ~/.config/herdr-app/mods/mission-board` y `herdr-app do mod.open --name mission-board`, después `herdr-app shot`.
- Para la ventana desacoplada, `HERDR_APP_HOME=<home>/../herdr-board herdr-app status` y `herdr-app shot` con ese mismo home.
