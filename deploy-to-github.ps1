# Publish the ledger PWA to GitHub Pages in one shot.
# Requires: git (already installed). No other dependency.
# ASCII-only output on purpose: the project path contains non-ASCII chars.

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Write-Step($n, $msg) { Write-Host "`n[$n] $msg" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "`nERROR: $msg" -ForegroundColor Red; exit 1 }

Write-Host "==================================================" -ForegroundColor Yellow
Write-Host "  Publish Ledger PWA  ->  GitHub Pages" -ForegroundColor Yellow
Write-Host "==================================================" -ForegroundColor Yellow
Write-Host ""
Write-Host "You need a GitHub account and a Personal Access Token." -ForegroundColor Gray
Write-Host "Create one here (tick the 'repo' checkbox):" -ForegroundColor Gray
Write-Host "  https://github.com/settings/tokens/new?scopes=repo" -ForegroundColor Green
Write-Host ""

$ghUser = if ($env:LEDGER_GH_USER) { $env:LEDGER_GH_USER } else { Read-Host "GitHub username" }

if ($env:LEDGER_GH_TOKEN) {
    $plain = $env:LEDGER_GH_TOKEN
} else {
    $ghToken = Read-Host "Personal Access Token (input is hidden)" -AsSecureString
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
        [Runtime.InteropServices.Marshal]::SecureStringToBSTR($ghToken))
}

if (-not $ghUser) { Fail "username is empty" }
if (-not $plain)  { Fail "token is empty" }

$repo = "ledger"
$api  = "https://api.github.com"
$hdr  = @{
    Authorization          = "token $plain"
    Accept                 = "application/vnd.github+json"
    "User-Agent"           = "ledger-deploy"
}

# ---------- 1. verify token ----------
Write-Step "1/5" "Verifying token ..."
try {
    $me = Invoke-RestMethod -Uri "$api/user" -Headers $hdr -Method Get
} catch {
    Fail "token rejected. Make sure it has the 'repo' scope and has not expired."
}
Write-Host "    logged in as: $($me.login)"
if ($me.login -ne $ghUser) {
    Write-Host "    note: token belongs to '$($me.login)', not '$ghUser' - using '$($me.login)'" -ForegroundColor Yellow
    $ghUser = $me.login
}

# ---------- 2. create repo ----------
Write-Step "2/5" "Creating repository '$repo' ..."
$exists = $true
try { $null = Invoke-RestMethod -Uri "$api/repos/$ghUser/$repo" -Headers $hdr -Method Get }
catch { $exists = $false }

if ($exists) {
    Write-Host "    repository already exists - will update it" -ForegroundColor Yellow
} else {
    $body = @{ name = $repo; private = $false; auto_init = $false } | ConvertTo-Json
    $null = Invoke-RestMethod -Uri "$api/user/repos" -Headers $hdr -Method Post -Body $body -ContentType "application/json"
    Write-Host "    created"
}

# ---------- 3. push code ----------
Write-Step "3/5" "Uploading files ..."

$stage = Join-Path $env:TEMP ("ledger-push-" + [guid]::NewGuid().ToString("N").Substring(0, 8))
New-Item -ItemType Directory -Path $stage -Force | Out-Null

$files = @("index.html", "manifest.webmanifest", "sw.js", "css", "js", "icons")
foreach ($f in $files) {
    $src = Join-Path $PSScriptRoot $f
    if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $stage -Recurse -Force }
}
Set-Content -LiteralPath (Join-Path $stage ".nojekyll") -Value "" -NoNewline

Push-Location $stage
# git 会把进度/警告写到 stderr，Stop 模式下会被误判为终止错误 —— 这里降级为 Continue，靠 $LASTEXITCODE 判定
$ErrorActionPreference = 'Continue'
try {
    git init -q -b main 2>&1 | Out-Null
    git config user.name  $ghUser
    git config user.email "$ghUser@users.noreply.github.com"
    git add -A 2>&1 | Out-Null
    git commit -q -m "feat: ledger PWA" 2>&1 | Out-Null

    $remote = "https://$($ghUser):$plain@github.com/$ghUser/$repo.git"
    git remote remove origin 2>&1 | Out-Null
    git remote add origin $remote
    Write-Host "    pushing ..."
    $pushOut = (git -c credential.helper= push -u origin main --force 2>&1 | Out-String)
    if ($LASTEXITCODE -ne 0) {
        Write-Host $pushOut -ForegroundColor Red
        throw "git push failed (exit $LASTEXITCODE)"
    }
} catch {
    Pop-Location
    $ErrorActionPreference = 'Stop'
    Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
    Fail $_
}
Pop-Location
$ErrorActionPreference = 'Stop'
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
Write-Host "    done"

# ---------- 4. enable Pages ----------
Write-Step "4/5" "Enabling GitHub Pages ..."
$pagesBody = @{ source = @{ branch = "main"; path = "/" } } | ConvertTo-Json
try {
    $null = Invoke-RestMethod -Uri "$api/repos/$ghUser/$repo/pages" -Headers $hdr -Method Post -Body $pagesBody -ContentType "application/json"
    Write-Host "    pages enabled"
} catch {
    $msg = $_.ErrorDetails.Message
    if ($msg -match "already enabled") {
        Write-Host "    pages already enabled - rebuilding" -ForegroundColor Yellow
        try {
            $null = Invoke-RestMethod -Uri "$api/repos/$ghUser/$repo/pages/builds" -Headers $hdr -Method Post
        } catch { }
    } else {
        Write-Host "    could not enable Pages automatically: $msg" -ForegroundColor Yellow
        Write-Host "    Turn it on manually: repo -> Settings -> Pages -> Branch: main / (root)" -ForegroundColor Yellow
    }
}

# ---------- 5. wait for it to go live ----------
$url = "https://$ghUser.github.io/$repo/"
Write-Step "5/5" "Waiting for the site to go live ..."
Write-Host "    $url"

$ok = $false
for ($i = 1; $i -le 30; $i++) {
    Start-Sleep -Seconds 5
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 10 -Headers @{ "User-Agent" = "Mozilla/5.0" }
        if ($r.StatusCode -eq 200 -and $r.Content -match "记账|ledger|viewport") {
            $ok = $true; break
        }
    } catch { }
    Write-Host "    still building ... ($($i * 5)s)"
}

Write-Host ""
Write-Host "==================================================" -ForegroundColor Green
if ($ok) {
    Write-Host "  SUCCESS" -ForegroundColor Green
} else {
    Write-Host "  PUSHED - but the site is not responding yet" -ForegroundColor Yellow
    Write-Host "  GitHub sometimes needs 1-3 minutes on first deploy." -ForegroundColor Yellow
    Write-Host "  Open the URL below in a few minutes." -ForegroundColor Yellow
}
Write-Host "==================================================" -ForegroundColor Green
Write-Host ""
Write-Host "  Your permanent address:" -ForegroundColor White
Write-Host "  $url" -ForegroundColor Cyan
Write-Host ""
Write-Host "  On iPhone:" -ForegroundColor White
Write-Host "    1. open the address in Safari"
Write-Host "    2. Share -> Add to Home Screen"
Write-Host "    3. keep 'Open as Web App' ON"
Write-Host ""
Write-Host "  This address never changes. Your data stays safe." -ForegroundColor Gray
Write-Host ""
Read-Host "Press Enter to close"
