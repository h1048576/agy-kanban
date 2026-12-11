#!/usr/bin/env bash
# 将插件拷贝到 Antigravity 的插件目录。再次运行即覆盖更新。
set -euo pipefail

src="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
plugins="${AGY_PLUGINS_DIR:-$HOME/.gemini/config/plugins}"
dst="$plugins/agy-kanban"

# 直接覆盖而不先删除: Antigravity 运行时 sidecar 的工作目录在 $dst 内, Windows 下无法删除。
mkdir -p "$dst"
cp -rf "$src/plugin.json" "$src/assets" "$src/sidecars" "$dst/"

echo "已安装: $src -> $dst"
echo '请重启 Antigravity, 然后在侧边栏 / 窗格 "+" 菜单中打开「任务」。'
