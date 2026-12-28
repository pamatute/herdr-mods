# HQ Sidebar

Una barra lateral para trabajar con muchas sesiones de agentes a la vez. Reemplaza las listas de Spaces y Agents por tres secciones:

| Sección | Qué muestra |
|---|---|
| Te necesitan | Sesiones bloqueadas, por ejemplo esperando un permiso, y sesiones cuya ficha tiene `espera`, con el motivo |
| Proyectos | Una fila por space, el de actividad más reciente primero. Se despliega con la flecha y muestra sus sesiones vivas. Las que llevan más de `horas_pausa` sin actividad van a "en pausa · N" |
| Historial | Sesiones cerradas hoy. Un click abre la lista de hoy, 7 días y 30 días, con su resumen |

"Te necesitan" muestra tres sesiones y "ver N más" abre el resto.

## Encontrar un proyecto

- **La fila.** Un punto con número por cada estado de sus sesiones, cuántas hay en pausa y hace cuánto fue la última actividad. En una barra angosta se van primero el tiempo y después la pausa.
- **Buscar.** El campo de arriba filtra por nombre, carpeta o máquina, sin importar acentos ni mayúsculas. Flechas para elegir, Enter para abrir y Escape para limpiar. También está en la paleta como "HQ: buscar proyecto". Para darle un atajo, sumá `"cmd-shift-f": "hq-sidebar.buscar"` a `global` en `keys.json`.
- **Fijar.** Arrastrá un proyecto a una de las tres primeras filas y queda ahí. Una línea y "Fijar en N" muestran dónde cae. Con los tres lugares ocupados se suelta el de la fila 3. Para soltarlo, click en el pin o arrastralo de la cuarta fila para abajo.
- **La lista no se mueve bajo el mouse.** Con el puntero encima, los datos se actualizan pero las filas esperan a que salgas, o a que pasen 30 segundos sin moverlo.

El orden de la barra no cambia el de Herdr. `ctrl+1` a `ctrl+9` siguen el orden de Herdr.

## Vista de proyecto

Un click en un proyecto abre su space y pone todas sus sesiones activas lado a lado, cada una con una cabecera: estado, qué hace, en qué anda o qué espera, el pedido `PD-n`, el PR, el avance del plan y el contexto usado. La prop `maquinas_proyectos` (lista de nombres de máquina) muestra los spaces de esas máquinas en la misma lista, con el nombre de la máquina al lado. Si una no está conectada aparece un aviso arriba. Las demás máquinas remotas van en Servidores, con su estado, CPU y RAM de machine-stats, y un click abre su space o uno nuevo. Con cmd+click en sesiones, de cualquier proyecto, armás la misma vista con las que elijas, y otro cmd+click en una elegida la saca. Elegir otra tab, otro space o una sesión vuelve a tu layout, igual que "HQ: volver al layout anterior" en la paleta. Tu layout no se modifica: la vista usa uno aparte, `hq-proyecto`.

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

- De otras máquinas solo muestra como proyectos las de `maquinas_proyectos`.
- El contexto usado solo se muestra para los modelos con una ventana conocida.
