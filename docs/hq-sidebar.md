# HQ Sidebar

Una barra lateral para trabajar con muchas sesiones de agentes a la vez. Reemplaza las listas de Spaces y Agents por tres secciones:

| Sección | Qué muestra |
|---|---|
| Te necesitan | Sesiones bloqueadas, por ejemplo esperando un permiso, y sesiones cuya ficha tiene `espera`, con el motivo |
| Proyectos | Cada space de esta máquina con sus sesiones vivas. Las que llevan más de `horas_pausa` sin actividad van a "en pausa · N", plegado |
| Historial | Sesiones cerradas hoy. Un click abre la lista de hoy, 7 días y 30 días, con su resumen |

## Vista de proyecto

Un click en un proyecto abre su space y pone todas sus sesiones activas lado a lado, cada una con una cabecera: estado, qué hace, en qué anda o qué espera, el pedido `PD-n`, el PR, el avance del plan y el contexto usado. Los proyectos se reordenan arrastrándolos (usa `space.move`, así el orden queda en Herdr) y se pliegan con la flecha de la izquierda, que deja una línea con el conteo de activas y en pausa. La prop `maquinas_proyectos` (lista de nombres de máquina) muestra los spaces de esas máquinas como proyectos, bajo una cabecera con su estado. Las demás máquinas remotas van en Servidores, con su estado, CPU y RAM de machine-stats, y un click abre su space o uno nuevo. Con cmd+click en sesiones, de cualquier proyecto, armás la misma vista con las que elijas, y otro cmd+click en una elegida la saca. Elegir otra tab, otro space o una sesión vuelve a tu layout, igual que "HQ: volver al layout anterior" en la paleta. Tu layout no se modifica: la vista usa uno aparte, `hq-proyecto`.

## Colores

- Verde, trabajando. Amarillo, terminó o te dejó un pedido. Rojo, bloqueada. Gris, idle.
- "Sin describir" es una etiqueta. Aparece cuando la sesión no tiene ficha o la ficha todavía no dice qué hace.
- La rayita del proyecto usa el color del space.

## De dónde salen los datos

- **Fichas de sesión**, en `<flota>/fichas/*.json` y `<flota>/cerradas/*.json`. Las escribe el plugin `go-workflow`. Cada ficha dice qué hace la sesión, en qué anda y si espera algo.
- **Herdr**: agentes, terminales y spaces.
- **`gh`**: el PR de la rama de cada sesión, cada 60 s.

## Sumarlo al layout

Copiá tu layout con `layout.clone` y reemplazá el nodo con los bloques de Spaces y Agents por:

```json
{ "id": "hq", "type": "block", "content": { "mod": "hq-sidebar", "props": { "flota": "~/.local/share/flota" } } }
```

| Prop | Por defecto | Qué es |
|---|---|---|
| `flota` | `~/.local/share/flota` | Carpeta de fichas |
| `horas_pausa` | `2` | Horas sin actividad para mandar una sesión idle a "en pausa" |
| `max_columnas` | `4` | Sesiones lado a lado en la vista de proyecto |

## Límites

- Solo muestra esta máquina.
- El contexto usado solo se muestra para los modelos con una ventana conocida.
