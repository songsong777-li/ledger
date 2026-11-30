# 启动记账本本地服务，并生成手机可扫的二维码
# 由 start-ledger.bat 调用，也可直接右键「使用 PowerShell 运行」

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# ---------- 1. 找局域网 IP ----------
$candidates = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
        $_.IPAddress -notlike '127.*' -and
        $_.IPAddress -notlike '169.254.*' -and
        $_.InterfaceAlias -notmatch 'vEthernet|VMware|VirtualBox|Loopback|Bluetooth'
    }

# 优先 192.168.x.x，其次 10.x，最后随便
$ip = $null
foreach ($prefix in @('192.168.', '10.', '172.')) {
    $hit = $candidates | Where-Object { $_.IPAddress.StartsWith($prefix) } | Select-Object -First 1
    if ($hit) { $ip = $hit.IPAddress; break }
}
if (-not $ip -and $candidates) { $ip = ($candidates | Select-Object -First 1).IPAddress }
if (-not $ip) { $ip = '127.0.0.1' }

$url = "http://" + $ip + ":8765/"

# ---------- 2. 起服务（已在跑就跳过） ----------
$listening = Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue
if (-not $listening) {
    Write-Host "启动本地服务 ..." -ForegroundColor Yellow
    $pythons = @(
        'C:\Program Files\Python312\python.exe',
        "$env:USERPROFILE\.workbuddy\binaries\python\versions\3.13.12\python.exe"
    )
    $exe = $null
    foreach ($p in $pythons) { if (Test-Path $p) { $exe = $p; break } }
    if (-not $exe) { Write-Host "找不到 Python，无法启动服务" -ForegroundColor Red; exit 1 }

    Start-Process -WindowStyle Hidden -FilePath $exe `
        -ArgumentList '-m', 'http.server', '8765', '--bind', '0.0.0.0' `
        -WorkingDirectory $root
    Start-Sleep -Seconds 2
} else {
    Write-Host "本地服务已在运行，跳过启动" -ForegroundColor Green
}

# ---------- 3. 自检 ----------
try {
    $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
    $ok = ($r.StatusCode -eq 200)
} catch {
    $ok = $false
}
if (-not $ok) {
    Write-Host "服务自检失败，可能是防火墙拦截了 8765 端口" -ForegroundColor Red
}

# ---------- 4. 二维码 ----------
$qr = Join-Path $root 'qr-lan.png'
$pyQr = "$env:USERPROFILE\.workbuddy\binaries\python\envs\default\Scripts\python.exe"
if ((Test-Path $pyQr) -and (Test-Path (Join-Path $root 'tools\lan_qr.py'))) {
    try {
        & $pyQr (Join-Path $root 'tools\lan_qr.py') $url $qr | Out-Null
        if (Test-Path $qr) { Start-Process $qr }
    } catch {
        Write-Host "二维码生成失败，直接手输地址即可" -ForegroundColor Yellow
    }
}

# ---------- 5. 输出 ----------
Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  手机（同一 WiFi）: $url" -ForegroundColor Green
Write-Host "  本机预览        : http://127.0.0.1:8765/" -ForegroundColor Gray
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "  iPhone 操作：" -ForegroundColor White
Write-Host "   1. 相机对准弹出的二维码 -> 点弹出的链接（用 Safari 打开）"
Write-Host "   2. 底部「分享」-> 「添加到主屏幕」"
Write-Host "   3. 之后从桌面图标进入，数据保存在本机"
Write-Host ""
Write-Host "  注意：这是 http 地址，没有离线缓存；出门在外打不开。"
Write-Host "        正式使用请用永久地址（断网可用）："
Write-Host "        https://songsong777-li.github.io/ledger/" -ForegroundColor Green
Write-Host ""
Write-Host "  关闭本窗口不会停止服务；要停服务可重启电脑。"
Write-Host ""
