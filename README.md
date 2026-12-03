# agy-cli_tools

面向 **Google Antigravity CLI (`agy`)** 的轻量中文单行底部状态栏与效率工具一键安装包（零运行期依赖，内置安装 [`agy-fast`](https://github.com/INK-Q/agy-fast)）。

## 核心功能

- **严格单行中文状态栏**：按终端宽度在 4 档布局间自适应精简，不折行、不占用额外对话空间。
- **详细 Token 与上下文监控**：实时显示上下文窗口占比（按 60%/80% 绿/黄/红预警）、已用/上限 Token、累计输入与输出 Token。
- **缓存命中率**：优先读取本轮 `current_usage` 命中率（`cache_read / (input + cache_read + cache_write)`），恢复历史会话且尚未新发请求时自动回退读取 `transcript.jsonl` 整段会话命中率。
- **三层费用估算（解决订阅账号不显示费用问题）**：
  1. 若 `agy` 原生上报了 `cost.total_usd`，直接显示原生费用（如 `$0.4213`）。
  2. 原生未上报 `cost` 时（例如 Google Account 订阅配额模式），自动解析 `transcript.jsonl` 按模型与缓存命中逐轮精确套用官方 API 公开单价，并以 `~$X.XX` 标明为本地估算参考费用。
  3. 尚无转录文件或新会话刚起步时，兜底基于 `context_window` 进行估算。
- **5 小时 + 周限额分项显示**：根据当前使用模型自动匹配对应模型组（Gemini 组 `gemini-5h` / `gemini-weekly` 或 Claude/GPT 组 `3p-5h` / `3p-weekly`），清晰区分 `5h` 与 `周` 剩余配额。
- **随同安装 `agy-fast`**：一键脚本会自动同时安装 [`INK-Q/agy-fast`](https://github.com/INK-Q/agy-fast)（批量搜索、原子编辑、符号大纲、并发检查与启动快照加速），也支持跳过参数单独安装状态栏。

---

## 一键安装（多平台）

> 环境要求：已安装 Node.js `>= 18`（若需完整使用 `agy-fast` 建议 `>= 20`），或已安装 Antigravity（内置 `agy-node`）。

### macOS / Linux / WSL

```sh
curl -fsSL https://raw.githubusercontent.com/kernel-t4sk/agy-cli_tools/main/install.sh | sh
```

如仅安装状态栏、跳过 `agy-fast`：

```sh
curl -fsSL https://raw.githubusercontent.com/kernel-t4sk/agy-cli_tools/main/install.sh | sh -s -- --skip-agy-fast
```

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/kernel-t4sk/agy-cli_tools/main/install.ps1 | iex
```

如仅安装状态栏、跳过 `agy-fast`（克隆仓库后执行）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -SkipAgyFast
```

---

## 安装后如何开启（只需设置一次，永久自动生效）

安装脚本不会强制篡改你的个人配置。安装完成后，在任意 `agy` CLI 会话中执行**一次**对应系统的命令即可写入 `~/.gemini/antigravity-cli/settings.json` 并立即生效；之后所有新建对话、切换项目或重开终端都会自动加载：

- **macOS / Linux / WSL**：
  ```text
  /statusline ~/.local/bin/agy-statusline
  ```
- **Windows**：
  ```text
  /statusline ~/.local/bin/agy-statusline.cmd
  ```

### 常用控制命令

- 临时关闭 / 重新开启：`/statusline off`、`/statusline on`
- 删除配置并恢复默认状态栏：`/statusline delete`
- **保留默认栏并叠加显示**：在 `~/.gemini/antigravity-cli/settings.json` 的 `statusLine` 对象中加入 `"stack_with_default": true`
- **激活 `agy-fast`**：安装完成后新开一个 `agy` CLI 会话即可自动加载其 MCP 工具与 `SessionStart` 钩子。

---

## 显示效果预览

- **宽终端（完整单行）**：
  ```text
  Gemini 4 Argon (Medium) [规划] | 上下文 14.2% (149.3K/1.05M) | Token 入88.2K 出61.1K | 缓存 24.8% (20.9K) | 费用 ~$0.421 | 5h 87% 周 97%
  ```
- **中等终端**：
  ```text
  Gemini 4 Argon (Medium) | 上下文 14.2% | 入88.2K 出61.1K | 缓存 24.8% | ~$0.421 | 5h:87% 周:97%
  ```
- **窄终端**：
  ```text
  上下文14.2% | 入88.2K/出61.1K | 缓24.8% | ~$0.421 | 5h:87% 周:97%
  ```

---

## 卸载

- **macOS / Linux / WSL**（可加 `--with-agy-fast` 一并卸载 `agy-fast`）：
  ```sh
  curl -fsSL https://raw.githubusercontent.com/kernel-t4sk/agy-cli_tools/main/uninstall.sh | sh
  ```
- **Windows PowerShell**（克隆后可加 `-WithAgyFast`）：
  ```powershell
  irm https://raw.githubusercontent.com/kernel-t4sk/agy-cli_tools/main/uninstall.ps1 | iex
  ```

卸载后请在 `agy` CLI 中执行 `/statusline delete` 恢复默认状态栏。
