# Mission Board

Los planes y PRs de todos los repos abiertos en Herdr, en tablero, lista o PRs, con una ventana aparte para otro monitor.

## Qué se ve

Un título con el resumen de repos, planes y PRs, un selector Tablero, Lista y PRs, y el botón Desacoplar. Debajo, una franja con locks, datos viejos y worktrees para limpiar. El tablero tiene una columna por estado (Te necesita, Para mergear, Trabajando, Pausado, Planificado, Hecho) y esconde las vacías. Cada tarjeta muestra repo, título, avance, fecha y PR con el color de sus checks.

## Cómo se comporta

- Lee los spaces locales que son checkouts de git, sus worktrees, `ai_docs/plans/*.md`, el ledger de superpowers y `gh pr list`.
- Solo lee mientras se ve.
- Un click en una tarjeta va a la terminal del worktree. Un click en un PR lo abre en el navegador.
- Desacoplar abre una segunda instancia de Herdr con un layout que solo tiene el board.

## Atención

Solo macOS. Necesita `gh` con sesión iniciada. El tablero depende de la convención de planes de superpowers, y sin ella solo funciona la vista PRs.

## Listo cuando

Abrí el board con `herdr-app do mod.open --name mission-board`, pasá por las tres vistas y abrí un PR desde la vista PRs. Tocá Desacoplar, llevá la ventana a otro monitor y cerrala con Cerrar.
