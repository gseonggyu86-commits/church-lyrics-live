# 주찬양 자막 송출기 - 교회 PC 자동 설치 도우미 (최종수정 2026-12-25: HANDOFF.md 등 내부/개발 파일 완전 제외)
param(
  [string]$SourceDir = '',

  [ValidateSet('Auto', 'Current', 'Copy')]
  [string]$Mode = 'Auto',

  [string]$InstallDir = ''
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8 } catch {}

if ([string]::IsNullOrWhiteSpace($SourceDir)) {
  $SourceDir = Split-Path -Parent $PSScriptRoot
}
$appName = '주찬양 자막 송출기'
$source = (Resolve-Path -LiteralPath $SourceDir.Trim('"')).Path.TrimEnd('\')

Write-Host ''
Write-Host '========================================================' -ForegroundColor Cyan
Write-Host "   $appName — 교회 PC 자동 설치 도우미" -ForegroundColor Cyan
Write-Host '========================================================' -ForegroundColor Cyan
Write-Host ''

# 1. 필수 파일 무결성 확인
$requiredFiles = @(
  'index.html',
  'screen.html',
  'assets\app-icon.ico',
  'assets\app-icon.png',
  'assets\fonts\Paperlogy-8ExtraBold.woff2',
  'js\app.js',
  'js\sheet-remaster.js',
  'data\hymns_new_645.js',
  'data\worship_backgrounds.js'
)
$missing = @()
foreach ($rel in $requiredFiles) {
  if (-not (Test-Path -LiteralPath (Join-Path $source $rel))) {
    $missing += $rel
  }
}
if ($missing.Count -gt 0) {
  Write-Host '[오류] 필요한 앱 파일이 빠져 있습니다:' -ForegroundColor Red
  foreach ($m in $missing) {
    Write-Host "  - $m" -ForegroundColor Yellow
  }
  Write-Host ''
  Write-Host '[교회자막송출기] 폴더 전체를 빠짐없이 복사한 뒤 다시 실행해 주세요.' -ForegroundColor Yellow
  exit 1
}

# 2. 실행 위치 감지 (USB / 임시 폴더 vs 로컬 하드디스크)
function Test-IsPortableOrTempPath([string]$dirPath) {
  try {
    $rootDrive = [System.IO.Path]::GetPathRoot($dirPath)
    if ($rootDrive -and $rootDrive.Length -ge 2 -and $rootDrive[1] -eq ':') {
      $di = [System.IO.DriveInfo]::new($rootDrive)
      if ($di.DriveType -in @([System.IO.DriveType]::Removable, [System.IO.DriveType]::CDRom, [System.IO.DriveType]::Network)) {
        return $true
      }
    }
    $tempRoot = [System.IO.Path]::GetTempPath().TrimEnd('\')
    if ($dirPath.StartsWith($tempRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
      return $true
    }
  } catch {}
  return $false
}

function Resolve-DefaultCopyDir {
  $preferred = 'C:\주찬양자막송출기'
  try {
    if (Test-Path -LiteralPath $preferred) {
      $probe = Join-Path $preferred '.write_probe.tmp'
      [System.IO.File]::WriteAllText($probe, 'ok')
      Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
      return $preferred
    } else {
      New-Item -ItemType Directory -Path $preferred -Force | Out-Null
      $probe = Join-Path $preferred '.write_probe.tmp'
      [System.IO.File]::WriteAllText($probe, 'ok')
      Remove-Item -LiteralPath $probe -Force -ErrorAction SilentlyContinue
      # 빈 폴더는 실제 복사 전까지 잠시 제거해 깔끔함 유지
      if ((Get-ChildItem -LiteralPath $preferred -Force | Measure-Object).Count -eq 0) {
        Remove-Item -LiteralPath $preferred -Force -ErrorAction SilentlyContinue
      }
      return $preferred
    }
  } catch {
    return (Join-Path $env:LOCALAPPDATA '주찬양자막송출기')
  }
}

$isFromUsbOrTemp = Test-IsPortableOrTempPath $source
$defaultCopyDir = if ([string]::IsNullOrWhiteSpace($InstallDir)) { Resolve-DefaultCopyDir } else { $InstallDir.TrimEnd('\') }

$chosenMode = $Mode
if ($chosenMode -eq 'Auto') {
  Write-Host "현재 폴더: $source" -ForegroundColor Gray
  Write-Host ''
  if ($isFromUsbOrTemp) {
    Write-Host '[감지] USB 메모리(또는 임시 폴더)에서 실행되었습니다!' -ForegroundColor Yellow
    Write-Host '       USB를 빼도 교회 PC에서 계속 실행되도록 PC로 복사해서 설치합니다.' -ForegroundColor Yellow
    Write-Host ''
    Write-Host "  [1] 교회 PC에 복사하여 정식 설치 (추천 -> $defaultCopyDir)" -ForegroundColor Green
    Write-Host '  [2] 복사하지 않고 현재 위치 그대로 바로가기만 만들기' -ForegroundColor White
    Write-Host ''
    $ans = Read-Host '번호를 입력하고 Enter를 누르세요 (그냥 Enter = 1번 추천)'
    if ($ans.Trim() -eq '2') { $chosenMode = 'Current' } else { $chosenMode = 'Copy' }
  } else {
    Write-Host '설치 방식을 선택해 주세요:' -ForegroundColor White
    Write-Host '  [1] 현재 이 폴더 그대로 바로 설치 (추천 - 바탕화면·시작메뉴 아이콘 생성)' -ForegroundColor Green
    Write-Host "  [2] 고정 폴더($defaultCopyDir)로 복사해서 설치" -ForegroundColor White
    Write-Host ''
    $ans = Read-Host '번호를 입력하고 Enter를 누르세요 (그냥 Enter = 1번 추천)'
    if ($ans.Trim() -eq '2') { $chosenMode = 'Copy' } else { $chosenMode = 'Current' }
  }
}

$targetDir = $source

# 3. Copy 모드일 경우 고속 복사 (robocopy 멀티스레드)
if ($chosenMode -eq 'Copy') {
  $targetDir = $defaultCopyDir
  if ($source.Equals($targetDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    Write-Host ''
    Write-Host "[안내] 이미 대상 폴더($targetDir)에 위치해 있어 복사를 건너뜁니다." -ForegroundColor Cyan
  } else {
    Write-Host ''
    Write-Host "교회 PC 폴더로 앱 및 찬송가 악보(645장)를 복사하는 중..." -ForegroundColor Cyan
    Write-Host "  대상 폴더: $targetDir" -ForegroundColor Gray
    if (-not (Test-Path -LiteralPath $targetDir)) {
      New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
    }
    # 개발 원본 마커(.dev-source), .git, 배포 전용 스크립트, 내부 문서, 원격설정 키트, 기존 .lnk는 교회 PC 복사에서 제외!
    & robocopy $source $targetDir /E /MT:16 /R:2 /W:1 /NP /NFL /NDL /NJH /NJS /XD '.git' '.github' '_update_backup' '_update_tmp*' '원격설정' /XF '*.lnk' '.dev-source' '.update-token' 'update-notice.json' '패치_배포하기.bat' 'publish-update.ps1' 'HANDOFF.md' 'AGENTS.md' 'CLAUDE.md' 'blueprint.md' '_현황판.md' '_지시서_*.md' | Out-Null
    if ($LASTEXITCODE -ge 8) {
      Write-Host "[오류] 파일 복사 중 문제가 발생했습니다 (robocopy code: $LASTEXITCODE)." -ForegroundColor Red
      exit 1
    }
    Write-Host '  [완료] 모든 파일과 645장 악보 데이터 복사 완료!' -ForegroundColor Green
  }
}

# 교회 PC 설치 경로에 실수로 개발 원본 마커(.dev-source)가 복사되어 있지 않도록 안전 정리
# (개발 노트북 자체의 .git 저장소 폴더는 보호하고, .git 없는 교회 PC 설치본에서만 자동 정리!)
$targetDevMarker = Join-Path $targetDir '.dev-source'
$targetHasGit = Test-Path -LiteralPath (Join-Path $targetDir '.git')
if ((Test-Path -LiteralPath $targetDevMarker) -and (($chosenMode -eq 'Copy' -and -not $source.Equals($targetDir, [System.StringComparison]::OrdinalIgnoreCase)) -or (-not $targetHasGit))) {
  Remove-Item -LiteralPath $targetDevMarker -Force -ErrorAction SilentlyContinue
  Write-Host '  [안내] 교회 PC 자동 업데이트 활성화를 위해 개발 마커(.dev-source)를 정리했습니다.' -ForegroundColor Cyan
}

# 4. 인터넷/카톡/USB 다운로드 차단 표시(Zone.Identifier) 안전 해제
Write-Host ''
Write-Host '실행 보안 차단(SmartScreen 표시)을 정리하는 중...' -ForegroundColor Gray
try {
  Get-ChildItem -LiteralPath $targetDir -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
  foreach ($sub in @('tools', 'js', 'css', 'assets', 'assets\fonts', 'assets\backgrounds', 'data')) {
    $subPath = Join-Path $targetDir $sub
    if (Test-Path -LiteralPath $subPath) {
      Get-ChildItem -LiteralPath $subPath -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
    }
  }
} catch {}

# 5. 브라우저 자동 탐지 (Chrome 우선, 없으면 Windows 기본 Edge)
function Find-PreferredBrowser {
  $candidates = @(
    @{ Name = 'Google Chrome'; Path = (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe') },
    @{ Name = 'Google Chrome'; Path = (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe') },
    @{ Name = 'Google Chrome'; Path = (Join-Path $env:LocalAppData 'Google\Chrome\Application\chrome.exe') },
    @{ Name = 'Microsoft Edge'; Path = (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe') },
    @{ Name = 'Microsoft Edge'; Path = (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe') }
  )
  foreach ($c in $candidates) {
    if (-not [string]::IsNullOrWhiteSpace($c.Path) -and (Test-Path -LiteralPath $c.Path)) {
      return $c
    }
  }
  return $null
}

$indexFile = Join-Path $targetDir 'index.html'
$iconFile  = Join-Path $targetDir 'assets\app-icon.ico'
$batFile   = Join-Path $targetDir '교회자막_실행.bat'
$vbsFile   = Join-Path $targetDir 'tools\launch-silent.vbs'
$wscriptExe = Join-Path $env:WINDIR 'System32\wscript.exe'
$browser   = Find-PreferredBrowser

$shortcutTarget = ''
$shortcutArgs = ''
$shortcutWindowStyle = 1 # Normal

if ((Test-Path -LiteralPath $vbsFile) -and (Test-Path -LiteralPath $wscriptExe)) {
  $shortcutTarget = $wscriptExe
  $shortcutArgs = "`"$vbsFile`""
  $shortcutWindowStyle = 1
  $bLabel = if ($browser) { "$($browser.Name) 전용 앱 창 + 확장 모니터 로컬 브리지" } else { "Windows 기본 브라우저 + 확장 모니터 로컬 브리지" }
  Write-Host "실행 엔진: $bLabel" -ForegroundColor Cyan
} else {
  $shortcutTarget = $batFile
  $shortcutArgs = ''
  $shortcutWindowStyle = 7
  Write-Host '실행 엔진: 배치 런처 + 확장 모니터 로컬 브리지' -ForegroundColor Cyan
}

# 6. 바탕화면 · 시작 메뉴 · 설치 폴더 바로가기 자동 생성
$desktopDir   = [Environment]::GetFolderPath('Desktop')
$startMenuDir = [Environment]::GetFolderPath('Programs')
$ws = New-Object -ComObject WScript.Shell

$shortcuts = @(
  @{ Path = (Join-Path $desktopDir "$appName.lnk");        Label = '바탕화면 바로가기' },
  @{ Path = (Join-Path $startMenuDir "$appName.lnk");      Label = '시작 메뉴 등록  ' },
  @{ Path = (Join-Path $targetDir "$appName 실행.lnk");    Label = '폴더 안 바로가기' }
)

Write-Host ''
foreach ($item in $shortcuts) {
  $sc = $ws.CreateShortcut($item.Path)
  $sc.TargetPath = $shortcutTarget
  $sc.Arguments = $shortcutArgs
  $sc.WorkingDirectory = $targetDir
  $sc.WindowStyle = $shortcutWindowStyle
  if (Test-Path -LiteralPath $iconFile) {
    $sc.IconLocation = "$iconFile,0"
  }
  $sc.Description = "$appName (교회 예배 절단위 자막 전용 · 오프라인)"
  $sc.Save()
  Write-Host "  [완료] $($item.Label): $($item.Path)" -ForegroundColor Green
}

# 7. Windows 바탕화면/탐색기 아이콘 캐시 즉시 새로고침
try {
  Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SubtitleShellRefresh { [DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, IntPtr dwItem1, IntPtr dwItem2); }' -ErrorAction SilentlyContinue
  [SubtitleShellRefresh]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
} catch {}

Write-Host ''
Write-Host '========================================================' -ForegroundColor Green
Write-Host "  설치가 완료되었습니다!" -ForegroundColor Green
Write-Host "  설치 경로: $targetDir" -ForegroundColor White
Write-Host ''
Write-Host "  바탕화면의 [$appName] 아이콘을 더블클릭하면" -ForegroundColor Green
Write-Host '  인터넷이 있을 땐 최신 패치를 자동 업데이트하고,' -ForegroundColor Cyan
Write-Host '  인터넷이 없어도 오프라인으로 바로 실행됩니다.' -ForegroundColor Green
if ($chosenMode -eq 'Copy' -and $isFromUsbOrTemp) {
  Write-Host '  (이제 USB 메모리를 안전하게 빼셔도 됩니다!)' -ForegroundColor Yellow
}
Write-Host '========================================================' -ForegroundColor Green
Write-Host ''
