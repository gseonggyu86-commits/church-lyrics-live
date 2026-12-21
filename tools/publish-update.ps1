param(
  [string]$Notes = '',
  [string]$NextVersion = '',
  [string]$RepoUrl = '',
  [switch]$NonInteractive
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8 } catch {}

Add-Type -AssemblyName System.Web.Extensions
$serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer

$root = (Resolve-Path -LiteralPath (Split-Path -Parent $PSScriptRoot)).Path.TrimEnd('\')
Set-Location -LiteralPath $root

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '   주찬양 자막 송출기 — 노트북 원클릭 패치 배포 도우미' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''

# 1. Git 설치 확인
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host '[오류] 이 PC에 Git이 설치되어 있지 않습니다.' -ForegroundColor Red
  Write-Host '       https://git-scm.com 에서 Git을 설치한 뒤 다시 실행해 주세요.' -ForegroundColor Yellow
  exit 1
}

# 개발 원본 마커 보장 (이 노트북은 자동 덮어쓰기 방지)
$devMarker = Join-Path $root '.dev-source'
if (-not (Test-Path -LiteralPath $devMarker)) {
  [System.IO.File]::WriteAllText($devMarker, "개발/패치 배포용 원본 노트북 폴더입니다.`r`n", [System.Text.UTF8Encoding]::new($false))
}

function Parse-GitHubOwnerRepo([string]$inputStr) {
  $s = ($inputStr -replace '\s+', '').Trim()
  if (-not $s) { return '' }
  if ($s -match 'github\.com[:/]([^/\s]+)/([^/\s]+?)(?:\.git)?/?$') {
    return ($Matches[1] + '/' + $Matches[2])
  }
  if ($s -match '^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+?)(?:\.git)?$') {
    return ($Matches[1] + '/' + $Matches[2])
  }
  return ''
}

function Read-JsonObj([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return @{} }
  try {
    return $serializer.DeserializeObject([System.IO.File]::ReadAllText($path, [System.Text.Encoding]::UTF8))
  } catch {
    return @{}
  }
}

function Write-PrettyJson([string]$path, [hashtable]$obj) {
  $raw = $obj | ConvertTo-Json -Depth 6
  [System.IO.File]::WriteAllText($path, $raw + "`r`n", [System.Text.UTF8Encoding]::new($false))
}

# 2. update-config.json 및 GitHub 저장소 연결 확인
$cfgPath = Join-Path $root 'update-config.json'
$cfg = Read-JsonObj $cfgPath
$githubRepo = if ($cfg -and $cfg['githubRepo']) { ([string]$cfg['githubRepo']).Trim() } else { '' }
$branch = if ($cfg -and $cfg['branch']) { ([string]$cfg['branch']).Trim() } else { 'main' }

if ($RepoUrl) {
  $parsed = Parse-GitHubOwnerRepo $RepoUrl
  if ($parsed) { $githubRepo = $parsed }
}

if (-not $githubRepo) {
  if ($NonInteractive) {
    Write-Host '[오류] GitHub 저장소(githubRepo)가 아직 설정되지 않았습니다.' -ForegroundColor Red
    exit 1
  }
  Write-Host '[최초 1회 설정] GitHub 저장소를 연결합니다.' -ForegroundColor Yellow
  Write-Host '  1) https://github.com/new 에서 새 저장소를 만드세요 (예: church-lyrics-live)' -ForegroundColor Gray
  Write-Host '  2) 만들어진 주소(예: https://github.com/아이디/church-lyrics-live)를 아래에 붙여넣으세요.' -ForegroundColor Gray
  Write-Host ''
  $inRepo = Read-Host 'GitHub 저장소 주소 (또는 아이디/저장소명)'
  $githubRepo = Parse-GitHubOwnerRepo $inRepo
  if (-not $githubRepo) {
    Write-Host '[오류] 올바른 GitHub 저장소 주소 형식이 아닙니다.' -ForegroundColor Red
    exit 1
  }
}

$remoteGitUrl = "https://github.com/$githubRepo.git"
Write-PrettyJson $cfgPath @{
  enabled = $true
  githubRepo = $githubRepo
  branch = $branch
  timeoutSec = 3
}

function Invoke-GitCapture([string[]]$gitArgs) {
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = (& git @gitArgs 2>&1)
    $code = $LASTEXITCODE
    return @{ Code = $code; Output = (($out | ForEach-Object { $_.ToString() }) -join "`n").Trim() }
  } finally {
    $ErrorActionPreference = $prevPref
  }
}

# 3. Git 저장소 초기화 및 원격 연결
if (-not (Test-Path -LiteralPath (Join-Path $root '.git'))) {
  Write-Host '[Git] 로컬 저장소를 초기화합니다...' -ForegroundColor Gray
  $initRes = Invoke-GitCapture @('init', '-b', $branch)
  if ($initRes.Code -ne 0) {
    throw "Git init 실패: $($initRes.Output)"
  }
}

$uNameRes = Invoke-GitCapture @('config', 'user.name')
if ($uNameRes.Code -ne 0 -or [string]::IsNullOrWhiteSpace($uNameRes.Output)) {
  [void](Invoke-GitCapture @('config', 'user.name', 'ChurchLyricsLive Publisher'))
}
$uMailRes = Invoke-GitCapture @('config', 'user.email')
if ($uMailRes.Code -ne 0 -or [string]::IsNullOrWhiteSpace($uMailRes.Output)) {
  [void](Invoke-GitCapture @('config', 'user.email', 'publisher@church-lyrics-live.local'))
}

$originRes = Invoke-GitCapture @('remote', 'get-url', 'origin')
if ($originRes.Code -ne 0 -or [string]::IsNullOrWhiteSpace($originRes.Output)) {
  [void](Invoke-GitCapture @('remote', 'add', 'origin', $remoteGitUrl))
} elseif (-not $originRes.Output.Equals($remoteGitUrl, [System.StringComparison]::OrdinalIgnoreCase)) {
  [void](Invoke-GitCapture @('remote', 'set-url', 'origin', $remoteGitUrl))
}

# 4. 버전 및 빌드 번호 결정
$verPath = Join-Path $root 'version.json'
$verObj = Read-JsonObj $verPath
$curVer = if ($verObj -and $verObj['version']) { [string]$verObj['version'] } else { '1.0.0' }
$curBuild = 0
if ($verObj -and $null -ne $verObj['build']) {
  try { $curBuild = [int]$verObj['build'] } catch {}
}

$suggestedVer = '1.0.1'
if ($curVer -match '^(\d+)\.(\d+)\.(\d+)$') {
  $suggestedVer = "$($Matches[1]).$($Matches[2]).$([int]$Matches[3] + 1)"
}
$nextBuild = $curBuild + 1

# 첫 커밋 전이라면 v1.0.0 (build 1) 유지 가능
$headRes = Invoke-GitCapture @('rev-parse', '--verify', 'HEAD')
$hasAnyCommit = ($headRes.Code -eq 0)

if (-not $hasAnyCommit -and $curBuild -le 1) {
  $suggestedVer = $curVer
  $nextBuild = [Math]::Max(1, $curBuild)
}

Write-Host "연결된 GitHub 저장소 : $githubRepo ($branch)" -ForegroundColor Green
Write-Host "현재 버전            : v$curVer (build $curBuild)" -ForegroundColor White
Write-Host ''

if ([string]::IsNullOrWhiteSpace($NextVersion)) {
  if ($NonInteractive) {
    $NextVersion = $suggestedVer
  } else {
    $ansVer = Read-Host "배포할 새 버전 번호 (그냥 Enter = $suggestedVer)"
    $NextVersion = if ([string]::IsNullOrWhiteSpace($ansVer)) { $suggestedVer } else { $ansVer.Trim().TrimStart('v', 'V') }
  }
}

if ([string]::IsNullOrWhiteSpace($Notes)) {
  if ($NonInteractive) {
    $Notes = "패치 v$NextVersion 업데이트"
  } else {
    $ansNotes = Read-Host '패치 한 줄 설명 (예: PPT 절 구분 개선, 그냥 Enter = 기본 문구)'
    $Notes = if ([string]::IsNullOrWhiteSpace($ansNotes)) { "v$NextVersion 패치 업데이트" } else { $ansNotes.Trim() }
  }
}

$tagName = "v$NextVersion"
$releasedAt = [DateTimeOffset]::Now.ToString('o')

Write-PrettyJson $verPath @{
  app = 'ChurchLyricsLive'
  version = $NextVersion
  build = $nextBuild
  tag = $tagName
  releasedAt = $releasedAt
  notes = $Notes
}

Write-Host ''
Write-Host "[1/3] 패치 파일 스테이징 및 커밋 중... ($tagName, build $nextBuild)" -ForegroundColor Cyan
Write-Host '      (141MB 찬송가 악보 폴더 sheets/는 자동 제외되어 몇 초 만에 끝납니다)' -ForegroundColor Gray

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
try {
  & git add -A
  & git status --short

  $statusOut = (& git status --porcelain)
  if (-not [string]::IsNullOrWhiteSpace(($statusOut -join ''))) {
    & git commit -m "Release ${tagName}: $Notes"
    if ($LASTEXITCODE -ne 0) {
      Write-Host '[오류] Git 커밋에 실패했습니다.' -ForegroundColor Red
      exit 1
    }
  } else {
    Write-Host '[안내] 변경된 파일이 없어 현재 상태로 태그를 배포합니다.' -ForegroundColor Yellow
  }

  Write-Host ''
  Write-Host "[2/3] 릴리스 태그 생성 중... ($tagName)" -ForegroundColor Cyan
  & git tag -f $tagName

  Write-Host ''
  Write-Host "[3/3] GitHub에 업로드(Push) 중... ($remoteGitUrl)" -ForegroundColor Cyan
  Write-Host '      (최초 1회만 브라우저 GitHub 로그인 창이 뜰 수 있습니다)' -ForegroundColor Gray
  & git push -u origin $branch
  if ($LASTEXITCODE -ne 0) {
    Write-Host '[오류] GitHub 푸시에 실패했습니다. 인터넷 연결과 GitHub 로그인을 확인해 주세요.' -ForegroundColor Red
    exit 1
  }
  & git push origin $tagName --force
  if ($LASTEXITCODE -ne 0) {
    Write-Host '[경고] 태그 푸시에 실패했지만 main 브랜치는 배포되었습니다.' -ForegroundColor Yellow
  }
} finally {
  $ErrorActionPreference = $prevEap
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Green
Write-Host "  ✅ 배포 완료! ($tagName · build $nextBuild)" -ForegroundColor Green
Write-Host "  변경 내용: $Notes" -ForegroundColor White
Write-Host ''
Write-Host '  이제 교회 PC에서 [주찬양 자막 송출기] 아이콘을 실행하면' -ForegroundColor Green
Write-Host '  2~3초 만에 자동으로 최신 버전으로 업그레이드됩니다!' -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Green
Write-Host ''
