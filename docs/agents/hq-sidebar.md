# hq-sidebar

Notas para agentes. Lo que ve la persona está en `docs/hq-sidebar.md`. La spec es `ai_docs/specs/hq-sidebar.md`.

## Archivos

| Archivo | Qué hace |
|---|---|
| `main.js` | La vista. La copia sin props `header`, `mini` ni `historial` es la coordinadora: lee, publica `setAgentOrder`, `space.colors` y `hq.snapshot`, y dibuja. Con `historial` dibuja el overlay del historial |
| `model.js` | Funciones puras: validar fichas, unir fichas con agentes, te necesitan, pausa, proyectos, actividad, fijados, destino del arrastre, filas de la lista, filtro, colores faltantes y snapshot |
| `read.js` | Lecturas con un `run(command, args, opts)` inyectado, la firma de `exec`. Fichas e historial por un `python3` fijo que devuelve una sola línea JSON, PR por rama, avance del plan y contexto |
| `layout.js` | Armado y reconciliación del layout `hq-proyecto`, y `escribirProyecto`, la única escritura de ese archivo, con hash guardado y `writeTextFile` condicional |
| `model.test.mjs`, `read.test.mjs`, `layout.test.mjs`, `main.test.mjs` | Tests. `read.test.mjs` corre también contra `execFile` real. `main.test.mjs` dibuja la vista con dobles de `herdr`, `gpui-kit` y `gpui-base`, también las copias `header`, `mini` e `historial`, que `herdr-app check` no cubre porque corre sin props |

## Estado

- En memoria: fichas, caché del historial por mtime, caché de PRs por `repo#rama`, los grupos "en pausa" abiertos, y la lista dibujada (`filas`, `navegacion`, `datos`).
- `shared("hq.fijados")`: tres lugares, cada uno con el id de un space o `null`. `shared("hq.actividad")`: última actividad por id de space. Un id se borra solo cuando su máquina está en `ready` y el space ya no existe.
- `localStorage` `desplegados`: los proyectos abiertos. La clave vieja `plegados` se borra al iniciar.
- `shared("hq.snapshot")`: lo que leen las cabeceras de la vista de proyecto. `localStorage` es por mod y props, así que las cabeceras no ven el de la coordinadora.
- `shared("space.colors")`: solo se agregan colores a spaces locales que no tienen. Nunca se borran entradas, porque pueden ser de otras máquinas.

## Vista de proyecto

- Un click en un proyecto con sesiones activas escribe `layouts/hq-proyecto.json` (copia del layout de origen con `main` reemplazado) y hace `layout.switch`. El layout de la persona nunca se toca.
- `localStorage` de la coordinadora: `hq.origen` (nunca `hq-proyecto`), `hq.vista` (`{ space, columnas, ts }`) y `hq.hash`. Origen y vista se guardan recién después de escribir bien, y se reponen si el switch falla.
- La coordinadora del layout `hq-proyecto` espera `machines()` en `ready`, reconcilia las columnas con las sesiones vivas y vuelve al origen si la vista o el space ya no existen.
- Cabeceras (`header`) y minis (`mini`) dibujan desde `hq.snapshot`. Una mini pide el intercambio con `setShared("hq.swap", addr)`. El comando `hq-sidebar.volver` vuelve al origen. Entrar a la vista selecciona primero el space del proyecto, y `reconciliarVista` guarda la tab activa en `vista.pestana` y vuelve sola cuando cambia. cmd+click (`e.modifiers.platform`) arma la vista con modo `elegidas` y space `*`, y `vivasElegidas` saca las cerradas.
- Si `hq-proyecto.json` no tiene la huella guardada (`hq.hash`), no se pisa y aparece un aviso. `huella` ignora los bloques de terminal, el orden de claves y el formato, porque Herdr reescribe el archivo sin el bloque cuando se cierra una terminal.

## Ritmo

- Cada 3 s compara una firma de `agents()` y `spaces()` y, si cambió, recalcula.
- Cada 15 s relee fichas y vuelve a pedir el `watchFolder` si se cayó. `watchFolder` también relee.
- Cada 60 s consulta PRs, planes y contexto, solo de las sesiones con ficha.

## Comportamiento a conservar

- **La lista se dibuja desde `this.filas`.** Congelar es no reemplazarla. `aplicarLista` decide, y mientras está congelada tampoco se publica `setAgentOrder`. Los datos de cada fila sí se actualizan, con `refrescarDatos`. Lo que hace la persona usa `forzar`.
- **Las filas son hijos directos de `hq-scroll`.** El índice de `this.filas` es el que recibe `scroll_to_item`.
- **La actividad no retrocede y una fecha futura no cuenta.** Otra máquina puede tener el reloj adelantado.
- **El destino del arrastre sale de las filas que se ven**, no del orden recalculado.
- **No se llama a `space.move`.** El orden de la barra es propio.
- **Efectos solo fuera de `check`.** `herdr-app check` corre `init()` de verdad, así que todo `setShared`, `setAgentOrder` y `exec` va detrás de `checking()`.
- **Rutas como argumentos.** Nunca interpolar rutas en un `sh -c`. Las carpetas pueden tener espacios y apóstrofes.
- **Fichas multilínea.** Las fichas se escriben indentadas. Leerlas por línea las corta, por eso el `python3` devuelve todo en un JSON.
- **La ficha de una terminal es la de `creada` más nueva.** Una sesión vieja que se sigue actualizando no tapa a la nueva.
- **Una sesión con `espera` nunca va a pausa.**
- **Ir a una sesión es `pane.focus`, no `agent.focus`.** `agent.focus` solo elige el agente de un bloque `agent` y no cambia de space ni de tab. Si la vista de proyecto está activa, primero se vuelve al origen.
