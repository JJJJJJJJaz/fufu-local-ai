<#
  芙芙 · 本地 AI 随身版 —— 电脑端启动器
  用法：
    .\start.ps1                    启动并打开电脑控制台独立窗口
    .\start.ps1 -NoBrowser         只启动服务
    .\start.ps1 -Port 8790         使用其他本地端口
    .\start.ps1 -LanAddress 192.168.1.50  仅在指定一个私有 IPv4 上启用可信局域网 HTTP（须先改默认管理员密码）
  说明：服务只监听 127.0.0.1，由 Tailscale Serve 对私有网络发布；不会改动防火墙或安装任何软件。
#>
[CmdletBinding()]
param(
  [int]$Port = 8787,
  [switch]$NoBrowser,
  [switch]$SmokeTest,
  [string]$LanAddress = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root
$version = '0.12.10'

if ($Port -lt 1024 -or $Port -gt 65535) {
  Write-Host '端口应在 1024 - 65535 之间。' -ForegroundColor Yellow
  exit 1
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host '没有找到 Node.js。请先安装 Node.js 22.5 或更高版本，然后再运行本脚本。' -ForegroundColor Red
  exit 1
}

if ($LanAddress) {
  if ($LanAddress -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)') { Write-Host 'LanAddress 必须是选定的私有 IPv4（10.x、192.168.x 或 172.16-31.x），不能使用 0.0.0.0。' -ForegroundColor Red; exit 1 }
  $env:APP_HOST = $LanAddress
  $env:FUFU_LAN_ADDRESS = $LanAddress
  Write-Host "仅绑定选定私有地址 $LanAddress 的 LAN 模式：明文 HTTP，只用于可信 Wi-Fi；默认管理员密码未修改时将拒绝启动。" -ForegroundColor Yellow
} else {
  $env:APP_HOST = '127.0.0.1'
  $env:FUFU_LAN_ADDRESS = ''
}
$env:APP_PORT = "$Port"
$probeHost = if ($LanAddress) { $LanAddress } else { '127.0.0.1' }

function Test-Gateway {
  param([int]$p)
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "http://${probeHost}:$p/api/ping" -TimeoutSec 1
    if ($r.StatusCode -eq 200) { return ($r.Content | ConvertFrom-Json) }
  } catch { }
  return $null
}

function Get-AdminToken {
  if ($env:ADMIN_TOKEN) { return $env:ADMIN_TOKEN.Trim() }
  $dir = if ($env:JINSHAN_DATA_DIR) { $env:JINSHAN_DATA_DIR } else { Join-Path $root 'data' }
  $file = Join-Path $dir 'admin-token.txt'
  if (Test-Path -LiteralPath $file) {
    $raw = ((Get-Content -LiteralPath $file -Raw) -as [string]).Trim()
    if ($raw.StartsWith('dpapi:v1:')) {
      Add-Type -AssemblyName System.Security
      $cipher = [Convert]::FromBase64String($raw.Substring(9))
      $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($cipher, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
      return [Text.Encoding]::UTF8.GetString($plain)
    }
    return $raw
  }
  return ''
}

function Open-AdminWindow {
  param([string]$url)
  $candidates = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
  )
  $browser = $candidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
  try {
    if ($browser) {
      Start-Process -FilePath $browser -ArgumentList @("--app=$url", '--window-size=1440,980') | Out-Null
    } else {
      Start-Process $url | Out-Null
    }
    return $true
  } catch {
    Write-Host "无法自动打开窗口，请手动在浏览器访问：$url" -ForegroundColor Yellow
    return $false
  }
}

function Show-Summary {
  param($overview, [int]$p)
  $adminUrl = "http://${probeHost}:$p/admin"
  $ts = $overview.tailscale
  $remote = ''
  if ($overview.server.publicUrl) { $remote = $overview.server.publicUrl }
  elseif ($ts.url -and $ts.online -and $ts.funnelActive) { $remote = $ts.url }
  Write-Host ''
  Write-Host "  芙芙 · 本地 AI 随身版  v$($overview.app.version)" -ForegroundColor Cyan
  Write-Host '  ────────────────────────────────────────────────────────'
  Write-Host "  电脑控制台    $adminUrl"
  if ($remote) {
    Write-Host "  手机访问地址  $remote  （公网 HTTPS，手机免 VPN）" -ForegroundColor Green
  } else {
    Write-Host '  手机访问地址  尚未就绪：请先在电脑上开启 Tailscale Funnel，详见下方步骤' -ForegroundColor Yellow
  }
  $enabled = @($overview.models | Where-Object { $_.enabled })
  $missingKeys = @($enabled | Where-Object { -not $_.hasApiKey })
  Write-Host "  开放模型      $($enabled.Count) 个已启用；$($overview.counts.devices) 台手机已绑定"
  if ($missingKeys.Count -gt 0) {
    Write-Host "  密钥提醒      $($missingKeys.Count) 个模型还没有配置 API Key，请在电脑控制台「模型」里填写" -ForegroundColor Yellow
  } else {
    Write-Host '  密钥状态      已配置（只保存在这台电脑上）'
  }
  if ($ts.available) {
    if ($ts.funnelActive) {
      Write-Host "  Funnel 状态   已开启，公网入口 -> $($ts.funnelTarget)（手机端无需任何 VPN）" -ForegroundColor Green
    } elseif ($ts.online) {
      Write-Host '  Funnel 状态   尚未开启。请在电脑终端执行：' -ForegroundColor Yellow
      Write-Host "                  tailscale funnel --bg http://127.0.0.1:$p"
      Write-Host '                  首次启用按提示在浏览器同意 Tailscale Funnel，然后重新运行本启动器。'
    } else {
      Write-Host '  Tailscale 状态 已安装但未登录/未在线，请打开电脑上的 Tailscale 完成登录。' -ForegroundColor Yellow
    }
  } elseif (-not $remote) {
    Write-Host ''
    Write-Host '  手机免 VPN 远程访问还需在电脑上开启 Tailscale Funnel（手机端无需安装）：'
    Write-Host '    1) 在电脑安装 Tailscale 并登录'
    Write-Host "    2) 在电脑终端执行：tailscale funnel --bg http://127.0.0.1:$p"
    Write-Host '    3) 首次启用按提示在浏览器同意 Funnel，然后在控制台「设置与连接」查看 HTTPS 地址。'
  }
  Write-Host '  ────────────────────────────────────────────────────────'
  Write-Host "  数据目录      $($overview.server.dataDir)"
  Write-Host ''
}

# 启动芙芙前先检查/唤醒 data\model-services.json 中显式配置的本地模型。
# 模型已健康则直接复用；失败只警告，不阻断控制台用于排查配置。桌面版在退出时会回收自己拉起的模型。
$modelDataDir = if ($env:JINSHAN_DATA_DIR) { $env:JINSHAN_DATA_DIR } else { Join-Path $root 'data' }
$modelLauncherCli = Join-Path $root 'scripts\model-launch-cli.mjs'
$modelConfigFile = Join-Path $modelDataDir 'model-services.json'
if (-not $SmokeTest -and -not $env:FUFU_SKIP_MODEL_AUTOSTART -and (Test-Path -LiteralPath $modelLauncherCli) -and (Test-Path -LiteralPath $modelConfigFile)) {
  Write-Host '  正在检查本地模型…' -ForegroundColor Cyan
  & $nodeCmd.Source $modelLauncherCli ensure --data-dir $modelDataDir
  if ($LASTEXITCODE -ne 0) {
    Write-Host '  本地模型未能就绪；芙芙网关仍会继续启动，请查看上面的原因或 data\logs\model-*.out.log。' -ForegroundColor Yellow
  }
}

$existing = Test-Gateway -p $Port
if ($existing -and $existing.app -eq 'fufu-local-ai') {
  Write-Host "检测到芙芙已在 127.0.0.1:$Port 运行。" -ForegroundColor Cyan
  $adminToken = Get-AdminToken
  $adminUrl = "http://${probeHost}:$Port/admin"
  if ($adminToken) { $adminUrl = "$adminUrl#token=$adminToken" }
  try {
    $headers = @{}
    if ($adminToken) { $headers['X-Admin-Token'] = $adminToken }
    $ov = Invoke-RestMethod -Uri "http://${probeHost}:$Port/api/admin/overview" -Headers $headers -TimeoutSec 3
    Show-Summary -overview $ov -p $Port
  } catch { }
  if (-not $NoBrowser) { Open-AdminWindow -url $adminUrl | Out-Null }
  exit 0
}

$hasSavedModelKey = $false
$savedCfgDir = if ($env:JINSHAN_DATA_DIR) { $env:JINSHAN_DATA_DIR } else { Join-Path $root 'data' }
$savedCfgPath = Join-Path $savedCfgDir 'config.json'
if (Test-Path -LiteralPath $savedCfgPath) {
  try {
    $savedCfg = Get-Content -LiteralPath $savedCfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($savedModel in @($savedCfg.models)) {
      if ($savedModel.apiKeyEnc -or $savedModel.apiKey) { $hasSavedModelKey = $true; break }
    }
  } catch { $hasSavedModelKey = $false }
}

if (-not $env:QWEN_API_KEY -and -not $SmokeTest -and -not $hasSavedModelKey) {
  Write-Host ''
  Write-Host '  首次启动：可以现在输入本机模型的 API Key（只保存在当前服务的内存里）。' -ForegroundColor Gray
  Write-Host '  输入不会显示；直接回车可跳过，稍后在电脑控制台的「模型」里填写。' -ForegroundColor Gray
  $secure = Read-Host '  本机模型 API Key' -AsSecureString
  if ($secure -and $secure.Length -gt 0) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { $env:QWEN_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  }
}

$logDir = Join-Path $root 'data\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$outLog = Join-Path $logDir 'gateway.out.log'
$errLog = Join-Path $logDir 'gateway.err.log'

$proc = Start-Process -FilePath $nodeCmd.Source -ArgumentList @('server.mjs') -WorkingDirectory $root -PassThru -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog

$ready = $null
for ($i = 0; $i -lt 60; $i++) {
  if ($proc.HasExited) { break }
  $ready = Test-Gateway -p $Port
  if ($ready -and $ready.app -eq 'fufu-local-ai') { break }
  Start-Sleep -Milliseconds 200
}

if (-not ($ready -and $ready.app -eq 'fufu-local-ai')) {
  Write-Host '芙芙启动失败。' -ForegroundColor Red
  if (Test-Path -LiteralPath $errLog) { Get-Content -LiteralPath $errLog -Tail 12 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray } }
  if (Test-Path -LiteralPath $outLog) { Get-Content -LiteralPath $outLog -Tail 12 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray } }
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Write-Host '如果提示端口被占用，请换一个端口：.\start.ps1 -Port 8790' -ForegroundColor Yellow
  exit 1
}

try {
  $adminToken = Get-AdminToken
  $headers = @{}
  if ($adminToken) { $headers['X-Admin-Token'] = $adminToken }
  $overview = Invoke-RestMethod -Uri "http://${probeHost}:$Port/api/admin/overview" -Headers $headers -TimeoutSec 4
  Show-Summary -overview $overview -p $Port
} catch {
  Write-Host "芙芙已启动在 127.0.0.1:$Port，但读取摘要失败：$($_.Exception.Message)" -ForegroundColor Yellow
  $overview = $null
}

if ($SmokeTest) {
  Write-Host '[SmokeTest] 启动与健康检查通过，正在停止测试服务。' -ForegroundColor Green
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  exit 0
}

if (-not $NoBrowser) {
  $adminUrl = "http://${probeHost}:$Port/admin"
  if ($adminToken) { $adminUrl = "$adminUrl#token=$adminToken" }
  if (Open-AdminWindow -url $adminUrl) {
    Write-Host '  电脑控制台已在独立窗口打开。' -ForegroundColor DarkGray
  }
}
Write-Host '  服务正在运行。按 Ctrl+C 停止；请保持此窗口开启。' -ForegroundColor DarkGray
Write-Host '  运行日志：' $outLog -ForegroundColor DarkGray
try {
  Wait-Process -Id $proc.Id
} finally {
  if (-not $proc.HasExited) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue }
  Write-Host ''
  Write-Host '芙芙电脑端服务已停止。' -ForegroundColor DarkGray
}
