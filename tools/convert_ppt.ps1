param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$InputPaths
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try { [Console]::InputEncoding = [System.Text.Encoding]::UTF8 } catch {}
try { $Host.UI.RawUI.WindowTitle = '오래된 PPT 고화질 변환 도우미 (주찬양 자막 송출기)' } catch {}

if (-not $InputPaths -or $InputPaths.Count -eq 0) {
  Write-Host "====================================================================" -ForegroundColor Cyan
  Write-Host "  [오래된 PPT 고화질 변환 도우미] (주찬양 자막 송출기)" -ForegroundColor Cyan
  Write-Host "====================================================================" -ForegroundColor Cyan
  Write-Host ""
  Write-Host "  사용 방법:" -ForegroundColor Yellow
  Write-Host "  교회에서 쓰던 오래된 .ppt 또는 .pptx 파일(여러 개 가능)을" -ForegroundColor White
  Write-Host "  [PPT_고화질_변환도우미.bat] 아이콘 위에 끌어다 놓으세요(드래그 앤 드롭)." -ForegroundColor White
  Write-Host ""
  Write-Host "  - 악보/바탕그림이 복잡한 오래된 PPT를 100% 원본 모양 그대로" -ForegroundColor Green
  Write-Host "    고화질 PNG 슬라이드 이미지 폴더로 자동 변환해 줍니다." -ForegroundColor Green
  Write-Host "  - 또는 구형 .ppt를 최신 .pptx로 변환해 줍니다." -ForegroundColor Green
  Write-Host "====================================================================" -ForegroundColor Cyan
  exit 0
}

Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host "  [주찬양 자막 송출기] 오래된 PPT / 악보 PPT 일괄 변환 도우미" -ForegroundColor Cyan
Write-Host "====================================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "  [1] 고화질 이미지(PNG) 폴더로 변환 (추천: 악보/바탕그림/구형 PPT 원본 100% 유지)" -ForegroundColor Green
Write-Host "  [2] 최신 .pptx 파일로 변환 (글자 편집 및 텍스트 자막 추출용)" -ForegroundColor Yellow
Write-Host ""
$choice = Read-Host "원하는 번호를 입력하고 Enter를 누르세요 (기본값 1)"
if ([string]::IsNullOrWhiteSpace($choice)) { $choice = "1" }

$files = New-Object System.Collections.Generic.List[string]
foreach ($p in $InputPaths) {
  if (Test-Path -LiteralPath $p -PathType Container) {
    Get-ChildItem -LiteralPath $p -File | Where-Object { $_.Extension -match '^\.(ppt|pptx|pps|ppsx|pptm)$' } | ForEach-Object {
      $files.Add($_.FullName)
    }
  } elseif (Test-Path -LiteralPath $p -PathType Leaf) {
    if ($p -match '\.(ppt|pptx|pps|ppsx|pptm)$') {
      $files.Add((Resolve-Path -LiteralPath $p).Path)
    }
  }
}

if ($files.Count -eq 0) {
  Write-Host "[안내] 변환할 .ppt 또는 .pptx 파일이 없습니다." -ForegroundColor Yellow
  exit 0
}

$wasPptRunning = @(Get-Process -Name 'POWERPNT' -ErrorAction SilentlyContinue).Count -gt 0
try {
  $pptApp = New-Object -ComObject PowerPoint.Application
  try { $pptApp.DisplayAlerts = 1 } catch {} # ppAlertsNone
} catch {
  Write-Host "[오류] 이 PC에 Microsoft PowerPoint가 설치되어 있지 않아 자동 변환을 실행할 수 없습니다." -ForegroundColor Red
  Write-Host "       파워포인트가 설치된 교회 방송실 PC에서 실행해 주세요." -ForegroundColor Yellow
  exit 1
}

try {
  foreach ($filePath in $files) {
    $dir = Split-Path -Parent $filePath
    $baseName = [System.IO.Path]::GetFileNameWithoutExtension($filePath)
    Write-Host "변환 중: $filePath" -ForegroundColor White

    # ReadOnly=$true, Untitled=$false, WithWindow=$false
    $pres = $pptApp.Presentations.Open($filePath, -1, 0, 0)
    try {
      if ($choice -eq "2") {
        $outPptx = Join-Path $dir ($baseName + "_변환.pptx")
        # 24 = ppSaveAsOpenXMLPresentation
        $pres.SaveAs($outPptx, 24)
        Write-Host "  -> 완료: $outPptx" -ForegroundColor Green
      } else {
        $outFolder = Join-Path $dir ($baseName + "_슬라이드이미지")
        New-Item -ItemType Directory -Force -Path $outFolder | Out-Null
        $sw = [double]$pres.PageSetup.SlideWidth
        $sh = [double]$pres.PageSetup.SlideHeight
        if ($sw -le 0) { $sw = 960.0 }
        if ($sh -le 0) { $sh = 720.0 }
        $aspect = $sw / $sh
        if ($aspect -ge (16.0 / 9.0)) {
          $expW = 1920; $expH = [int][Math]::Round(1920.0 / $aspect)
        } else {
          $expH = 1080; $expW = [int][Math]::Round(1080.0 * $aspect)
        }
        $slideIdx = 0
        foreach ($slide in $pres.Slides) {
          $slideIdx++
          $numStr = $slideIdx.ToString("000")
          $outPng = Join-Path $outFolder ("Slide_" + $numStr + ".png")
          $slide.Export($outPng, "PNG", $expW, $expH)
        }
        Write-Host "  -> 완료 ($slideIdx 장): $outFolder" -ForegroundColor Green
        Write-Host "     (이 폴더 안의 PNG 이미지를 통째로 주찬양 자막 송출기 화면에 끌어다 놓으세요!)" -ForegroundColor Cyan
      }
    } finally {
      try { $pres.Close() } catch {}
      try { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) | Out-Null } catch {}
    }
  }
} finally {
  try {
    if (-not $wasPptRunning -and $pptApp.Presentations.Count -eq 0) {
      $pptApp.Quit()
    }
  } catch {}
  try { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pptApp) | Out-Null } catch {}
  try {
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  } catch {}
}

Write-Host ""
Write-Host "모든 변환이 완료되었습니다!" -ForegroundColor Green
