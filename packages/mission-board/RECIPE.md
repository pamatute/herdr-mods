# Mission Board

Los planes y PRs de todos los repos abiertos en Herdr, en las pestañas Sesiones, Planes y PRs, con una ventana aparte para otro monitor.

## Qué se ve

Un título con el resumen de repos, planes y PRs, un selector Sesiones, Planes y PRs (con Tablero o Lista dentro de Planes), y el botón Desacoplar. Debajo, una franja con locks, datos viejos y worktrees para limpiar. El tablero tiene una columna por estado (Te necesita, Para mergear, Trabajando, Pausado, Planificado, Hecho) y esconde las vacías. Cada tarjeta muestra repo, título, avance, fecha y PR con el color de sus checks. Los planes que parecen hechos, para auditar u obsoletos llevan una marca. Props opcionales: `flota`, `staleDays`, `idleDays` y `auditPrompt` (con `{repo}` y `{planes}`), que suma el botón de auditar.

## Cómo se comporta

- Lee los spaces locales que son checkouts de git, sus worktrees, `ai_docs/plans/*.md`, el ledger de superpowers y `gh pr list`.
- Solo lee mientras se ve.
- Un click en una tarjeta va a la terminal del worktree. Un click en un PR lo abre en el navegador.
- Desacoplar abre una segunda instancia de Herdr con un layout que solo tiene el board.

## Atención

Solo macOS. Necesita `gh` con sesión iniciada. El tablero depende de la convención de planes de superpowers, y sin ella solo funciona la pestaña PRs.

## Listo cuando

Abrí el board con `herdr-app do mod.open --name mission-board`, pasá por las tres pestañas y abrí un PR desde la pestaña PRs. Tocá Desacoplar, llevá la ventana a otro monitor y cerrala con Cerrar.
