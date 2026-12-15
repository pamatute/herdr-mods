#!/bin/sh
# Copia los mods de packages/ al home de Herdr como archivos reales, nunca symlinks: Herdr no
# recarga un mod cuyo archivo cambia detrás de un link. Con --check solo compara y falla si difieren.
repo=$(cd "$(dirname "$0")/.." && pwd)
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
dry=; [ "$1" = --check ] && dry=-n
diff=0
for dir in "$repo"/packages/*/mods/*/; do
  name=$(basename "$dir")
  out=$(rsync -rlc --delete $dry -i --exclude '*.d.ts' --exclude jsconfig.json --exclude '*.error' "$dir" "$home/mods/$name/") || exit 1
  out=$(echo "$out" | grep -Ev '^\.[a-zL]\.\.[tT]\.* ')  # solo la fecha cambió
  [ -n "$out" ] && { diff=1; echo "$name:"; echo "$out" | sed 's/^/  /'; }
done
[ -n "$dry" ] && [ "$diff" = 1 ] && { echo "El home no tiene lo mismo que el repo. Corré scripts/sync.sh."; exit 1; }
exit 0
