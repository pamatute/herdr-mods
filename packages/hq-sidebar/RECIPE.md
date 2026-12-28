# HQ Sidebar

Una barra lateral que reemplaza Spaces y Agents. Muestra quién te necesita, tus proyectos con sus sesiones descriptas por lo que hacen, y un historial de lo que terminó.

## Qué se ve

- **Te necesitan.** Las sesiones bloqueadas y las que te dejaron un pedido explícito, con el motivo.
- **Proyectos.** Una fila por space, el de actividad más reciente primero, con un punto y un número por estado de sus sesiones. La flecha despliega las sesiones. Las que están idle hace más de 2 horas van a "en pausa".
- **Buscador.** Un campo fijo arriba que filtra los proyectos.
- **Historial.** Cuántas sesiones se cerraron hoy. Un click abre la lista.

## Cómo se comporta

- Lee las fichas de sesión de la carpeta de la prop `flota`, por defecto `~/.local/share/flota`. Sin fichas igual muestra los agentes de Herdr.
- Un click en una sesión te lleva a su terminal. El ＋ crea un space en esta máquina.
- Arrastrar un proyecto a una de las tres primeras filas lo fija ahí. Un click en el pin lo suelta.
- Con el mouse encima, las filas no cambian de lugar.
- Ordena la navegación de agentes. Primero va lo que te necesita.

## Atención

Las fichas las escribe el plugin `go-workflow` de Claude Code. Sin ese plugin, cada sesión aparece como "sin describir". Necesita `gh` con sesión iniciada para mostrar los PRs.

## Listo cuando

Reemplazá el bloque de Spaces y Agents de tu layout por `{ "mod": "hq-sidebar" }`. Después abrí una sesión de Claude y fijate que aparezca bajo su space.
