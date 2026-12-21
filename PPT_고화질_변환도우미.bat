@echo off
chcp 65001 > nul
title 오래된 PPT 고화질 변환 도우미 (주찬양 자막 송출기)

if "%~1"=="" (
  echo ====================================================================
  echo   [오래된 PPT 고화질 변환 도우미]
  echo ====================================================================
  echo.
  echo   사용 방법:
  echo   교회에서 쓰던 오래된 .ppt 또는 .pptx 파일(여러 개 가능)을
  echo   이 파일 아이콘 위에 마우스로 끌어다 놓으세요(드래그 앤 드롭).
  echo.
  echo   - 악보/바탕그림이 복잡한 오래된 PPT를 100%% 원본 모양 그대로
  echo     고화질 PNG 슬라이드 이미지 폴더로 자동 변환해 줍니다.
  echo   - 또는 구형 .ppt를 최신 .pptx로 변환해 줍니다.
  echo ====================================================================
  echo.
  pause
  exit /b
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\convert_ppt.ps1" %*
echo.
pause
