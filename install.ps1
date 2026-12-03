param(
  [switch]$SkipAgyFast
)

$ErrorActionPreference = 'Stop'

$Repo = if ($env:AGY_CLI_TOOLS_REPO) { $env:AGY_CLI_TOOLS_REPO } else { 'kernel-t4sk/agy-cli_tools' }
$Ref = if ($env:AGY_CLI_TOOLS_REF) { $env:AGY_CLI_TOOLS_REF } else { 'main' }

function Find-NodeRuntime {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) {
    $ver = & $cmd.Source -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" 2>$null
    if ($LASTEXITCODE -eq 0) { return $cmd.Source }
  }
  $agyNode = Join-Path $env:APPDATA 'Antigravity\bin\agy-node.cmd'
  if (Test-Path $agyNode) { return $agyNode }
  return $null
}

$NodeBin = Find-NodeRuntime
if (-not $NodeBin) {
  Write-Error '未检测到可用的 Node.js（需要 >= 18，建议 >= 20）或 Antigravity 内置 agy-node.cmd。'
  exit 1
}

$ShareDir = Join-Path $env:USERPROFILE '.local\share\agy-statusline'
$BinDir = Join-Path $env:USERPROFILE '.local\bin'
$Wrapper = Join-Path $BinDir 'agy-statusline.cmd'

New-Item -ItemType Directory -Force -Path $ShareDir | Out-Null
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

$LocalRender = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'statusline\render.mjs' } else { '' }
$LocalPricing = if ($PSScriptRoot) { Join-Path $PSScriptRoot 'statusline\pricing.mjs' } else { '' }

if ($LocalRender -and (Test-Path $LocalRender) -and (Test-Path $LocalPricing)) {
  Copy-Item -Force $LocalRender (Join-Path $ShareDir 'render.mjs')
  Copy-Item -Force $LocalPricing (Join-Path $ShareDir 'pricing.mjs')
} else {
  $BaseUrl = "https://raw.githubusercontent.com/$Repo/$Ref/statusline"
  Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/render.mjs" -OutFile (Join-Path $ShareDir 'render.mjs')
  Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/pricing.mjs" -OutFile (Join-Path $ShareDir 'pricing.mjs')
}

$CmdContent = @'
@echo off
setlocal
set "RENDER=%USERPROFILE%\.local\share\agy-statusline\render.mjs"
where node >nul 2>nul
if %ERRORLEVEL%==0 (
  node "%RENDER%"
  exit /b %ERRORLEVEL%
)
if exist "%APPDATA%\Antigravity\bin\agy-node.cmd" (
  call "%APPDATA%\Antigravity\bin\agy-node.cmd" "%RENDER%"
  exit /b %ERRORLEVEL%
)
exit /b 0
'@
Set-Content -Path $Wrapper -Value $CmdContent -Encoding ASCII

Write-Host "[1/2] 已安装中文单行状态栏到 $Wrapper"
$SampleJson = '{"model":{"display_name":"Gemini 4 Neon (High)"},"cycle_mode":"plan","context_window":{"total_input_tokens":88244,"total_output_tokens":61074,"context_window_size":1048576,"used_percentage":14.24,"current_usage":{"input_tokens":63382,"output_tokens":346,"cache_creation_input_tokens":0,"cache_read_input_tokens":20857}},"quota":{"gemini-5h":{"remaining_fraction":0.87},"gemini-weekly":{"remaining_fraction":0.97}},"terminal_width":140}'
$Preview = $SampleJson | & cmd.exe /c "`"$Wrapper`""
Write-Host "自检预览: $Preview"

if (-not $SkipAgyFast) {
  Write-Host "`n[2/2] 正在安装 agy-fast (https://github.com/INK-Q/agy-fast) ..."
  try {
    Invoke-RestMethod -Uri 'https://raw.githubusercontent.com/INK-Q/agy-fast/main/install.ps1' | Invoke-Expression
  } catch {
    Write-Warning "agy-fast 自动安装失败，可稍后手动执行：npx -y agy-fast install"
  }
} else {
  Write-Host "`n[2/2] 已跳过安装 agy-fast（-SkipAgyFast）。"
}

Write-Host @'

==================================================
安装完成！按以下提示开启：

1. 在 agy CLI 对话框中输入一次即可永久生效（无需每个新任务重复设置）：
   /statusline ~/.local/bin/agy-statusline.cmd

2. 常用状态栏控制命令：
   - 暂停 / 恢复：/statusline off  |  /statusline on
   - 恢复默认栏：/statusline delete
   - 若想在默认状态栏下方叠加显示，可在 %USERPROFILE%\.gemini\antigravity-cli\settings.json 的 statusLine 中加入 "stack_with_default": true

3. 请新开一个 agy CLI 会话，使 agy-fast 的 MCP 工具与 SessionStart 钩子立即激活。
==================================================
'@
