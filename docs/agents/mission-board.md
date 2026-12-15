# mission-board

Notas para agentes. Lo que ve la persona está en `docs/mission-board.md`.

## Archivos

| Archivo | Qué hace |
|---|---|
| `main.js` | La vista. Encuentra repos, programa las lecturas, junta los datos en tarjetas y dibuja tablero, lista y PRs. También abre y cierra la ventana desacoplada |
| `model.js` | Funciones puras: estado de cada tarjeta, título y fecha del plan, unión de planes con PRs, grupos de PRs y bloqueos |
| `read.js` | Lecturas con un `run` inyectado: un `sh` por checkout que junta planes, ledgers y el lock, `git worktree list` y `gh pr list`. No importa `herdr`, así los tests le pasan un falso |
| `model.test.mjs`, `read.test.mjs` | Tests de los dos módulos puros |
| `board.svg` | Ícono para un botón que abra el board |

## Estado

- `localStorage` `mission-board.view`: la vista elegida (`board`, `list` o `prs`).
- Las secciones plegadas viven en memoria y arrancan con Planificado y Borradores plegados.
- La prop `detached: true` marca la copia de la ventana desacoplada. Esa copia no muestra Desacoplar y sí Cerrar.
- El home desacoplado es la carpeta hermana `herdr-board` del home principal (`appHome()`), con `layouts/board.json`, `shared.json`, `settings.json` y `themes/`, que `DETACH_SH` crea si faltan.

## Ritmo de lectura

- Un timer cada 3 s decide. Lee repos cada 10 s y PRs cada 60 s, y además cuando cambia algo en una carpeta vigilada con `watchFolder`.
- Si el bloque no se ve, nada se lee (`this.away`). Se ve si la ventana es visible y, cuando el board es parte del layout, si ningún nodo lo esconde. Una copia abierta como overlay o desacoplada cuenta siempre como visible.
- Un repo sin PRs leídos dispara la lectura de PRs aunque no hayan pasado 60 s. Los spaces llegan unos segundos después de abrir la ventana y la primera lectura puede no ver ningún repo.

## Comportamiento a conservar

- **Nada pesado en `render`.** Títulos, estados y ledgers se calculan en `collect()` cuando cambian los datos. `cards(now)` solo cruza con las terminales. Con regex en el render Herdr cortaba la vista con "This view could not be re-rendered".
- **El `sh` de `read.js` recorta los planes.** Solo viajan frontmatter, el primer título y las líneas de task. Con los planes completos un repo grande llenaba la memoria del mod.
- **Desacoplar copia, no enlaza.** El mod se copia con `rsync` al home desacoplado porque Herdr no recarga un mod que llega por symlink.
- **Cerrar mata por PID.** `window.close` deja el proceso de la segunda instancia vivo y sin ventana, y ese proceso no deja abrir otra. Cerrar y Desacoplar terminan el proceso dueño del socket del home desacoplado, por su PID exacto (`lsof -t`), nunca por nombre.
- **Un PR ready gana sobre el status del plan.** El plan suele cerrarse en la rama antes del merge, así que un PR abierto y no draft pone la tarjeta en Para mergear.

## Cómo probar

- `node --test packages/mission-board/mods/mission-board/*.test.mjs`.
- `scripts/sync.sh`, `herdr-app check ~/.config/herdr-app/mods/mission-board` y `herdr-app do mod.open --name mission-board`, después `herdr-app shot`.
- Para la ventana desacoplada, `HERDR_APP_HOME=<home>/../herdr-board herdr-app status` y `herdr-app shot` con ese mismo home.
