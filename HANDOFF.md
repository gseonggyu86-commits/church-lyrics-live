# 주찬양 자막 송출기 - 다음 세션 인수인계 메모

- **프로젝트 경로**: `c:\Users\gseon\Desktop\예배자료\교회자막송출기`
- **실행 방법**: `교회자막_실행.bat` 또는 `index.html` 더블클릭 (Chrome/Edge 무설치 오프라인 포터블 웹앱)
- **기존 프로젝트 보존**: `c:\Users\gseon\Desktop\예배자료\찬양플레이어` (원본 수정 없음)

## 현재까지 완료된 기능
1. **듀얼 모니터 절단위 자막 송출** (`index.html`, `screen.html`, `js/screen-sync.js`)
   - 자막 도우미(가라오케 와이프·음원·마스터링) 완전 제거
   - `file://` 및 `http://` 환경 모두에서 `postMessage` + `BroadcastChannel` + `localStorage` 실시간 동기화
   - 우측 16:9 라이브 축소 스크린에 글자 크기(`70%~150%`), 테마, 폰트, 암전(`B`), 자막숨김(`H`), 악보(`M`) 1:1 실시간 반영
2. **운영 모드 전환**: `🎵 자막 위주 (심플)` ↔ `⛪ 예배 전체` (사도신경·주기도문·교독문·성경봉독·설교제목·광고)
3. **절 식별 & 반복 점프 UX**:
   - 혼동되는 카드 순번 숫자 제거 → 절별 고유 색상 배지 + 전반/후반 절별 가로 묶음 행
   - 상단 `⚡ 빠른 절 이동` 바 + 자동 첫 4글자 표시 + 반복 후렴 자동 인식
   - 이미지 PPT용 `🏷️ 4글자 이름` 연속 입력(Enter 이동, 같은 후렴 그림 자동 동기화, IndexedDB + `ppt_label_memory` 영구 기억)
   - 단축키: `←/→/Space` 이전·다음, `1~5` 해당 절 이동, `C` 후렴, `M` 가사↔악보, `B` 암전, `H` 자막숨김, `V` 새/구가사
4. **기존 교회 PPT(`.pptx`, 구형 `.ppt`) / 이미지 / TXT 오프라인 불러오기** (`js/pptx-importer.js`, `PPT_고화질_변환도우미.bat`)
   - `.pptx` + 구형 `.ppt`(OLE2/BSE 슬라이드별 그림 정확 매칭 + 투명 악보 PNG 밝은 보정 + 마스터 배경 합성)
   - 악보 이미지 전용 PPT: `☀️ 밝은 악보` / `🌙 어두운 악보` / `🌄 PPT 원본 바탕 합성` 전환
5. **내장 오프라인 예배 데이터베이스 (100% 완료)**
   - `data/lyrics_library.js`: 기본 찬양 46곡 + 예배 템플릿 9종(사도신경·주기도문 새/구 등)
   - `data/hymns_new_645.js` + `sheets/001~645/*.webp`: 한국찬송가공회 공식 **새찬송가 1~645장 전곡 가사 + 고화질 2단 악보 5,455슬라이드**(141 MB)
   - `data/hymns_old_558.js`: KCM 대조표 기반 **구찬송가(통일) 1~558장 전체 색인** (482곡 가사·악보 즉시 연동 + 76곡 구찬송가 전용 색인)
   - `data/responsive_readings.js`: 공식 **교독문 1~137번 전곡** (인도자/회중/다같이 자동 구분)
   - 보관함 120개 표시 제한 해제 + 장수 구간 점프 버튼(`1~100장` 등) 적용
6. **악보 보기 절 잘림 해결 & 찬양찾기 실시간 담김 확인 UX (최근 완료)**
   - `data/hymns_new_645.js`, `data/hymns_old_558.js`: 구가사 보유 10곡(8·79·88·94·288·305·405·438장 등)의 `versesOld`를 공식 2단 악보 슬라이드(`slides`/`sheets`)와 1:1 정렬, 106·466장 슬라이드 수 일치, 통일↔새찬송가 중복 매핑 6건(통일 305↔새 559, 통일 405↔새 305 등) 교정, **새찬송가 1~645장 전곡(5,455악보)의 정확한 절 시작 인덱스(`verseStarts`) 추출·수록**
   - `js/app.js`, `js/editor.js`: 전곡(645장) 절별 색상 배지(`1절`~`6절` + `후렴`)·`전반/후반` 가로 묶음 행 및 빠른 절 이동 바 일괄 적용(후렴 끝 `아멘` 인식 포함), 곡별 새/구가사 전환(`hymnVersion`), 이전에 저장된 잘린·미묶음 찬송가 큐시트 항목 자동 복구·업그레이드(`repairTruncatedHymnItem`) 적용
   - `index.html`, `css/console.css`, `js/app.js`: 찬양찾기/보관함 모달 내부에 실시간 `📋 현재 담긴 목록` 트레이(칩 즉시 표시·`✕` 제거), 행별 `✓ 담김` 배지 및 버튼 완료 피드백, `✅ 완료 · 닫기 (N곡)` 카운터, Popover API 기반 Top-Layer 토스트, **기본 찬양 영구 삭제(`deleted_builtin_ids` IndexedDB 저장)·`방금 삭제 취소`/`전체 복원` 및 네이티브 `<dialog id="confirmDialog">` 삭제 확인창(기본 찬양·내 교회 보관함 공용, `취소` 기본 포커스)** 적용
7. **눈부심 방지 배경 합성 악보 (최근 완료)**
   - `screen.html`, `css/screen.css`, `index.html`, `css/console.css`, `js/app.js`: 공식 악보의 흰 바탕을 투명하게 제거(`grayscale + brightness + invert + mix-blend-mode: screen`)해 **검정·네이비·암갈색·딥그린 배경 테마 및 교회 배경 그림 위에 흰 음표·가사만 자연스럽게 합성** (기본값 적용)
   - 우측 `🎨 예배 스크린 화면 설정`에 전역 `악보 화면`(`🌙 배경 합성` / `📜 미색 종이` / `☀️ 밝은 원본`) 및 `악보 밝기(55%~115%)` 슬라이더 추가 — 대형 예배 스크린, 우측 LIVE 축소 모니터, 중앙 절 카드에 1:1 실시간 반영 및 영구 저장
8. **전용 앱 아이콘 & 교회 PC 원클릭 설치 도우미 (완료)**
   - `assets/app-icon.png` (512×512 투명 스퀘어) 및 `assets/app-icon.ico` (16~256px 7종 다중 해상도) 생성 및 `index.html`·`screen.html` 파비콘·헤더 브랜드 로고 반영
   - `교회PC_설치.bat`, `tools/install-church-pc.ps1`, `tools/launch-app.ps1`, `tools/launch-silent.vbs`, `교회자막_실행.bat`: USB/임시 폴더 실행 자동 감지 → `C:\주찬양자막송출기`(권한 제한 시 `%LOCALAPPDATA%\주찬양자막송출기`)로 고속 복사(`robocopy /MT:16`) + SmartScreen 해제(`Unblock-File`) + 바탕화면·시작메뉴·폴더 바로가기 자동 생성 및 아이콘 캐시 즉시 갱신
9. **무설치 로컬 브리지 확장 모니터 원클릭 띄우기/닫기 & 스크린 고선명화 (완료)**
   - `tools/local-bridge.ps1`, `tools/launch-app.ps1`, `tools/launch-silent.vbs`, `js/screen-sync.js`: Windows 내장 PowerShell(.NET Framework 4.x C# `TcpListener` + Per-Monitor DPI Awareness V2 + Win32 창 배치) 기반 초경량 로컬 브리지(`127.0.0.1:38471`, 무설치·무관리자·방화벽 팝업 없음) 구현. 콘솔↔스크린 SSE 실시간 중계, 연결 모니터 자동 감지(`/api/monitors`), 확장 모니터 원클릭 테두리 없는 전체화면 띄우기(`/api/screen/open`, 방송실 콘솔 포커스 자동 복귀) 및 원클릭 닫기(`/api/screen/close`), 콘솔 종료 시 유휴 자동 정리 지원 (`file://` 폴백 및 닫기 버튼도 유지)
   - `index.html`, `css/console.css`, `js/app.js`: 상단 스크린 제어 그룹(`📺 2번 확장 띄우기` / `⏹️ 닫기` / `🖥️ 모니터 선택·다시 감지` Popover + CSS Anchor Positioning) 및 우측 `자막 외곽선(✨ 선명 / ⬛ 굵게 / 없음)` 설정 추가
   - `assets/fonts/PretendardVariable.woff2`, `assets/fonts/GowunBatang-Bold.woff`, `css/fonts.css`, `css/screen.css`, `screen.html`: 방송용 고시인성 한글 서체 오프라인 내장, 번지는 3중 그림자 대신 `paint-order: stroke fill` + `-webkit-text-stroke` 칼같은 자막 외곽선 적용, FHD/QHD/4K 뷰포트 양축 비례 리스케일링 및 Per-Monitor DPI 대응, 배경 합성 악보 대비(`contrast(1.42)`)·기본 밝기(`100%`) 상향
10. **교회 PPT 100% 원본 배경 유지 & F5 송출용 버튼 자동 제거 (완료)**
    - `tools/render_ppt_json.ps1`, `tools/local-bridge.ps1` (`POST /api/ppt/render`), `tools/convert_ppt.ps1`: PowerPoint 설치 PC에서 `.ppt`/`.pptx`/`.pps`/`.ppsx`/`.pptm` 파일을 앱에 끌어다 놓으면 백그라운드에서 PowerPoint COM이 **4:3/16:9 원본 비율 그대로(찌그러짐 없음)** 배경·악보·글꼴 100% 원본 화질로 자동 렌더링하며, F5 송출용 하이퍼링크/실행 단추(`①②③④`, `1-90`~`451-558`, 폴더 아이콘, `1/16` 카운터)와 숨긴 슬라이드를 자동 제거·제외(원본 파일 무수정, 기존 열린 PowerPoint 종료 방지)
    - `js/pptx-importer.js`, `index.html`, `css/console.css`, `css/screen.css`, `js/app.js`: PowerPoint 미설치/오프라인 폴백 파서에도 `.ppsx`/`.pps`/`.pptm` 지원, `slide → slideLayout → slideMaster` 배경 완전 상속, F5 하이퍼링크/반복 버튼 텍스트 자동 필터링, `1 절`/`100 장` 헤더 자동 분리 적용. 불러오기 모달에 **`🖼️ PPT 원본 그대로 (100% 유지)`** (색상 반전 방지 `imageTheme: 'original'`, 100% 풀스크린) / **`📝 깔끔한 고선명 가사 자막만`** 전환 및 **`🧹 F5 이동 버튼 자동 제거`**·**`👁️ 숨긴 슬라이드 제외`** 토글 추가
11. **UI 심플화 & PPT 분석 중앙 모달 개선 (완료)**
    - 보관함 모달에서 `기본 찬양` 탭 및 관련 삭제/복원 로직 제거 (`새찬송가` 탭을 기본 시작 탭으로 변경)
    - PPT 불러오기 모달에서 `어두운 악보 반전` 옵션 제거 (원본 추출 위주로 단순화, 단일 방식일 때 불필요한 선택 바 숨김)
    - PPT/파일 불러오기 시 상단 토스트 대신 화면 중앙 네이티브 `<dialog id="pptLoadingDialog">` 로딩 모달(스피너·파일명·진행 바)로 분석 진행 상태를 명확히 표시
    - `4글자 이름` 관련 UI·안내 문구를 `첫구절 표시`로 통일
    - 중앙 데크 툴바의 중복 `+ 절 추가` 버튼 제거 (`✎ 편집`으로 일원화)
12. **PPT 절 구분 다중 레이어 자동 인식 엔진 (완료)**
    - `tools/render_ppt_json.ps1`: F5 이동 버튼(`①②③`, `1 따스한 성령님`, `후렴` 등)의 PowerPoint 하이퍼링크 대상 슬라이드(`f5JumpHints`)와 하단 반복 이동 바 텍스트(`repeatedNavHints`)를 숨김 처리 전에 추출, 다양한 절/후렴 배지(`[1절]`, `(2절)`, `제1절`, `Verse 1`, `프리코러스`, `브릿지`, `간주`, `아멘` 등) 및 좌상단 작은 숫자 배지 감지 확장
    - `js/pptx-importer.js`: 브리지·`.pptx`·`.ppt`·`.txt`·이미지 묶음 공용 `assignSmartVerseLabels` 통합 엔진 구축 — ① 명시적 배지/인라인 접두어 → ② F5 하이퍼링크 점프 맵(이미지 전용 PPT 포함) → ③ F5 하단 반복 바 힌트 매칭 → ④ 내장 새찬송가 645장·찬양 DB 교차 매칭 → ⑤ 첫 장 `표지` 자동 감지 → ⑥ 텍스트·이미지 통합 반복 `후렴` 감지(2장 이상 절+후렴 연속 블록 정확 묶음) → ⑦ 절 이어받기(carry-forward) 및 `전반/후반`·`1/N` 자동 정리 + 수동 보조 `propagateManualVerseLabels` 구현
    - `js/app.js`, `css/console.css`: `표지`/`전주`/`간주`/`후주` 배지 및 `.tone-cover` 지원, PPT 미리보기 모달 절별 색상 카드 강조·`🪄 절 이어 묶기`·`🔄 자동 인식 복원` 버튼 추가, 수동 수정분만 기억하는 스마트 라벨 메모리로 개선(구버전 자동 이름이 새 절 인식을 덮어쓰지 않도록 보호)
13. **전 해상도 풀스크린 맞춤 & GitHub 자동 업데이트 로컬 앱 고정 (최근 완료)**
    - `css/screen.css`: 이미지·악보 슬라이드를 `width: 100%; height: 100%; object-fit: contain; image-rendering: auto;`로 보정해 HD·FHD·QHD·4K 어떤 프로젝터/TV에서도 PPT F5와 동일하게 비율 유지 풀스크린 출력
    - `version.json`, `update-config.json`, `manifest.json`, `.gitignore`, `.dev-source`: 로컬 앱 고정 메타데이터 및 141MB `sheets/` 제외 증분 패치 구조 구성
    - `tools/check-update.ps1`, `tools/launch-app.ps1`, `tools/local-bridge.ps1` (v3): 교회 PC에서 앱 실행 시 2~3초 내 GitHub 최신 버전 자동 체크·다운로드·백업/롤백·적용(`sheets/` 및 IndexedDB 100% 보존, 오프라인 시 즉시 스킵), 앱 내 `/api/version`·`/api/update/check`·`/api/update/apply` 및 상단 버전 배지(`v1.0.0`)·업데이트 완료 토스트 지원
    - `패치_배포하기.bat`, `tools/publish-update.ps1`, `tools/install-church-pc.ps1`: 개발 노트북 원클릭 GitHub 패치 배포(최초 저장소 연결 포함) 및 교회 PC 고정 설치(`.dev-source`/`.git` 자동 제외) 지원

## 다음 세션에서 이어서 검토할 만한 사항
- 내장 찬송가 악보 화질·디자인 개선 방향 결정 (교회 복음성가/찬송가 PPT 스타일 반영 여부 포함)
- 구찬송가(통일) 중 구가사 표현이 다른 자주 부르는 곡들 및 구찬송가 전용 76곡 중 필요한 곡 추가/정리
