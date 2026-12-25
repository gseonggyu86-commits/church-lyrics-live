# 주찬양 자막 송출기 - 무설치 로컬 브리지·앱 런처 (최종수정 2026-12-25: 기본 포트 38471 최우선 해제 대기 강화)
param(
  [string]$AppDir = '',
  [int]$Port = 38471
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($AppDir)) {
  $AppDir = Split-Path -Parent $PSScriptRoot
}
$root = (Resolve-Path -LiteralPath $AppDir).Path.TrimEnd('\')
$indexPath = Join-Path $root 'index.html'
$bridgeScript = Join-Path $root 'tools\local-bridge.ps1'
$updaterScript = Join-Path $root 'tools\check-update.ps1'

if (-not (Test-Path -LiteralPath $indexPath)) {
  exit 1
}

# 0. 자동 업데이트 확인 및 적용 (교회 PC에서 실행 시 2~3초 내 빠른 체크, 오프라인이면 즉시 스킵)
if (Test-Path -LiteralPath $updaterScript) {
  try {
    & $updaterScript -AppDir $root -Mode Startup
  } catch {}
}

$expectedBridgeVersion = 5

function Test-BridgeAlive([int]$checkPort, [string]$expectedRoot) {
  try {
    $resp = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/ping" -f $checkPort) -TimeoutSec 1 -ErrorAction Stop
    if ($resp -and $resp.ok -eq $true -and $resp.app -eq 'ChurchLyricsLive') {
      if ($resp.appDir -and $resp.appDir.TrimEnd('\').Equals($expectedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        $ver = 0
        try { $ver = [int]$resp.bridgeVersion } catch {}
        if ($ver -lt $expectedBridgeVersion) {
          return 'outdated'
        }
        return 'same'
      }
      return 'other'
    }
  } catch {}
  return 'none'
}

# 1. 로컬 브리지(무설치 PowerShell HTTP + 확장 모니터 제어 + PowerPoint 원본 변환) 기동 또는 재사용
$activePort = 0
if (Test-Path -LiteralPath $bridgeScript) {
  $candidates = @($Port, ($Port + 1), ($Port + 2), ($Port + 3), ($Port + 4))
  foreach ($p in $candidates) {
    $state = Test-BridgeAlive -checkPort $p -expectedRoot $root
    if ($state -eq 'outdated') {
      # 구버전 브리지가 떠 있으면 자동 종료 후 기본 포트(38471)가 완전히 풀릴 때까지 최대 2초 대기
      try { Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/api/shutdown" -f $p) -Method Post -TimeoutSec 1 | Out-Null } catch {}
      for ($w = 0; $w -lt 16; $w++) {
        Start-Sleep -Milliseconds 125
        $state = Test-BridgeAlive -checkPort $p -expectedRoot $root
        if ($state -eq 'none') { break }
      }
    }
    if ($state -eq 'same') {
      $activePort = $p
      break
    } elseif ($state -eq 'none') {
      $psExe = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
      if (-not (Test-Path -LiteralPath $psExe)) { $psExe = 'powershell.exe' }
      $spawnedBridge = Start-Process -FilePath $psExe -WindowStyle Hidden -PassThru -WorkingDirectory $root -ArgumentList @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', $bridgeScript,
        '-AppDir', $root,
        '-Port', [string]$p
      )

      # 브리지 응답 대기 (저사양 PC C# 최초 컴파일 포함 최대 10초 대기)
      for ($i = 0; $i -lt 80; $i++) {
        Start-Sleep -Milliseconds 125
        if ((Test-BridgeAlive -checkPort $p -expectedRoot $root) -eq 'same') {
          $activePort = $p
          break
        }
        if ($spawnedBridge -and $spawnedBridge.HasExited) {
          break
        }
      }
      if ($activePort -gt 0) { break }
      # 시간 초과 시 중복 포트 기동 전 미응답 프로세스 안전 정리
      if ($spawnedBridge -and -not $spawnedBridge.HasExited) {
        try { $spawnedBridge.Kill() } catch {}
      }
    }
  }
}

$targetUri = if ($activePort -gt 0) {
  "http://127.0.0.1:$activePort/index.html"
} else {
  ([System.Uri]::new($indexPath)).AbsoluteUri
}

# 2. Chrome 우선, 없으면 Edge 전용 앱 창(주소창 없음)으로 실행
$browsers = @(
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LocalAppData 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }

foreach ($exe in $browsers) {
  if (Test-Path -LiteralPath $exe) {
    Start-Process -FilePath $exe -ArgumentList @("--app=$targetUri", '--start-maximized') -WorkingDirectory $root
    exit 0
  }
}

Start-Process -FilePath $targetUri
exit 0
