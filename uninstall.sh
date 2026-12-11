#!/usr/bin/env bash
set -euo pipefail

plugins="${AGY_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"
dst="$plugins/agy-kanban"

if [ ! -e "$dst" ]; then
  echo "未安装"
  exit 0
fi

rm -rf "$dst"
echo "已移除 $dst"
