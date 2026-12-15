# PR Alert

Un bloque de barra de estado con los PRs abiertos de una búsqueda de GitHub y avisos cuando aparece uno o queda listo para mergear.

## Qué se ve

Un punto rojo, amarillo o verde y un resumen como `4 PRs · 1 listo · 2 checks fallando`. Con un solo PR, su estado y título.

## Cómo se comporta

- Consulta cada dos minutos mientras Herdr es la app activa.
- La búsqueda sale de la prop `query` del bloque, por defecto `involves:@me`.
- Un click abre el PR, o la lista en GitHub si hay varios.

## Atención

Necesita `gh` con sesión iniciada.

## Listo cuando

Sumá el bloque a la fila de estado, esperá la primera consulta y fijate que el resumen coincida con la búsqueda en GitHub.
