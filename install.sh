#!/bin/sh
set -eu

REPO="${AGY_CLI_TOOLS_REPO:-kernel-t4sk/agy-cli_tools}"
REF="${AGY_CLI_TOOLS_REF:-main}"
SKIP_AGY_FAST=0

for arg in "$@"; do
  case "$arg" in
    --skip-agy-fast) SKIP_AGY_FAST=1 ;;
    -h|--help)
      cat <<'EOF'
用法: install.sh [--skip-agy-fast]

选项:
  --skip-agy-fast   仅安装中文单行状态栏，跳过安装 agy-fast
EOF
      exit 0
      ;;
    *)
      printf '未知参数: %s\n' "$arg" >&2
      exit 1
      ;;
  esac
done

check_node_ver() {
  "$1" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' >/dev/null 2>&1
}

find_node() {
  for cand in \
    "$(command -v node 2>/dev/null || true)" \
    "/opt/homebrew/bin/node" \
    "/usr/local/bin/node" \
    "${ANTIGRAVITY_USER_DATA_DIR:-$HOME/Library/Application Support/Antigravity}/bin/agy-node" \
    "${ANTIGRAVITY_USER_DATA_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity}/bin/agy-node"
  do
    if [ -n "$cand" ] && [ -x "$cand" ] && check_node_ver "$cand"; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

download_file() {
  url="$1"
  dest="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$url" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$url"
  else
    printf '错误：未找到 curl 或 wget，无法下载 %s\n' "$url" >&2
    exit 1
  fi
}

NODE_BIN=$(find_node || true)
if [ -z "$NODE_BIN" ]; then
  printf '错误：未检测到可用的 Node.js（需要 >= 18，建议 >= 20）或 Antigravity 内置 agy-node。\n' >&2
  exit 1
fi

SHARE_DIR="$HOME/.local/share/agy-statusline"
BIN_DIR="$HOME/.local/bin"
WRAPPER="$BIN_DIR/agy-statusline"
mkdir -p "$SHARE_DIR" "$BIN_DIR"

SCRIPT_DIR=''
case "${0:-}" in
  */*) SCRIPT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")" 2>/dev/null && pwd || true) ;;
esac

if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/statusline/render.mjs" ] && [ -f "$SCRIPT_DIR/statusline/pricing.mjs" ]; then
  cp "$SCRIPT_DIR/statusline/render.mjs" "$SHARE_DIR/render.mjs"
  cp "$SCRIPT_DIR/statusline/pricing.mjs" "$SHARE_DIR/pricing.mjs"
else
  BASE_URL="https://raw.githubusercontent.com/$REPO/$REF/statusline"
  download_file "$BASE_URL/render.mjs" "$SHARE_DIR/render.mjs"
  download_file "$BASE_URL/pricing.mjs" "$SHARE_DIR/pricing.mjs"
fi

cat > "$WRAPPER" <<'EOF'
#!/bin/sh
NODE_BIN=$(command -v node 2>/dev/null || true)
[ -z "$NODE_BIN" ] && [ -x /opt/homebrew/bin/node ] && NODE_BIN=/opt/homebrew/bin/node
[ -z "$NODE_BIN" ] && [ -x /usr/local/bin/node ] && NODE_BIN=/usr/local/bin/node
[ -z "$NODE_BIN" ] && [ -x "$HOME/Library/Application Support/Antigravity/bin/agy-node" ] && NODE_BIN="$HOME/Library/Application Support/Antigravity/bin/agy-node"
[ -z "$NODE_BIN" ] && [ -x "${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity/bin/agy-node" ] && NODE_BIN="${XDG_CONFIG_HOME:-$HOME/.config}/Antigravity/bin/agy-node"
[ -z "$NODE_BIN" ] && exit 0
exec "$NODE_BIN" "$HOME/.local/share/agy-statusline/render.mjs"
EOF
chmod +x "$WRAPPER"

printf '[1/2] 已安装中文单行状态栏到 %s\n' "$WRAPPER"
PREVIEW=$(printf '%s' '{"model":{"display_name":"Gemini 4 Neon (High)"},"cycle_mode":"plan","context_window":{"total_input_tokens":88244,"total_output_tokens":61074,"context_window_size":1048576,"used_percentage":14.24,"current_usage":{"input_tokens":63382,"output_tokens":346,"cache_creation_input_tokens":0,"cache_read_input_tokens":20857}},"quota":{"gemini-5h":{"remaining_fraction":0.87},"gemini-weekly":{"remaining_fraction":0.97}},"terminal_width":140}' | "$WRAPPER" || true)
printf '自检预览: %s\n' "$PREVIEW"

if [ "$SKIP_AGY_FAST" -eq 0 ]; then
  printf '\n[2/2] 正在安装 agy-fast (https://github.com/INK-Q/agy-fast) ...\n'
  AGY_FAST_OK=0
  if command -v curl >/dev/null 2>&1; then
    if curl -fsSL https://raw.githubusercontent.com/INK-Q/agy-fast/main/install.sh | sh; then
      AGY_FAST_OK=1
    fi
  elif command -v wget >/dev/null 2>&1; then
    if wget -qO- https://raw.githubusercontent.com/INK-Q/agy-fast/main/install.sh | sh; then
      AGY_FAST_OK=1
    fi
  fi
  if [ "$AGY_FAST_OK" -eq 0 ]; then
    printf '提示：agy-fast 自动安装失败，可稍后手动执行：npx -y agy-fast install\n' >&2
  fi
else
  printf '\n[2/2] 已跳过安装 agy-fast（--skip-agy-fast）。\n'
fi

cat <<'EOF'

==================================================
安装完成！按以下提示开启：

1. 在 agy CLI 对话框中输入一次即可永久生效（无需每个新任务重复设置）：
   /statusline ~/.local/bin/agy-statusline

2. 常用状态栏控制命令：
   - 暂停 / 恢复：/statusline off  |  /statusline on
   - 恢复默认栏：/statusline delete
   - 若想在默认状态栏下方叠加显示，可在 ~/.gemini/antigravity-cli/settings.json 的 statusLine 中加入 "stack_with_default": true

3. 请新开一个 agy CLI 会话，使 agy-fast 的 MCP 工具与 SessionStart 钩子立即激活。
==================================================
EOF
