#!/bin/sh
set -eu

WITH_AGY_FAST=0

for arg in "$@"; do
  case "$arg" in
    --with-agy-fast) WITH_AGY_FAST=1 ;;
    -h|--help)
      cat <<'EOF'
用法: uninstall.sh [--with-agy-fast]

选项:
  --with-agy-fast   同时移除 ~/.gemini/config/plugins/agy-fast
EOF
      exit 0
      ;;
    *)
      printf '未知参数: %s\n' "$arg" >&2
      exit 1
      ;;
  esac
done

rm -f "$HOME/.local/bin/agy-statusline"
rm -rf "$HOME/.local/share/agy-statusline"
printf '已移除 agy-statusline 脚本与运行文件。\n'

if [ "$WITH_AGY_FAST" -eq 1 ]; then
  rm -rf "$HOME/.gemini/config/plugins/agy-fast"
  printf '已移除 ~/.gemini/config/plugins/agy-fast。\n'
fi

printf '提示：请在 agy CLI 中执行 /statusline delete 以恢复默认状态栏。\n'
