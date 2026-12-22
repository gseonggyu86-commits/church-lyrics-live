param(
  [Parameter(Mandatory = $true)]
  [string]$InputPath,

  [Parameter(Mandatory = $true)]
  [string]$OutJsonPath,

  [int]$HideF5Buttons = 1,
  [int]$SkipHidden = 1
)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Web.Extensions

$serializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$serializer.MaxJsonLength = [int]::MaxValue

function Write-ResultJson([hashtable]$obj) {
  $json = $serializer.Serialize($obj)
  [System.IO.File]::WriteAllText($OutJsonPath, $json, [System.Text.UTF8Encoding]::new($false))
}

function Clean-PptText([string]$raw) {
  if ([string]::IsNullOrEmpty($raw)) { return '' }
  $t = $raw -replace "`r`n", "`n"
  $t = $t -replace "[`r`v]", "`n"
  $t = $t -replace "[\x00-\x08\x0E-\x1F]", ''
  $t = $t -replace "\n{3,}", "`n`n"
  return $t.Trim()
}

function Get-ShapeCleanText($shape) {
  try {
    if ($shape.HasTextFrame -eq -1 -and $shape.TextFrame.HasText -eq -1) {
      return (Clean-PptText $shape.TextFrame.TextRange.Text)
    }
  } catch {}
  try {
    if ($shape.HasTable -eq -1) {
      $cells = New-Object System.Collections.Generic.List[string]
      $tbl = $shape.Table
      for ($r = 1; $r -le $tbl.Rows.Count; $r++) {
        $rowTexts = New-Object System.Collections.Generic.List[string]
        for ($c = 1; $c -le $tbl.Columns.Count; $c++) {
          $ct = Clean-PptText $tbl.Cell($r, $c).Shape.TextFrame.TextRange.Text
          if ($ct) { $rowTexts.Add($ct) }
        }
        if ($rowTexts.Count -gt 0) { $cells.Add(($rowTexts -join ' ')) }
      }
      return ($cells -join "`n").Trim()
    }
  } catch {}
  return ''
}

function Test-ShapeHasAction($shape) {
  try {
    # ppMouseClick = 1, ppMouseOver = 2, ppActionNone = 0
    if ($shape.ActionSettings.Item(1).Action -ne 0) { return $true }
  } catch {}
  try {
    if ($shape.ActionSettings.Item(2).Action -ne 0) { return $true }
  } catch {}
  try {
    if ($shape.HasTextFrame -eq -1 -and $shape.TextFrame.HasText -eq -1) {
      $tr = $shape.TextFrame.TextRange
      if ($tr.ActionSettings.Item(1).Action -ne 0) { return $true }
      $runCount = [Math]::Min(8, $tr.Runs().Count)
      for ($r = 1; $r -le $runCount; $r++) {
        if ($tr.Runs($r).ActionSettings.Item(1).Action -ne 0) { return $true }
      }
    }
  } catch {}
  return $false
}

function Resolve-SubAddressToOrigSlide([string]$subAddr, $slideIdMap, [int]$totalCount) {
  if ([string]::IsNullOrWhiteSpace($subAddr)) { return 0 }
  $parts = $subAddr.Split(',')
  if ($parts.Length -ge 2) {
    $idStr = $parts[0].Trim()
    if ($idStr -and $slideIdMap -and $slideIdMap.ContainsKey($idStr)) {
      return [int]$slideIdMap[$idStr]
    }
    $idxNum = 0
    if ([int]::TryParse($parts[1].Trim(), [ref]$idxNum)) {
      if ($idxNum -ge 1 -and $idxNum -le $totalCount) { return $idxNum }
    }
  }
  if ($subAddr -match '^\s*(?:Slide\s*|슬라이드\s*)?(\d{1,3})\s*$') {
    $n = [int]$Matches[1]
    if ($n -ge 1 -and $n -le $totalCount) { return $n }
  }
  return 0
}

function Get-ShapeJumpTargetOrigSlide($shape, $slideIdMap, [int]$totalCount) {
  foreach ($triggerIdx in @(1, 2)) {
    try {
      $act = $shape.ActionSettings.Item($triggerIdx)
      $actionType = [int]$act.Action
      if ($actionType -eq 3) { return 1 } # ppActionFirstSlide
      if ($actionType -eq 4) { return $totalCount } # ppActionLastSlide
      if ($actionType -eq 7) { # ppActionHyperlink
        $resolved = Resolve-SubAddressToOrigSlide ([string]$act.Hyperlink.SubAddress) $slideIdMap $totalCount
        if ($resolved -gt 0) { return $resolved }
      }
    } catch {}
  }
  try {
    if ($shape.HasTextFrame -eq -1 -and $shape.TextFrame.HasText -eq -1) {
      $tr = $shape.TextFrame.TextRange
      try {
        $trAct = $tr.ActionSettings.Item(1)
        if ([int]$trAct.Action -eq 7) {
          $resolved = Resolve-SubAddressToOrigSlide ([string]$trAct.Hyperlink.SubAddress) $slideIdMap $totalCount
          if ($resolved -gt 0) { return $resolved }
        } elseif ([int]$trAct.Action -eq 3) {
          return 1
        }
      } catch {}
      $runCount = [Math]::Min(8, $tr.Runs().Count)
      for ($r = 1; $r -le $runCount; $r++) {
        try {
          $rAct = $tr.Runs($r).ActionSettings.Item(1)
          if ([int]$rAct.Action -eq 7) {
            $resolved = Resolve-SubAddressToOrigSlide ([string]$rAct.Hyperlink.SubAddress) $slideIdMap $totalCount
            if ($resolved -gt 0) { return $resolved }
          } elseif ([int]$rAct.Action -eq 3) {
            return 1
          }
        } catch {}
      }
    }
  } catch {}
  return 0
}

function Collect-F5JumpHintsFromShape($shape, $slideIdMap, [int]$totalCount, $hintsList, $seenSet, [int]$depth = 0) {
  if ($depth -gt 2 -or $null -eq $shape) { return }
  try {
    if ($shape.Type -eq 6) { # msoGroup
      $giCount = $shape.GroupItems.Count
      for ($g = 1; $g -le $giCount; $g++) {
        Collect-F5JumpHintsFromShape ($shape.GroupItems.Item($g)) $slideIdMap $totalCount $hintsList $seenSet ($depth + 1)
      }
    }
  } catch {}
  try {
    if ($shape.HasTable -eq -1) {
      $tbl = $shape.Table
      for ($r = 1; $r -le $tbl.Rows.Count; $r++) {
        for ($c = 1; $c -le $tbl.Columns.Count; $c++) {
          Collect-F5JumpHintsFromShape ($tbl.Cell($r, $c).Shape) $slideIdMap $totalCount $hintsList $seenSet ($depth + 1)
        }
      }
      return
    }
  } catch {}

  $target = Get-ShapeJumpTargetOrigSlide $shape $slideIdMap $totalCount
  if ($target -gt 0) {
    $txt = Get-ShapeCleanText $shape
    if ($txt -and $txt.Length -le 40) {
      $dedupKey = "$target|" + ($txt -replace '\s+', '')
      if (-not $seenSet.Contains($dedupKey)) {
        [void]$seenSet.Add($dedupKey)
        $hintsList.Add(@{
          targetOrigSlide = $target
          text = $txt
        })
      }
    }
  }
}

function Parse-StandaloneSectionBadge([string]$txt) {
  if ([string]::IsNullOrWhiteSpace($txt)) { return '' }
  $t = $txt.Trim()
  $t = $t -replace '^[\[\(<【〔「『\-·•=\s]+', ''
  $t = $t -replace '[\]\)>】〕」』\-·•=\s]+$', ''
  $t = $t.Trim()
  if (-not $t -or $t.Length -gt 22) { return '' }

  if ($t -match '^(?:제\s*)?([1-9]|1[0-2])\s*절(?:\s*(?:\.\s*|\((?:전반|후반|\d+\s*/\s*\d+)\)|[-·]\s*(?:전반|후반|\d+)))?$') {
    return ($Matches[1] + '절')
  }
  if ($t -match '^(?:Verse|Ver\.?|V\.?)\s*([1-9]|1[0-2])$') {
    return ($Matches[1] + '절')
  }
  if ($t -match '^(?:프리\s*코러스|Pre[\s-]?Chorus)(?:\s*\d+)?$') {
    return '프리코러스'
  }
  if ($t -match '^(?:후렴구?|코러스|Chorus|Refrain)(?:\s*\d+)?(?:\s*\((?:전반|후반|\d+\s*/\s*\d+)\))?$') {
    return '후렴'
  }
  if ($t -match '^(?:브릿지|브리지|Bridge)(?:\s*\d+)?$') {
    return '브릿지'
  }
  if ($t -match '^(?:전주|Intro)$') { return '전주' }
  if ($t -match '^(?:간주|Interlude)$') { return '간주' }
  if ($t -match '^(?:후주|Outro)$') { return '후주' }
  if ($t -match '^(?:엔딩|Ending|마무리|Tag|코다|Coda)$') { return '엔딩' }
  if ($t -match '^(?:아\s*[-~·]?\s*멘|Amen)$') { return '아멘' }
  return ''
}

function Convert-CircledDigitToInt([string]$ch) {
  $map = @{ '①'=1; '②'=2; '③'=3; '④'=4; '⑤'=5; '⑥'=6; '⑦'=7; '⑧'=8; '⑨'=9; '⑩'=10; '⑪'=11; '⑫'=12 }
  if ($map.ContainsKey($ch)) { return [int]$map[$ch] }
  return 0
}

function Test-IsF5NavShape($shape, [double]$sw, [double]$sh, [string]$txt, $repeatedBottomTexts) {
  $w = 0.0; $h = 0.0; $top = 0.0; $left = 0.0
  try {
    $w = [double]$shape.Width
    $h = [double]$shape.Height
    $top = [double]$shape.Top
    $left = [double]$shape.Left
  } catch {}

  $slideArea = [Math]::Max(1.0, $sw * $sh)
  $areaRatio = ($w * $h) / $slideArea
  $topRatio = $top / [Math]::Max(1.0, $sh)
  $bottomRatio = ($top + $h) / [Math]::Max(1.0, $sh)
  $widthRatio = $w / [Math]::Max(1.0, $sw)
  $compactText = ($txt -replace '\s+', '')
  $isEdgeZone = ($topRatio -ge 0.76 -or $bottomRatio -le 0.14)

  # 본문/배경/악보 수준의 큰 도형이나 긴 가사는 절대 숨기지 않음
  if ($areaRatio -gt 0.22 -or $compactText.Length -gt 22) {
    return $false
  }
  # 중앙 영역의 넓은 그림(악보 1단/2단 등)은 액션이 걸려 있어도 절대 숨기지 않음
  if (-not $isEdgeZone -and ($widthRatio -gt 0.35 -or $compactText.Length -eq 0)) {
    return $false
  }

  # 1) 하이퍼링크 / 슬라이드 점프 / 매크로 실행 단추 (F5 송출용 리모컨 버튼)
  $hasAction = Test-ShapeHasAction $shape
  if ($hasAction) {
    return $true
  }

  # 2) 그룹 도형 내부에 하이퍼링크 버튼들이 묶여 있는 경우
  try {
    if ($shape.Type -eq 6) { # msoGroup
      $giCount = $shape.GroupItems.Count
      $actionChildren = 0
      for ($g = 1; $g -le $giCount; $g++) {
        if (Test-ShapeHasAction $shape.GroupItems.Item($g)) {
          $actionChildren++
        }
      }
      if ($giCount -gt 0 -and $actionChildren -gt 0 -and $topRatio -ge 0.74) {
        return $true
      }
    }
  } catch {}

  # 3) PowerPoint 내장 실행 단추(AutoShapeType 125~136: msoShapeActionButton*)
  try {
    $ast = [int]$shape.AutoShapeType
    if ($ast -ge 125 -and $ast -le 136) {
      return $true
    }
  } catch {}

  # 4) 여러 슬라이드 하단에 동일하게 반복 배치된 F5 절 이동 바 버튼 (예: '1 따스한 성령님', '2 사랑과 진리의')
  if ($repeatedBottomTexts -and $topRatio -ge 0.78 -and $areaRatio -lt 0.08 -and $compactText.Length -gt 0) {
    if ($repeatedBottomTexts.Contains($compactText)) {
      return $true
    }
  }

  # 5) 슬라이드 하단/구석의 F5 페이지 카운터·장수 점프 바·절 원형 버튼 (하이퍼링크가 풀린 경우 포함)
  if ($areaRatio -lt 0.08 -and $isEdgeZone) {
    # 예: 1/16, 1 / 13, <#>/16 (슬라이드 마스터 페이지 카운터 포함)
    if ($txt -match '^(?:\<#\>|‹#›|\d{1,3})\s*/\s*\d{1,3}$') { return $true }
    # 예: 1-90, 91-180, 451-558
    if ($txt -match '^\d{1,3}\s*[-~]\s*\d{1,3}$') { return $true }
    # 하단 원형 절 버튼 (1, 2, 3, 4, ①, ②, 목차, 처음으로, 이전, 다음)
    if ($topRatio -ge 0.78) {
      if ($txt -match '^([1-9]|1[0-2]|[①-⑫])$') { return $true }
      if ($txt -match '^(목차|처음|처음으로|이전|다음|끝|종료|홈|HOME|NEXT|PREV|INDEX|MENU|◀|▶|◄|►)$') { return $true }
    }
  }

  return $false
}

function Convert-PngToDataUrl([string]$pngPath) {
  $rawBytes = [System.IO.File]::ReadAllBytes($pngPath)
  # PNG가 950KB 이하이면 무손실 PNG 그대로 유지(글자·악보 100% 칼화질)
  if ($rawBytes.Length -le 950000) {
    return 'data:image/png;base64,' + [Convert]::ToBase64String($rawBytes)
  }
  # 사진 배경 등으로 매우 큰 경우에만 고품질 JPEG(93%)로 경량화
  $img = $null
  $ms = $null
  try {
    $img = [System.Drawing.Image]::FromFile($pngPath)
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
    if ($codec) {
      $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
      $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]93)
      $ms = New-Object System.IO.MemoryStream
      $img.Save($ms, $codec, $ep)
      return 'data:image/jpeg;base64,' + [Convert]::ToBase64String($ms.ToArray())
    }
  } catch {
  } finally {
    if ($ms) { $ms.Dispose() }
    if ($img) { $img.Dispose() }
  }
  return 'data:image/png;base64,' + [Convert]::ToBase64String($rawBytes)
}

if (-not (Test-Path -LiteralPath $InputPath)) {
  Write-ResultJson @{ ok = $false; error = '입력 PPT 파일을 찾을 수 없습니다.' }
  exit 1
}

$wasRunning = @(Get-Process -Name 'POWERPNT' -ErrorAction SilentlyContinue).Count -gt 0
$pptApp = $null
$pres = $null
$tempExportDir = Join-Path ([System.IO.Path]::GetTempPath()) ('jcy_ppt_exp_' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tempExportDir | Out-Null

try {
  try {
    $pptApp = New-Object -ComObject PowerPoint.Application
    try { $pptApp.DisplayAlerts = 1 } catch {} # ppAlertsNone
  } catch {
    Write-ResultJson @{ ok = $false; error = '이 PC에 Microsoft PowerPoint가 설치되어 있지 않습니다.' }
    exit 0
  }

  # ReadOnly=-1(msoTrue), Untitled=0(msoFalse), WithWindow=0(msoFalse)
  $pres = $pptApp.Presentations.Open($InputPath, -1, 0, 0)

  $sw = [double]$pres.PageSetup.SlideWidth
  $sh = [double]$pres.PageSetup.SlideHeight
  if ($sw -le 0) { $sw = 960.0 }
  if ($sh -le 0) { $sh = 720.0 }
  $aspect = $sw / $sh

  # 원본 비율(4:3 또는 16:9) 100% 유지 — 찌그러짐 방지!
  if ($aspect -ge (16.0 / 9.0)) {
    $expW = 1920
    $expH = [int][Math]::Round(1920.0 / $aspect)
  } else {
    $expH = 1080
    $expW = [int][Math]::Round(1080.0 * $aspect)
  }

  $f5HiddenCount = 0
  $hiddenSlidesSkipped = 0
  $totalCount = $pres.Slides.Count

  # SlideID -> 원본 슬라이드 번호(1-based) 맵 구축 (F5 하이퍼링크 절 이동 버튼 대상 정확 해석용)
  $slideIdMap = @{}
  for ($si = 1; $si -le $totalCount; $si++) {
    try {
      $sid = [string]$pres.Slides.Item($si).SlideID
      if ($sid) { $slideIdMap[$sid] = $si }
    } catch {}
  }

  $f5JumpHints = New-Object System.Collections.Generic.List[object]
  $f5JumpSeen = New-Object 'System.Collections.Generic.HashSet[string]'

  # 사전 스캔:
  # 1) 3장 이상 슬라이드 하단(78% 아래)에 동일하게 반복 배치된 F5 이동 버튼 텍스트 수집 (예: '1 따스한 성령님', '2 사랑과 진리의')
  # 2) 슬라이드/마스터/레이아웃의 F5 하이퍼링크 점프 버튼이 가리키는 절 시작 슬라이드 수집
  $repeatedBottomTexts = New-Object 'System.Collections.Generic.HashSet[string]'
  $repeatedBottomOrigMap = @{}
  $repeatedNavHints = New-Object System.Collections.Generic.List[string]
  if ($totalCount -ge 1) {
    $freqMap = @{}
    $slideArea = [Math]::Max(1.0, $sw * $sh)
    for ($si = 1; $si -le $totalCount; $si++) {
      $seenInSlide = New-Object 'System.Collections.Generic.HashSet[string]'
      try {
        foreach ($shItem in $pres.Slides.Item($si).Shapes) {
          Collect-F5JumpHintsFromShape $shItem $slideIdMap $totalCount $f5JumpHints $f5JumpSeen 0
          if ($HideF5Buttons -eq 1 -and $totalCount -ge 3) {
            $tTop = [double]$shItem.Top / [Math]::Max(1.0, $sh)
            $tArea = ([double]$shItem.Width * [double]$shItem.Height) / $slideArea
            if ($tTop -ge 0.78 -and $tArea -lt 0.08) {
              $tRaw = Get-ShapeCleanText $shItem
              $tClean = ($tRaw -replace '\s+', '')
              if ($tClean.Length -gt 0 -and $tClean.Length -le 20) {
                [void]$seenInSlide.Add($tClean)
                if (-not $repeatedBottomOrigMap.ContainsKey($tClean)) {
                  $repeatedBottomOrigMap[$tClean] = $tRaw
                }
              }
            }
          }
        }
      } catch {}
      foreach ($k in $seenInSlide) {
        if ($freqMap.ContainsKey($k)) { $freqMap[$k] = $freqMap[$k] + 1 } else { $freqMap[$k] = 1 }
      }
    }
    if ($HideF5Buttons -eq 1 -and $totalCount -ge 3) {
      $threshold = [Math]::Max(3, [int][Math]::Ceiling($totalCount * 0.5))
      foreach ($kv in $freqMap.GetEnumerator()) {
        if ($kv.Value -ge $threshold) {
          [void]$repeatedBottomTexts.Add($kv.Key)
          if ($repeatedBottomOrigMap.ContainsKey($kv.Key)) {
            $repeatedNavHints.Add($repeatedBottomOrigMap[$kv.Key])
          }
        }
      }
    }
  }

  # 마스터 / 레이아웃의 F5 하이퍼링크 수집 + 숨김 처리 (메모리 전용, 원본 저장 안 함)
  try {
    foreach ($design in $pres.Designs) {
      try {
        foreach ($mShape in $design.SlideMaster.Shapes) {
          Collect-F5JumpHintsFromShape $mShape $slideIdMap $totalCount $f5JumpHints $f5JumpSeen 0
          if ($HideF5Buttons -eq 1) {
            $mTxt = Get-ShapeCleanText $mShape
            if (Test-IsF5NavShape $mShape $sw $sh $mTxt $repeatedBottomTexts) {
              try { $mShape.Visible = 0; $f5HiddenCount++ } catch {}
            }
          }
        }
      } catch {}
      try {
        foreach ($lay in $design.SlideMaster.CustomLayouts) {
          foreach ($lShape in $lay.Shapes) {
            Collect-F5JumpHintsFromShape $lShape $slideIdMap $totalCount $f5JumpHints $f5JumpSeen 0
            if ($HideF5Buttons -eq 1) {
              $lTxt = Get-ShapeCleanText $lShape
              if (Test-IsF5NavShape $lShape $sw $sh $lTxt $repeatedBottomTexts) {
                try { $lShape.Visible = 0; $f5HiddenCount++ } catch {}
              }
            }
          }
        }
      } catch {}
    }
  } catch {}

  $slidesOut = New-Object System.Collections.Generic.List[object]

  for ($i = 1; $i -le $totalCount; $i++) {
    $slide = $pres.Slides.Item($i)

    # 숨긴 슬라이드 건너뛰기
    $isHiddenSlide = $false
    try {
      if ($slide.SlideShowTransition.Hidden -eq -1) { $isHiddenSlide = $true }
    } catch {}
    if ($SkipHidden -eq 1 -and $isHiddenSlide) {
      $hiddenSlidesSkipped++
      continue
    }

    $textItems = New-Object System.Collections.Generic.List[object]
    $detectedVerseLabel = ''
    $detectedTitleHint = ''
    $smallNumHint = 0
    $slideAreaCur = [Math]::Max(1.0, $sw * $sh)

    foreach ($shape in $slide.Shapes) {
      $isVis = $true
      try { if ($shape.Visible -eq 0) { $isVis = $false } } catch {}
      if (-not $isVis) { continue }

      $txt = Get-ShapeCleanText $shape
      $isNav = Test-IsF5NavShape $shape $sw $sh $txt $repeatedBottomTexts

      if ($isNav) {
        if ($HideF5Buttons -eq 1) {
          try { $shape.Visible = 0; $f5HiddenCount++ } catch {}
        }
        continue
      }

      if ($txt) {
        $topPos = 0.0; $leftPos = 0.0; $w = 0.0; $h = 0.0
        try {
          $topPos = [double]$shape.Top
          $leftPos = [double]$shape.Left
          $w = [double]$shape.Width
          $h = [double]$shape.Height
        } catch {}
        $areaRatioCur = ($w * $h) / $slideAreaCur

        # 슬라이드 번호 / 날짜 / 바닥글 플레이스홀더 제외
        $isMetaPh = $false
        try {
          if ($shape.Type -eq 14) { # msoPlaceholder
            $phType = [int]$shape.PlaceholderFormat.Type
            if ($phType -in @(13, 15, 16)) { $isMetaPh = $true } # SlideNumber, Footer, Date
          }
        } catch {}
        if ($isMetaPh) { continue }

        # 상단/구석의 다양한 절·후렴 헤더 감지 ([1절], (2절), 제1절, Verse 1, 후렴구, 브릿지, 간주 등)
        $parsedBadge = Parse-StandaloneSectionBadge $txt
        if ($parsedBadge) {
          if ($parsedBadge -eq '아멘') {
            if (-not $detectedVerseLabel) { $detectedVerseLabel = '아멘' }
          } elseif ($topPos -le ($sh * 0.35) -or $areaRatioCur -lt 0.12) {
            if (-not $detectedVerseLabel) { $detectedVerseLabel = $parsedBadge }
            continue
          }
        }

        # 좌상단 작은 단독 절 번호 도형 감지 ('1.', '1)', '①', 또는 단독 숫자 '1'~'8')
        if (-not $detectedVerseLabel -and $areaRatioCur -lt 0.06 -and $topPos -le ($sh * 0.45) -and $leftPos -le ($sw * 0.40)) {
          $tTrim = $txt.Trim()
          if ($tTrim -match '^([1-8])\s*[.)]$') {
            $detectedVerseLabel = ($Matches[1] + '절')
            continue
          }
          $cNum = Convert-CircledDigitToInt $tTrim
          if ($cNum -ge 1 -and $cNum -le 8) {
            $detectedVerseLabel = ($cNum.ToString() + '절')
            continue
          }
          if ($tTrim -match '^([1-8])$' -and $smallNumHint -eq 0) {
            $smallNumHint = [int]$Matches[1]
            continue
          }
        }

        # 상단 아주 작은 '100 장' / '337장' 장수 표식 감지
        if ($topPos -le ($sh * 0.18) -and $areaRatioCur -lt 0.10 -and $txt -match '^\s*(?:새찬송가\s*|통일\s*|찬송가\s*)?\d{1,3}\s*장\s*$') {
          $detectedTitleHint = ($txt -replace '\s+', '')
          continue
        }

        $textItems.Add(@{
          top = $topPos
          left = $leftPos
          text = $txt
        })
      }
    }

    # 위에서 아래, 좌에서 우 순서로 깔끔한 가사 본문 조립
    $sortedTexts = $textItems | Sort-Object { $_.top }, { $_.left } | ForEach-Object { $_.text }
    $cleanLyrics = (($sortedTexts -join "`n") -replace "\n{3,}", "`n`n").Trim()

    # PowerPoint 자체 렌더링으로 100% 원본 화질 PNG 내보내기
    $outPng = Join-Path $tempExportDir ('slide_' + $i.ToString('000') + '.png')
    $slide.Export($outPng, 'PNG', $expW, $expH)
    $dataUrl = Convert-PngToDataUrl $outPng

    # 동일 이미지 해시 (반복 후렴 자동 식별용)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
      $hashBytes = $sha.ComputeHash([System.IO.File]::ReadAllBytes($outPng))
      $imgKey = 'pptcom_' + ([BitConverter]::ToString($hashBytes).Replace('-', '').Substring(0, 16))
    } finally {
      $sha.Dispose()
    }

    $slidesOut.Add(@{
      slideNum = ($slidesOut.Count + 1)
      origSlideNum = $i
      detectedName = $detectedVerseLabel
      smallNumHint = $smallNumHint
      titleHint = $detectedTitleHint
      lyricsNew = $cleanLyrics
      slideImage = $dataUrl
      imageKey = $imgKey
      width = $expW
      height = $expH
    })
  }

  Write-ResultJson @{
    ok = $true
    engine = 'powerpoint-com'
    width = $expW
    height = $expH
    totalRawSlides = $totalCount
    hiddenSlidesSkipped = $hiddenSlidesSkipped
    f5ShapesHidden = $f5HiddenCount
    f5JumpHints = $f5JumpHints.ToArray()
    repeatedNavHints = $repeatedNavHints.ToArray()
    slides = $slidesOut.ToArray()
  }
} catch {
  Write-ResultJson @{
    ok = $false
    error = ('PowerPoint 변환 중 오류: ' + $_.Exception.Message)
  }
} finally {
  if ($pres -ne $null) {
    try { $pres.Close() } catch {}
    try { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pres) | Out-Null } catch {}
  }
  if ($pptApp -ne $null) {
    try {
      if (-not $wasRunning -and $pptApp.Presentations.Count -eq 0) {
        $pptApp.Quit()
      }
    } catch {}
    try { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($pptApp) | Out-Null } catch {}
  }
  try {
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
  } catch {}
  try { Remove-Item -Recurse -Force -LiteralPath $tempExportDir -ErrorAction SilentlyContinue } catch {}
}
