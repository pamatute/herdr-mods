# PR Alert

Una línea en la barra de estado con los PRs abiertos que te importan y su estado, más un aviso de Herdr cuando aparece uno nuevo o cuando uno queda listo para mergear.

## Qué muestra

- Un punto de color. Rojo si alguno tiene checks fallando, conflictos o cambios pedidos, amarillo si alguno tiene checks corriendo, verde si todos están listos.
- Un resumen, por ejemplo `4 PRs · 1 listo · 2 checks fallando · 1 checks corriendo`. Con un solo PR muestra su estado, repo, número y título.
- Un click abre ese PR, o la búsqueda de GitHub con todos.

Consulta cada dos minutos mientras Herdr es la app activa. En la primera consulta no avisa nada, solo arma la lista.

## Qué PRs mira

Por defecto, los PRs abiertos y que no son draft donde participás (`involves:@me`). Para mirar otros, pasá una búsqueda de GitHub en las props del bloque:

```json
{ "id": "pr-alert", "type": "block", "content": { "mod": "pr-alert", "props": { "query": "org:mi-org" } }, "size": { "px": 26 } }
```

La búsqueda acepta lo mismo que la de GitHub (`org:`, `repo:`, `author:`, `review-requested:@me`). El mod le suma `is:pr is:open draft:false`.

## Sumarlo al layout

El mod no se ubica solo (`"place": "none"`). Sumá el bloque de arriba en la fila de estado de tu layout, o en cualquier fila de 26 px.

## Límites

Necesita `gh` con sesión iniciada. Trae hasta 50 PRs por consulta.
