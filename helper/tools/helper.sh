#!/bin/bash
# Помощник Card Studio для Mac и Linux. Всё лежит в ~/.card-studio-helper, в систему ничего не ставится.
set -e
site=$1; base="$HOME/.card-studio-helper"; mkdir -p "$base/lib"; cd "$base"
for f in bridge vendors mcp log; do curl -fsSL "${site}helper/lib/$f.mjs" -o "lib/$f.mjs"; done
ok() { command -v node >/dev/null && node -e 'process.exit(+process.versions.node.split(".")[0]<20?1:0)'; }
[ -x .node/bin/node ] && export PATH="$base/.node/bin:$PATH"
if ! ok; then
  echo "Первый запуск: скачиваю Node.js, это около минуты..."
  from=https://nodejs.org/dist/latest-v24.x
  os=$(uname -s | tr '[:upper:]' '[:lower:]'); arch=x64; case "$(uname -m)" in arm64|aarch64) arch=arm64;; esac
  tmp=$(mktemp -d); line=$(curl -fsSL "$from/SHASUMS256.txt" | grep -E "node-v[0-9.]+-$os-$arch\.tar\.gz$"); name=${line##* }
  curl -fsSL "$from/$name" -o "$tmp/$name"; (cd "$tmp" && echo "$line" | shasum -a 256 -c - >/dev/null)
  rm -rf .node; mkdir .node; tar -xzf "$tmp/$name" -C .node --strip-components 1; rm -rf "$tmp"
  export PATH="$base/.node/bin:$PATH"
fi
SECRETS_DIR="$base/.secrets" exec node lib/bridge.mjs "$site"
