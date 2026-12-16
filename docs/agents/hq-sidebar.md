# hq-sidebar

Notas para agentes. Lo que ve la persona está en `docs/hq-sidebar.md`. La spec es `ai_docs/specs/hq-sidebar.md`.

## Archivos

| Archivo | Qué hace |
|---|---|
| `main.js` | La vista. La copia sin props `header`, `mini` ni `historial` es la coordinadora: lee, publica `setAgentOrder`, `space.colors` y `hq.snapshot`, y dibuja. Con `historial` dibuja el overlay del historial |
| `model.js` | Funciones puras: validar fichas, unir fichas con agentes, te necesitan, pausa, proyectos, orden, colores faltantes y snapshot |
| `read.js` | Lecturas con un `run(command, args, opts)` inyectado, la firma de `exec`. Fichas e historial por un `python3` fijo que devuelve una sola línea JSON, PR por rama, avance del plan y contexto |
| `model.test.mjs`, `read.test.mjs` | Tests. `read.test.mjs` corre también contra `execFile` real |

## Estado

- En memoria: fichas, caché del historial por mtime, caché de PRs por `repo#rama`, y los grupos "en pausa" abiertos.
- `shared("hq.snapshot")`: lo que leen las cabeceras de la vista de proyecto. `localStorage` es por mod y props, así que las cabeceras no ven el de la coordinadora.
- `shared("space.colors")`: solo se agregan colores a spaces locales que no tienen. Nunca se borran entradas, porque pueden ser de otras máquinas.

## Ritmo

- Cada 3 s compara una firma de `agents()` y `spaces()` y, si cambió, recalcula.
- Cada 15 s relee fichas y vuelve a pedir el `watchFolder` si se cayó. `watchFolder` también relee.
- Cada 60 s consulta PRs, planes y contexto, solo de las sesiones con ficha.

## Comportamiento a conservar

- **Efectos solo fuera de `check`.** `herdr-app check` corre `init()` de verdad, así que todo `setShared`, `setAgentOrder` y `exec` va detrás de `checking()`.
- **Rutas como argumentos.** Nunca interpolar rutas en un `sh -c`. Las carpetas pueden tener espacios y apóstrofes.
- **Fichas multilínea.** Las fichas se escriben indentadas. Leerlas por línea las corta, por eso el `python3` devuelve todo en un JSON.
- **La ficha de una terminal es la de `creada` más nueva.** Una sesión vieja que se sigue actualizando no tapa a la nueva.
- **Una sesión con `espera` nunca va a pausa.**
