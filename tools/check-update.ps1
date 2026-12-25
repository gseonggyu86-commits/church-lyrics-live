# 주찬양 자막 송출기 - GitHub 자동 업데이트 엔진 (최종수정 2026-12-25: 개발파일 재유입 차단·핵심 16종 무결성 검증·구유입 파일 정리)
param(
  [string]$AppDir = '',

  [ValidateSet('Startup', 'CheckOnly', 'Apply')]
  [string]$Mode = 'Startup',

  [switch]$Force,
  [switch]$NoUi,
  [switch]$SkipBridgeShutdown
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 } catch {}

Add-Type -AssemblyName System.Web.Extensions
Add-Type -AssemblyName System.IO.Compression.FileSystem

$serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$serializer.MaxJsonLength = [int]::MaxValue

if ([string]::IsNullOrWhiteSpace($AppDir)) {
  $AppDir = Split-Path -Parent $PSScriptRoot
}
$root = (Resolve-Path -LiteralPath $AppDir).Path.TrimEnd('\')

function Emit-JsonResult([hashtable]$obj) {
  if ($Mode -eq 'CheckOnly' -or $Mode -eq 'Apply') {
    Write-Output ($serializer.Serialize($obj))
  }
}

function Read-JsonFileSafe([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  try {
    $raw = [System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8)
    return $serializer.DeserializeObject($raw)
  } catch {
    return $null
  }
}

function Get-HttpText([string]$url, [int]$timeoutMs = 2500, [hashtable]$extraHeaders = $null) {
  $req = [System.Net.HttpWebRequest]::Create($url)
  $req.Method = 'GET'
  $req.Timeout = $timeoutMs
  $req.ReadWriteTimeout = $timeoutMs + 1000
  $req.UserAgent = 'ChurchLyricsLive-Updater/1.0'
  $req.AllowAutoRedirect = $true
  $req.CachePolicy = New-Object System.Net.Cache.RequestCachePolicy([System.Net.Cache.RequestCacheLevel]::NoCacheNoStore)
  if ($extraHeaders) {
    foreach ($kv in $extraHeaders.GetEnumerator()) {
      if ($kv.Key -ieq 'Accept') {
        $req.Accept = [string]$kv.Value
      } else {
        $req.Headers.Add([string]$kv.Key, [string]$kv.Value)
      }
    }
  }
  $resp = $null
  $reader = $null
  try {
    $resp = $req.GetResponse()
    $stream = $resp.GetResponseStream()
    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::UTF8)
    return $reader.ReadToEnd()
  } finally {
    if ($reader) { $reader.Dispose() }
    if ($resp) { $resp.Close() }
  }
}

function Download-HttpFile([string]$url, [string]$destPath, [int]$timeoutMs = 30000, [hashtable]$extraHeaders = $null) {
  $req = [System.Net.HttpWebRequest]::Create($url)
  $req.Method = 'GET'
  $req.Timeout = $timeoutMs
  $req.ReadWriteTimeout = $timeoutMs
  $req.UserAgent = 'ChurchLyricsLive-Updater/1.0'
  $req.AllowAutoRedirect = $true
  if ($extraHeaders) {
    foreach ($kv in $extraHeaders.GetEnumerator()) {
      if ($kv.Key -ieq 'Accept') {
        $req.Accept = [string]$kv.Value
      } else {
        $req.Headers.Add([string]$kv.Key, [string]$kv.Value)
      }
    }
  }
  $resp = $null
  $inStream = $null
  $outStream = $null
  try {
    $resp = $req.GetResponse()
    $inStream = $resp.GetResponseStream()
    $outStream = [System.IO.File]::Create($destPath)
    $buf = New-Object byte[] 65536
    while (($read = $inStream.Read($buf, 0, $buf.Length)) -gt 0) {
      $outStream.Write($buf, 0, $read)
    }
  } finally {
    if ($outStream) { $outStream.Dispose() }
    if ($inStream) { $inStream.Dispose() }
    if ($resp) { $resp.Close() }
  }
}

function Get-FileSha256Hex([string]$filePath) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $fs = $null
  try {
    $fs = [System.IO.File]::OpenRead($filePath)
    $hash = $sha.ComputeHash($fs)
    return ([BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant())
  } finally {
    if ($fs) { $fs.Dispose() }
    $sha.Dispose()
  }
}

function Stop-MatchingLocalBridge([string]$expectedRoot) {
  $ports = @(38471, 38472, 38473, 38474, 38475)
  foreach ($p in $ports) {
    try {
      $ping = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/ping" -f $p) -TimeoutSec 1 -ErrorAction Stop
      if ($ping -and $ping.ok -eq $true -and $ping.app -eq 'ChurchLyricsLive') {
        $bDir = if ($ping.appDir) { ([string]$ping.appDir).TrimEnd('\') } else { '' }
        if ($bDir.Equals($expectedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
          try { Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/shutdown" -f $p) -Method Post -TimeoutSec 1 | Out-Null } catch {}
          for ($w = 0; $w -lt 16; $w++) {
            Start-Sleep -Milliseconds 120
            try {
              Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/ping" -f $p) -TimeoutSec 1 -ErrorAction Stop | Out-Null
            } catch {
              break
            }
          }
        }
      }
    } catch {}
  }
}

function Copy-FilteredTree([string]$srcRoot, [string]$dstRoot, [string[]]$excludeDirs, [string[]]$excludeFiles) {
  $srcFull = (Resolve-Path -LiteralPath $srcRoot).Path.TrimEnd('\')
  if (-not (Test-Path -LiteralPath $dstRoot)) {
    New-Item -ItemType Directory -Path $dstRoot -Force | Out-Null
  }
  $items = Get-ChildItem -LiteralPath $srcFull -Force
  foreach ($item in $items) {
    $name = $item.Name
    if ($item.PSIsContainer) {
      if ($excludeDirs -contains $name -or $name -like '_update_tmp*') { continue }
      $childDst = Join-Path $dstRoot $name
      Copy-FilteredTree -srcRoot $item.FullName -dstRoot $childDst -excludeDirs $excludeDirs -excludeFiles $excludeFiles
    } else {
      $skip = $false
      foreach ($pat in $excludeFiles) {
        if ($name -like $pat) { $skip = $true; break }
      }
      if ($skip) { continue }
      $dstFile = Join-Path $dstRoot $name
      [System.IO.File]::Copy($item.FullName, $dstFile, $true)
    }
  }
}

# 1. 로컬 버전 / 설정 / 개발 마커 확인
$localVerObj = Read-JsonFileSafe (Join-Path $root 'version.json')
$localVersion = if ($localVerObj -and $localVerObj['version']) { [string]$localVerObj['version'] } else { '1.0.0' }
$localBuild = 0
if ($localVerObj -and $null -ne $localVerObj['build']) {
  try { $localBuild = [int]$localVerObj['build'] } catch {}
}

$cfgObj = Read-JsonFileSafe (Join-Path $root 'update-config.json')
$enabled = $true
if ($cfgObj -and $null -ne $cfgObj['enabled']) {
  $enabled = [bool]$cfgObj['enabled']
}
$githubRepo = if ($cfgObj -and $cfgObj['githubRepo']) { ([string]$cfgObj['githubRepo']).Trim() } else { '' }
$branch = if ($cfgObj -and $cfgObj['branch']) { ([string]$cfgObj['branch']).Trim() } else { 'main' }
$manifestUrl = if ($cfgObj -and $cfgObj['manifestUrl']) { ([string]$cfgObj['manifestUrl']).Trim() } else { '' }
$timeoutSec = 3
if ($cfgObj -and $null -ne $cfgObj['timeoutSec']) {
  try { $timeoutSec = [Math]::Max(1, [Math]::Min(10, [int]$cfgObj['timeoutSec'])) } catch {}
}
$timeoutMs = $timeoutSec * 1000

$isDevSource = Test-Path -LiteralPath (Join-Path $root '.dev-source')
if ($isDevSource -and -not $Force) {
  Emit-JsonResult @{
    ok = $true
    skipped = $true
    reason = 'dev-source'
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
    message = '개발/배포 원본 폴더(.dev-source)에서는 자동 덮어쓰기를 건너뜁니다.'
  }
  exit 0
}

if (-not $enabled -and -not $Force) {
  Emit-JsonResult @{
    ok = $true
    skipped = $true
    reason = 'disabled'
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
  }
  exit 0
}

if ([string]::IsNullOrWhiteSpace($githubRepo) -and [string]::IsNullOrWhiteSpace($manifestUrl)) {
  Emit-JsonResult @{
    ok = $true
    skipped = $true
    reason = 'not-configured'
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
    message = '업데이트 저장소가 아직 연결되지 않았습니다.'
  }
  exit 0
}

# 비공개 저장소용 선택적 토큰 (.update-token, git 제외)
$token = ''
$tokenFile = Join-Path $root '.update-token'
if (Test-Path -LiteralPath $tokenFile) {
  try { $token = ([System.IO.File]::ReadAllText($tokenFile, [System.Text.Encoding]::UTF8)).Trim() } catch {}
}

$authHeaders = @{}
if ($token) {
  $authHeaders['Authorization'] = "Bearer $token"
}

# 2. 원격 version.json 조회 (오프라인/지연 시 즉시 또는 2~3초 내 빠른 스킵)
$netAvailable = $true
try { $netAvailable = [System.Net.NetworkInformation.NetworkInterface]::GetIsNetworkAvailable() } catch {}
if (-not $netAvailable) {
  Emit-JsonResult @{
    ok = $false
    offline = $true
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
    error = '네트워크에 연결되어 있지 않습니다.'
  }
  exit 0
}

$remoteText = ''
$ticks = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$fetchErrors = New-Object System.Collections.Generic.List[string]

if ($manifestUrl) {
  try {
    $sep = if ($manifestUrl.Contains('?')) { '&' } else { '?' }
    $remoteText = Get-HttpText -url ("{0}{1}t={2}" -f $manifestUrl, $sep, $ticks) -timeoutMs $timeoutMs -extraHeaders $authHeaders
  } catch {
    $fetchErrors.Add($_.Exception.Message)
  }
} elseif ($githubRepo) {
  # 1순위: GitHub API raw content (CDN 캐시 지연 없음)
  try {
    $apiHeaders = @{ 'Accept' = 'application/vnd.github.raw' }
    if ($token) { $apiHeaders['Authorization'] = "Bearer $token" }
    $apiUrl = "https://api.github.com/repos/$githubRepo/contents/version.json?ref=$branch"
    $remoteText = Get-HttpText -url $apiUrl -timeoutMs $timeoutMs -extraHeaders $apiHeaders
  } catch {
    $fetchErrors.Add($_.Exception.Message)
  }
  # 2순위: raw.githubusercontent.com 폴백 (공용 네트워크 API 제한 대비)
  if ([string]::IsNullOrWhiteSpace($remoteText)) {
    try {
      $rawUrl = "https://raw.githubusercontent.com/$githubRepo/$branch/version.json?t=$ticks"
      $remoteText = Get-HttpText -url $rawUrl -timeoutMs $timeoutMs -extraHeaders $authHeaders
    } catch {
      $fetchErrors.Add($_.Exception.Message)
    }
  }
}

if ([string]::IsNullOrWhiteSpace($remoteText)) {
  Emit-JsonResult @{
    ok = $false
    offline = $true
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
    error = if ($fetchErrors.Count -gt 0) { $fetchErrors[0] } else { '원격 서버에 연결할 수 없습니다.' }
  }
  exit 0
}

$remoteObj = $null
try {
  $remoteObj = $serializer.DeserializeObject($remoteText)
} catch {
  Emit-JsonResult @{
    ok = $false
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
    error = '원격 version.json 형식이 올바르지 않습니다.'
  }
  exit 0
}

$remoteVersion = if ($remoteObj -and $remoteObj['version']) { [string]$remoteObj['version'] } else { '' }
$remoteBuild = 0
if ($remoteObj -and $null -ne $remoteObj['build']) {
  try { $remoteBuild = [int]$remoteObj['build'] } catch {}
}
$remoteNotes = if ($remoteObj -and $remoteObj['notes']) { [string]$remoteObj['notes'] } else { '' }
$remoteTag = if ($remoteObj -and $remoteObj['tag']) { ([string]$remoteObj['tag']).Trim() } else { '' }
$remoteZipUrl = if ($remoteObj -and $remoteObj['zipUrl']) { ([string]$remoteObj['zipUrl']).Trim() } else { '' }
$remoteSha256 = if ($remoteObj -and $remoteObj['sha256']) { ([string]$remoteObj['sha256']).Trim().ToLowerInvariant() } else { '' }

$isNewer = ($remoteBuild -gt $localBuild)
if (-not $isNewer) {
  Emit-JsonResult @{
    ok = $true
    updateAvailable = $false
    localVersion = $localVersion
    localBuild = $localBuild
    remoteVersion = $remoteVersion
    remoteBuild = $remoteBuild
    remoteNotes = $remoteNotes
    message = '이미 최신 버전입니다.'
  }
  exit 0
}

if ($Mode -eq 'CheckOnly') {
  Emit-JsonResult @{
    ok = $true
    updateAvailable = $true
    localVersion = $localVersion
    localBuild = $localBuild
    remoteVersion = $remoteVersion
    remoteBuild = $remoteBuild
    remoteNotes = $remoteNotes
    remoteTag = $remoteTag
  }
  exit 0
}

# 3. 실제 업데이트 다운로드 & 적용 (Startup 또는 Apply 모드)
$uiForm = $null
$uiStatusLbl = $null
$showSplash = ($Mode -eq 'Startup' -and -not $NoUi)
if ($showSplash) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $uiForm = New-Object System.Windows.Forms.Form
    $uiForm.Text = '주찬양 자막 송출기 자동 업데이트'
    $uiForm.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedDialog
    $uiForm.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
    $uiForm.Width = 430
    $uiForm.Height = 148
    $uiForm.ControlBox = $false
    $uiForm.TopMost = $true
    $uiForm.BackColor = [System.Drawing.Color]::FromArgb(15, 23, 42)
    $uiForm.ForeColor = [System.Drawing.Color]::FromArgb(241, 245, 249)

    $lblTitle = New-Object System.Windows.Forms.Label
    $lblTitle.Text = "주찬양 자막 송출기 자동 업그레이드 (v$localVersion -> v$remoteVersion)"
    $lblTitle.Font = New-Object System.Drawing.Font('Malgun Gothic', 10.5, [System.Drawing.FontStyle]::Bold)
    $lblTitle.ForeColor = [System.Drawing.Color]::FromArgb(125, 211, 252)
    $lblTitle.AutoSize = $false
    $lblTitle.SetBounds(18, 16, 390, 26)
    $uiForm.Controls.Add($lblTitle)

    $uiStatusLbl = New-Object System.Windows.Forms.Label
    $uiStatusLbl.Text = '새 패치를 내려받고 있습니다. 잠시만 기다려 주세요...'
    $uiStatusLbl.Font = New-Object System.Drawing.Font('Malgun Gothic', 9.2)
    $uiStatusLbl.ForeColor = [System.Drawing.Color]::FromArgb(203, 213, 225)
    $uiStatusLbl.AutoSize = $false
    $uiStatusLbl.SetBounds(18, 48, 390, 24)
    $uiForm.Controls.Add($uiStatusLbl)

    $pbar = New-Object System.Windows.Forms.ProgressBar
    $pbar.Style = [System.Windows.Forms.ProgressBarStyle]::Marquee
    $pbar.MarqueeAnimationSpeed = 28
    $pbar.SetBounds(18, 82, 384, 18)
    $uiForm.Controls.Add($pbar)

    $uiForm.Show()
    [System.Windows.Forms.Application]::DoEvents()
  } catch {
    $uiForm = $null
  }
}

function Set-SplashStatus([string]$msg) {
  if ($uiForm -and $uiStatusLbl) {
    try {
      $uiStatusLbl.Text = $msg
      [System.Windows.Forms.Application]::DoEvents()
    } catch {}
  }
}

$tmpDir = Join-Path $root ('_update_tmp_' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
$backupDir = Join-Path $root '_update_backup'
$zipPath = Join-Path $tmpDir 'patch.zip'
$extractDir = Join-Path $tmpDir 'extracted'

$excludeDirs = @('sheets', '.git', '.github', '_update_backup', '_update_tmp', '원격설정')
$excludeFiles = @(
  '.dev-source', '.update-token', 'update-notice.json',
  '*.lnk', '*.log', '*.bak',
  '패치_배포하기.bat', 'publish-update.ps1', 'HANDOFF.md',
  'AGENTS.md', 'CLAUDE.md', 'blueprint.md', '_현황판.md', '_지시서_*.md'
)

try {
  New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null

  # 다운로드 후보 URL 목록 구성
  $zipCandidates = New-Object System.Collections.Generic.List[string]
  if ($remoteZipUrl) {
    $zipCandidates.Add($remoteZipUrl)
  } elseif ($githubRepo) {
    if ($token) {
      $refName = if ($remoteTag) { $remoteTag } else { $branch }
      $zipCandidates.Add("https://api.github.com/repos/$githubRepo/zipball/$refName")
      if ($remoteTag) {
        $zipCandidates.Add("https://api.github.com/repos/$githubRepo/zipball/$branch")
      }
    } else {
      if ($remoteTag) {
        $zipCandidates.Add("https://github.com/$githubRepo/archive/refs/tags/$remoteTag.zip")
      }
      $zipCandidates.Add("https://github.com/$githubRepo/archive/refs/heads/$branch.zip")
    }
  }

  $downloaded = $false
  $lastDlErr = ''
  foreach ($zUrl in $zipCandidates) {
    try {
      Download-HttpFile -url $zUrl -destPath $zipPath -timeoutMs 35000 -extraHeaders $authHeaders
      if ((Test-Path -LiteralPath $zipPath) -and ((Get-Item -LiteralPath $zipPath).Length -gt 256)) {
        $downloaded = $true
        break
      } else {
        $lastDlErr = '다운로드된 패치 파일 크기가 비정상적으로 작습니다.'
      }
    } catch {
      $lastDlErr = $_.Exception.Message
    }
  }

  if (-not $downloaded) {
    throw "패치 파일 다운로드 실패: $lastDlErr"
  }

  # SHA-256 무결성 검사 (version.json에 명시된 경우)
  if ($remoteSha256) {
    $actualSha = Get-FileSha256Hex $zipPath
    if (-not $actualSha.Equals($remoteSha256, [System.StringComparison]::OrdinalIgnoreCase)) {
      throw "패치 무결성 검증 실패 (SHA-256 불일치)"
    }
  }

  Set-SplashStatus '압축을 풀고 파일 무결성을 확인하는 중...'
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $extractDir)

  # GitHub archive는 최상위 폴더 1개(repo-tag/)로 감싸져 있으므로 자동 탐지
  $payloadRoot = $extractDir
  if (-not (Test-Path -LiteralPath (Join-Path $payloadRoot 'index.html'))) {
    $topDirs = @(Get-ChildItem -LiteralPath $extractDir -Directory)
    if ($topDirs.Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $topDirs[0].FullName 'index.html'))) {
      $payloadRoot = $topDirs[0].FullName
    }
  }

  # 필수 핵심 파일 존재 및 비어있지 않음 무결성 검증
  $requiredPatchFiles = @(
    'index.html', 'screen.html', 'version.json',
    'js\app.js', 'js\editor.js', 'js\pptx-importer.js', 'js\screen-sync.js', 'js\sheet-remaster.js', 'js\storage.js',
    'css\console.css', 'css\screen.css',
    'tools\local-bridge.ps1', 'tools\launch-app.ps1',
    'data\hymns_new_645.js', 'data\responsive_readings.js', 'data\worship_backgrounds.js'
  )
  foreach ($reqFile in $requiredPatchFiles) {
    $reqPath = Join-Path $payloadRoot $reqFile
    if (-not (Test-Path -LiteralPath $reqPath) -or ((Get-Item -LiteralPath $reqPath).Length -le 0)) {
      throw "패치에 필수 파일($reqFile)이 누락되거나 비어 있어 적용을 중단했습니다."
    }
  }

  # 기존 실행 중인 로컬 브리지 안전 종료 (파일 잠금 해제)
  if (-not $SkipBridgeShutdown) {
    Set-SplashStatus '기존 로컬 브리지를 정리하는 중...'
    Stop-MatchingLocalBridge -expectedRoot $root
  }

  # 롤백용 백업 생성 (141MB sheets 폴더 제외)
  Set-SplashStatus '기존 파일을 안전하게 백업하고 패치를 적용하는 중...'
  if (Test-Path -LiteralPath $backupDir) {
    Remove-Item -LiteralPath $backupDir -Recurse -Force -ErrorAction SilentlyContinue
  }
  Copy-FilteredTree -srcRoot $root -dstRoot $backupDir -excludeDirs ($excludeDirs + @((Split-Path -Leaf $tmpDir))) -excludeFiles $excludeFiles

  # 기존 update-config.json 보존 판단 (새 패치의 githubRepo가 비어있으면 기존 설정 유지)
  $preserveUpdateConfig = $false
  $incomingCfg = Read-JsonFileSafe (Join-Path $payloadRoot 'update-config.json')
  if ($cfgObj -and (-not $incomingCfg -or [string]::IsNullOrWhiteSpace([string]$incomingCfg['githubRepo'])) -and -not [string]::IsNullOrWhiteSpace($githubRepo)) {
    $preserveUpdateConfig = $true
  }
  $applyExcludeFiles = if ($preserveUpdateConfig) { $excludeFiles + @('update-config.json') } else { $excludeFiles }

  try {
    Copy-FilteredTree -srcRoot $payloadRoot -dstRoot $root -excludeDirs $excludeDirs -excludeFiles $applyExcludeFiles

    # 선택적 악보 증분 패치 폴더(sheets_patch/)가 있으면 기존 645장 sheets에 병합
    $sheetsPatchDir = Join-Path $payloadRoot 'sheets_patch'
    if (Test-Path -LiteralPath $sheetsPatchDir) {
      Copy-FilteredTree -srcRoot $sheetsPatchDir -dstRoot (Join-Path $root 'sheets') -excludeDirs @() -excludeFiles @()
    }
  } catch {
    # 복사 중 오류 시 백업에서 즉시 자동 복구!
    try {
      Copy-FilteredTree -srcRoot $backupDir -dstRoot $root -excludeDirs @('sheets', '.git', '_update_backup') -excludeFiles @()
    } catch {}
    throw "패치 적용 중 오류가 발생하여 이전 버전으로 자동 복구했습니다: $($_.Exception.Message)"
  }

  # 이전 업데이터에서 교회 PC에 유입되었을 수 있는 개발 전용 파일 안전 정리 (개발 원본 폴더는 보호)
  if (-not (Test-Path -LiteralPath (Join-Path $root '.git')) -and -not (Test-Path -LiteralPath (Join-Path $root '.dev-source'))) {
    foreach ($staleRel in @('패치_배포하기.bat', 'tools\publish-update.ps1', 'HANDOFF.md')) {
      $stalePath = Join-Path $root $staleRel
      if (Test-Path -LiteralPath $stalePath) {
        Remove-Item -LiteralPath $stalePath -Force -ErrorAction SilentlyContinue
      }
    }
  }

  # SmartScreen 차단 표시 해제
  try {
    Get-ChildItem -LiteralPath $root -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
    foreach ($sub in @('tools', 'js', 'css', 'assets', 'assets\fonts', 'assets\backgrounds', 'data')) {
      $sp = Join-Path $root $sub
      if (Test-Path -LiteralPath $sp) {
        Get-ChildItem -LiteralPath $sp -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
      }
    }
  } catch {}

  # 앱 실행 시 1회성 업데이트 완료 알림 표시용 파일 기록
  $notice = @{
    fromVersion = $localVersion
    toVersion = $remoteVersion
    build = $remoteBuild
    notes = $remoteNotes
    updatedAt = [DateTimeOffset]::Now.ToString('o')
  }
  [System.IO.File]::WriteAllText(
    (Join-Path $root 'update-notice.json'),
    $serializer.Serialize($notice),
    [System.Text.UTF8Encoding]::new($false)
  )

  Set-SplashStatus "v$remoteVersion 업그레이드 완료! 앱을 실행합니다..."
  Start-Sleep -Milliseconds 350

  Emit-JsonResult @{
    ok = $true
    applied = $true
    updateAvailable = $true
    fromVersion = $localVersion
    toVersion = $remoteVersion
    remoteBuild = $remoteBuild
    remoteNotes = $remoteNotes
  }
} catch {
  Emit-JsonResult @{
    ok = $false
    applied = $false
    localVersion = $localVersion
    localBuild = $localBuild
    error = $_.Exception.Message
  }
} finally {
  if ($uiForm) {
    try { $uiForm.Close(); $uiForm.Dispose() } catch {}
  }
  if (Test-Path -LiteralPath $tmpDir) {
    try { Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue } catch {}
  }
}
exit 0
