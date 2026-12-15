# pr-alert

Notas para agentes. Lo que ve la persona está en `docs/pr-alert.md`.

## Archivos

| Archivo | Qué hace |
|---|---|
| `main.js` | El bloque. Consulta cada dos minutos con `gh api graphql`, avisa con `notify` y dibuja punto y resumen |
| `prs.js` | Funciones puras: argumentos de la consulta, parseo, estado de cada PR, nuevos, recién listos, resumen y color |
| `prs.test.mjs` | Tests de `prs.js` |

## Estado

- La prop `query` es la búsqueda de GitHub. Sin prop usa `involves:@me`. El mod le suma `is:pr is:open draft:false`.
- La lista anterior vive en memoria. En la primera consulta no hay anterior y no avisa nada, así un reinicio no repite avisos.

## Comportamiento a conservar

- **Mismo criterio que el board.** Listo es checks en verde o sin checks, sin conflictos y sin cambios pedidos. Si cambia en uno, cambia en el otro.
- **Solo consulta con Herdr activo** (`window().active`), para no gastar el límite de la API de GitHub.
- **`gh` por PATH**, nunca con ruta fija.

## Cómo probar

- `node --test packages/pr-alert/mods/pr-alert/prs.test.mjs`.
- `scripts/sync.sh`, `herdr-app check ~/.config/herdr-app/mods/pr-alert` y `herdr-app shot` con el bloque en el layout.
