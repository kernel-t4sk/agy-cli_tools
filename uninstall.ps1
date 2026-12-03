param(
  [switch]$WithAgyFast
)

$ErrorActionPreference = 'Stop'

$Wrapper = Join-Path $env:USERPROFILE '.local\bin\agy-statusline.cmd'
$ShareDir = Join-Path $env:USERPROFILE '.local\share\agy-statusline'

if (Test-Path $Wrapper) { Remove-Item -Force $Wrapper }
if (Test-Path $ShareDir) { Remove-Item -Recurse -Force $ShareDir }
Write-Host '已移除 agy-statusline 脚本与运行文件。'

if ($WithAgyFast) {
  $FastDir = Join-Path $env:USERPROFILE '.gemini\config\plugins\agy-fast'
  if (Test-Path $FastDir) {
    Remove-Item -Recurse -Force $FastDir
    Write-Host "已移除 $FastDir。"
  }
}

Write-Host '提示：请在 agy CLI 中执行 /statusline delete 以恢复默认状态栏。'
