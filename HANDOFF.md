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

14. **4K 실시간 예배 화보 악보 리마스터 & 다단검색 · 교회 설치 최종 점검 완료 (v1.1.0 정식 배포)**
    - `js/sheet-remaster.js`, `data/worship_backgrounds.js`, `assets/backgrounds/*.webp` (9종), `assets/fonts/Paperlogy-8ExtraBold.woff2`: 내장 645장(5,455슬라이드) 악보를 실시간 4K 비균일 빈 오선 압축 + 섬세한 5선 헤어라인 + 음표 물방울 채움 + 페이퍼로지 장체/황금 절 번호로 리마스터 렌더링. 사용자 예배 화보 추가·명도 자동 감지·MRU 정렬 모달(`worshipBgDialog`) 및 스마트 다단검색(띄어쓰기 무관·공백 AND·초성) 탑재
    - **메모리·GPU VRAM 누수 차단**: `sheet-remaster.js` LRU 캐시 축소(64→24장) 및 제거 시 `canvas.width=0; height=0` GPU 버퍼 즉시 해제, 임시 밴드/분석 캔버스 즉시 반환, 스타일 변경 시 구버전 캐시 자동 정리(`clearRenderedCache`), `renderDeck()` 기존 카드 캔버스 해제, `pptImportDialog` 닫힘 시 원본 `File` 참조 해제, `pptx-importer.js` 임시 캔버스 해제, `render_ppt_json.ps1` COM `GC.Collect` 정리
    - **로컬 브리지 v4 (`tools/local-bridge.ps1`, `tools/launch-app.ps1`)**: Win32 `EnumDisplayMonitors` 직접 호출로 HDMI 핫플러그 실시간 감지, 예배 스크린 송출 중 `SetThreadExecutionState` Windows 절전·화면보호기 자동 방지, 앱 내 원클릭 업데이트 재시작(`_restartAfterStop` 메인 스레드 재기동 + `StandardError` 데드락 방지 + `/api/ping` 폴링 새로고침), 업로드 128MB 상향 및 413 오류 안내
    - **교회 방송실 안전·현장 기능 추가 및 버그 일괄 수정**:
      - `[⏳ 대기 화면]` (카운트다운/특정 시작 시각/현재 시각/환영 문구 + 절 클릭 시 자동 해제) & `[📣 긴급 알림]` (차량 이동·유아실 호출 상/하단 띠 + 자동 숨김) LIVE 프리뷰 1:1 미러링 포함
      - `[📦 전체 백업 저장 / 📂 전체 백업 복원]` (내 교회 보관함·추가 예배 화보·화면 설정·라벨 기억·예배 순서 일괄 JSON 백업/병합 복원)
      - `[🛡️ 곡 끝 자동 넘김 방지]` 토글(기본 ON), `[비우기]`·송출 중 항목 삭제 확인창, 전역 단축키 `Ctrl`/`Alt`/`Meta` 조합 차단, `screen-sync.js` 재전송 `sentAt` 타임스탬프 갱신, `install-church-pc.ps1` `.dev-source` 안전 정리 및 `assets\backgrounds` Unblock, `.bat`/`.vbs` CRLF 정규화, 모달 인라인 상태바(`role="status"`), 오프라인 즉시 스킵(`GetIsNetworkAvailable`)
15. **4:3(`1024×768`) 빔프로젝터 1:1 물리해상도 초선명 렌더링 & 프로젝터 추천 프리셋 (v1.1.1 정식 배포)**
    - `js/sheet-remaster.js`, `screen.html`, `css/screen.css`: 고정 `1920×1080` 캔버스를 4:3 프로젝터에서 `0.53배` 축소하며 생기던 오선·음표 뭉개짐과 상하 25% 여백 손실을 해소하고, 실제 송출 모니터 물리 해상도(`1024×768`·`1920×1080`·QHD)에 1:1 직결 렌더링(`resolveCanvasDims`, 1:1 무보간 복사, 오선/음표 고대비, 글자 블러 그림자 축소, 4:3 텍스트 자막 크기 보강) 적용
    - `index.html`, `css/console.css`, `js/app.js`: 우측 화면 설정 상단에 **`[📽️ 프로젝터 선명 추천]`** 원클릭 버튼 추가(고딕·굵은 외곽선·중앙 크게·105% 일괄 적용)
16. **고딕/명조 및 화면 설정 전환 시 동시 렌더링 경합·원본 악보 혼선 해결 (v1.1.2 정식 배포)**
    - `js/sheet-remaster.js`: 동일 `cacheKey` 동시 요청(중앙 절 카드·LIVE/NEXT 미리보기·반복 후렴) 단일 Promise 병합(`inFlightRenders`), 설정 세대 추적(`cacheEpoch`), 다음 매크로태스크 안전 GPU 해제(`queueReleaseCanvas`), 마스터 캔버스 자체 `_pixelEdited` 메타 보존, 한글 샘플 포함 폰트 프리워밍(`ensureDisplayFontsReady`) 및 `cancelCanvas`·0크기 1회 안전 재시도 추가
    - `js/app.js`, `screen.html`: `deckRenderSeq` 세대 가드, 이전 덱 캔버스 명시적 취소(`cancelCanvas`), 스크롤 컨테이너 기준 `IntersectionObserver`(`root: elVerseGridWrap`) 및 `screen.html` 캐시 시그니처(`showHeader`) 동기화 적용 — 버튼 1회 클릭만으로 전 슬라이드 카드·미리보기·성도 스크린이 원본 혼선 없이 즉시 적용
17. **악보 글자 크기(`70%~150%`) 단조 스케일링 교정 & 오선·음표 전용 레이어 캐시 초고속화 (v1.1.3 정식 배포)**
    - `js/sheet-remaster.js`: ① `sheetLyricMul` 체감 곡선 상향(`70%→0.73`, `100%→1.00`, `150%→1.36`) 및 `condenseX` 역전 절벽 제거(줄 폭 예산 기반 연속·단조 상한으로 `70% < 100% < 150%` 모든 카드·줄 일관 확대 보장, 150% 자간 여유·수직 베이스라인 여유 보정) ② 황금 절 번호(`drawGoldenVerseNum`) 및 폴백 가사 줄(`96px` 상한→`134px`) 글자 크기 연동 ③ 오선·음표 전용 레이어 캐시(`staffLayerCache`, 최대 12장 LRU) 분리 + 구세대 조기 중단(`myEpoch !== cacheEpoch`)으로 글씨체·글자 크기·외곽선 변경 시 4K 픽셀 워핑 재계산 0ms 초고속 반영
    - `js/app.js`: `fontScaleSlider` `change` 즉시 반영·`A-`/`A+` 80ms 디바운스·숫자 보정 및 `renderDeck()` 타이머 정리 추가
18. **악보 가사 음절 겹침 해소 — PAVA 전역 비겹침 투영 & 최소 여백 보장 (v1.1.4 정식 배포)**
    - `js/sheet-remaster.js`: 기존 1회 단방향 밀어내기 패스 및 `0.88×glyphW` 허용으로 발생하던 밀집 음절 겹침(91장 후렴 `세상의`·`천국의` 등)을 O(N) 최소 제곱 이동 비겹침 투영(`solveNonOverlappingXs`, PAVA)으로 교체하고, 외곽선 두께 비례 최소 음절 여백(`none 1.03×`·`normal 1.08×`·`bold 1.13×`)·단어 띄어쓰기(`1.42+×`)·폴백 가사 줄 PAVA 보정을 일괄 적용(645장 최밀집 18슬라이드 144줄 겹침 0건 검증)
19. **「예수 임마누엘」 내장 예배 화보 배경 6종 추가 & 하단 구도 여백 교정 (v1.1.5 → v1.1.6 정식 배포)**
    - `assets/backgrounds/immanuel_*.webp` (6종 · 1920×1080 고화질 WebP · 총 442KB), `data/worship_backgrounds.js`, `index.html`: 사계절 일상 임마누엘 4종(`함께 걷는 길` · `엠마오의 식탁` · `선한 목자의 곁` · `평안의 배`) + 성탄·겨울 임마누엘 2종(`눈길의 동행` · `성탄의 감람나무`) 전부 밝은 톤(`bright`, 상단 75%+ 가사·악보 여백) 추가. 기본 내장 화보 9종 → 15종(+ 단색 1종 = 16종 4×4 그리드) 확대
    - `v1.1.6` → `v1.1.7`: 2단 악보 가사 하단과 피사체 겹침 방지를 위해 `immanuel_table.webp`(식탁·두 잔 `-100px` 하향) 및 `immanuel_boat.webp`(배·부자 `-112px` 하향) 상단 자연 연장 보정 완료(94장·88장 105% 프로젝터 프리셋 겹침 0% 실측 확인) + `tools/local-bridge.ps1` 예배 화보 배경 24시간 브라우저 캐시(`max-age=86400`) 제거(`sheets\`·폰트만 장기 캐시) 및 `?v=2` 캐시 버스터 적용으로 기존 브라우저 캐시 즉시 무효화
20. **최종 완성 정밀 오류 점검 15건 전수 수리 & 로컬 브리지 v5 보안·안정성 강화 (v1.1.8 정식 배포)**
    - **로컬 브리지 v5 보안·HTTP 규격 (`tools/local-bridge.ps1`, `tools/launch-app.ps1`)**: `Path.GetFullPath()` 정규화 후 세그먼트 단위 차단으로 `/foo/../.git/config`·`AGENTS.md`·`원격설정/`·`tools/`·스크립트 파일 노출 원천 차단, `Host`(`127.0.0.1`/`localhost`)·`Origin`·`Sec-Fetch-Site: cross-site` 검증으로 외부 웹페이지 CSRF/DNS 리바인딩 차단, 미완성(중단) POST 본문 NUL 패딩 수용 폐기 및 `/api/state` JSON 형식 검증, `HEAD` 403/404 무바디 HTTP/1.1 준수, 업데이트 `stdout` JSON 라인 단위 안전 추출, `launch-app.ps1` 브리지 최초 컴파일 대기 10초 확장 및 타임아웃 시 중복 프로세스 정리
    - **예배 현장 실전 동작·정합 수리 (`js/app.js`, `js/editor.js`, `js/pptx-importer.js`, `js/storage.js`, `js/sheet-remaster.js`, `screen.html`, `index.html`)**:
      - 신규 설치 PC `sheetArtV3QueueMigrated` 기본값 반영으로 `[📝 가사만]` 찬송가 재실행 시 강제 악보 덮어쓰기 차단
      - `구찬송가·통일` 탭 `[📝 가사만]`(`savedCustom` 강제 텍스트 전환)·악보 모드 `hymnVersion` 일치·`🏷️ 첫구절 표시` 무수정 보관함 오염 차단(`quickRenameDirty`)
      - `editor.js` 예배 화보 악보(`image`) 모드에서도 가사·구가사 편집란 직접 노출 + 손상 이미지 업로드 방어
      - 긴급 알림·대기 화면 모달 임시 드래프트 분리(`draftAlert*`/`draftWaitBadge`)로 `닫기(취소)` 시 라이브 화면 변조 원천 차단
      - PPT 불러오기 `hideF5Buttons: false` 전 파서(브리지/`.pptx`/구형 `.ppt`) 반영 + `text-only` 단순 마스터 배경 `slideImage` 혼입 제거
      - 콘솔↔`screen.html` 구버전 `dark-sheet`/`warm-sheet` 내장 찬송가 `'art'` 통일, `goPrevSlide` `stopAtSongEnd` 대칭 보호, 전체 백업 복원 시 4K 캐시 정리·즉시 저장·구조 검증, IndexedDB `tx.onabort` 처리, 업데이트 실패 시 버튼 라벨 원복, `index.html` 폴백 버전 `v1.1.8` 동기화
    - **설치·배치·문서 마무리 (`PPT_고화질_변환도우미.bat`, `tools/convert_ppt.ps1`, `tools/install-church-pc.ps1`, `사용설명서.txt`)**: `.bat` 순수 ASCII 화(`win-traps.md` #9 준수) 및 COM 정리 보강, 교회 PC 복사 시 결이 문서·`원격설정`·`publish-update.ps1` 제외, 사용설명서 15종 화보·프로젝터 추천 프리셋 반영
21. **우리 교회 전용 최종 교정 & 업데이터·포트 안전장치 보강 (v1.1.9 정식 배포)**
    - `data/responsive_readings.js`: 공식 교독문 1~137번 전수 육안 검수 완료 — 본문·성구 오타 42건(예: 4번 `속이 는`→`속이는`, 6번 `귀를 귀울여`/`아니하라`, 11번 `나의`→`나는`, 18번 `내가`→`내게`, 22번 `쇠잩할`→`쇠잔할`, 26·59번 `이게게`→`이에게`, 32·51·53번 `주게서`/`여호와게서`→`주께서`/`여호와께(서)`, 33번 `신들이`→`산들이`, 35번 `문지로`→`문지기로`, 36번 `주의 능력을 아며`→`주의 노여움의 능력을 알며`, 52번 `작ㅇ든`/`대문에`→`작은`/`때문에`, 54번 `시를`→`씨를`, 60번 `올라갈지라고`/`계시니이 다`, 67번 `이슬에`→`이슬이`, 77번 `(16-25)`→`(16-21)`, 88번 `새움을`→`세움을`, 89번 `그리스도와 함께`→`그리스도께서`, 107번 `(마9:37-83)`→`(마9:37-38)`, 115번 `(시62:10-12)`→`(사62:10-12)`, 118번 `끊임`→`끓임`, 130번 `세상이 죄를`→`세상 죄를`, 136번 `내가 영을`→`내가 내 영을` 등) + 제목 띄어쓰기 불일치 85건(`시편 5 편`→`시편 5편`, `시편31 편`→`시편 31편`, `요한복음 1 장`→`요한복음 1장` 등) 전수 교정
    - `tools/check-update.ps1`, `tools/install-church-pc.ps1`: 자동 업데이트 시 개발 전용 파일(`패치_배포하기.bat`·`publish-update.ps1`·`HANDOFF.md`·결이 내부 문서·`원격설정/`) 재유입 완전 차단 및 기존 교회 PC에 유입된 개발 파일 자동 정리, 패치 적용 전 핵심 16개 파일 존재·비어있지 않음 무결성 검증 확대
    - `tools/launch-app.ps1`, `js/app.js`: 구버전 브리지 종료 시 기본 포트(`38471`) 해제 최대 2초 대기로 보조 포트 드리프트 방지, 보조 포트(`38472~38475`) 또는 `file://` 폴백 감지 시 IndexedDB 보관함 분리 안내 토스트 표시

## 교회 PC 설치 및 이후 운영 방법
- 이 폴더를 USB에 복사해 교회 PC에서 `교회PC_설치.bat` 1회 실행 → `C:\주찬양자막송출기` 고정 설치 & 바탕화면 아이콘 생성
- 이후 개발 노트북에서 수정 후 `패치_배포하기.bat` 실행 → 교회 PC에서 앱 실행 시 2~3초 내 GitHub 자동 업데이트 적용
