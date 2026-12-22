# herdr-mods

Mods para la app de escritorio de [Herdr](https://herdr.dev) pensados para trabajar con varios agentes en varios repos a la vez. Muestran qué plan está en qué estado, qué PR te espera y cuál se trabó, sin salir de Herdr.

## Qué hay

Cada mod tiene su página con todo lo que hace.

| Mod | En corto | ID |
|---|---|---|
| [Mission Board](docs/mission-board.md) | Los planes y PRs de todos los repos abiertos, en sesiones, planes o PRs, con marcas de planes hechos u obsoletos, con una ventana aparte para otro monitor | `mission-board` |
| [HQ Sidebar](docs/hq-sidebar.md) | Una barra lateral con quién te necesita, tus proyectos con sus sesiones y el historial de lo que terminó | `hq-sidebar` |
| [PR Alert](docs/pr-alert.md) | Una línea en la barra de estado con tus PRs abiertos y un aviso cuando uno se abre o queda listo para mergear | `pr-alert` |

## Requisitos

- Herdr desktop en macOS. El board usa `lsof`, `rsync` y el `stat` de macOS.
- [`gh`](https://cli.github.com) con sesión iniciada (`gh auth login`), para los PRs.
- El Mission Board lee planes con la convención de [superpowers](https://github.com/obra/superpowers), `ai_docs/plans/*.md` en cada repo. Sin esos archivos igual muestra los PRs.

## Instalar

Con [herdr-pkg](https://github.com/manastalukdar/herdr-pkg), que después avisa cuando hay versiones nuevas. Sin `--yes` muestra qué hace el paquete antes de instalarlo:

```sh
python3 ~/.config/herdr-app/mods/pkg/pkg.py install pamatute/herdr-mods/packages/mission-board
python3 ~/.config/herdr-app/mods/pkg/pkg.py install pamatute/herdr-mods/packages/pr-alert
python3 ~/.config/herdr-app/mods/pkg/pkg.py install pamatute/herdr-mods/packages/hq-sidebar
```

A mano, clonando el repo:

```sh
git clone https://github.com/pamatute/herdr-mods
cd herdr-mods
scripts/sync.sh
```

`scripts/sync.sh` copia cada mod de `packages/*/mods/` al home de Herdr (`~/.config/herdr-app`, o `HERDR_APP_HOME`). No toca otros mods.

Después de instalar, cada página dice cómo sumar el mod a tu layout.

## Desarrollar

Ver [AGENTS.md](AGENTS.md). En corto, se edita en `packages/`, se copia con `scripts/sync.sh` y se prueba en Herdr. Los hooks se activan una vez por clon:

```sh
git config core.hooksPath .githooks
```

`post-merge` sincroniza después de cada pull. `pre-push` corre los tests y frena si el home no tiene lo mismo que el checkout.

## Licencia

Apache 2.0. La estructura del repo sigue a [herdr-powertools](https://github.com/stefanoginella/herdr-powertools).
