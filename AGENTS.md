# herdr-mods

Este repo guarda mods de la app de escritorio de Herdr. Es un proyecto propio, clonado fuera del home de Herdr. Herdr corre copias de sus archivos en el home (`~/.config/herdr-app`, o `HERDR_APP_HOME`), y `scripts/sync.sh` las pone ahí.

**Leer completo el manual de Herdr, `~/.config/herdr-app/AGENTS.md`, antes de cambiar algo, salvo que ya esté en contexto.** Es el manual de la versión instalada y Herdr lo reescribe en cada arranque, así que nunca se copia a este repo. Los archivos de tipos que nombra (`gpui-kit.d.ts`, `herdr.d.ts`) están al lado. Donde el manual dice "esta carpeta" se refiere al home de Herdr, no a este checkout.

## Qué hay

El código de cada mod está en `packages/<paquete>/mods/<mod>/`. herdr-pkg encuentra cualquier carpeta `mods/<mod>/` del repo, así que esa ruta es la que se instala.

**Antes de cambiar un mod, o de explicar cómo funciona, leer sus notas completas.** No se cargan con este archivo. Cada una dice qué es el mod, qué hace cada archivo, dónde guarda su estado, cómo probarlo y qué comportamiento hay que conservar.

| Mod | Qué es | Notas |
|---|---|---|
| `mission-board` | Planes y PRs de todos los repos abiertos, con una ventana desacoplada para otro monitor | `docs/agents/mission-board.md` |
| `hq-sidebar` | Barra lateral del HQ: te necesitan, proyectos con sus sesiones descriptas por las fichas e historial | `docs/agents/hq-sidebar.md` |
| `pr-alert` | Bloque de barra de estado con los PRs abiertos de una búsqueda de GitHub, y avisos | `docs/agents/pr-alert.md` |

- **Notas al día.** Un cambio en lo que hace un mod, en dónde guarda su estado o en algo de "Comportamiento a conservar" va a sus notas en el mismo cambio. Un mod nuevo suma su archivo de notas, su página en `docs/`, su `RECIPE.md` y una fila en esta tabla y en el README.
- **Solo lo que cualquiera puede instalar.** Nada de rutas, orgs, usuarios ni layouts de una persona. Lo configurable va en las props del bloque o en `localStorage`. Un layout personal se arma en el home de cada uno.
- **Un mod importa solo de su carpeta.** Si dos mods necesitan la misma función, cada uno lleva su copia.

## Trabajar acá

- `scripts/sync.sh` copia los mods al home. Desde un worktree copia solo los mods que la rama cambia respecto de `origin/main`, así una rama atrasada no pisa lo instalado. `scripts/sync.sh --check` solo compara y falla si difieren. Después de sincronizar, `herdr-app check <home>/mods/<mod>` y `herdr-app status`, y mirar con `herdr-app shot`.
- Las copias son archivos reales, nunca symlinks. Herdr recarga un mod cuando cambia un archivo de `mods/<mod>/` en el home, y un cambio detrás de un link no lo ve.
- Los tests son `*.test.mjs` al lado del código, sin imports de `herdr`: la lógica que se prueba vive en módulos puros (`model.js`, `read.js`, `prs.js`) y `main.js` solo dibuja y llama. Se corren con `node --test packages/*/mods/*/*.test.mjs`, igual que en la CI.
- Hooks en `.githooks/`, activados por clon con `git config core.hooksPath .githooks`. `post-merge` sincroniza. `pre-push` corre los tests y `sync.sh --check`. En un worktree no tocan el home.
- Arrastres de puntero y tipeo no se pueden manejar desde la shell. Decirlo cuando un cambio en esos caminos no se probó a mano.
- Los textos de la UI y la documentación van en español rioplatense.
