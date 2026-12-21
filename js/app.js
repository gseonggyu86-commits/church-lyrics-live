/**
 * 주찬양 자막 송출기 - 메인 방송실 콘솔 엔진
 * - 자막 위주(심플) ↔ 예배 전체 모드 즉시 전환
 * - 절단위 즉시 점프 송출 + 오송출 방지 준비 화면 + 다음 절 미리보기
 * - PPT/PPTX/이미지 드래그&드롭 불러오기 & IndexedDB 영구 저장 & JSON 순서 백업
 */
(function () {
  'use strict';

  /* ========================================================================
     1. 앱 상태 (State)
     ======================================================================== */
  const state = {
    appMode: 'simple', // 'simple' (자막 위주) | 'full' (예배 전체)
    queue: [],         // 오늘의 예배 순서 / 찬양 목록
    customSongs: [],   // 내 교회 보관함 (IndexedDB 저장)

    viewingItemIndex: -1, // 중앙에 펼쳐보고 있는 항목 인덱스
    liveItemIndex: -1,    // 실제 성도 스크린에 송출 중인 항목 인덱스
    liveSlideIndex: -1,   // 실제 송출 중인 절 인덱스

    hymnVersion: 'new',   // 'new' | 'old'
    isBlank: false,       // 암전 (완전 검은 화면)
    isTextHidden: false,  // 배경 유지, 자막만 숨김
    isQuickRenameMode: false, // 카드 위에서 첫구절 표시 연속 입력 모드

    screenSettings: {
      theme: 'black',      // 'black' | 'navy' | 'warm' | 'forest'
      fontFamily: 'sans',  // 'sans' | 'serif'
      fontScale: 1.0,
      textOutline: 'normal',   // 'normal' (선명) | 'bold' (굵게) | 'none' (없음)
      showHeader: true,
      customBgImage: '',
      bgDim: 0.52,
      fadeEnabled: true,
      sheetStyle: 'dark',      // 'dark' (배경 합성) | 'warm' (미색 종이) | 'bright' (밝은 원본)
      sheetBrightness: 1.0,    // 0.55 ~ 1.20
      preferredMonitorIndex: -1, // -1: 확장 모니터 자동 선택
      screenFullscreenMode: 'auto' // 'auto' | 'full' | 'window'
    }
  };

  let activeLibTab = 'hymns-new';
  let activeLibRange = 'all'; // 'all' | '1-100' | '101-200' | ...
  let pendingPptImport = null; // PPT 불러오기 확인 모달 데이터
  let pendingRawImportFiles = []; // F5 옵션 변경 시 재분석용 원본 파일 목록
  let pptImportMode = 'smart'; // 'exact-original' | 'smart' | 'text-only' | 'keep-bg' | 'img-bright' | 'img-with-bg'
  let pptImportOptions = { hideF5Buttons: true, skipHidden: true };
  let dragQueueFromIdx = -1;
  let pptLabelMemory = {}; // 파일명+슬라이드수 기준 첫구절 표시 영구 기억 맵 (IndexedDB)
  let isAnalyzingPpt = false;

  /* ========================================================================
     2. DOM 참조
     ======================================================================== */
  const elQueueList = document.getElementById('queueList');
  const elQueueCount = document.getElementById('queueCountPill');
  const elDeckTitle = document.getElementById('deckSongTitle');
  const elDeckCategory = document.getElementById('deckCategoryBadge');
  const elVerseGrid = document.getElementById('verseGrid');
  const elQuickJumpBar = document.getElementById('quickJumpBar');
  const elStandbyBanner = document.getElementById('standbyBanner');
  const elBtnBroadcastFirst = document.getElementById('btnBroadcastFirst');
  const elBtnToggleHymnVersion = document.getElementById('btnToggleHymnVersion');
  const elBtnToggleSlideBg = document.getElementById('btnToggleSlideBg');
  const elBtnToggleSheetMode = document.getElementById('btnToggleSheetMode');
  const elBtnToggleDarkSheet = document.getElementById('btnToggleDarkSheet');
  const elBtnQuickRenameMode = document.getElementById('btnQuickRenameMode');
  const elBtnEditCurrentItem = document.getElementById('btnEditCurrentItem');
  const elBtnToggleBlank = document.getElementById('btnToggleBlank');
  const elBtnToggleHideText = document.getElementById('btnToggleHideText');
  const elBtnOpenScreen = document.getElementById('btnOpenScreen');
  const elBtnCloseScreen = document.getElementById('btnCloseScreen');
  const elBtnMonitorMenu = document.getElementById('btnMonitorMenu');
  const elBtnMonitorBadge = document.getElementById('btnMonitorBadge');
  const elMonitorPopover = document.getElementById('monitorPopover');
  const elMonitorList = document.getElementById('monitorListContainer');
  const elMonitorBridgeNote = document.getElementById('monitorBridgeNote');
  const elScreenStatusDot = document.getElementById('screenStatusDot');
  const elBtnOpenScreenText = document.getElementById('btnOpenScreenText');

  // 실시간 1:1 모니터 DOM
  const elLiveCounter = document.getElementById('liveSlideCounter');
  const elPreviewStage = document.getElementById('livePreviewStage');
  const elPreviewBgImg = document.getElementById('previewBgImg');
  const elPreviewBgDim = document.getElementById('previewBgDim');
  const elPreviewInnerHead = document.getElementById('previewInnerHead');
  const elPreviewHeadTitle = document.getElementById('previewHeadTitle');
  const elPreviewHeadSec = document.getElementById('previewHeadSec');
  const elPreviewInnerBody = document.getElementById('previewInnerBody');
  const elPreviewSlideImg = document.getElementById('previewSlideImg');
  const elPreviewOverlay = document.getElementById('previewOverlayState');
  const elPreviewOverlayIcon = document.getElementById('previewOverlayIcon');
  const elPreviewOverlayLabel = document.getElementById('previewOverlayLabel');

  const elNextBox = document.getElementById('nextPreviewBox');
  const elNextSecName = document.getElementById('nextPreviewSecName');
  const elNextStage = document.getElementById('nextPreviewStage');
  const elNextBg = document.getElementById('nextPreviewBg');
  const elNextImg = document.getElementById('nextPreviewImg');
  const elNextText = document.getElementById('nextPreviewText');

  const elToast = document.getElementById('appToast');
  const elToastText = document.getElementById('appToastText');
  const elBtnCloseToast = document.getElementById('btnCloseToast');
  const elSrLive = document.getElementById('appSrLive');
  const elDropOverlay = document.getElementById('dropOverlay');

  const libraryDialog = document.getElementById('libraryDialog');
  const librarySearchInput = document.getElementById('librarySearchInput');
  const libraryListContainer = document.getElementById('libraryListContainer');
  const elLibTrayCount = document.getElementById('libTrayCount');
  const elLibStatusMsg = document.getElementById('libStatusMsg');
  const elLibQueueChips = document.getElementById('libQueueChips');
  const elBtnCloseLibraryDone = document.getElementById('btnCloseLibraryDone');

  const pptImportDialog = document.getElementById('pptImportDialog');
  const pptLoadingDialog = document.getElementById('pptLoadingDialog');
  const elPptLoadingTitle = document.getElementById('pptLoadingTitle');
  const elPptLoadingFile = document.getElementById('pptLoadingFile');
  const elPptLoadingDesc = document.getElementById('pptLoadingDesc');
  const helpDialog = document.getElementById('helpDialog');
  const confirmDialog = document.getElementById('confirmDialog');
  const elConfirmTitle = document.getElementById('confirmDialogTitle');
  const elConfirmTarget = document.getElementById('confirmDialogTarget');
  const elConfirmMsg = document.getElementById('confirmDialogMessage');
  const elConfirmOk = document.getElementById('btnConfirmOk');

  let confirmResolver = null;
  if (confirmDialog) {
    confirmDialog.addEventListener('close', () => {
      const accepted = confirmDialog.returnValue === 'confirm';
      confirmDialog.returnValue = '';
      if (typeof confirmResolver === 'function') {
        const fn = confirmResolver;
        confirmResolver = null;
        fn(accepted);
      }
    });
  }

  if (pptLoadingDialog) {
    pptLoadingDialog.addEventListener('cancel', (e) => {
      if (isAnalyzingPpt) e.preventDefault();
    });
  }

  function showPptLoadingModal({ title, fileLabel = '', desc = '' }) {
    isAnalyzingPpt = true;
    if (elPptLoadingTitle && title) elPptLoadingTitle.textContent = title;
    if (elPptLoadingFile) {
      if (fileLabel) {
        elPptLoadingFile.textContent = fileLabel;
        elPptLoadingFile.hidden = false;
      } else {
        elPptLoadingFile.textContent = '';
        elPptLoadingFile.hidden = true;
      }
    }
    if (elPptLoadingDesc && desc) elPptLoadingDesc.textContent = desc;
    hideToast(false);
    if (pptLoadingDialog && typeof pptLoadingDialog.showModal === 'function' && !pptLoadingDialog.open) {
      pptLoadingDialog.showModal();
    }
    if (title) announceStatus(title);
  }

  function updatePptLoadingModal({ title, fileLabel, desc }) {
    if (elPptLoadingTitle && title) elPptLoadingTitle.textContent = title;
    if (elPptLoadingFile && fileLabel !== undefined) {
      if (fileLabel) {
        elPptLoadingFile.textContent = fileLabel;
        elPptLoadingFile.hidden = false;
      } else {
        elPptLoadingFile.textContent = '';
        elPptLoadingFile.hidden = true;
      }
    }
    if (elPptLoadingDesc && desc) elPptLoadingDesc.textContent = desc;
  }

  function hidePptLoadingModal() {
    isAnalyzingPpt = false;
    if (pptLoadingDialog && pptLoadingDialog.open) {
      pptLoadingDialog.close();
    }
  }

  function askConfirm({ title, targetName, message, confirmLabel = '🗑️ 삭제' }) {
    if (!confirmDialog || typeof confirmDialog.showModal !== 'function') {
      return Promise.resolve(window.confirm(`${targetName}\n\n${message}`));
    }
    return new Promise((resolve) => {
      confirmResolver = resolve;
      if (elConfirmTitle) elConfirmTitle.textContent = title || '🗑️ 삭제 확인';
      if (elConfirmTarget) elConfirmTarget.textContent = targetName || '';
      if (elConfirmMsg) elConfirmMsg.textContent = message || '';
      if (elConfirmOk) elConfirmOk.textContent = confirmLabel;
      confirmDialog.returnValue = '';
      confirmDialog.showModal();
    });
  }

  /* ========================================================================
     3. 유틸리티 & 토스트 (Popover API Top-Layer + 접근성 라이브 안내)
     ======================================================================== */
  let toastTimer = null;
  let toastFocused = false;
  let toastPendingDismiss = false;
  let toastTriggerEl = null;
  const supportsPopover = Boolean(elToast && typeof elToast.showPopover === 'function');

  function hideToast(restoreFocus = false) {
    clearTimeout(toastTimer);
    toastTimer = null;
    toastPendingDismiss = false;
    const wasInside = elToast && elToast.contains(document.activeElement);
    if (elToast) {
      if (supportsPopover) {
        try {
          if (elToast.matches(':popover-open')) elToast.hidePopover();
        } catch (_) {}
      }
      elToast.classList.remove('visible');
    }
    if (restoreFocus && wasInside && toastTriggerEl && typeof toastTriggerEl.focus === 'function') {
      try { toastTriggerEl.focus(); } catch (_) {}
    }
  }

  function announceStatus(msg) {
    if (!msg) return;
    if (typeof document.ariaNotify === 'function') {
      try { document.ariaNotify(msg); return; } catch (_) {}
    }
    if (elSrLive) {
      elSrLive.textContent = '';
      requestAnimationFrame(() => { elSrLive.textContent = msg; });
    }
  }

  function showToast(msg) {
    if (!msg) return;
    // 모달 다이얼로그가 열려 있을 때는 배경 토스트를 띄우지 않고 모달 내부 상태 영역에 표시
    if (libraryDialog && libraryDialog.open) {
      const tone = (msg.startsWith('✅') || msg.startsWith('🎼')) ? 'confirm' : (msg.startsWith('🗑️') ? 'removed' : '');
      setLibraryStatus(msg, tone);
      return;
    }
    if (document.querySelector('dialog[open]')) {
      announceStatus(msg);
      return;
    }

    toastTriggerEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (elToastText) elToastText.textContent = msg;
    else if (elToast) elToast.textContent = msg;
    announceStatus(msg);

    if (elToast) {
      if (supportsPopover) {
        try {
          if (!elToast.matches(':popover-open')) elToast.showPopover();
        } catch (_) {
          elToast.classList.add('visible');
        }
      } else {
        elToast.classList.add('visible');
      }
    }

    toastPendingDismiss = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastFocused) {
        toastPendingDismiss = true;
      } else {
        hideToast(false);
      }
    }, 2600);
  }

  if (elToast) {
    elToast.addEventListener('focusin', () => { toastFocused = true; });
    elToast.addEventListener('focusout', () => {
      toastFocused = false;
      if (toastPendingDismiss) {
        toastPendingDismiss = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => hideToast(false), 1200);
      }
    });
  }
  if (elBtnCloseToast) {
    elBtnCloseToast.addEventListener('click', () => {
      hideToast(true);
    });
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function queueItemId() {
    return 'q_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function getItemHymnVersion(item) {
    if (item && (item.hymnVersion === 'old' || item.hymnVersion === 'new')) {
      return item.hymnVersion;
    }
    return state.hymnVersion;
  }

  function getActiveSlideText(sec, item) {
    if (!sec) return '';
    if (getItemHymnVersion(item) === 'old' && sec.lyricsOld) return sec.lyricsOld;
    return sec.lyricsNew || '';
  }

  function itemHasOldLyrics(item) {
    return Boolean(item && Array.isArray(item.sections) && item.sections.some((s) => s.lyricsOld && s.lyricsOld !== s.lyricsNew));
  }

  function itemHasBgImages(item) {
    return Boolean(item && Array.isArray(item.sections) && item.sections.some((s) => Boolean(s.bgImage) && s.displayType !== 'image'));
  }

  function itemHasImageSlides(item) {
    return Boolean(item && Array.isArray(item.sections) && item.sections.some((s) => s.displayType === 'image' && Boolean(s.slideImage)));
  }

  function resolveEffectiveSheetStyle(secOrTheme) {
    const t = typeof secOrTheme === 'string' ? secOrTheme : (secOrTheme && secOrTheme.imageTheme);
    if (t === 'dark-sheet') return 'dark';
    if (t === 'warm-sheet') return 'warm';
    if (t === 'original') return 'bright';
    return state.screenSettings.sheetStyle || 'dark';
  }

  function itemHasBothTextAndSheet(item) {
    return Boolean(item && Array.isArray(item.sections) && item.sections.some((s) => Boolean(s.slideImage) && Boolean(s.lyricsNew)));
  }

  function getFirstFourFromSection(sec, item) {
    if (!sec) return '';
    const txt = getActiveSlideText(sec, item);
    if (!txt) return '';
    return window.ChurchImporter && window.ChurchImporter.extractFirstFourChars
      ? window.ChurchImporter.extractFirstFourChars(txt)
      : txt.replace(/\s+/g, '').slice(0, 4);
  }

  /**
   * 절 이름에서 식별용 색상/그룹/라벨 파싱 (숫자 인덱스 대신 '1절', '2절', '후렴' 또는 첫 4글자로 직관적 식별)
   */
  function parseSectionIdentity(rawName, sec, item) {
    const name = (rawName || '').trim();
    const first4 = getFirstFourFromSection(sec, item);

    // "슬라이드 1", "1단락" 같은 일반 순번 이름인데 텍스트 가사가 있으면 자동으로 첫 4글자 표시!
    if (first4 && (!name || /^(슬라이드\s*\d+|\d+\s*단락)$/i.test(name))) {
      return {
        groupKey: 'other_' + first4 + '_' + name,
        groupLabel: first4,
        pillLabel: first4,
        subLabel: '',
        first4,
        tone: 'tone-neutral',
        verseNum: 0,
        isChorus: false
      };
    }

    // 1) "1절 (전반)", "2절 (Verse 2)", "3절" 등 숫자 절 패턴
    const vMatch = name.match(/^(\d+)\s*절(?:\s*[-·:]?\s*(.+))?$/);
    if (vMatch) {
      const num = parseInt(vMatch[1], 10);
      const tone = num <= 5 ? ('tone-v' + num) : 'tone-v5';
      const rest = (vMatch[2] || '').replace(/^\((.*)\)$/, '$1').trim();
      return {
        groupKey: 'verse_' + num,
        groupLabel: num + '절',
        pillLabel: num + '절',
        subLabel: rest,
        first4,
        tone,
        verseNum: num,
        isChorus: false
      };
    }

    // 2) 프리코러스
    if (/프리코러스|pre[\s-]?chorus/i.test(name)) {
      const rest = name.replace(/^(프리코러스|pre[\s-]?chorus)\s*/i, '').replace(/^\((.*)\)$/, '$1').trim();
      return {
        groupKey: 'pre',
        groupLabel: '프리코러스',
        pillLabel: '프리코러스',
        subLabel: rest,
        first4,
        tone: 'tone-pre',
        verseNum: 0,
        isChorus: false
      };
    }

    // 3) 후렴 / 코러스 / 클라이맥스
    if (/후렴|코러스|chorus|클라이맥스/i.test(name)) {
      const cleanSub = name
        .replace(/^(후렴|코러스|chorus)\s*(\d+)?\s*/i, '')
        .replace(/^\((.*)\)$/, '$1')
        .trim();
      const numM = name.match(/후렴\s*(\d+)/);
      const pill = numM ? ('후렴 ' + numM[1]) : (/클라이맥스/.test(name) ? '클라이맥스' : '후렴');
      return {
        groupKey: 'chorus',
        groupLabel: '후렴',
        pillLabel: pill,
        subLabel: cleanSub,
        first4,
        tone: 'tone-chorus',
        verseNum: 0,
        isChorus: true
      };
    }

    // 4) 브릿지
    if (/브릿지|브리지|bridge/i.test(name)) {
      const rest = name.replace(/^(브릿지|브리지|bridge)\s*/i, '').replace(/^\((.*)\)$/, '$1').trim();
      return {
        groupKey: 'bridge',
        groupLabel: '브릿지',
        pillLabel: '브릿지',
        subLabel: rest,
        first4,
        tone: 'tone-bridge',
        verseNum: 0,
        isChorus: false
      };
    }

    // 5) 표지 / 제목 슬라이드
    if (/^(?:표지|제목|타이틀|cover|title)(?:\s|$|\()/i.test(name)) {
      const rest = name
        .replace(/^(?:표지|제목|타이틀|cover|title)\s*/i, '')
        .replace(/^\((.*)\)$/, '$1')
        .trim();
      return {
        groupKey: 'cover',
        groupLabel: '표지',
        pillLabel: '표지',
        subLabel: rest,
        first4,
        tone: 'tone-cover',
        verseNum: 0,
        isChorus: false
      };
    }

    // 6) 전주 / 간주 / 후주
    if (/^(?:전주|간주|후주|intro|interlude|outro)(?:\s|$|\()/i.test(name)) {
      let label = '간주';
      if (/^(?:전주|intro)/i.test(name)) label = '전주';
      else if (/^(?:후주|outro)/i.test(name)) label = '후주';
      const rest = name
        .replace(/^(?:전주|간주|후주|intro|interlude|outro)\s*/i, '')
        .replace(/^\((.*)\)$/, '$1')
        .trim();
      return {
        groupKey: 'interlude_' + label,
        groupLabel: label,
        pillLabel: label,
        subLabel: rest,
        first4,
        tone: 'tone-ending',
        verseNum: 0,
        isChorus: false
      };
    }

    // 7) 아멘 / 엔딩 / 마무리 / Tag
    if (/아멘|amen|엔딩|ending|마무리|tag/i.test(name)) {
      const label = /아멘|amen/i.test(name) ? '아멘' : '엔딩';
      const rest = name
        .replace(/^(아멘|엔딩|마무리)\s*/i, '')
        .replace(/^\((.*)\)$/, '$1')
        .replace(/^amen$/i, '')
        .trim();
      return {
        groupKey: 'ending',
        groupLabel: label,
        pillLabel: label,
        subLabel: rest,
        first4,
        tone: 'tone-ending',
        verseNum: 0,
        isChorus: false
      };
    }

    // 8) 사용자가 지정한 첫 4글자 이름 (예: 겟세마네, 내게주신, 주홍같은) 또는 기타 슬라이드
    return {
      groupKey: 'other_' + name,
      groupLabel: name || first4 || '자막',
      pillLabel: name || first4 || '자막',
      subLabel: '',
      first4,
      tone: 'tone-neutral',
      verseNum: 0,
      isChorus: false
    };
  }

  /**
   * 연속된 같은 절 묶음(예: 1절 전반 + 1절 후반)을 그룹 블록으로 정리
   */
  function buildSectionGroups(sections, item) {
    const groups = [];
    sections.forEach((sec, idx) => {
      const idn = parseSectionIdentity(sec.name, sec, item);
      const prev = groups[groups.length - 1];
      if (prev && prev.groupKey === idn.groupKey && !idn.groupKey.startsWith('other_')) {
        prev.items.push({ sec, idx, idn });
      } else {
        groups.push({
          groupKey: idn.groupKey,
          groupLabel: idn.groupLabel,
          first4: idn.first4 || '',
          tone: idn.tone,
          firstIdx: idx,
          items: [{ sec, idx, idn }]
        });
      }
    });
    return groups;
  }

  // 동일한 반복 이미지(예: 444장 후렴 그림)를 쓰는 슬라이드들에 새 이름을 한 번에 동기화
  function applyRenameWithDuplicateSync(sections, targetIdx, newName) {
    const target = sections[targetIdx];
    if (!target) return 0;
    const trimmed = (newName || '').trim();
    if (!trimmed) return 0;
    target.name = trimmed;
    let syncedOthers = 0;

    if (target.displayType === 'image') {
      sections.forEach((other, idx) => {
        if (idx === targetIdx || other.displayType !== 'image') return;
        const sameKey = target.imageKey && other.imageKey && target.imageKey === other.imageKey;
        const sameData = !sameKey && target.slideImage && other.slideImage && target.slideImage === other.slideImage;
        if (sameKey || sameData) {
          other.name = trimmed;
          syncedOthers++;
        }
      });
    }
    return syncedOthers;
  }

  /* ========================================================================
     4. 스크린 브로드캐스터 & 확장 모니터 로컬 브리지 연동
     ======================================================================== */
  let latestBridgeStatus = null;

  const broadcaster = new window.ChurchSync.ConsoleBroadcaster(
    (msg) => {
      if (msg.type === 'SCREEN_HELLO' || msg.type === 'SCREEN_PONG') {
        updateScreenConnectionUI(true);
        if (msg.type === 'SCREEN_HELLO') {
          broadcastCurrentLiveSlide();
        }
      } else if (msg.type === 'SCREEN_BYE') {
        updateScreenConnectionUI(false);
      } else if (msg.type === 'SCREEN_NAV') {
        if (msg.action === 'next') goNextSlide();
        else if (msg.action === 'prev') goPrevSlide();
        else if (msg.action === 'toggleBlank') toggleBlank();
        else if (msg.action === 'toggleHideText') toggleHideText();
      }
    },
    (status) => {
      latestBridgeStatus = status;
      updateScreenConnectionUI(Boolean(status && status.screenOpen));
      renderMonitorPopover();
    }
  );

  function getMonitorsList() {
    return (latestBridgeStatus && Array.isArray(latestBridgeStatus.monitors))
      ? latestBridgeStatus.monitors
      : [];
  }

  function resolveTargetMonitorIndex() {
    const monitors = getMonitorsList();
    if (monitors.length === 0) return -1;
    const pref = Number(state.screenSettings.preferredMonitorIndex);
    if (Number.isInteger(pref) && pref >= 0 && pref < monitors.length) {
      return pref;
    }
    const ext = monitors.find((m) => !m.primary);
    return ext ? ext.index : 0;
  }

  function resolveFullscreenOption(targetIdx) {
    const mode = state.screenSettings.screenFullscreenMode || 'auto';
    if (mode === 'full') return true;
    if (mode === 'window') return false;
    const monitors = getMonitorsList();
    const target = monitors[targetIdx];
    if (target) return !target.primary;
    return undefined;
  }

  function hideMonitorPopover() {
    if (!elMonitorPopover) return;
    if (typeof elMonitorPopover.hidePopover === 'function') {
      try {
        if (elMonitorPopover.matches(':popover-open')) elMonitorPopover.hidePopover();
      } catch (_) {}
    }
    elMonitorPopover.classList.remove('is-open-fallback');
  }

  function updateScreenConnectionUI(connected) {
    const isOpen = Boolean(connected || (latestBridgeStatus && latestBridgeStatus.screenOpen));
    const monitors = getMonitorsList();
    const targetIdx = resolveTargetMonitorIndex();
    const targetMon = monitors[targetIdx] || null;
    const activeIdx = (latestBridgeStatus && Number.isInteger(latestBridgeStatus.screenMonitorIndex) && latestBridgeStatus.screenMonitorIndex >= 0)
      ? latestBridgeStatus.screenMonitorIndex
      : targetIdx;
    const activeMon = monitors[activeIdx] || null;

    if (elScreenStatusDot) {
      elScreenStatusDot.classList.toggle('connected', isOpen);
    }

    if (elBtnOpenScreen) {
      elBtnOpenScreen.classList.toggle('btn-screen-live', isOpen);
      elBtnOpenScreen.classList.toggle('btn-primary', !isOpen);
    }

    if (elBtnOpenScreenText) {
      if (isOpen) {
        if (broadcaster.bridgeAvailable && activeMon) {
          const suffix = activeMon.primary ? '' : ' 확장';
          elBtnOpenScreenText.textContent = `📺 송출 중 (${activeMon.index + 1}번${suffix})`;
        } else {
          elBtnOpenScreenText.textContent = '📺 스크린 송출 중';
        }
      } else {
        if (broadcaster.bridgeAvailable && targetMon && !targetMon.primary) {
          elBtnOpenScreenText.textContent = `📺 ${targetMon.index + 1}번 확장 띄우기`;
        } else {
          elBtnOpenScreenText.textContent = '📺 스크린 띄우기';
        }
      }
    }

    if (elBtnCloseScreen) {
      elBtnCloseScreen.disabled = !isOpen;
      elBtnCloseScreen.classList.toggle('active', isOpen);
    }

    if (elBtnMonitorBadge) {
      if (broadcaster.bridgeAvailable && monitors.length > 0) {
        elBtnMonitorBadge.textContent = monitors.length > 1
          ? `🖥️ ${monitors.length}대 ▾`
          : '🖥️ 1대 ▾';
      } else {
        elBtnMonitorBadge.textContent = '🖥️ ▾';
      }
    }
  }

  function renderMonitorPopover() {
    if (!elMonitorList || !elMonitorBridgeNote) return;
    elMonitorList.innerHTML = '';

    const fsMode = state.screenSettings.screenFullscreenMode || 'auto';
    document.querySelectorAll('#screenDisplayModeRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.screenFs === fsMode);
    });

    if (!broadcaster.bridgeAvailable) {
      const note = document.createElement('div');
      note.style.cssText = 'font-size: 12px; color: var(--text-sub); line-height: 1.5; padding: 4px 2px;';
      note.textContent = '현재 브라우저에서 직접 열려 있어 Windows 모니터 자동 배치가 비활성 상태입니다. [닫기] 버튼은 지금도 바로 사용할 수 있습니다.';
      elMonitorList.appendChild(note);

      elMonitorBridgeNote.className = 'monitor-pop-foot warn';
      elMonitorBridgeNote.textContent = '💡 [교회자막_실행.bat] 또는 바탕화면 아이콘으로 실행하면 2번 확장 모니터 자동 전체화면 띄우기가 켜집니다.';
      return;
    }

    const monitors = getMonitorsList();
    const selectedIdx = resolveTargetMonitorIndex();
    const activeIdx = (latestBridgeStatus && latestBridgeStatus.screenOpen)
      ? latestBridgeStatus.screenMonitorIndex
      : -1;

    if (monitors.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size: 12px; color: var(--text-muted); padding: 6px 2px;';
      empty.textContent = '감지된 모니터가 없습니다. [🔄 다시 감지]를 눌러 주세요.';
      elMonitorList.appendChild(empty);
    } else {
      monitors.forEach((m) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isSel = m.index === selectedIdx;
        const isActive = m.index === activeIdx;
        btn.className = 'monitor-option-btn' + (isSel ? ' selected' : '') + (isActive ? ' is-active-screen' : '');

        const top = document.createElement('div');
        top.className = 'monitor-opt-top';
        const title = document.createElement('span');
        title.textContent = `${isSel ? '✓ ' : ''}모니터 ${m.index + 1} · ${m.primary ? '주 모니터 (방송실)' : '확장 모니터 (스크린)'}`;
        top.appendChild(title);

        if (isActive) {
          const badge = document.createElement('span');
          badge.className = 'monitor-opt-badge';
          badge.textContent = '● 송출 중';
          top.appendChild(badge);
        } else if (!m.primary) {
          const badge = document.createElement('span');
          badge.className = 'monitor-opt-badge rec';
          badge.textContent = '추천';
          top.appendChild(badge);
        }
        btn.appendChild(top);

        const sub = document.createElement('div');
        sub.className = 'monitor-opt-sub';
        const modelPart = (m.friendlyName && m.friendlyName !== 'Generic PnP Monitor' && m.friendlyName !== '일반 PnP 모니터')
          ? `${m.friendlyName} · `
          : '';
        sub.textContent = `${modelPart}${m.width}×${m.height} · 배율 ${m.scale || 100}%`;
        btn.appendChild(sub);

        btn.addEventListener('click', async () => {
          state.screenSettings.preferredMonitorIndex = m.index;
          persistSettings();
          updateScreenConnectionUI(broadcaster.isConnected);
          renderMonitorPopover();
          hideMonitorPopover();
          if (latestBridgeStatus && latestBridgeStatus.screenOpen) {
            await openWorshipScreen(m.index);
          } else {
            showToast(`🖥️ 송출 대상을 [모니터 ${m.index + 1}]로 선택했습니다.`);
          }
        });

        elMonitorList.appendChild(btn);
      });
    }

    const pptTag = (latestBridgeStatus && latestBridgeStatus.hasPowerPoint)
      ? ' · PowerPoint 원본 변환 연동됨'
      : '';
    if (monitors.length > 1) {
      elMonitorBridgeNote.className = 'monitor-pop-foot connected';
      elMonitorBridgeNote.textContent = `✅ 확장 모드 감지됨 (${monitors.length}대${pptTag}) — 띄우기 버튼 한 번으로 확장 모니터에 자동 전체화면 송출됩니다.`;
    } else {
      elMonitorBridgeNote.className = 'monitor-pop-foot';
      elMonitorBridgeNote.textContent = `ℹ️ 모니터 1대 연결됨${pptTag} (Win+P → 확장으로 프로젝터 연결 후 [🔄 다시 감지] 클릭)`;
    }
  }

  async function openWorshipScreen(explicitMonitorIndex = null) {
    if (broadcaster.bridgeAvailable) {
      await broadcaster.refreshMonitors();
    }
    const targetIdx = Number.isInteger(explicitMonitorIndex) ? explicitMonitorIndex : resolveTargetMonitorIndex();
    const fsOpt = resolveFullscreenOption(targetIdx);
    const res = await broadcaster.openScreen({
      monitorIndex: targetIdx,
      fullscreen: fsOpt
    });

    if (res && res.viaBridge) {
      const st = res.status;
      if (st && st.ok === false) {
        showToast('⚠️ ' + (st.error || '예배 스크린을 열지 못했습니다.'));
        return;
      }
      const monitors = (st && Array.isArray(st.monitors)) ? st.monitors : getMonitorsList();
      const mon = monitors[st && Number.isInteger(st.screenMonitorIndex) ? st.screenMonitorIndex : targetIdx];
      const modeText = (st && st.screenFullscreen) ? '전체화면' : '창 모드';
      if (mon) {
        const tag = mon.primary ? '주 모니터' : '확장 모니터';
        showToast(`📺 모니터 ${mon.index + 1} (${tag})에 ${modeText}으로 스크린을 띄웠습니다.`);
      } else {
        showToast(`📺 예배 스크린을 ${modeText}으로 띄웠습니다.`);
      }
    } else {
      showToast('📺 성도용 예배 스크린 창을 열었습니다. 프로젝터 화면으로 옮긴 뒤 F11을 누르세요.');
    }
  }

  async function closeWorshipScreen() {
    await broadcaster.closeScreen();
    updateScreenConnectionUI(false);
    renderMonitorPopover();
    showToast('⏹️ 성도용 예배 스크린을 닫았습니다.');
  }

  function buildCurrentSlidePayload() {
    const item = state.queue[state.liveItemIndex];
    const sec = item && item.sections ? item.sections[state.liveSlideIndex] : null;
    if (!item || !sec) {
      return {
        type: 'RENDER_SLIDE',
        songTitle: '예배 자막 대기 중',
        category: '',
        showCategoryTag: false,
        sectionName: '준비',
        slideIndex: -1,
        totalSlides: 0,
        displayType: 'text',
        lyrics: '',
        isBlank: state.isBlank,
        isTextHidden: state.isTextHidden,
        settings: state.screenSettings
      };
    }

    return {
      type: 'RENDER_SLIDE',
      songTitle: item.title || '',
      category: item.category || '',
      showCategoryTag: state.appMode === 'full' && item.category !== '찬양',
      sectionName: sec.name || '',
      slideIndex: state.liveSlideIndex,
      totalSlides: item.sections.length,
      displayType: sec.displayType || 'text',
      lyrics: getActiveSlideText(sec, item),
      subtitle: sec.subtitle || '',
      reference: sec.reference || '',
      footnote: sec.footnote || '',
      slideImage: sec.slideImage || '',
      imageTheme: sec.imageTheme || 'normal',
      bgImage: sec.bgImage || '',
      useSlideBg: Boolean(sec.useSlideBg),
      isBlank: state.isBlank,
      isTextHidden: state.isTextHidden,
      settings: state.screenSettings
    };
  }

  function broadcastCurrentLiveSlide() {
    const payload = buildCurrentSlidePayload();
    broadcaster.send(payload, true);
    renderLiveMonitor(payload);
    renderNextPreview();
  }

  /* ========================================================================
     5. 상태 저장 (IndexedDB 비동기 디바운스)
     ======================================================================== */
  let saveQueueTimer = null;
  function persistQueueDebounced() {
    clearTimeout(saveQueueTimer);
    saveQueueTimer = setTimeout(() => {
      window.ChurchStorage.kvSet('cuesheet', state.queue);
    }, 250);
  }

  function persistSettings() {
    window.ChurchStorage.kvSet('settings', {
      appMode: state.appMode,
      screenSettings: state.screenSettings
    });
  }

  function makeLabelMemoryKey(title, count) {
    return (title || '').trim().toLowerCase() + '::' + String(count || 0);
  }

  function saveLabelMemoryForItem(item, isUserManual = false) {
    if (!item || !Array.isArray(item.sections) || item.sections.length === 0) return;
    if (!isUserManual) return;
    const names = item.sections.map((s) => (s.name || '').trim());
    // 모두 기본 "슬라이드 N" 이름뿐이면 굳이 기억하지 않음
    const hasCustomName = names.some((n) => n && !/^슬라이드\s*\d+$/i.test(n));
    if (!hasCustomName) return;

    const record = { names, manual: true };
    const key = makeLabelMemoryKey(item.title, item.sections.length);
    pptLabelMemory[key] = record;
    if (item.sourceTitle && item.sourceTitle !== item.title) {
      pptLabelMemory[makeLabelMemoryKey(item.sourceTitle, item.sections.length)] = record;
    }
    window.ChurchStorage.kvSet('ppt_label_memory', pptLabelMemory);
  }

  let syncRenameLibTimer = null;
  function persistRenamedItemEverywhere(item) {
    if (!item) return;
    persistQueueDebounced();
    saveLabelMemoryForItem(item, true);
    clearTimeout(syncRenameLibTimer);
    syncRenameLibTimer = setTimeout(() => {
      saveToCustomLibrary(item);
    }, 350);
  }

  /* ========================================================================
     6. 운영 모드 전환 (자막 위주 심플 ↔ 예배 전체)
     ======================================================================== */
  function setAppMode(mode, notify = true) {
    state.appMode = mode === 'full' ? 'full' : 'simple';
    document.body.classList.toggle('mode-simple', state.appMode === 'simple');
    document.body.classList.toggle('mode-full', state.appMode === 'full');

    document.getElementById('btnModeSimple').classList.toggle('active', state.appMode === 'simple');
    document.getElementById('btnModeFull').classList.toggle('active', state.appMode === 'full');

    persistSettings();
    renderQueue();
    renderDeck();
    broadcastCurrentLiveSlide();

    if (notify) {
      showToast(state.appMode === 'simple'
        ? '🎵 자막 위주 (심플) 모드로 전환했습니다.'
        : '⛪ 예배 전체 진행 모드로 전환했습니다.');
    }
  }

  /* ========================================================================
     7. 렌더링: 좌측 큐시트 (예배 순서 목록)
     ======================================================================== */
  function renderQueue() {
    elQueueCount.textContent = String(state.queue.length);
    elQueueList.innerHTML = '';

    if (state.queue.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'queue-empty';
      empty.textContent = '목록이 비어 있습니다.\n\n상단 [📂 PPT / 이미지 열기] 또는\n[📖 보관함]에서 찬양과 예배 순서를\n추가하거나 파일을 끌어다 놓으세요.';
      elQueueList.appendChild(empty);
      return;
    }

    state.queue.forEach((item, idx) => {
      const card = document.createElement('div');
      const isViewing = idx === state.viewingItemIndex;
      const isLive = idx === state.liveItemIndex;
      card.className = 'queue-item' + (isViewing ? ' is-viewing' : '') + (isLive ? ' is-live' : '');
      card.draggable = true;

      // 드래그 순서 변경
      card.addEventListener('dragstart', (e) => {
        dragQueueFromIdx = idx;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'queue:' + idx);
      });
      card.addEventListener('dragover', (e) => {
        if (dragQueueFromIdx >= 0) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }
      });
      card.addEventListener('drop', (e) => {
        if (dragQueueFromIdx >= 0 && dragQueueFromIdx !== idx) {
          e.preventDefault();
          e.stopPropagation();
          moveQueueItem(dragQueueFromIdx, idx);
        }
        dragQueueFromIdx = -1;
      });
      card.addEventListener('dragend', () => { dragQueueFromIdx = -1; });

      card.addEventListener('click', () => {
        state.viewingItemIndex = idx;
        state.isQuickRenameMode = false;
        renderQueue();
        renderDeck();
      });

      card.addEventListener('dblclick', () => {
        goLive(idx, 0);
      });

      const top = document.createElement('div');
      top.className = 'queue-item-top';

      const titleSpan = document.createElement('span');
      titleSpan.className = 'queue-item-title';
      titleSpan.textContent = `${idx + 1}. ${item.title}`;
      top.appendChild(titleSpan);

      if (isLive) {
        const liveChip = document.createElement('span');
        liveChip.className = 'live-chip';
        liveChip.textContent = 'LIVE';
        top.appendChild(liveChip);
      }
      card.appendChild(top);

      const meta = document.createElement('div');
      meta.className = 'queue-item-meta';

      const leftMeta = document.createElement('div');
      leftMeta.style.cssText = 'display: flex; align-items: center; gap: 5px;';

      const catBadge = document.createElement('span');
      catBadge.className = 'cat-badge full-only';
      catBadge.dataset.cat = item.category || '찬양';
      catBadge.textContent = item.category || '찬양';
      leftMeta.appendChild(catBadge);

      const slideCnt = document.createElement('span');
      slideCnt.textContent = (item.sections ? item.sections.length : 0) + '절';
      leftMeta.appendChild(slideCnt);
      meta.appendChild(leftMeta);

      const actions = document.createElement('div');
      actions.className = 'queue-item-actions';

      const mkBtn = (txt, title, cls, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'icon-mini-btn ' + (cls || '');
        b.title = title;
        b.textContent = txt;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          fn();
        });
        return b;
      };

      actions.appendChild(mkBtn('↑', '위로 이동', '', () => { if (idx > 0) moveQueueItem(idx, idx - 1); }));
      actions.appendChild(mkBtn('↓', '아래로 이동', '', () => { if (idx < state.queue.length - 1) moveQueueItem(idx, idx + 1); }));
      actions.appendChild(mkBtn('✎', '편집', '', () => openEditQueueItem(idx)));
      actions.appendChild(mkBtn('✕', '목록에서 제거', 'del', () => removeQueueItem(idx)));

      meta.appendChild(actions);
      card.appendChild(meta);
      elQueueList.appendChild(card);
    });
  }

  function moveQueueItem(fromIdx, toIdx) {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    const viewingId = state.queue[state.viewingItemIndex]?.queueId;
    const liveId = state.queue[state.liveItemIndex]?.queueId;

    const [moved] = state.queue.splice(fromIdx, 1);
    state.queue.splice(toIdx, 0, moved);

    state.viewingItemIndex = state.queue.findIndex((x) => x.queueId === viewingId);
    state.liveItemIndex = state.queue.findIndex((x) => x.queueId === liveId);

    persistQueueDebounced();
    renderQueue();
    renderDeck();
  }

  function removeQueueItem(idx) {
    const removed = state.queue[idx];
    if (!removed) return;
    const liveId = state.queue[state.liveItemIndex]?.queueId;
    const viewingId = state.queue[state.viewingItemIndex]?.queueId;

    state.queue.splice(idx, 1);

    if (removed.queueId === liveId) {
      state.liveItemIndex = -1;
      state.liveSlideIndex = -1;
    } else {
      state.liveItemIndex = state.queue.findIndex((x) => x.queueId === liveId);
    }

    if (removed.queueId === viewingId) {
      state.viewingItemIndex = state.queue.length > 0 ? Math.min(idx, state.queue.length - 1) : -1;
    } else {
      state.viewingItemIndex = state.queue.findIndex((x) => x.queueId === viewingId);
    }

    persistQueueDebounced();
    renderQueue();
    renderDeck();
    broadcastCurrentLiveSlide();
  }

  function addItemToQueue(item, autoSelect = true) {
    const copy = clone(item);
    copy.queueId = queueItemId();
    state.queue.push(copy);
    if (autoSelect || state.viewingItemIndex < 0) {
      state.viewingItemIndex = state.queue.length - 1;
    }
    persistQueueDebounced();
    renderQueue();
    renderDeck();
    return copy;
  }

  /* ========================================================================
     8. 렌더링: 중앙 절단위 카드 데크 (절별 색상 식별 + 묶음 행 + 빠른 절 점프 바)
     ======================================================================== */
  function createVerseCardElement(sec, sIdx, idn, isViewingLiveItem, item) {
    const isThisLive = isViewingLiveItem && sIdx === state.liveSlideIndex;
    const isThisNext = isViewingLiveItem && sIdx === state.liveSlideIndex + 1;

    const card = document.createElement('div');
    card.className = `verse-card ${idn.tone}` + (isThisLive ? ' is-live' : '') + (isThisNext ? ' is-next' : '');
    card.dataset.slideIdx = String(sIdx);
    card.tabIndex = 0;

    card.addEventListener('click', () => {
      goLive(state.viewingItemIndex, sIdx);
    });
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        goLive(state.viewingItemIndex, sIdx);
      }
    });

    // 카드 헤더: 혼동되는 순번([1],[2],[3]...)을 없애고 색상 절 배지(1절/2절/후렴 또는 첫 4글자) 표시
    const head = document.createElement('div');
    head.className = 'verse-card-head';

    const labelWrap = document.createElement('div');
    labelWrap.className = 'verse-card-label';

    if (state.isQuickRenameMode) {
      // ⚡ 첫구절 표시 연속 입력 모드 (카드 위에서 악보를 보며 바로 입력하고 Enter로 다음 카드 이동)
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'inline-name-input';
      inp.dataset.quickRenameIdx = String(sIdx);
      inp.value = sec.name || '';
      inp.placeholder = '첫 구절 입력 (Enter → 다음)';
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('input', () => {
        const curItem = state.queue[state.viewingItemIndex];
        if (!curItem) return;
        const val = inp.value.trim();
        if (!val) return;
        const synced = applyRenameWithDuplicateSync(curItem.sections, sIdx, val);
        if (synced > 0) {
          // 같은 그림(후렴)을 쓰는 다른 카드의 입력칸도 실시간 동기화
          curItem.sections.forEach((o, oIdx) => {
            if (oIdx === sIdx) return;
            const otherInp = elVerseGrid.querySelector(`input[data-quick-rename-idx="${oIdx}"]`);
            if (otherInp && o.name === val) otherInp.value = val;
          });
        }
        persistRenamedItemEverywhere(curItem);
        const freshGroups = buildSectionGroups(curItem.sections, curItem);
        renderQuickJumpBar(freshGroups, state.viewingItemIndex === state.liveItemIndex && state.liveSlideIndex >= 0);
        if (state.viewingItemIndex === state.liveItemIndex && state.liveSlideIndex === sIdx) {
          broadcastCurrentLiveSlide();
        }
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          const nextInp = elVerseGrid.querySelector(`input[data-quick-rename-idx="${sIdx + 1}"]`);
          if (nextInp) {
            nextInp.focus();
            nextInp.select();
          } else {
            const curItem = state.queue[state.viewingItemIndex];
            if (curItem) {
              saveLabelMemoryForItem(curItem, true);
              saveToCustomLibrary(curItem);
            }
            state.isQuickRenameMode = false;
            renderDeck();
            showToast('✅ 첫 구절 표시를 저장하고 [내 교회 보관함]에도 자동 반영했습니다!');
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          const curItem = state.queue[state.viewingItemIndex];
          if (curItem) {
            saveLabelMemoryForItem(curItem, true);
            saveToCustomLibrary(curItem);
          }
          state.isQuickRenameMode = false;
          renderDeck();
        }
      });
      labelWrap.style.flex = '1';
      labelWrap.appendChild(inp);
    } else {
      const pill = document.createElement('span');
      pill.className = 'verse-pill';
      pill.textContent = idn.pillLabel;
      pill.title = '더블클릭하면 이 절의 첫 구절 표시를 바로 바꿀 수 있습니다';
      pill.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        state.isQuickRenameMode = true;
        renderDeck();
        const targetInp = elVerseGrid.querySelector(`input[data-quick-rename-idx="${sIdx}"]`);
        if (targetInp) { targetInp.focus(); targetInp.select(); }
      });
      labelWrap.appendChild(pill);

      // 소제목(전반/후반)과 첫 4글자 힌트를 함께 표시 (악보 모드에서도 즉시 식별)
      const extraFirst4 = (idn.first4 && idn.first4 !== idn.pillLabel && !idn.pillLabel.includes(idn.first4)) ? idn.first4 : '';
      let subDisplay = '';
      if (idn.subLabel && extraFirst4 && !idn.subLabel.includes(extraFirst4)) {
        subDisplay = `${idn.subLabel} · ${extraFirst4}`;
      } else {
        subDisplay = idn.subLabel || extraFirst4;
      }
      if (subDisplay) {
        const sub = document.createElement('span');
        sub.className = 'verse-sub-label';
        sub.textContent = subDisplay;
        labelWrap.appendChild(sub);
      }
    }
    head.appendChild(labelWrap);

    if (isThisLive) {
      const badge = document.createElement('span');
      badge.className = 'verse-state-badge live';
      badge.textContent = '● 송출 중';
      head.appendChild(badge);
    } else if (isThisNext) {
      const badge = document.createElement('span');
      badge.className = 'verse-state-badge next';
      badge.textContent = 'NEXT';
      head.appendChild(badge);
    }

    card.appendChild(head);

    // 카드 본문: 이미지 슬라이드 vs 텍스트 자막
    if (sec.displayType === 'image' && sec.slideImage) {
      const effStyle = resolveEffectiveSheetStyle(sec);
      const stage = document.createElement('div');
      const s = state.screenSettings;
      stage.className = 'verse-card-thumb-stage' +
        (effStyle === 'dark' ? ` sheet-mode-dark theme-${s.theme || 'black'}` : '') +
        (effStyle === 'warm' ? ` sheet-mode-warm theme-${s.theme || 'black'}` : '');

      if ((effStyle === 'dark' || effStyle === 'warm') && s.customBgImage) {
        const bgEl = document.createElement('div');
        bgEl.className = 'verse-card-thumb-bg';
        bgEl.style.backgroundImage = 'url("' + s.customBgImage.replace(/"/g, '\\"') + '")';
        stage.appendChild(bgEl);
      }

      const img = document.createElement('img');
      img.className = 'verse-card-thumb';
      img.src = sec.slideImage;
      img.alt = sec.name || '슬라이드 이미지';
      stage.appendChild(img);
      card.appendChild(stage);
    } else {
      const body = document.createElement('div');
      body.className = 'verse-card-body';
      let previewStr = getActiveSlideText(sec, item);
      if (sec.displayType === 'scripture' && sec.reference) {
        previewStr = `[${sec.reference}]\n` + previewStr;
      } else if (sec.displayType === 'title') {
        previewStr = [sec.subtitle, previewStr, sec.footnote].filter(Boolean).join('\n');
      }
      body.textContent = previewStr || '(내용 없음)';
      card.appendChild(body);
    }

    // 카드 하단 도구
    const foot = document.createElement('div');
    foot.className = 'verse-card-foot';

    const typeNote = document.createElement('span');
    typeNote.className = 'verse-type-note';
    if (sec.displayType === 'image') typeNote.textContent = '🖼️ 악보/그림 슬라이드';
    else if (sec.displayType === 'scripture') typeNote.textContent = '📖 성경봉독';
    else if (sec.displayType === 'responsive') typeNote.textContent = '📜 교독문';
    else if (sec.displayType === 'title') typeNote.textContent = '🎤 제목 카드';
    else if (sec.useSlideBg && sec.bgImage) typeNote.textContent = '🖼️ 바탕그림 + 자막';
    else typeNote.textContent = '📝 절단위 자막';
    foot.appendChild(typeNote);

    const footBtns = document.createElement('div');
    footBtns.style.cssText = 'display: flex; gap: 4px;';

    if (sec.slideImage && sec.lyricsNew) {
      const toggleImgBtn = document.createElement('button');
      toggleImgBtn.type = 'button';
      toggleImgBtn.className = 'icon-mini-btn';
      toggleImgBtn.title = sec.displayType === 'image' ? '글자 자막으로 보기' : '원본 그림(악보)으로 보기';
      toggleImgBtn.textContent = sec.displayType === 'image' ? '📝' : '🖼️';
      toggleImgBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        sec.displayType = sec.displayType === 'image' ? 'text' : 'image';
        persistQueueDebounced();
        renderDeck();
        if (isThisLive) broadcastCurrentLiveSlide();
      });
      footBtns.appendChild(toggleImgBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'icon-mini-btn';
    editBtn.title = '이 절 수정';
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEditQueueItem(state.viewingItemIndex, sIdx);
    });
    footBtns.appendChild(editBtn);

    foot.appendChild(footBtns);
    card.appendChild(foot);
    return card;
  }

  function renderQuickJumpBar(groups, isViewingLiveItem) {
    elQuickJumpBar.innerHTML = '';

    // 2개 이상 ~ 24개 이하 슬라이드/그룹에 빠른 절 이동 바 표시
    if (groups.length < 2 || groups.length > 24) {
      elQuickJumpBar.classList.add('hidden');
      return;
    }

    elQuickJumpBar.classList.remove('hidden');

    const lbl = document.createElement('span');
    lbl.className = 'quick-jump-label';
    lbl.textContent = '⚡ 빠른 절 이동:';
    elQuickJumpBar.appendChild(lbl);

    // 같은 라벨(예: 후렴이 여러 번 나올 때) 구분용 카운터
    const labelCount = new Map();
    groups.forEach((g) => {
      labelCount.set(g.groupLabel, (labelCount.get(g.groupLabel) || 0) + 1);
    });
    const seenLabel = new Map();

    groups.forEach((g) => {
      const total = labelCount.get(g.groupLabel) || 1;
      const curNum = (seenLabel.get(g.groupLabel) || 0) + 1;
      seenLabel.set(g.groupLabel, curNum);

      const baseLabel = total > 1 ? `${g.groupLabel} ${curNum}` : g.groupLabel;
      const isGroupLive = isViewingLiveItem && g.items.some((x) => x.idx === state.liveSlideIndex);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `quick-jump-pill ${g.tone}` + (isGroupLive ? ' is-active' : '');
      btn.appendChild(document.createTextNode(baseLabel));

      // 텍스트 자막이 있는 절이면 첫 4글자를 함께 표시 (예: '1절 죄 짐 맡은')
      if (g.first4 && !baseLabel.includes(g.first4) && g.groupKey !== 'ending' && g.groupKey !== 'cover') {
        const sub = document.createElement('span');
        sub.className = 'quick-jump-sub';
        sub.textContent = g.first4;
        btn.appendChild(sub);
      }

      btn.title = `${baseLabel}${g.first4 ? ' (' + g.first4 + ')' : ''} 시작으로 즉시 송출`;
      btn.addEventListener('click', () => {
        goLive(state.viewingItemIndex, g.firstIdx);
      });
      elQuickJumpBar.appendChild(btn);
    });
  }

  function renderDeck() {
    const item = state.queue[state.viewingItemIndex];
    elVerseGrid.innerHTML = '';
    elVerseGrid.classList.remove('is-grouped');

    if (!item) {
      elDeckTitle.textContent = '항목을 선택하거나 PPT 파일을 끌어다 놓으세요';
      elDeckCategory.style.display = 'none';
      elStandbyBanner.classList.add('hidden');
      elQuickJumpBar.classList.add('hidden');
      elBtnBroadcastFirst.style.display = 'none';
      elBtnToggleHymnVersion.style.display = 'none';
      elBtnToggleSlideBg.style.display = 'none';
      elBtnToggleSheetMode.style.display = 'none';
      elBtnToggleDarkSheet.style.display = 'none';
      elBtnQuickRenameMode.style.display = 'none';
      if (elBtnEditCurrentItem) elBtnEditCurrentItem.style.display = 'none';
      return;
    }

    elDeckTitle.textContent = item.title || '제목 없음';
    elDeckCategory.textContent = item.category || '찬양';
    elDeckCategory.className = 'cat-badge full-only';
    elDeckCategory.dataset.cat = item.category || '찬양';
    elDeckCategory.style.display = '';

    const isViewingLiveItem = state.viewingItemIndex === state.liveItemIndex && state.liveSlideIndex >= 0;
    elStandbyBanner.classList.toggle('hidden', isViewingLiveItem);
    elBtnBroadcastFirst.style.display = isViewingLiveItem ? 'none' : '';

    // 구가사 전환 버튼 (찬송가 구가사 존재 시에만 표시)
    const hasOld = itemHasOldLyrics(item);
    const isOldVer = getItemHymnVersion(item) === 'old';
    elBtnToggleHymnVersion.style.display = hasOld ? '' : 'none';
    elBtnToggleHymnVersion.textContent = isOldVer ? '📖 새가사 (V)' : '📖 구가사 (V)';
    elBtnToggleHymnVersion.classList.toggle('btn-primary', isOldVer);

    // PPT 바탕그림 일괄 ON/OFF 버튼 (텍스트+바탕그림이 있을 때만 표시)
    const hasBg = itemHasBgImages(item);
    elBtnToggleSlideBg.style.display = hasBg ? '' : 'none';
    if (hasBg) {
      const anyBgOn = item.sections.some((s) => s.bgImage && s.useSlideBg);
      elBtnToggleSlideBg.textContent = anyBgOn ? '🖼️ 바탕그림 ON' : '🖼️ 바탕그림 OFF';
      elBtnToggleSlideBg.classList.toggle('btn-emerald', anyBgOn);
    }

    // 가사 ↔ 공식 악보 원클릭 전환 버튼 (가사와 악보 이미지가 모두 있는 찬송가일 때 표시)
    const hasSheetToggle = itemHasBothTextAndSheet(item);
    elBtnToggleSheetMode.style.display = hasSheetToggle ? '' : 'none';
    if (hasSheetToggle) {
      const isSheetNow = item.sections.some((s) => s.displayType === 'image' && s.slideImage);
      elBtnToggleSheetMode.textContent = isSheetNow ? '📝 큰 가사 보기 (M)' : '🎼 악보 보기 (M)';
      elBtnToggleSheetMode.classList.toggle('btn-primary', isSheetNow);
    }

    // 악보/이미지 슬라이드 스타일 전환 버튼 (배경 합성 → 미색 종이 → 밝은 원본)
    const hasImgSlides = itemHasImageSlides(item);
    elBtnToggleDarkSheet.style.display = hasImgSlides ? '' : 'none';
    if (hasImgSlides) {
      const firstImgSec = item.sections.find((s) => s.displayType === 'image' && s.slideImage);
      const effStyle = resolveEffectiveSheetStyle(firstImgSec);
      if (effStyle === 'dark') {
        elBtnToggleDarkSheet.textContent = '🌙 배경 합성 악보';
        elBtnToggleDarkSheet.classList.add('btn-primary');
      } else if (effStyle === 'warm') {
        elBtnToggleDarkSheet.textContent = '📜 미색 종이 악보';
        elBtnToggleDarkSheet.classList.add('btn-primary');
      } else {
        elBtnToggleDarkSheet.textContent = '☀️ 밝은 원본 악보';
        elBtnToggleDarkSheet.classList.remove('btn-primary');
      }
    }

    elBtnQuickRenameMode.style.display = '';
    elBtnQuickRenameMode.textContent = state.isQuickRenameMode ? '✅ 첫구절 입력 완료' : '🏷️ 첫구절 표시';
    elBtnQuickRenameMode.classList.toggle('btn-emerald', state.isQuickRenameMode);
    if (elBtnEditCurrentItem) elBtnEditCurrentItem.style.display = '';

    const sections = item.sections || [];
    const groups = buildSectionGroups(sections, item);
    renderQuickJumpBar(groups, isViewingLiveItem);

    // 전반/후반 등 2장 이상 묶인 절이 하나라도 있으면 절별 가로 묶음 행으로 깔끔하게 정렬!
    const shouldUseGroupedBands = groups.some((g) => g.items.length >= 2);

    if (shouldUseGroupedBands) {
      elVerseGrid.classList.add('is-grouped');
      groups.forEach((g) => {
        const band = document.createElement('section');
        band.className = `verse-group-band ${g.tone}`;

        const bandHead = document.createElement('div');
        bandHead.className = 'verse-group-band-head';

        const titleEl = document.createElement('div');
        titleEl.className = 'verse-group-band-title';
        const dot = document.createElement('span');
        dot.className = 'verse-group-band-dot';
        titleEl.appendChild(dot);
        titleEl.appendChild(document.createTextNode(g.groupLabel));
        bandHead.appendChild(titleEl);

        if (g.items.length >= 2) {
          const jumpBandBtn = document.createElement('button');
          jumpBandBtn.type = 'button';
          jumpBandBtn.className = 'btn btn-xs btn-ghost';
          jumpBandBtn.textContent = `▶ ${g.groupLabel} 처음부터`;
          jumpBandBtn.addEventListener('click', () => goLive(state.viewingItemIndex, g.firstIdx));
          bandHead.appendChild(jumpBandBtn);
        }

        band.appendChild(bandHead);

        const cardsRow = document.createElement('div');
        cardsRow.className = 'verse-group-band-cards';
        g.items.forEach(({ sec, idx, idn }) => {
          cardsRow.appendChild(createVerseCardElement(sec, idx, idn, isViewingLiveItem, item));
        });
        band.appendChild(cardsRow);
        elVerseGrid.appendChild(band);
      });
    } else {
      sections.forEach((sec, sIdx) => {
        const idn = parseSectionIdentity(sec.name, sec, item);
        elVerseGrid.appendChild(createVerseCardElement(sec, sIdx, idn, isViewingLiveItem, item));
      });
    }
  }

  /* ========================================================================
     9. 송출 제어 (즉시 점프 / 이전 / 다음 / 암전 / 자막숨김)
     ======================================================================== */
  function goLive(itemIdx, slideIdx) {
    const item = state.queue[itemIdx];
    if (!item || !item.sections || item.sections.length === 0) return;
    const clampedSlide = Math.max(0, Math.min(item.sections.length - 1, slideIdx));

    state.viewingItemIndex = itemIdx;
    state.liveItemIndex = itemIdx;
    state.liveSlideIndex = clampedSlide;

    // 새 절을 직접 클릭해 송출할 때 암전/숨김 중이었다면 자동 해제하여 실수 방지
    if (state.isBlank) {
      state.isBlank = false;
      elBtnToggleBlank.classList.remove('active');
    }
    if (state.isTextHidden) {
      state.isTextHidden = false;
      elBtnToggleHideText.classList.remove('active');
    }

    renderQueue();
    renderDeck();
    broadcastCurrentLiveSlide();

    // 활성 카드 스크롤 보정
    const activeCard = elVerseGrid.querySelector('.verse-card.is-live');
    if (activeCard) activeCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function goNextSlide() {
    // 아직 송출 시작 전이면 현재 보고 있는 항목의 1절부터 시작
    if (state.liveItemIndex < 0) {
      if (state.viewingItemIndex >= 0) goLive(state.viewingItemIndex, 0);
      else if (state.queue.length > 0) goLive(0, 0);
      return;
    }

    const liveItem = state.queue[state.liveItemIndex];
    if (!liveItem || !liveItem.sections) return;

    if (state.liveSlideIndex + 1 < liveItem.sections.length) {
      goLive(state.liveItemIndex, state.liveSlideIndex + 1);
    } else if (state.liveItemIndex + 1 < state.queue.length) {
      // 다음 순서 항목의 첫 절로 자연스럽게 이동
      goLive(state.liveItemIndex + 1, 0);
      showToast(`▶ 다음 순서: ${state.queue[state.liveItemIndex].title}`);
    } else {
      showToast('마지막 절입니다.');
    }
  }

  function goPrevSlide() {
    if (state.liveItemIndex < 0) return;
    if (state.liveSlideIndex > 0) {
      goLive(state.liveItemIndex, state.liveSlideIndex - 1);
    } else if (state.liveItemIndex > 0) {
      const prevItem = state.queue[state.liveItemIndex - 1];
      const lastIdx = Math.max(0, (prevItem.sections ? prevItem.sections.length : 1) - 1);
      goLive(state.liveItemIndex - 1, lastIdx);
      showToast(`◀ 이전 순서: ${prevItem.title}`);
    } else {
      showToast('첫 번째 절입니다.');
    }
  }

  function toggleBlank() {
    state.isBlank = !state.isBlank;
    elBtnToggleBlank.classList.toggle('active', state.isBlank);
    broadcaster.send({ type: 'SET_BLANK', isBlank: state.isBlank }, false);
    broadcastCurrentLiveSlide();
    showToast(state.isBlank ? '🕶️ 화면을 암전(검은 화면)했습니다.' : '💡 암전을 해제했습니다.');
  }

  function toggleHideText() {
    state.isTextHidden = !state.isTextHidden;
    elBtnToggleHideText.classList.toggle('active', state.isTextHidden);
    broadcaster.send({ type: 'SET_TEXT_HIDDEN', isTextHidden: state.isTextHidden }, false);
    broadcastCurrentLiveSlide();
    showToast(state.isTextHidden ? '🙈 자막만 숨겼습니다 (배경 유지).' : '👁️ 자막을 다시 표시합니다.');
  }

  function toggleHymnVersion() {
    const item = state.queue[state.viewingItemIndex];
    const nextVer = getItemHymnVersion(item) === 'new' ? 'old' : 'new';
    if (item) {
      item.hymnVersion = nextVer;
      persistQueueDebounced();
    } else {
      state.hymnVersion = nextVer;
    }
    renderDeck();
    broadcastCurrentLiveSlide();
    showToast(nextVer === 'old' ? '📖 통일찬송가(구버전) 가사로 전환했습니다.' : '📖 새찬송가 가사로 전환했습니다.');
  }

  function toggleCurrentItemSheetMode() {
    const item = state.queue[state.viewingItemIndex];
    if (!item || !item.sections || !itemHasBothTextAndSheet(item)) return;
    const prevLen = item.sections.length;
    const repaired = repairTruncatedHymnItem(item);
    if (repaired && state.viewingItemIndex === state.liveItemIndex && state.liveSlideIndex >= 0 && prevLen > 0) {
      state.liveSlideIndex = Math.min(
        item.sections.length - 1,
        Math.floor((state.liveSlideIndex * item.sections.length) / prevLen)
      );
    }
    const isSheetNow = item.sections.some((s) => s.displayType === 'image' && s.slideImage);
    const nextType = isSheetNow ? 'text' : 'image';
    item.sections.forEach((s) => {
      if (s.slideImage && s.lyricsNew) {
        s.displayType = nextType;
      }
    });
    persistQueueDebounced();
    if (repaired) renderQueue();
    renderDeck();
    if (state.viewingItemIndex === state.liveItemIndex) {
      broadcastCurrentLiveSlide();
    }
    showToast(nextType === 'image' ? '🎼 공식 악보+가사 모드로 전환했습니다.' : '📝 큰 글자 가사 자막 모드로 전환했습니다.');
  }

  /* ========================================================================
     10. 실시간 1:1 모니터 & 다음 절 미리보기 렌더링
     ======================================================================== */
  function renderLiveMonitor(payload) {
    const s = state.screenSettings;
    elPreviewStage.className = 'live-preview-stage theme-' + (s.theme || 'black');

    if (payload.totalSlides > 0 && payload.slideIndex >= 0) {
      elLiveCounter.textContent = `${payload.sectionName || ''} (${payload.slideIndex + 1}/${payload.totalSlides})`;
    } else {
      elLiveCounter.textContent = '대기 중';
    }

    const isImageSlide = payload.displayType === 'image' && Boolean(payload.slideImage);
    const effSheetStyle = isImageSlide ? resolveEffectiveSheetStyle(payload.imageTheme) : '';
    const usesLiveBg = !isImageSlide || effSheetStyle === 'dark' || effSheetStyle === 'warm';

    elPreviewInnerHead.classList.toggle('hidden', s.showHeader === false || (isImageSlide && !usesLiveBg));
    elPreviewHeadTitle.textContent = payload.songTitle || '';
    elPreviewHeadSec.textContent = payload.sectionName || '';

    const activeBg = (payload.useSlideBg && payload.bgImage) ? payload.bgImage : (s.customBgImage || '');
    if (activeBg && usesLiveBg) {
      elPreviewBgImg.style.backgroundImage = 'url("' + activeBg.replace(/"/g, '\\"') + '")';
      elPreviewBgImg.classList.add('visible');
      elPreviewBgDim.style.background = `rgba(0, 0, 0, ${s.bgDim ?? 0.52})`;
      elPreviewBgDim.classList.add('visible');
    } else {
      elPreviewBgImg.classList.remove('visible');
      elPreviewBgImg.style.backgroundImage = '';
      elPreviewBgDim.classList.remove('visible');
    }

    if (isImageSlide) {
      elPreviewSlideImg.src = payload.slideImage;
      elPreviewSlideImg.className = 'preview-slide-img visible' +
        (effSheetStyle === 'dark' ? ' sheet-mode-dark' : (effSheetStyle === 'warm' ? ' sheet-mode-warm' : '')) +
        (s.showHeader === false ? ' no-header-pad' : '');
      elPreviewInnerBody.textContent = '';
    } else {
      elPreviewSlideImg.className = 'preview-slide-img';
      const outlineCls = s.textOutline === 'bold' ? ' outline-bold' : (s.textOutline === 'none' ? ' outline-none' : '');
      elPreviewInnerBody.className = 'preview-inner-body' + (s.fontFamily === 'serif' ? ' font-serif' : '') + outlineCls;
      let txt = payload.lyrics || '';
      if (payload.displayType === 'scripture' && payload.reference) {
        txt = `[${payload.reference}]\n` + txt;
      } else if (payload.displayType === 'title') {
        txt = [payload.subtitle, txt, payload.footnote].filter(Boolean).join('\n');
      }
      // screen.html과 동일한 비율로 축소 미러에도 fontScale 즉시 반영
      const lines = txt ? txt.split('\n') : [''];
      const count = Math.max(1, lines.length);
      const maxChars = lines.reduce((m, l) => Math.max(m, l.trim().length), 0);
      let screenBase = payload.displayType === 'scripture' ? 58 : payload.displayType === 'responsive' ? 52 : 68;
      if (count >= 7) screenBase -= 20;
      else if (count >= 6) screenBase -= 15;
      else if (count >= 5) screenBase -= 10;
      else if (count <= 2 && payload.displayType === 'text') screenBase += 8;
      if (maxChars >= 36) screenBase -= 14;
      else if (maxChars >= 28) screenBase -= 9;
      else if (maxChars >= 22) screenBase -= 4;

      const stageW = elPreviewStage.clientWidth || 320;
      const scale = Math.max(0.6, Math.min(1.8, Number(s.fontScale) || 1.0));
      const previewPx = Math.max(7.5, Math.min(28, screenBase * (stageW / 1600) * scale));
      elPreviewInnerBody.style.fontSize = previewPx.toFixed(1) + 'px';
      elPreviewInnerBody.textContent = txt || '절 카드를 클릭하면 송출됩니다.';
    }

    if (state.isBlank) {
      elPreviewOverlay.className = 'preview-overlay-state visible';
      elPreviewOverlayIcon.textContent = '⚫';
      elPreviewOverlayLabel.textContent = '암전 중 (BLANK)';
    } else if (state.isTextHidden) {
      elPreviewOverlay.className = 'preview-overlay-state visible text-hidden';
      elPreviewOverlayIcon.textContent = '🙈';
      elPreviewOverlayLabel.textContent = '자막 숨김 (배경 유지)';
    } else {
      elPreviewOverlay.className = 'preview-overlay-state';
    }
  }

  function renderNextPreview() {
    const liveItem = state.queue[state.liveItemIndex];

    const showTextOnly = (label, text, hasNext = false) => {
      if (elNextBox) elNextBox.classList.toggle('has-next', hasNext);
      elNextSecName.textContent = label;
      if (elNextStage) elNextStage.hidden = true;
      if (elNextBg) {
        elNextBg.classList.remove('visible');
        elNextBg.style.backgroundImage = '';
      }
      if (elNextText) {
        elNextText.hidden = false;
        elNextText.textContent = text;
      }
    };

    const showSectionPreview = (label, sec, item) => {
      if (!sec) {
        showTextOnly(label, '(내용 없음)', true);
        return;
      }
      if (sec.displayType === 'image' && sec.slideImage && elNextStage && elNextImg) {
        const s = state.screenSettings;
        const effStyle = resolveEffectiveSheetStyle(sec);
        const usesLiveBg = effStyle === 'dark' || effStyle === 'warm';

        if (elNextBox) elNextBox.classList.add('has-next');
        elNextSecName.textContent = label;
        elNextStage.className = 'next-preview-stage' +
          (usesLiveBg ? ` theme-${s.theme || 'black'}` : '') +
          (effStyle === 'dark' ? ' sheet-mode-dark' : '') +
          (effStyle === 'warm' ? ' sheet-mode-warm' : '');
        elNextStage.hidden = false;

        if (elNextBg) {
          const activeBg = (sec.useSlideBg && sec.bgImage) ? sec.bgImage : (s.customBgImage || '');
          if (usesLiveBg && activeBg) {
            elNextBg.style.backgroundImage = 'url("' + activeBg.replace(/"/g, '\\"') + '")';
            elNextBg.classList.add('visible');
          } else {
            elNextBg.classList.remove('visible');
            elNextBg.style.backgroundImage = '';
          }
        }

        if (elNextImg.src !== sec.slideImage) {
          elNextImg.src = sec.slideImage;
        }
        if (elNextText) {
          elNextText.hidden = true;
          elNextText.textContent = '';
        }
        return;
      }

      let txt = getActiveSlideText(sec, item) || '(내용 없음)';
      if (sec.displayType === 'scripture' && sec.reference) {
        txt = `[${sec.reference}]\n` + txt;
      } else if (sec.displayType === 'title') {
        txt = [sec.subtitle, txt, sec.footnote].filter(Boolean).join('\n');
      }
      showTextOnly(label, txt, true);
    };

    if (!liveItem || !liveItem.sections || state.liveSlideIndex < 0) {
      showTextOnly('-', '송출을 시작하면 다음 절이 이곳에 미리 표시됩니다.', false);
      return;
    }

    if (state.liveSlideIndex + 1 < liveItem.sections.length) {
      const nextSec = liveItem.sections[state.liveSlideIndex + 1];
      showSectionPreview(nextSec.name || `${state.liveSlideIndex + 2}절`, nextSec, liveItem);
    } else if (state.liveItemIndex + 1 < state.queue.length) {
      const nextItem = state.queue[state.liveItemIndex + 1];
      const firstSec = nextItem.sections && nextItem.sections[0];
      showSectionPreview(`다음 순서 → ${nextItem.title}`, firstSec, nextItem);
    } else {
      showTextOnly('끝', '마지막 순서의 마지막 절입니다.', false);
    }
  }

  /* ========================================================================
     11. 보관함 모달 (찬송가 645장 + 구찬송가 558장 + 교독문 + 내 교회 보관함 + 예배 템플릿)
     ======================================================================== */
  function getNewHymnsDb() {
    if (Array.isArray(window.CHURCH_HYMNS_NEW_645) && window.CHURCH_HYMNS_NEW_645.length > 0) {
      return window.CHURCH_HYMNS_NEW_645;
    }
    return window.CHURCH_HYMNS_INDEX || [];
  }

  // 645장 새찬송가/구찬송가 슬라이드 배열을 절 번호·전반/후반·반복 후렴·공식 악보까지 1:1 연결된 절 카드로 변환
  function buildSectionsFromHymnSlides(slidesArr, versesOldArr, sheetsArr, verseStartsArr) {
    const slides = Array.isArray(slidesArr) ? slidesArr : [];
    const sheets = Array.isArray(sheetsArr) ? sheetsArr : [];
    const total = Math.max(slides.length, sheets.length);
    const alignedOld = Array.isArray(versesOldArr) && versesOldArr.length === slides.length ? versesOldArr : null;

    const extract4 = window.ChurchImporter && window.ChurchImporter.extractFirstFourChars
      ? window.ChurchImporter.extractFirstFourChars
      : (t) => (t || '').replace(/\s+/g, '').slice(0, 4);

    const normChorusKey = (t) => (t || '')
      .replace(/^\s*\d+\s*\.\s*/, '')
      .replace(/(\s*\(?아멘\)?)+\s*$/g, '')
      .replace(/\s+/g, '');

    // 1) 공식 악보 절 시작 인덱스(verseStarts) 우선 사용, 없으면 가사 앞 '1.', '2.' 패턴 사용
    const verseStartMap = new Map();
    if (Array.isArray(verseStartsArr) && verseStartsArr.length > 0) {
      verseStartsArr.forEach((sIdx, vOrder) => {
        if (Number.isInteger(sIdx) && sIdx >= 0 && sIdx < total) {
          verseStartMap.set(sIdx, vOrder + 1);
        }
      });
    } else {
      for (let idx = 0; idx < total; idx++) {
        const probe = (alignedOld ? alignedOld[idx] : '') || slides[idx] || '';
        const vm = probe.match(/^\s*(\d+)\s*\.\s*/);
        if (vm) {
          verseStartMap.set(idx, parseInt(vm[1], 10));
        }
      }
    }

    const totalVerses = verseStartMap.size;

    // 2) 절 시작 슬라이드가 아닌 슬라이드 중 2회 이상 반복되는 가사를 후렴으로 판별 (끝 '아멘' 무시)
    const nonStartNormCount = new Map();
    for (let idx = 0; idx < total; idx++) {
      if (verseStartMap.has(idx)) continue;
      const k = normChorusKey(slides[idx] || '');
      if (k) nonStartNormCount.set(k, (nonStartNormCount.get(k) || 0) + 1);
    }

    const meta = [];
    let currentVerse = 0;
    for (let idx = 0; idx < total; idx++) {
      const txt = slides[idx] || '';
      const oldTxt = alignedOld ? (alignedOld[idx] || '') : '';
      const isVerseStart = verseStartMap.has(idx);
      if (isVerseStart) {
        currentVerse = verseStartMap.get(idx);
      }
      const k = normChorusKey(txt);
      const isRepeatedChorus =
        !isVerseStart &&
        totalVerses >= 2 &&
        Boolean(k) &&
        (nonStartNormCount.get(k) || 0) >= 2;

      meta.push({
        txt,
        oldTxt,
        isRepeatedChorus,
        verseNum: isRepeatedChorus ? 0 : (currentVerse > 0 ? currentVerse : (totalVerses > 0 ? 1 : 0))
      });
    }

    // 3) 각 절별 본절 슬라이드 수 & 연속 후렴 블록 크기 계산 (2장이면 전반/후반, 3장 이상이면 1/N)
    const verseTotalCounts = new Map();
    meta.forEach((m) => {
      if (!m.isRepeatedChorus && m.verseNum > 0) {
        verseTotalCounts.set(m.verseNum, (verseTotalCounts.get(m.verseNum) || 0) + 1);
      }
    });

    const chorusRunInfo = new Array(total).fill(null);
    let r = 0;
    while (r < total) {
      if (!meta[r].isRepeatedChorus) { r++; continue; }
      let end = r;
      while (end < total && meta[end].isRepeatedChorus) end++;
      const runLen = end - r;
      for (let j = r; j < end; j++) {
        chorusRunInfo[j] = { pos: j - r + 1, len: runLen };
      }
      r = end;
    }

    const verseSeenCounts = new Map();

    return meta.map((m, idx) => {
      const first4 = extract4(m.txt || m.oldTxt);
      let secName = '';
      if (m.isRepeatedChorus) {
        const run = chorusRunInfo[idx];
        if (run && run.len === 2) {
          secName = `후렴 (${run.pos === 1 ? '전반' : '후반'})`;
        } else if (run && run.len >= 3) {
          secName = `후렴 (${run.pos}/${run.len})`;
        } else {
          secName = '후렴';
        }
      } else if (m.verseNum > 0) {
        const vTotal = verseTotalCounts.get(m.verseNum) || 1;
        const vPos = (verseSeenCounts.get(m.verseNum) || 0) + 1;
        verseSeenCounts.set(m.verseNum, vPos);
        if (vTotal === 1) secName = `${m.verseNum}절`;
        else if (vTotal === 2) secName = `${m.verseNum}절 (${vPos === 1 ? '전반' : '후반'})`;
        else secName = `${m.verseNum}절 (${vPos}/${vTotal})`;
      } else {
        secName = first4 || `${idx + 1}절`;
      }

      const sec = {
        name: secName,
        displayType: m.txt ? 'text' : (sheets[idx] ? 'image' : 'text'),
        lyricsNew: m.txt
      };
      if (sheets[idx]) {
        sec.slideImage = sheets[idx];
      }
      if (m.oldTxt) {
        sec.lyricsOld = m.oldTxt;
      }
      return sec;
    });
  }

  /**
   * 이전에 저장된 찬송가 항목 중 악보가 잘렸거나 절 묶음(1절·2절·후렴) 이름이 없던 항목을 자동 복구·업그레이드
   */
  function repairTruncatedHymnItem(item) {
    if (!item || !item.id || !Array.isArray(item.sections) || item.sections.length === 0) return false;
    let hymn = null;
    let isOldHymn = false;

    const newM = String(item.id).match(/^hymn_new_(\d+)$/);
    const oldM = String(item.id).match(/^hymn_old_(\d+)$/);
    const db = getNewHymnsDb();
    if (newM) {
      const num = parseInt(newM[1], 10);
      hymn = db.find((h) => h.newNum === num) || null;
    } else if (oldM) {
      isOldHymn = true;
      const oldNum = parseInt(oldM[1], 10);
      const oldEntry = (window.CHURCH_HYMNS_OLD_558 || []).find((o) => o.oldNum === oldNum);
      if (oldEntry && oldEntry.newNum) {
        hymn = db.find((h) => h.newNum === oldEntry.newNum) || null;
      }
    }
    if (!hymn || !Array.isArray(hymn.sheets) || !Array.isArray(hymn.slides)) return false;

    // 1) 악보 슬라이드가 앞부분만 잘려 들어간 경우 (예: 8장 중 1~4번만 저장됨)
    const isPrefixTruncated =
      item.sections.length < hymn.sheets.length &&
      item.sections.every((s, idx) => s.slideImage && s.slideImage === hymn.sheets[idx]);

    if (isPrefixTruncated) {
      const wasSheet = item.sections.some((s) => s.displayType === 'image');
      const darkTheme = item.sections.some((s) => s.imageTheme === 'dark-sheet') ? 'dark-sheet' : 'normal';
      const rebuilt = buildSectionsFromHymnSlides(hymn.slides, hymn.versesOld, hymn.sheets, hymn.verseStarts);
      if (wasSheet) {
        rebuilt.forEach((s) => {
          if (s.slideImage) {
            s.displayType = 'image';
            if (darkTheme === 'dark-sheet') s.imageTheme = 'dark-sheet';
          }
        });
      }
      item.sections = rebuilt;
      if (isOldHymn && Array.isArray(hymn.versesOld) && hymn.versesOld.length === hymn.slides.length) {
        item.hymnVersion = 'old';
      }
      return true;
    }

    let changed = false;

    // 2) 새찬송가에서 기존 versesOld(4절 통짜)가 8슬라이드 앞부분에만 어긋나게 붙어 있던 경우 자동 보정
    if (
      Array.isArray(hymn.versesOld) &&
      hymn.versesOld.length === hymn.slides.length &&
      item.sections.length === hymn.slides.length &&
      item.sections[0].lyricsOld &&
      !item.sections[item.sections.length - 1].lyricsOld
    ) {
      item.sections.forEach((s, idx) => {
        s.lyricsOld = hymn.versesOld[idx];
      });
      changed = true;
    }

    // 3) 기존 첫 4글자 자동 이름으로만 저장되어 절 묶음(1절/2절/후렴)이 안 되던 찬송가 자동 업그레이드
    if (
      Array.isArray(hymn.verseStarts) &&
      hymn.verseStarts.length > 0 &&
      item.sections.length === hymn.slides.length &&
      !item.sections.some((s) => /^\d+\s*절/.test((s.name || '').trim())) &&
      item.sections.every((s, idx) => !hymn.sheets[idx] || s.slideImage === hymn.sheets[idx])
    ) {
      const extract4 = window.ChurchImporter && window.ChurchImporter.extractFirstFourChars
        ? window.ChurchImporter.extractFirstFourChars
        : (t) => (t || '').replace(/\s+/g, '').slice(0, 4);
      const isLegacyAutoNamed = item.sections.every((s, idx) => {
        const nm = (s.name || '').trim();
        const f4 = extract4(s.lyricsNew || hymn.slides[idx] || '');
        return !nm || nm === f4 || nm === `후렴 (${f4})` || nm === '후렴' || nm === `${idx + 1}절` || /^슬라이드\s*\d+$/.test(nm);
      });
      if (isLegacyAutoNamed) {
        const upgraded = buildSectionsFromHymnSlides(hymn.slides, hymn.versesOld, hymn.sheets, hymn.verseStarts);
        item.sections.forEach((s, idx) => {
          if (upgraded[idx]) s.name = upgraded[idx].name;
        });
        changed = true;
      }
    }

    return changed;
  }

  function renderLibraryRangeBar(isOldTab) {
    const bar = document.getElementById('libraryRangeBar');
    if (!bar) return;

    if (activeLibTab !== 'hymns-new' && activeLibTab !== 'hymns-old') {
      bar.style.display = 'none';
      return;
    }
    bar.style.alignItems = '';
    bar.style.justifyContent = '';
    const maxNum = isOldTab ? 558 : 645;
    const ranges = [
      ['all', `전체 (1~${maxNum})`],
      ['1-100', '1~100장'],
      ['101-200', '101~200장'],
      ['201-300', '201~300장'],
      ['301-400', '301~400장'],
      ['401-500', '401~500장'],
      [`501-${maxNum}`, `501~${maxNum}장`]
    ];
    bar.style.display = 'flex';
    bar.innerHTML = '';
    ranges.forEach(([key, lbl]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'range-pill' + (activeLibRange === key ? ' active' : '');
      b.textContent = lbl;
      b.addEventListener('click', () => {
        activeLibRange = key;
        renderLibraryList();
      });
      bar.appendChild(b);
    });
  }

  function inSelectedRange(num) {
    if (!activeLibRange || activeLibRange === 'all') return true;
    const parts = activeLibRange.split('-').map((x) => parseInt(x, 10));
    if (parts.length !== 2) return true;
    return num >= parts[0] && num <= parts[1];
  }

  function updateLibraryCounts() {
    const hymns = getNewHymnsDb();
    const old558 = window.CHURCH_HYMNS_OLD_558 || [];
    document.getElementById('cntLibHymnsNew').textContent = String(hymns.length);
    document.getElementById('cntLibHymnsOld').textContent = String(old558.length || 558);
    document.getElementById('cntLibResponsive').textContent = String((window.CHURCH_RESPONSIVE_READINGS || []).length);
    document.getElementById('cntLibCustom').textContent = String(state.customSongs.length);
    document.getElementById('cntLibTemplates').textContent = String((window.WORSHIP_TEMPLATES || []).length);
  }

  function countItemInQueue(matchId, matchTitle) {
    return state.queue.filter((qItem) => {
      if (matchId && qItem.id) return qItem.id === matchId;
      return qItem.title === matchTitle;
    }).length;
  }

  function setLibraryStatus(msg, tone = '') {
    if (!elLibStatusMsg) return;
    elLibStatusMsg.textContent = msg;
    elLibStatusMsg.classList.remove('is-confirm', 'is-removed');
    if (tone === 'confirm') elLibStatusMsg.classList.add('is-confirm');
    else if (tone === 'removed') elLibStatusMsg.classList.add('is-removed');
    if (typeof document.ariaNotify === 'function') {
      try { document.ariaNotify(msg); } catch (_) {}
    }
  }

  function flashLibraryAddButton(btn, doneLabel) {
    if (!btn) return;
    if (!btn.dataset.baseLabel) {
      btn.dataset.baseLabel = btn.textContent;
    }
    btn.textContent = doneLabel;
    btn.classList.add('btn-just-added');
    clearTimeout(btn._flashTimer);
    btn._flashTimer = setTimeout(() => {
      btn.classList.remove('btn-just-added');
      if (btn.dataset.baseLabel) {
        btn.textContent = btn.dataset.baseLabel;
      }
    }, 1150);
  }

  function syncLibraryQueueUI(recentQueueId = '', statusText = '', statusTone = '') {
    const count = state.queue.length;
    if (elLibTrayCount) elLibTrayCount.textContent = String(count);
    if (elBtnCloseLibraryDone) {
      elBtnCloseLibraryDone.textContent = count > 0 ? `✅ 완료 · 닫기 (${count}곡)` : '닫기';
    }
    if (statusText) {
      setLibraryStatus(statusText, statusTone);
    }

    // 1) 모달 하단 실시간 목록 칩 렌더링
    if (elLibQueueChips) {
      elLibQueueChips.innerHTML = '';
      if (count === 0) {
        const emptyNote = document.createElement('span');
        emptyNote.className = 'lib-queue-empty-note';
        emptyNote.textContent = '아직 담긴 항목이 없습니다. 위 목록에서 추가 버튼을 눌러 보세요.';
        elLibQueueChips.appendChild(emptyNote);
      } else {
        let recentChipEl = null;
        state.queue.forEach((qItem, idx) => {
          const chip = document.createElement('span');
          const isRecent = Boolean(recentQueueId) && qItem.queueId === recentQueueId;
          chip.className = 'lib-queue-chip' + (isRecent ? ' is-recent' : '');
          chip.title = `${idx + 1}. ${qItem.title}`;

          const lbl = document.createElement('span');
          lbl.className = 'lib-queue-chip-label';
          lbl.textContent = `${idx + 1}. ${qItem.title}`;
          chip.appendChild(lbl);

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'lib-chip-del';
          delBtn.title = `'${qItem.title}' 목록에서 제거`;
          delBtn.setAttribute('aria-label', `${qItem.title} 목록에서 제거`);
          delBtn.textContent = '✕';
          delBtn.addEventListener('click', () => {
            const removedTitle = qItem.title;
            removeQueueItem(idx);
            syncLibraryQueueUI('', `🗑️ '${removedTitle}' 목록에서 제거했습니다 (현재 ${state.queue.length}곡)`, 'removed');
          });
          chip.appendChild(delBtn);

          elLibQueueChips.appendChild(chip);
          if (isRecent) recentChipEl = chip;
        });

        if (recentChipEl) {
          const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          recentChipEl.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', inline: 'end', block: 'nearest' });
        }
      }
    }

    // 2) 현재 표시 중인 보관함 행의 '✓ 담김' 배지를 제자리에서 즉시 갱신 (스크롤·포커스 유지)
    libraryListContainer.querySelectorAll('.lib-row').forEach((row) => {
      const cnt = countItemInQueue(row.dataset.matchId || '', row.dataset.matchTitle || '');
      row.classList.toggle('is-in-queue', cnt > 0);
      const badge = row.querySelector('.lib-added-badge');
      if (badge) {
        if (cnt > 0) {
          badge.textContent = cnt > 1 ? `✓ ${cnt}회 담김` : '✓ 담김';
          badge.hidden = false;
        } else {
          badge.textContent = '';
          badge.hidden = true;
        }
      }
    });
  }

  function addFromLibraryModal(item, triggerBtn, isSheet = false) {
    const added = addItemToQueue(item, true);
    const total = state.queue.length;
    flashLibraryAddButton(triggerBtn, isSheet ? '✓ 악보 추가됨!' : '✓ 추가됨!');
    const msg = isSheet
      ? `🎼 '${added.title}' 악보 모드로 추가됨 (총 ${total}곡)`
      : `✅ '${added.title}' 목록에 추가됨 (총 ${total}곡)`;
    syncLibraryQueueUI(added.queueId, msg, 'confirm');
  }

  function openLibraryModal(initialTab) {
    const validTabs = ['hymns-new', 'hymns-old', 'responsive', 'custom', 'templates'];
    const requested = initialTab || activeLibTab || 'hymns-new';
    activeLibTab = validTabs.includes(requested) ? requested : 'hymns-new';
    updateLibraryCounts();
    document.querySelectorAll('#libraryTabBar .tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.libTab === activeLibTab);
    });
    librarySearchInput.value = '';
    renderLibraryList();
    syncLibraryQueueUI(
      '',
      state.queue.length > 0
        ? `현재 ${state.queue.length}곡이 담겨 있습니다. 항목을 누르면 아래에 즉시 추가됩니다.`
        : '원하는 항목을 누르면 창을 닫지 않고도 아래 목록에서 바로 확인할 수 있습니다.',
      ''
    );
    libraryDialog.showModal();
  }

  function renderLibraryList() {
    const q = (librarySearchInput.value || '').trim().toLowerCase();
    libraryListContainer.innerHTML = '';
    renderLibraryRangeBar(activeLibTab === 'hymns-old');

    let rows = [];

    if (activeLibTab === 'hymns-new') {
      const hymns = getNewHymnsDb().slice().sort((a, b) => a.newNum - b.newNum);
      const filtered = hymns.filter((h) => {
        if (!q) return inSelectedRange(h.newNum);
        const firstLine = Array.isArray(h.slides) && h.slides[0] ? h.slides[0] : (h.firstLine || '');
        return String(h.newNum) === q ||
          String(h.newNum).includes(q) ||
          (h.oldNum && String(h.oldNum) === q) ||
          (h.title || '').toLowerCase().includes(q) ||
          firstLine.toLowerCase().includes(q) ||
          (Array.isArray(h.slides) && h.slides.some((sl) => sl.toLowerCase().includes(q)));
      });

      if (q && /^\d+$/.test(q)) {
        filtered.sort((a, b) => (String(a.newNum) === q ? 0 : 1) - (String(b.newNum) === q ? 0 : 1));
      }

      rows = filtered.map((h) => {
        const slidesArr = Array.isArray(h.slides) && h.slides.length > 0 ? h.slides : (h.versesNew || []);
        const sheetsArr = Array.isArray(h.sheets) ? h.sheets : [];
        const hasSheets = sheetsArr.length > 0;
        const oldTag = h.oldNum ? ` (통일 ${h.oldNum}장)` : '';
        const fullTitle = `새찬송가 ${h.newNum}장${oldTag} - ${h.title}`;
        const preview = slidesArr[0] ? slidesArr[0].replace(/\n/g, ' / ').slice(0, 48) : '';

        const verseCount = Array.isArray(h.verseStarts) ? h.verseStarts.length : 0;
        const countTag = verseCount >= 2 ? `${verseCount}절 · ${slidesArr.length}슬라이드` : `${slidesArr.length}슬라이드`;

        return {
          matchId: 'hymn_new_' + h.newNum,
          title: fullTitle,
          sub: `${hasSheets ? '🎼 가사+악보 포함' : '✅ 가사 수록'} (${countTag}) · ${preview}`,
          actionLabel: '+ 가사 추가',
          sheetLabel: hasSheets ? '🎼 악보로 추가' : '',
          onSheetAdd: hasSheets ? (btn) => {
            const sections = buildSectionsFromHymnSlides(slidesArr, h.versesOld, sheetsArr, h.verseStarts);
            sections.forEach((s) => { if (s.slideImage) s.displayType = 'image'; });
            addFromLibraryModal({
              id: 'hymn_new_' + h.newNum,
              title: fullTitle,
              category: '새찬송가',
              layoutType: 'text',
              hymnVersion: 'new',
              sections
            }, btn, true);
          } : null,
          onAdd: (btn) => {
            const sections = buildSectionsFromHymnSlides(slidesArr, h.versesOld, sheetsArr, h.verseStarts);
            addFromLibraryModal({
              id: 'hymn_new_' + h.newNum,
              title: fullTitle,
              category: '새찬송가',
              layoutType: 'text',
              hymnVersion: 'new',
              sections
            }, btn, false);
          }
        };
      });
    } else if (activeLibTab === 'hymns-old') {
      // 구찬송가(통일 1~558장) 전체 탭: 482곡 새찬송가 가사+악보 즉시 연동 + 76곡 구찬송가 전용 색인
      const old558 = window.CHURCH_HYMNS_OLD_558 || [];
      const newMap = new Map();
      getNewHymnsDb().forEach((h) => newMap.set(h.newNum, h));
      const customById = new Map();
      state.customSongs.forEach((cs) => customById.set(cs.id, cs));

      const linkedCount = old558.filter((x) => x.newNum && newMap.has(x.newNum)).length;
      const infoRow = document.createElement('div');
      infoRow.className = 'ppt-info-box';
      infoRow.style.marginBottom = '6px';
      infoRow.textContent = `📜 구찬송가(통일 1~558장) 전체 목록입니다. 새찬송가와 이어진 ${linkedCount}곡은 가사와 공식 악보가 즉시 연동되며, [M] 키로 가사↔악보를 언제든 전환할 수 있습니다.`;
      libraryListContainer.appendChild(infoRow);

      // 1) 별도 파일/제목으로 저장한 내 교회 구찬송가(hymn_old_N 외)가 있으면 상단에 함께 표시
      const extraCustomOld = state.customSongs.filter((s) =>
        s.category === '구찬송가' && !/^hymn_old_\d+$/.test(s.id || '') &&
        (!q || (s.title || '').toLowerCase().includes(q))
      );
      extraCustomOld.forEach((s) => {
        rows.push({
          matchId: s.id || '',
          title: s.title,
          sub: `⭐ 우리 교회 저장 구찬송가 (${(s.sections || []).length}슬라이드)`,
          actionLabel: '+ 순서에 추가',
          onAdd: (btn) => {
            addFromLibraryModal(s, btn, false);
          }
        });
      });

      // 2) 통일찬송가 1~558장 전체 표시 (검색어 없으면 선택한 구간 전체 표시, 120개 제한 제거!)
      const filteredOld = old558.filter((o) => {
        if (!q) return inSelectedRange(o.oldNum);
        const linked = o.newNum ? newMap.get(o.newNum) : null;
        const saved = customById.get('hymn_old_' + o.oldNum);
        return String(o.oldNum) === q ||
          String(o.oldNum).includes(q) ||
          (o.newNum && String(o.newNum) === q) ||
          (o.title || '').toLowerCase().includes(q) ||
          (o.oldTitle || '').toLowerCase().includes(q) ||
          (o.category || '').toLowerCase().includes(q) ||
          (linked && Array.isArray(linked.slides) && linked.slides.some((sl) => sl.toLowerCase().includes(q))) ||
          (saved && Array.isArray(saved.sections) && saved.sections.some((s) => (s.lyricsNew || '').toLowerCase().includes(q)));
      });

      if (q && /^\d+$/.test(q)) {
        filteredOld.sort((a, b) => (String(a.oldNum) === q ? 0 : 1) - (String(b.oldNum) === q ? 0 : 1));
      }

      filteredOld.forEach((o) => {
        const customKey = 'hymn_old_' + o.oldNum;
        const savedCustom = customById.get(customKey);
        const linkedNew = o.newNum ? newMap.get(o.newNum) : null;
        const hasOldVerses = linkedNew && Array.isArray(linkedNew.versesOld) && linkedNew.versesOld.length > 0;
        const linkedSlides = linkedNew && Array.isArray(linkedNew.slides) ? linkedNew.slides : [];
        const linkedSheets = linkedNew && Array.isArray(linkedNew.sheets) ? linkedNew.sheets : [];
        const hasLyrics = Boolean(savedCustom) || hasOldVerses || linkedSlides.length > 0;

        const dispTitle = o.oldTitle || o.title;
        const newTag = o.newNum ? ` (새 ${o.newNum}장)` : ' (구찬송가 전용)';
        const fullTitle = `구찬송가(통일) ${o.oldNum}장${newTag} - ${dispTitle}`;

        const linkedVerseStarts = linkedNew && Array.isArray(linkedNew.verseStarts) ? linkedNew.verseStarts : null;
        const oldCountTag = (linkedVerseStarts && linkedVerseStarts.length >= 2)
          ? `${linkedVerseStarts.length}절 · ${linkedSlides.length}슬라이드`
          : `${linkedSlides.length}슬라이드`;

        let subText = '';
        if (savedCustom) {
          subText = `⭐ 우리 교회 수정본 저장됨 (${(savedCustom.sections || []).length}슬라이드)`;
        } else if (hasOldVerses && linkedSlides.length > 0) {
          subText = `${linkedSheets.length > 0 ? '🎼 구가사+악보' : '✅ 구가사 수록'} (${oldCountTag}) · ${linkedNew.versesOld[0].replace(/\n/g, ' / ').slice(0, 40)}`;
        } else if (linkedSlides.length > 0) {
          subText = `${linkedSheets.length > 0 ? '🎼 가사+악보 연동' : '✅ 가사 연동'} (${oldCountTag} · 새 ${o.newNum}장) · ${linkedSlides[0].replace(/\n/g, ' / ').slice(0, 40)}`;
        } else {
          subText = `구찬송가 전용 (${o.category || '찬송가'}) · 새찬송가 미수록 — 클릭해 가사 입력·저장`;
        }

        const buildOldHymnItem = (startAsSheet = false) => {
          if (savedCustom) {
            const copy = clone(savedCustom);
            repairTruncatedHymnItem(copy);
            if (startAsSheet) {
              (copy.sections || []).forEach((s) => { if (s.slideImage) s.displayType = 'image'; });
            }
            return copy;
          }
          const sections = buildSectionsFromHymnSlides(
            linkedSlides,
            hasOldVerses ? linkedNew.versesOld : null,
            linkedSheets,
            linkedVerseStarts
          );
          if (startAsSheet) {
            sections.forEach((s) => { if (s.slideImage) s.displayType = 'image'; });
          }
          return {
            id: customKey,
            title: fullTitle,
            category: '구찬송가',
            layoutType: 'text',
            hymnVersion: hasOldVerses ? 'old' : 'new',
            sections
          };
        };

        const openOldEditor = () => {
          libraryDialog.close();
          const baseSections = savedCustom
            ? savedCustom.sections
            : linkedSlides.length > 0
              ? buildSectionsFromHymnSlides(linkedSlides, hasOldVerses ? linkedNew.versesOld : null, linkedSheets, linkedVerseStarts)
              : [{ name: '1절', displayType: 'text', lyricsNew: '' }];
          window.ChurchEditor.openForItem(
            {
              id: customKey,
              title: fullTitle,
              category: '구찬송가',
              layoutType: 'text',
              hymnVersion: hasOldVerses ? 'old' : 'new',
              isNewFromHymn: true,
              sections: baseSections
            },
            async (saved, saveToLib) => {
              addItemToQueue(saved, true);
              if (saveToLib) await saveToCustomLibrary(saved);
              showToast(`✅ '${saved.title}' 구찬송가로 저장 완료`);
            },
            0,
            `📜 구찬송가(통일) ${o.oldNum}장 가사 편집`
          );
        };

        const hasOldSheets = savedCustom
          ? (savedCustom.sections || []).some((s) => Boolean(s.slideImage))
          : linkedSheets.length > 0;

        rows.push({
          matchId: customKey,
          title: fullTitle,
          sub: subText,
          actionLabel: hasLyrics ? '+ 가사 추가' : '✎ 가사 입력 후 추가',
          sheetLabel: hasLyrics && hasOldSheets ? '🎼 악보로 추가' : '',
          onSheetAdd: hasLyrics && hasOldSheets ? (btn) => {
            const item = buildOldHymnItem(true);
            addFromLibraryModal(item, btn, true);
          } : null,
          secondaryLabel: hasLyrics ? '✎ 수정' : '',
          onSecondary: hasLyrics ? openOldEditor : null,
          onAdd: (btn) => {
            if (savedCustom || linkedSlides.length > 0) {
              const item = buildOldHymnItem(false);
              addFromLibraryModal(item, btn, false);
            } else {
              openOldEditor();
            }
          }
        });
      });
    } else if (activeLibTab === 'responsive') {
      const respList = window.CHURCH_RESPONSIVE_READINGS || [];
      const filtered = respList.filter((r) => {
        if (!q) return true;
        return String(r.num) === q ||
          String(r.num).includes(q) ||
          (r.title || '').toLowerCase().includes(q) ||
          (r.sections || []).some((s) => (s.lyricsNew || '').toLowerCase().includes(q));
      });
      if (q && /^\d+$/.test(q)) {
        filtered.sort((a, b) => (String(a.num) === q ? 0 : 1) - (String(b.num) === q ? 0 : 1));
      }
      rows = filtered.slice(0, 140).map((r) => ({
        matchId: r.id || '',
        title: r.title,
        sub: `✅ 공식 교독문 (${r.sections.length}단락 · 인도자/회중 자동 구분) · ${(r.sections[0]?.lyricsNew || '').replace(/\n/g, ' ').slice(0, 48)}`,
        actionLabel: '+ 순서에 추가',
        onAdd: (btn) => {
          addFromLibraryModal(r, btn, false);
        }
      }));
    } else if (activeLibTab === 'custom') {
      rows = state.customSongs
        .filter((s) => !q || (s.title || '').toLowerCase().includes(q))
        .map((s) => ({
          matchId: s.id || '',
          title: s.title,
          sub: `${s.category || '찬양'} · ${(s.sections || []).length}절 (내 교회 보관함)`,
          actionLabel: '+ 순서에 추가',
          onAdd: (btn) => {
            addFromLibraryModal(s, btn, false);
          },
          onDelete: async () => {
            const ok = await askConfirm({
              title: '🗑️ 내 교회 보관함에서 영구 삭제할까요?',
              targetName: s.title,
              message: '내 교회 보관함에서 이 곡을 영구 삭제합니다.\n삭제 후에는 복원할 수 없습니다.',
              confirmLabel: '🗑️ 영구 삭제'
            });
            if (!ok) return;
            const prevScroll = libraryListContainer.scrollTop;
            await window.ChurchStorage.deleteCustomSong(s.id);
            state.customSongs = state.customSongs.filter((x) => x.id !== s.id);
            updateLibraryCounts();
            renderLibraryList();
            libraryListContainer.scrollTop = prevScroll;
            setLibraryStatus(`🗑️ '${s.title}' 보관함에서 삭제했습니다.`, 'removed');
          }
        }));
    } else if (activeLibTab === 'templates') {
      const tpls = window.WORSHIP_TEMPLATES || [];
      rows = tpls
        .filter((t) => !q || (t.title || '').toLowerCase().includes(q) || (t.category || '').toLowerCase().includes(q))
        .map((t) => ({
          matchId: t.id || '',
          title: t.title,
          sub: `${t.category} · ${t.sections.length}개 슬라이드`,
          actionLabel: '+ 순서에 추가',
          onAdd: (btn) => {
            addFromLibraryModal(t, btn, false);
          }
        }));
    }

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding: 28px; text-align: center; color: #94a3b8; font-size: 13px;';
      empty.textContent = activeLibTab === 'custom'
        ? '내 교회 보관함이 비어 있습니다. 자막 작성이나 PPT 불러오기 시 [내 교회 보관함에도 함께 저장]을 체크하면 여기에 누적됩니다.'
        : '검색 결과가 없습니다.';
      libraryListContainer.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    rows.forEach((r) => {
      const inQueueCount = countItemInQueue(r.matchId || '', r.title || '');
      const row = document.createElement('div');
      row.className = 'lib-row' + (inQueueCount > 0 ? ' is-in-queue' : '');
      row.dataset.matchId = r.matchId || '';
      row.dataset.matchTitle = r.title || '';

      const info = document.createElement('div');
      info.className = 'lib-row-info';

      const titleLine = document.createElement('div');
      titleLine.className = 'lib-row-title-line';
      const t = document.createElement('div');
      t.className = 'lib-row-title';
      t.textContent = r.title;
      titleLine.appendChild(t);

      const addedBadge = document.createElement('span');
      addedBadge.className = 'lib-added-badge';
      if (inQueueCount > 0) {
        addedBadge.textContent = inQueueCount > 1 ? `✓ ${inQueueCount}회 담김` : '✓ 담김';
      } else {
        addedBadge.hidden = true;
      }
      titleLine.appendChild(addedBadge);

      const s = document.createElement('div');
      s.className = 'lib-row-sub';
      s.textContent = r.sub;
      info.appendChild(titleLine);
      info.appendChild(s);
      row.appendChild(info);

      const btnWrap = document.createElement('div');
      btnWrap.style.cssText = 'display: flex; gap: 6px; flex-shrink: 0; align-items: center;';

      if (r.secondaryLabel && typeof r.onSecondary === 'function') {
        const secBtn = document.createElement('button');
        secBtn.type = 'button';
        secBtn.className = 'btn btn-xs';
        secBtn.textContent = r.secondaryLabel;
        secBtn.addEventListener('click', () => r.onSecondary(secBtn));
        btnWrap.appendChild(secBtn);
      }

      if (r.sheetLabel && typeof r.onSheetAdd === 'function') {
        const sheetBtn = document.createElement('button');
        sheetBtn.type = 'button';
        sheetBtn.className = 'btn btn-xs';
        sheetBtn.textContent = r.sheetLabel;
        sheetBtn.addEventListener('click', () => r.onSheetAdd(sheetBtn));
        btnWrap.appendChild(sheetBtn);
      }

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'btn btn-xs btn-emerald';
      addBtn.textContent = r.actionLabel;
      addBtn.addEventListener('click', () => r.onAdd(addBtn));
      btnWrap.appendChild(addBtn);

      if (r.onDelete) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-xs btn-danger';
        delBtn.textContent = '삭제';
        delBtn.addEventListener('click', r.onDelete);
        btnWrap.appendChild(delBtn);
      }

      row.appendChild(btnWrap);
      frag.appendChild(row);
    });
    libraryListContainer.appendChild(frag);
  }

  async function saveToCustomLibrary(item) {
    const libCopy = clone(item);
    delete libCopy.queueId;
    if (!libCopy.id) libCopy.id = 'custom_' + Date.now().toString(36);
    await window.ChurchStorage.saveCustomSong(libCopy);
    const existIdx = state.customSongs.findIndex((x) => x.id === libCopy.id);
    if (existIdx >= 0) state.customSongs[existIdx] = libCopy;
    else state.customSongs.unshift(libCopy);
    updateLibraryCounts();
  }

  /* ========================================================================
     12. 편집기 연동
     ======================================================================== */
  function openEditQueueItem(queueIdx, focusSlideIdx = -1) {
    const item = state.queue[queueIdx];
    if (!item) return;
    window.ChurchEditor.openForItem(
      item,
      async (updated, saveToLib) => {
        updated.queueId = item.queueId;
        state.queue[queueIdx] = updated;
        persistQueueDebounced();
        // 편집기에서 저장 시 라벨 기억에도 자동 반영
      saveLabelMemoryForItem(updated, true);
      if (saveToLib) await saveToCustomLibrary(updated);
        renderQueue();
        renderDeck();
        if (queueIdx === state.liveItemIndex) {
          state.liveSlideIndex = Math.min(state.liveSlideIndex, updated.sections.length - 1);
          broadcastCurrentLiveSlide();
        }
        showToast(`💾 '${updated.title}' 저장 완료`);
      },
      focusSlideIdx
    );
  }

  function openNewItemEditor(presetType) {
    window.ChurchEditor.openForNew(presetType, async (created, saveToLib) => {
      addItemToQueue(created, true);
      if (saveToLib) await saveToCustomLibrary(created);
      showToast(`✨ '${created.title}' 예배 순서에 추가됨`);
    });
  }

  /* ========================================================================
     13. PPT / 구형 PPT / PPS / 이미지 / TXT / JSON 불러오기 흐름
     ======================================================================== */
  async function analyzeAndShowPptImport(files, isReanalyze = false) {
    const hasPptFiles = files.some((f) => /\.(pptx|ppt|ppsx|pps|pptm)$/i.test((f.name || '').toLowerCase()));
    const firstFileName = files[0] ? files[0].name : '';
    const initialFileLabel = files.length > 1
      ? `📄 ${firstFileName} 외 ${files.length - 1}개 파일`
      : (firstFileName ? `📄 ${firstFileName}` : '');

    showPptLoadingModal({
      title: isReanalyze
        ? '🔄 선택한 옵션으로 슬라이드를 다시 분석하는 중...'
        : (hasPptFiles
            ? '📂 PowerPoint 원본 화질로 슬라이드를 분석하고 있습니다...'
            : '📂 파일을 분석하고 있습니다...'),
      fileLabel: initialFileLabel,
      desc: isReanalyze
        ? '잠시만 기다려 주세요. 변경한 옵션을 반영해 미리보기를 갱신합니다.'
        : '잠시만 기다려 주세요. 분석이 끝나면 미리보기 창이 자동으로 열립니다.'
    });

    // 브라우저가 중앙 모달을 먼저 화면에 그린 뒤 무거운 파일 파싱을 시작하도록 한 프레임 양보
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));

    let parsedItems = null;
    try {
      // 브리지 상태가 갱신되었을 수 있으므로 PPT 불러오기 직전에 최신 상태 한 번 확인
      if (hasPptFiles && broadcaster.bridgeAvailable) {
        await broadcaster.refreshMonitors();
      }
      const usePptBridge = Boolean(
        hasPptFiles &&
        broadcaster.bridgeAvailable &&
        latestBridgeStatus &&
        latestBridgeStatus.hasPowerPoint
      );

      if (!isReanalyze) {
        updatePptLoadingModal({
          title: usePptBridge
            ? '📂 PowerPoint 원본 화질로 슬라이드를 분석하고 있습니다...'
            : '📂 파일을 분석하고 있습니다...'
        });
      }

      parsedItems = await window.ChurchImporter.importFiles(files, {
        usePowerPointBridge: usePptBridge,
        hideF5Buttons: pptImportOptions.hideF5Buttons,
        skipHidden: pptImportOptions.skipHidden,
        onProgress: ({ fileName, current, total }) => {
          const progressLabel = total > 1
            ? `📄 (${current}/${total}) ${fileName}`
            : `📄 ${fileName}`;
          updatePptLoadingModal({ fileLabel: progressLabel });
        }
      });
    } finally {
      hidePptLoadingModal();
    }

    if (!parsedItems || parsedItems.length === 0) {
      showToast('⚠️ 지원하지 않는 파일 형식입니다. (.pptx, .ppt, .ppsx, .pps, .pptm, 이미지, .txt, .json 지원)');
      return;
    }

    // 각 슬라이드에 선택 체크박스 초기화 + 사용자가 수동 지정해 둔 첫구절 표시만 안전 복원
    let restoredLabelCount = 0;
    parsedItems.forEach((item) => {
      item.sourceTitle = item.title;
      item._userEditedLabels = false;
      item._restoredFromMemory = false;
      const memKey = makeLabelMemoryKey(item.title, item.slides.length);
      const savedEntry = pptLabelMemory[memKey];
      let savedNames = null;
      if (savedEntry && savedEntry.manual && Array.isArray(savedEntry.names)) {
        savedNames = savedEntry.names;
      } else if (Array.isArray(savedEntry) && !item.hasStructuredSections) {
        // 구버전 기억 배열은 새 자동 절 인식이 비구조화 상태(예: 무표기 이미지 PPT)일 때만 유지
        savedNames = savedEntry;
      }
      if (Array.isArray(savedNames) && savedNames.length === item.slides.length) {
        item.slides.forEach((sl, idx) => {
          if (savedNames[idx]) sl.name = savedNames[idx];
        });
        item._restoredFromMemory = true;
        restoredLabelCount++;
      }
      item.slides.forEach((sl) => {
        sl._checked = Boolean(sl.lyricsNew || sl.slideImage);
      });
    });

    const isBridgeExactRender = parsedItems.some((it) => Boolean(it.isBridgeExactRender));
    const hasAnyText = parsedItems.some((it) =>
      it.slides.some((sl) => (sl.lyricsNew || '').replace(/\s+/g, '').length >= 4)
    );
    const hasAnyBg = parsedItems.some((it) =>
      it.slides.some((sl) => Boolean(sl.bgImage))
    );
    const hasAnyCompositeBg = parsedItems.some((it) =>
      it.slides.some((sl) => Boolean(sl.slideImageWithBg))
    );

    pendingPptImport = {
      items: parsedItems,
      hasPptFiles,
      isBridgeExactRender,
      hasAnyText,
      hasAnyBg,
      hasAnyCompositeBg,
      restoredLabelCount
    };

    if (isBridgeExactRender) {
      pptImportMode = 'exact-original';
    } else if (hasAnyText) {
      pptImportMode = hasAnyBg ? 'keep-bg' : 'smart';
    } else if (hasAnyCompositeBg) {
      pptImportMode = 'img-with-bg';
    } else {
      pptImportMode = 'img-bright';
    }

    const f5Bar = document.getElementById('pptF5OptionsBar');
    if (f5Bar) {
      f5Bar.style.display = hasPptFiles ? 'flex' : 'none';
    }
    const chkHideF5 = document.getElementById('chkPptHideF5Buttons');
    const chkSkipHid = document.getElementById('chkPptSkipHidden');
    if (chkHideF5) chkHideF5.checked = pptImportOptions.hideF5Buttons;
    if (chkSkipHid) chkSkipHid.checked = pptImportOptions.skipHidden;

    renderPptModeChips();
    renderPptImportPreview();
    if (!pptImportDialog.open) {
      pptImportDialog.showModal();
    }
  }

  async function handleDroppedOrPickedFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    // 1) 예배 순서 JSON 파일인 경우 바로 복원
    const jsonFile = files.find((f) => (f.name || '').toLowerCase().endsWith('.json'));
    if (jsonFile && files.length === 1) {
      await handleImportCueSheetJson(jsonFile);
      return;
    }

    pendingRawImportFiles = files;
    try {
      await analyzeAndShowPptImport(files, false);
    } catch (err) {
      console.error(err);
      showToast('⚠️ 파일 읽기 오류: ' + (err && err.message ? err.message : '알 수 없는 오류'));
    }
  }

  function renderPptModeChips() {
    if (!pendingPptImport) return;
    const modeBox = document.getElementById('pptImportModeBox');
    const modeLabel = document.getElementById('pptImportModeLabel');
    const chipsWrap = document.getElementById('pptModeChips');
    chipsWrap.innerHTML = '';

    const hasPptOrImg = pendingPptImport.items.some((it) => it.sourceType !== 'txt');
    if (!hasPptOrImg) {
      modeBox.style.display = 'none';
      return;
    }
    modeBox.style.display = 'flex';

    let options = [];
    if (pendingPptImport.isBridgeExactRender) {
      modeLabel.textContent = '가져오기 방식:';
      options = [
        { id: 'exact-original', label: '🖼️ PPT 원본 그대로 (배경·악보·글꼴 100% 유지 · 추천)' }
      ];
      if (pendingPptImport.hasAnyText) {
        options.push({ id: 'text-only', label: '📝 깔끔한 고선명 가사 자막만' });
      }
    } else if (pendingPptImport.hasAnyText) {
      modeLabel.textContent = '가져오기 방식:';
      options = [
        { id: 'keep-bg', label: '🖼️ PPT 바탕그림 함께 유지' },
        { id: 'smart', label: '✨ 스마트 (글자는 자막, 악보는 그림)' },
        { id: 'text-only', label: '📝 글자만 깔끔하게 추출' }
      ];
    } else {
      modeLabel.textContent = '악보/그림 스타일:';
      options = [];
      if (pendingPptImport.hasAnyCompositeBg) {
        options.push({ id: 'img-with-bg', label: '🌄 PPT 원본 바탕 합성 (추천)' });
      }
      options.push({ id: 'img-bright', label: '🖼️ 원본 그대로' });
    }

    if (options.length <= 1) {
      modeBox.style.display = 'none';
      return;
    }

    options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip-btn' + (pptImportMode === opt.id ? ' active' : '');
      btn.dataset.pptMode = opt.id;
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        pptImportMode = opt.id;
        renderPptModeChips();
        renderPptImportPreview();
      });
      chipsWrap.appendChild(btn);
    });
  }

  function resolveImportedSlide(sl, mode) {
    const hasText = Boolean(sl.lyricsNew && sl.lyricsNew.trim());
    const hasImg = Boolean(sl.slideImage);
    const hasBg = Boolean(sl.bgImage);

    // PowerPoint 원본 100% 그대로 렌더링 모드 (색상 반전 없이 원본 배경·글꼴·악보 그대로 송출, M키로 가사 전환도 가능)
    if (mode === 'exact-original') {
      const imgSrc = sl.renderedImage || sl.slideImage || '';
      return {
        name: sl.name,
        displayType: imgSrc ? 'image' : 'text',
        lyricsNew: sl.lyricsNew || '',
        slideImage: imgSrc,
        imageKey: sl.imageKey || '',
        imageTheme: 'original',
        bgImage: '',
        useSlideBg: false
      };
    }

    // 이미지(악보) 전용 모드들
    if (mode === 'img-bright' || mode === 'img-dark' || mode === 'img-with-bg') {
      const chosenImg = (mode === 'img-with-bg' && sl.slideImageWithBg) ? sl.slideImageWithBg : (sl.slideImage || '');
      return {
        name: sl.name,
        displayType: chosenImg ? 'image' : 'text',
        lyricsNew: sl.lyricsNew || '',
        slideImage: chosenImg,
        imageKey: sl.imageKey || '',
        imageTheme: mode === 'img-dark' ? 'dark-sheet' : 'original',
        bgImage: '',
        useSlideBg: false
      };
    }

    if (mode === 'text-only') {
      if (hasText) {
        return {
          name: sl.name,
          displayType: 'text',
          lyricsNew: sl.lyricsNew,
          slideImage: hasImg ? sl.slideImage : '',
          imageKey: sl.imageKey || '',
          imageTheme: sl.isBridgeExactRender ? 'original' : 'normal',
          bgImage: '',
          useSlideBg: false
        };
      }
      return {
        name: sl.name,
        displayType: hasImg ? 'image' : 'text',
        lyricsNew: '',
        slideImage: sl.slideImage || '',
        imageKey: sl.imageKey || '',
        imageTheme: sl.isBridgeExactRender ? 'original' : 'normal',
        bgImage: '',
        useSlideBg: false
      };
    }

    if (mode === 'keep-bg') {
      return {
        name: sl.name,
        displayType: (!hasText && hasImg) ? 'image' : 'text',
        lyricsNew: sl.lyricsNew || '',
        slideImage: (sl.slideImageWithBg || sl.slideImage || ''),
        imageKey: sl.imageKey || '',
        imageTheme: 'original',
        bgImage: sl.bgImage || sl.slideImage || '',
        useSlideBg: Boolean(hasText && (hasBg || hasImg))
      };
    }

    // smart (추천): 글자 위주 슬라이드는 깔끔한 자막, 악보/그림 전용 슬라이드는 전체 이미지
    const isImageOnly = hasImg && (sl.lyricsNew || '').replace(/\s+/g, '').length < 6;
    return {
      name: sl.name,
      displayType: isImageOnly ? 'image' : 'text',
      lyricsNew: sl.lyricsNew || '',
      slideImage: sl.slideImage || '',
      imageKey: sl.imageKey || '',
      imageTheme: 'original',
      bgImage: sl.bgImage || '',
      useSlideBg: false
    };
  }

  function renderPptImportPreview() {
    if (!pendingPptImport) return;
    const items = pendingPptImport.items;
    const summaryEl = document.getElementById('pptImportSummary');
    const infoEl = document.getElementById('pptImportInfo');
    const warnEl = document.getElementById('pptImportWarnings');
    const container = document.getElementById('pptImportItemsPreview');

    const totalSlides = items.reduce((acc, it) => acc + it.slides.length, 0);
    summaryEl.textContent = `총 ${items.length}개 파일 · ${totalSlides}개 슬라이드를 찾았습니다. 필요 없는 슬라이드는 체크를 해제하세요.`;

    const infoMessages = [];
    items.forEach((it) => {
      if (Array.isArray(it.infoNotes) && it.infoNotes.length > 0) {
        infoMessages.push(...it.infoNotes);
      }
    });
    if (pendingPptImport.restoredLabelCount > 0) {
      infoMessages.push('✨ 이전에 지정해 두신 첫 구절 표시를 자동으로 불러왔습니다.');
    }
    if (!pendingPptImport.hasAnyText && items.some((it) => it.sourceType === 'ppt' || it.sourceType === 'pptx' || it.sourceType === 'ppt-bridge')) {
      infoMessages.push('🖼️ 악보·그림 위주 PPT입니다. 위 이름칸에 첫 구절(예: 1절, 내모든)을 적고 Enter를 누르면 다음 슬라이드로 이동하며, 반복되는 후렴 그림은 한 번만 적으면 자동 일괄 적용됩니다.');
    }
    if (infoMessages.length > 0) {
      infoEl.style.display = 'block';
      infoEl.textContent = Array.from(new Set(infoMessages)).join('\n');
    } else {
      infoEl.style.display = 'none';
    }

    const allWarnings = [];
    items.forEach((it) => {
      if (it.warnings && it.warnings.length > 0) allWarnings.push(...it.warnings);
    });
    if (allWarnings.length > 0) {
      warnEl.style.display = 'block';
      warnEl.textContent = '⚠️ ' + allWarnings.join('\n⚠️ ');
    } else {
      warnEl.style.display = 'none';
    }

    container.innerHTML = '';
    items.forEach((item) => {
      const group = document.createElement('div');
      group.style.cssText = 'display: flex; flex-direction: column; gap: 8px;';

      const heading = document.createElement('div');
      heading.className = 'ppt-item-heading';
      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.className = 'input-field';
      titleInput.value = item.title;
      titleInput.style.cssText = 'font-weight: 700; flex: 1; min-width: 180px;';
      titleInput.addEventListener('input', () => { item.title = titleInput.value; });
      heading.appendChild(titleInput);

      if (item.slides.length >= 2) {
        const tools = document.createElement('div');
        tools.className = 'ppt-item-heading-tools';

        const propagateBtn = document.createElement('button');
        propagateBtn.type = 'button';
        propagateBtn.className = 'btn btn-xs';
        propagateBtn.textContent = '🪄 절 이어 묶기';
        propagateBtn.title = '시작 슬라이드에만 1절, 2절, 후렴 등을 적고 누르면 뒤따르는 슬라이드를 자동으로 같은 절(전반/후반, 1/N)로 묶어줍니다';
        propagateBtn.addEventListener('click', () => {
          if (!window.ChurchImporter || !window.ChurchImporter.propagateManualVerseLabels) return;
          const cnt = window.ChurchImporter.propagateManualVerseLabels(item.slides);
          if (cnt > 0) {
            item._userEditedLabels = true;
            renderPptImportPreview();
            showToast(`🪄 ${cnt}장 슬라이드를 입력한 절 기준으로 자동 묶었습니다.`);
          } else {
            showToast('시작 슬라이드에 1절, 2절, 후렴 등을 적은 뒤 눌러주세요.');
          }
        });
        tools.appendChild(propagateBtn);

        if (item._restoredFromMemory || item._userEditedLabels) {
          const resetAutoBtn = document.createElement('button');
          resetAutoBtn.type = 'button';
          resetAutoBtn.className = 'btn btn-xs btn-ghost';
          resetAutoBtn.textContent = '🔄 자동 인식 복원';
          resetAutoBtn.title = '이 PPT의 자동 절 인식 결과로 되돌립니다';
          resetAutoBtn.addEventListener('click', () => {
            item.slides.forEach((sl) => {
              if (sl.autoName) sl.name = sl.autoName;
            });
            item._userEditedLabels = false;
            item._restoredFromMemory = false;
            renderPptImportPreview();
            showToast('🔄 자동 절 인식 결과로 복원했습니다.');
          });
          tools.appendChild(resetAutoBtn);
        }

        heading.appendChild(tools);
      }
      group.appendChild(heading);

      const grid = document.createElement('div');
      grid.className = 'ppt-preview-grid';

      const applyCardToneClass = (cardEl, slideObj) => {
        const idn = parseSectionIdentity(slideObj.name, slideObj, null);
        cardEl.className = `ppt-slide-check-card ${idn.tone}` + (slideObj._checked ? '' : ' unchecked');
      };

      item.slides.forEach((sl, slIdx) => {
        const resolved = resolveImportedSlide(sl, pptImportMode);
        const card = document.createElement('div');
        applyCardToneClass(card, sl);

        const top = document.createElement('div');
        top.style.cssText = 'display: flex; align-items: center; gap: 5px; font-weight: 700;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = sl._checked;
        cb.style.cursor = 'pointer';
        cb.addEventListener('change', () => {
          sl._checked = cb.checked;
          card.classList.toggle('unchecked', !sl._checked);
        });
        top.appendChild(cb);

        // 각 슬라이드 썸네일 위에서 바로 절/첫구절 표시 입력 가능 (Enter -> 다음 칸, 같은 후렴 그림 자동 동기화)
        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.className = 'ppt-inline-name-input';
        nameInp.dataset.pptSlideIdx = String(slIdx);
        nameInp.value = sl.name || '';
        nameInp.placeholder = '절 / 첫 구절 입력';
        nameInp.title = '절 이름 또는 첫 구절 입력 (Enter로 다음 슬라이드 이동, 같은 후렴 그림 자동 동기화)';
        nameInp.addEventListener('input', () => {
          const val = nameInp.value.trim();
          sl.name = val || ('슬라이드 ' + sl.slideNum);
          item._userEditedLabels = true;
          applyCardToneClass(card, sl);
          if (val && sl.imageKey) {
            item.slides.forEach((other, oIdx) => {
              if (oIdx !== slIdx && other.imageKey === sl.imageKey) {
                other.name = val;
                const otherInp = grid.querySelector(`input[data-ppt-slide-idx="${oIdx}"]`);
                if (otherInp) {
                  otherInp.value = val;
                  const otherCard = otherInp.closest('.ppt-slide-check-card');
                  if (otherCard) applyCardToneClass(otherCard, other);
                }
              }
            });
          }
        });
        nameInp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const nextInp = grid.querySelector(`input[data-ppt-slide-idx="${slIdx + 1}"]`);
            if (nextInp) { nextInp.focus(); nextInp.select(); }
          }
        });
        top.appendChild(nameInp);
        card.appendChild(top);

        if (resolved.displayType === 'image' && resolved.slideImage) {
          const img = document.createElement('img');
          img.src = resolved.slideImage;
          if (resolved.imageTheme === 'dark-sheet') img.className = 'dark-sheet-img';
          img.alt = sl.name;
          card.appendChild(img);
        } else {
          const textBox = document.createElement('div');
          textBox.className = 'ppt-slide-text-box' + (resolved.useSlideBg && resolved.bgImage ? ' has-bg' : '');
          if (resolved.useSlideBg && resolved.bgImage) {
            textBox.style.backgroundImage = 'url("' + resolved.bgImage.replace(/"/g, '\\"') + '")';
          }
          const snip = document.createElement('div');
          snip.className = 'ppt-slide-text-snip';
          snip.textContent = resolved.lyricsNew || '(빈 슬라이드)';
          textBox.appendChild(snip);
          card.appendChild(textBox);
        }

        grid.appendChild(card);
      });

      group.appendChild(grid);
      container.appendChild(group);
    });
  }

  async function confirmPptImport() {
    if (!pendingPptImport) return;
    const saveToLib = document.getElementById('chkPptSaveToLib').checked;
    let addedCount = 0;

    for (const item of pendingPptImport.items) {
      const checkedSlides = item.slides
        .filter((sl) => sl._checked)
        .map((sl) => resolveImportedSlide(sl, pptImportMode))
        .filter((s) => s.displayType === 'image' ? Boolean(s.slideImage) : Boolean(s.lyricsNew));

      if (checkedSlides.length === 0) continue;

      const hasImages = checkedSlides.some((s) => s.displayType === 'image');
      // 동일 제목의 기존 내 교회 보관함 곡이 있으면 같은 ID로 깔끔하게 갱신
      const existingLib = state.customSongs.find((x) => (x.title || '').trim() === (item.title || '').trim());
      const queueObj = {
        id: existingLib ? existingLib.id : ('ppt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 5)),
        title: (item.title || '불러온 PPT').trim(),
        sourceTitle: item.sourceTitle || item.title,
        category: hasImages ? 'PPT/이미지' : '찬양',
        layoutType: 'text',
        sections: checkedSlides
      };

      if (item._userEditedLabels || item._restoredFromMemory) {
        saveLabelMemoryForItem(queueObj, true);
      }
      addItemToQueue(queueObj, true);
      if (saveToLib) {
        await saveToCustomLibrary(queueObj);
      }
      addedCount++;
    }

    pendingPptImport = null;
    pptImportDialog.close();
    if (addedCount > 0) {
      showToast(`✅ ${addedCount}개 항목을 예배 순서에 추가했습니다.`);
    } else {
      showToast('선택된 슬라이드가 없어 추가되지 않았습니다.');
    }
  }

  /* ========================================================================
     14. 예배 순서 JSON 내보내기 / 가져오기 (집 ↔ 교회 PC 이동용)
     ======================================================================== */
  function exportCueSheetJson() {
    if (state.queue.length === 0) {
      showToast('저장할 예배 순서가 비어 있습니다.');
      return;
    }
    const payload = {
      app: 'ChurchLyricsLive',
      version: 1,
      exportedAt: new Date().toISOString(),
      appMode: state.appMode,
      queue: state.queue
    };
    const filename = `예배순서_${window.ChurchStorage.formatDateStamp()}.json`;
    window.ChurchStorage.downloadJsonFile(payload, filename);
    showToast(`💾 '${filename}' 파일로 저장했습니다.`);
  }

  async function handleImportCueSheetJson(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.queue) ? parsed.queue : null);
      if (!list || list.length === 0) {
        showToast('⚠️ 올바른 예배 순서(.json) 파일이 아닙니다.');
        return;
      }
      state.queue = list.map((it) => Object.assign({}, it, { queueId: it.queueId || queueItemId() }));
      state.queue.forEach((it) => {
        repairTruncatedHymnItem(it);
        saveLabelMemoryForItem(it);
      });
      state.viewingItemIndex = 0;
      state.liveItemIndex = -1;
      state.liveSlideIndex = -1;
      if (parsed.appMode === 'full' || parsed.appMode === 'simple') {
        setAppMode(parsed.appMode, false);
      }
      persistQueueDebounced();
      renderQueue();
      renderDeck();
      broadcastCurrentLiveSlide();
      showToast(`📥 예배 순서 ${state.queue.length}개 항목을 불러왔습니다.`);
    } catch (err) {
      showToast('⚠️ JSON 파일을 읽지 못했습니다.');
    }
  }

  /* ========================================================================
     15. 화면 설정 UI 반영
     ======================================================================== */
  function syncSettingsUI() {
    const s = state.screenSettings;
    document.querySelectorAll('#themeChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.theme === s.theme);
    });
    document.querySelectorAll('#fontChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.font === s.fontFamily);
    });
    const activeOutline = ['normal', 'bold', 'none'].includes(s.textOutline) ? s.textOutline : 'normal';
    document.querySelectorAll('#outlineChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.outline === activeOutline);
    });

    const slider = document.getElementById('fontScaleSlider');
    slider.value = String(s.fontScale);
    document.getElementById('fontScaleLabel').textContent = Math.round(s.fontScale * 100) + '%';

    document.getElementById('chkShowHeader').checked = s.showHeader !== false;
    document.getElementById('chkFadeEnabled').checked = s.fadeEnabled !== false;

    const hasCustomBg = Boolean(s.customBgImage);
    document.getElementById('btnClearCustomBg').style.display = hasCustomBg ? '' : 'none';
    document.getElementById('bgDimRow').style.display = hasCustomBg ? 'flex' : 'none';
    document.getElementById('bgDimSlider').value = String(s.bgDim ?? 0.52);
    document.documentElement.style.setProperty('--preview-bg-dim', String(s.bgDim ?? 0.52));

    const sheetStyle = s.sheetStyle || 'dark';
    document.querySelectorAll('#sheetStyleChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.sheetStyle === sheetStyle);
    });
    const sheetBr = Math.max(0.55, Math.min(1.2, Number(s.sheetBrightness) || 1.0));
    const brSlider = document.getElementById('sheetBrightnessSlider');
    const brLabel = document.getElementById('sheetBrightnessLabel');
    const brRow = document.getElementById('sheetBrightnessRow');
    if (brSlider) brSlider.value = String(sheetBr);
    if (brLabel) brLabel.textContent = Math.round(sheetBr * 100) + '%';
    if (brRow) brRow.style.display = sheetStyle === 'bright' ? 'none' : 'flex';
    document.documentElement.style.setProperty('--sheet-brightness', String(sheetBr));
    renderMonitorPopover();
  }

  function applySettingsChange(patch, refreshDeck = false) {
    state.screenSettings = Object.assign({}, state.screenSettings, patch);
    syncSettingsUI();
    persistSettings();
    if (refreshDeck) renderDeck();
    broadcastCurrentLiveSlide();
  }

  /* ========================================================================
     16. 네이티브 <dialog> 닫기 & Light-Dismiss 폴백 (Modern Web Guidance)
     ======================================================================== */
  function setupDialogs() {
    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = document.getElementById(btn.dataset.closeDialog);
        if (d && d.open) d.close();
      });
    });

    // closedby="any" 미지원 브라우저용 안전한 포인터 기반 바깥 클릭 닫기 폴백
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e, d) => {
        const r = d.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      document.querySelectorAll('dialog[closedby="any"]').forEach((d) => {
        let pressedOutside = false;
        d.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e, d); });
        d.addEventListener('pointerup', (e) => {
          if (pressedOutside && isOutside(e, d)) d.close();
          pressedOutside = false;
        });
      });
    }
  }

  /* ========================================================================
     17. 전체 이벤트 바인딩 & 단축키
     ======================================================================== */
  function bindEvents() {
    // 모드 전환
    document.getElementById('btnModeSimple').addEventListener('click', () => setAppMode('simple'));
    document.getElementById('btnModeFull').addEventListener('click', () => setAppMode('full'));

    // 상단 액션
    const pptInput = document.getElementById('pptFileInput');
    document.getElementById('btnOpenPptInput').addEventListener('click', () => {
      pptInput.value = '';
      pptInput.click();
    });
    pptInput.addEventListener('change', () => {
      if (pptInput.files && pptInput.files.length > 0) handleDroppedOrPickedFiles(pptInput.files);
    });

    document.getElementById('btnOpenLibrary').addEventListener('click', () => openLibraryModal('hymns-new'));
    document.getElementById('btnAddFromLibSimple').addEventListener('click', () => openLibraryModal('hymns-new'));
    document.getElementById('btnOpenHelp').addEventListener('click', () => helpDialog.showModal());

    if (elBtnOpenScreen) {
      elBtnOpenScreen.addEventListener('click', () => {
        openWorshipScreen();
      });
    }
    if (elBtnCloseScreen) {
      elBtnCloseScreen.addEventListener('click', () => {
        closeWorshipScreen();
      });
    }
    elPreviewStage.addEventListener('click', () => {
      openWorshipScreen();
    });
    if (elNextBox) {
      elNextBox.addEventListener('click', () => {
        if (elNextBox.classList.contains('has-next')) goNextSlide();
      });
    }

    const btnRefreshMonitors = document.getElementById('btnRefreshMonitors');
    if (btnRefreshMonitors) {
      btnRefreshMonitors.addEventListener('click', async () => {
        if (!broadcaster.bridgeAvailable) {
          showToast('💡 [교회자막_실행.bat] 또는 바탕화면 아이콘으로 실행하면 모니터를 자동 감지할 수 있습니다.');
          return;
        }
        const st = await broadcaster.refreshMonitors();
        const cnt = (st && Array.isArray(st.monitors)) ? st.monitors.length : 0;
        showToast(cnt > 1
          ? `🖥️ 모니터 ${cnt}대를 감지했습니다 (확장 모드 준비 완료).`
          : `🖥️ 현재 모니터 ${cnt}대가 연결되어 있습니다.`);
      });
    }

    document.querySelectorAll('#screenDisplayModeRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.screenSettings.screenFullscreenMode = btn.dataset.screenFs || 'auto';
        persistSettings();
        renderMonitorPopover();
        if (latestBridgeStatus && latestBridgeStatus.screenOpen) {
          hideMonitorPopover();
          await openWorshipScreen();
        }
      });
    });

    if (elMonitorPopover) {
      elMonitorPopover.addEventListener('toggle', (ev) => {
        if (ev.newState === 'open' && broadcaster.bridgeAvailable) {
          broadcaster.refreshMonitors();
        }
      });
      // Popover API 미지원 구형 브라우저용 경량 폴백
      if (!Object.hasOwn(HTMLElement.prototype, 'popover') && elBtnMonitorMenu) {
        elBtnMonitorMenu.addEventListener('click', (e) => {
          e.stopPropagation();
          const willOpen = !elMonitorPopover.classList.contains('is-open-fallback');
          elMonitorPopover.classList.toggle('is-open-fallback', willOpen);
          if (willOpen && broadcaster.bridgeAvailable) broadcaster.refreshMonitors();
        });
        document.addEventListener('click', (e) => {
          if (!elMonitorPopover.contains(e.target) && e.target !== elBtnMonitorMenu) {
            elMonitorPopover.classList.remove('is-open-fallback');
          }
        });
      }
    }

    // 저장 / 불러오기
    document.getElementById('btnExportCue').addEventListener('click', exportCueSheetJson);
    const jsonInput = document.getElementById('jsonImportInput');
    document.getElementById('btnImportCue').addEventListener('click', () => {
      jsonInput.value = '';
      jsonInput.click();
    });
    jsonInput.addEventListener('change', () => {
      if (jsonInput.files && jsonInput.files[0]) handleImportCueSheetJson(jsonInput.files[0]);
    });

    // 좌측 빠른 추가 버튼들
    document.getElementById('btnNewSongSimple').addEventListener('click', () => openNewItemEditor('praise'));
    document.getElementById('btnNewItemFooter').addEventListener('click', () => openNewItemEditor('praise'));
    document.getElementById('btnClearQueue').addEventListener('click', () => {
      if (state.queue.length === 0) return;
      state.queue = [];
      state.viewingItemIndex = -1;
      state.liveItemIndex = -1;
      state.liveSlideIndex = -1;
      persistQueueDebounced();
      renderQueue();
      renderDeck();
      broadcastCurrentLiveSlide();
      showToast('목록을 모두 비웠습니다.');
    });

    document.querySelectorAll('[data-quick-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.quickAdd;
        if (type === 'templates') openLibraryModal('templates');
        else if (type === 'praise') openLibraryModal('hymns-new');
        else if (type === 'responsive') openLibraryModal('responsive');
        else openNewItemEditor(type);
      });
    });

    // 중앙 데크 도구
    elBtnBroadcastFirst.addEventListener('click', () => {
      if (state.viewingItemIndex >= 0) goLive(state.viewingItemIndex, 0);
    });
    document.getElementById('btnStandbyGoLive').addEventListener('click', () => {
      if (state.viewingItemIndex >= 0) goLive(state.viewingItemIndex, 0);
    });
    elBtnToggleHymnVersion.addEventListener('click', toggleHymnVersion);
    elBtnToggleSlideBg.addEventListener('click', () => {
      const item = state.queue[state.viewingItemIndex];
      if (!item || !item.sections) return;
      const anyOn = item.sections.some((s) => s.bgImage && s.useSlideBg);
      item.sections.forEach((s) => {
        if (s.bgImage) s.useSlideBg = !anyOn;
      });
      persistQueueDebounced();
      renderDeck();
      if (state.viewingItemIndex === state.liveItemIndex) broadcastCurrentLiveSlide();
      showToast(!anyOn ? '🖼️ PPT 원본 바탕그림을 켰습니다.' : '📝 바탕그림을 끄고 깔끔한 자막만 표시합니다.');
    });
    elBtnToggleSheetMode.addEventListener('click', () => {
      toggleCurrentItemSheetMode();
    });
    elBtnToggleDarkSheet.addEventListener('click', () => {
      const item = state.queue[state.viewingItemIndex];
      if (!item || !item.sections) return;
      const firstImg = item.sections.find((s) => s.displayType === 'image' && s.slideImage);
      const cur = resolveEffectiveSheetStyle(firstImg);
      const nextMap = {
        dark: { theme: 'warm-sheet', toast: '📜 이 곡을 따뜻한 미색 종이톤 악보로 전환했습니다.' },
        warm: { theme: 'original', toast: '☀️ 이 곡을 밝은 원본 악보로 전환했습니다.' },
        bright: { theme: 'dark-sheet', toast: '🌙 이 곡을 배경 합성(어두운 악보) 모드로 전환했습니다.' }
      };
      const next = nextMap[cur] || nextMap.bright;
      item.sections.forEach((s) => {
        if (s.displayType === 'image') s.imageTheme = next.theme;
      });
      persistQueueDebounced();
      renderDeck();
      if (state.viewingItemIndex === state.liveItemIndex) broadcastCurrentLiveSlide();
      showToast(next.toast);
    });
    elBtnQuickRenameMode.addEventListener('click', async () => {
      if (state.viewingItemIndex < 0) return;
      const curItem = state.queue[state.viewingItemIndex];
      state.isQuickRenameMode = !state.isQuickRenameMode;
      renderDeck();
      if (state.isQuickRenameMode) {
        const firstInp = elVerseGrid.querySelector('input[data-quick-rename-idx="0"]');
        if (firstInp) { firstInp.focus(); firstInp.select(); }
        showToast('🏷️ 각 슬라이드 첫 구절을 적고 Enter를 누르세요 (같은 후렴 그림은 자동 동기화됩니다).');
      } else {
        if (curItem) {
          saveLabelMemoryForItem(curItem, true);
          await saveToCustomLibrary(curItem);
        }
        showToast('✅ 첫 구절 표시를 저장하고 [내 교회 보관함]에도 자동 반영했습니다!');
      }
    });
    document.getElementById('btnEditCurrentItem').addEventListener('click', () => {
      if (state.viewingItemIndex >= 0) openEditQueueItem(state.viewingItemIndex);
    });

    // 하단 송출 네비게이션
    document.getElementById('btnPrevSlide').addEventListener('click', goPrevSlide);
    document.getElementById('btnNextSlide').addEventListener('click', goNextSlide);
    elBtnToggleBlank.addEventListener('click', toggleBlank);
    elBtnToggleHideText.addEventListener('click', toggleHideText);

    // 우측 화면 설정
    document.querySelectorAll('#themeChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => applySettingsChange({ theme: btn.dataset.theme }, true));
    });
    document.querySelectorAll('#sheetStyleChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextStyle = btn.dataset.sheetStyle || 'dark';
        // 현재 보고 있는 곡에 개별 오버라이드가 걸려 있었다면 전역 설정을 즉시 따르도록 해제
        const curItem = state.queue[state.viewingItemIndex];
        if (curItem && Array.isArray(curItem.sections)) {
          curItem.sections.forEach((s) => {
            if (s.displayType === 'image' && s.imageTheme && s.imageTheme !== 'normal') {
              s.imageTheme = 'normal';
            }
          });
          persistQueueDebounced();
        }
        applySettingsChange({ sheetStyle: nextStyle }, true);
        const label = nextStyle === 'dark' ? '🌙 배경 합성 악보 (눈부심 방지)'
          : nextStyle === 'warm' ? '📜 따뜻한 미색 종이 악보'
            : '☀️ 밝은 원본 악보';
        showToast(`악보 화면을 [${label}]로 변경했습니다.`);
      });
    });
    const sheetBrSlider = document.getElementById('sheetBrightnessSlider');
    if (sheetBrSlider) {
      sheetBrSlider.addEventListener('input', (e) => {
        applySettingsChange({ sheetBrightness: parseFloat(e.target.value) }, false);
      });
    }
    document.querySelectorAll('#fontChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => applySettingsChange({ fontFamily: btn.dataset.font }));
    });
    document.querySelectorAll('#outlineChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => applySettingsChange({ textOutline: btn.dataset.outline }));
    });
    document.getElementById('fontScaleSlider').addEventListener('input', (e) => {
      applySettingsChange({ fontScale: parseFloat(e.target.value) });
    });
    document.getElementById('btnFontSmaller').addEventListener('click', () => {
      const next = Math.max(0.7, Math.round((state.screenSettings.fontScale - 0.05) * 100) / 100);
      applySettingsChange({ fontScale: next });
    });
    document.getElementById('btnFontLarger').addEventListener('click', () => {
      const next = Math.min(1.5, Math.round((state.screenSettings.fontScale + 0.05) * 100) / 100);
      applySettingsChange({ fontScale: next });
    });
    document.getElementById('chkShowHeader').addEventListener('change', (e) => {
      applySettingsChange({ showHeader: e.target.checked });
    });
    document.getElementById('chkFadeEnabled').addEventListener('change', (e) => {
      applySettingsChange({ fadeEnabled: e.target.checked });
    });

    const bgInput = document.getElementById('customBgInput');
    document.getElementById('btnPickCustomBg').addEventListener('click', () => {
      bgInput.value = '';
      bgInput.click();
    });
    bgInput.addEventListener('change', async () => {
      const file = bgInput.files && bgInput.files[0];
      if (!file) return;
      const dataUrl = await window.ChurchImporter.optimizeImageDataUrl(file, 1920, 1080);
      applySettingsChange({ customBgImage: dataUrl }, true);
      showToast('🖼️ 교회 배경 이미지를 적용했습니다.');
    });
    document.getElementById('btnClearCustomBg').addEventListener('click', () => {
      applySettingsChange({ customBgImage: '' }, true);
      showToast('배경 이미지를 해제했습니다.');
    });
    document.getElementById('bgDimSlider').addEventListener('input', (e) => {
      applySettingsChange({ bgDim: parseFloat(e.target.value) });
    });

    window.addEventListener('resize', () => {
      renderLiveMonitor(buildCurrentSlidePayload());
    });

    // 보관함 탭 & 검색
    document.querySelectorAll('#libraryTabBar .tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeLibTab = btn.dataset.libTab;
        activeLibRange = 'all';
        document.querySelectorAll('#libraryTabBar .tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderLibraryList();
      });
    });
    librarySearchInput.addEventListener('input', renderLibraryList);

    // PPT 임포트 모달 확인 버튼 및 F5 옵션 재분석 체크박스
    document.getElementById('btnConfirmPptImport').addEventListener('click', confirmPptImport);
    const reanalyzeWithF5Options = async () => {
      const chkHide = document.getElementById('chkPptHideF5Buttons');
      const chkSkip = document.getElementById('chkPptSkipHidden');
      pptImportOptions.hideF5Buttons = chkHide ? chkHide.checked : true;
      pptImportOptions.skipHidden = chkSkip ? chkSkip.checked : true;
      if (pendingRawImportFiles.length > 0) {
        try {
          await analyzeAndShowPptImport(pendingRawImportFiles, true);
        } catch (err) {
          console.error(err);
        }
      }
    };
    const chkHideF5El = document.getElementById('chkPptHideF5Buttons');
    const chkSkipHiddenEl = document.getElementById('chkPptSkipHidden');
    if (chkHideF5El) chkHideF5El.addEventListener('change', reanalyzeWithF5Options);
    if (chkSkipHiddenEl) chkSkipHiddenEl.addEventListener('change', reanalyzeWithF5Options);

    // 전역 파일 드래그 & 드롭
    let dragDepth = 0;
    window.addEventListener('dragenter', (e) => {
      if (dragQueueFromIdx >= 0) return;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        dragDepth++;
        elDropOverlay.classList.add('active');
      }
    });
    window.addEventListener('dragover', (e) => {
      if (dragQueueFromIdx >= 0) return;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        e.preventDefault();
      }
    });
    window.addEventListener('dragleave', () => {
      if (dragQueueFromIdx >= 0) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) elDropOverlay.classList.remove('active');
    });
    window.addEventListener('drop', (e) => {
      dragDepth = 0;
      elDropOverlay.classList.remove('active');
      if (dragQueueFromIdx >= 0) return;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        e.preventDefault();
        handleDroppedOrPickedFiles(e.dataTransfer.files);
      }
    });

    // 전역 단축키 (입력 필드나 모달이 열려 있을 때는 자동 비활성화)
    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (document.querySelector('dialog[open]')) return;

      if (e.code === 'ArrowRight' || e.code === 'PageDown' || e.code === 'Space') {
        e.preventDefault();
        goNextSlide();
      } else if (e.code === 'ArrowLeft' || e.code === 'PageUp') {
        e.preventDefault();
        goPrevSlide();
      } else if (e.code === 'KeyB') {
        e.preventDefault();
        toggleBlank();
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        toggleHideText();
      } else if (e.code === 'KeyM') {
        const item = state.queue[state.viewingItemIndex];
        if (itemHasBothTextAndSheet(item)) {
          e.preventDefault();
          toggleCurrentItemSheetMode();
        }
      } else if (e.code === 'KeyV') {
        const item = state.queue[state.viewingItemIndex];
        if (itemHasOldLyrics(item)) {
          e.preventDefault();
          toggleHymnVersion();
        }
      } else if (e.code === 'KeyC') {
        const targetIdx = state.viewingItemIndex >= 0 ? state.viewingItemIndex : state.liveItemIndex;
        const item = state.queue[targetIdx];
        if (item && item.sections) {
          const chorusIdx = item.sections.findIndex((s) => parseSectionIdentity(s.name).isChorus);
          if (chorusIdx >= 0) {
            e.preventDefault();
            goLive(targetIdx, chorusIdx);
            showToast('🟣 후렴으로 이동했습니다.');
          }
        }
      } else if (/^(Digit|Numpad)[1-9]$/.test(e.code)) {
        const digit = parseInt(e.code.replace('Digit', '').replace('Numpad', ''), 10);
        const targetIdx = state.viewingItemIndex >= 0 ? state.viewingItemIndex : state.liveItemIndex;
        const item = state.queue[targetIdx];
        if (item && item.sections) {
          // '1절', '2절', '3절'처럼 절 번호가 있으면 해당 절의 첫 카드로 정확히 점프!
          const hasVerseNums = item.sections.some((s) => parseSectionIdentity(s.name).verseNum > 0);
          if (hasVerseNums) {
            const matchedIdx = item.sections.findIndex((s) => parseSectionIdentity(s.name).verseNum === digit);
            if (matchedIdx >= 0) {
              e.preventDefault();
              goLive(targetIdx, matchedIdx);
              showToast(`⚡ ${digit}절로 이동했습니다.`);
            }
          } else if (digit - 1 < item.sections.length) {
            e.preventDefault();
            goLive(targetIdx, digit - 1);
          }
        }
      }
    });
  }

  /* ========================================================================
     17-B. 로컬 앱 버전 표시 & GitHub 원클릭 업데이트 확인/적용
     ======================================================================== */
  let pendingUpdateInfo = null;
  let updateBusy = false;

  async function initVersionAndUpdateUI() {
    const btnVer = document.getElementById('btnAppVersion');
    if (!btnVer || window.location.protocol === 'file:') {
      if (btnVer && window.location.protocol === 'file:') {
        btnVer.title = '바탕화면 아이콘 또는 [교회자막_실행.bat]으로 실행하면 자동 업데이트가 활성화됩니다';
      }
      return;
    }

    let currentMeta = null;
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (res.ok) {
        currentMeta = await res.json();
        const verStr = 'v' + (currentMeta.version || '1.0.0');
        btnVer.textContent = currentMeta.isDevSource ? (verStr + ' · 개발') : verStr;
        btnVer.title = currentMeta.isDevSource
          ? `${verStr} (개발/패치 배포 원본 PC)`
          : (currentMeta.githubRepo
              ? `${verStr} · 클릭하면 새 패치(${currentMeta.githubRepo})를 확인합니다`
              : `${verStr} · 업데이트 저장소 미연결`);

        if (currentMeta.justUpdated && currentMeta.justUpdated.toVersion) {
          const ju = currentMeta.justUpdated;
          const notePart = ju.notes ? ` — ${ju.notes}` : '';
          showToast(`🎉 v${ju.toVersion}로 자동 업그레이드되었습니다!${notePart}`);
        }
      }
    } catch (_) {}

    btnVer.addEventListener('click', async () => {
      if (updateBusy) return;
      if (currentMeta && currentMeta.isDevSource) {
        showToast('💻 이 PC는 개발/배포 원본입니다. [패치_배포하기.bat]으로 교회 PC에 패치를 배포하세요.');
        return;
      }

      if (pendingUpdateInfo && pendingUpdateInfo.remoteVersion) {
        const okApply = await askConfirm({
          title: '🆕 새 버전 업그레이드 확인',
          targetName: `v${pendingUpdateInfo.localVersion} → v${pendingUpdateInfo.remoteVersion}`,
          message: (pendingUpdateInfo.remoteNotes ? `변경 내용: ${pendingUpdateInfo.remoteNotes}\n` : '') +
            '저장된 예배 순서·내 교회 보관함·645장 악보는 그대로 유지됩니다.',
          confirmLabel: '⬆️ 지금 업그레이드'
        });
        if (!okApply) return;

        updateBusy = true;
        btnVer.textContent = '⏳ 적용 중...';
        try {
          const res = await fetch('/api/update/apply', { method: 'POST' });
          const data = await res.json();
          if (data && data.ok && data.applied) {
            showToast(`✅ v${data.toVersion} 업그레이드 완료! 잠시 후 새 버전으로 새로고침합니다...`);
            setTimeout(() => { window.location.reload(); }, 1200);
            return;
          }
          showToast('⚠️ 업데이트 적용 실패: ' + ((data && data.error) || '알 수 없는 오류'));
        } catch (err) {
          showToast('⚠️ 업데이트 요청 오류: ' + (err && err.message ? err.message : '연결 실패'));
        } finally {
          updateBusy = false;
        }
        return;
      }

      updateBusy = true;
      const prevText = btnVer.textContent;
      btnVer.textContent = '🔄 확인 중...';
      try {
        const res = await fetch('/api/update/check', { cache: 'no-store' });
        const data = await res.json();
        if (data && data.skipped && data.reason === 'not-configured') {
          btnVer.textContent = prevText;
          showToast('ℹ️ 아직 GitHub 업데이트 저장소가 연결되지 않았습니다.');
        } else if (data && data.offline) {
          btnVer.textContent = prevText;
          showToast('📡 인터넷이 연결되어 있지 않아 오프라인 모드로 실행 중입니다.');
        } else if (data && data.ok && data.updateAvailable) {
          pendingUpdateInfo = data;
          btnVer.textContent = `🆕 v${data.remoteVersion}`;
          btnVer.classList.add('has-update');
          btnVer.title = `새 버전 v${data.remoteVersion} 적용 가능 — 클릭하여 업그레이드`;
          showToast(`🆕 새 버전(v${data.remoteVersion})이 있습니다! 좌측 상단 [🆕 v${data.remoteVersion}] 버튼을 눌러 바로 업그레이드하세요.`);
        } else if (data && data.ok) {
          btnVer.textContent = prevText;
          showToast(`✅ 이미 최신 버전입니다 (v${data.localVersion || '1.0.0'}).`);
        } else {
          btnVer.textContent = prevText;
          showToast('⚠️ 업데이트 확인 실패: ' + ((data && data.error) || '잠시 후 다시 시도해 주세요.'));
        }
      } catch (_) {
        btnVer.textContent = prevText;
        showToast('⚠️ 업데이트 확인 중 연결 오류가 발생했습니다.');
      } finally {
        updateBusy = false;
      }
    });
  }

  /* ========================================================================
     18. 앱 초기화
     ======================================================================== */
  async function init() {
    setupDialogs();
    bindEvents();

    // IndexedDB에서 저장된 설정, 보관함, 큐시트 복원
    const savedSettings = await window.ChurchStorage.kvGet('settings', null);
    if (savedSettings) {
      if (savedSettings.appMode === 'full' || savedSettings.appMode === 'simple') {
        state.appMode = savedSettings.appMode;
      }
      if (savedSettings.screenSettings) {
        state.screenSettings = Object.assign({}, state.screenSettings, savedSettings.screenSettings);
      }
    }

    state.customSongs = await window.ChurchStorage.getAllCustomSongs();
    const savedLabelMem = await window.ChurchStorage.kvGet('ppt_label_memory', {});
    if (savedLabelMem && typeof savedLabelMem === 'object') {
      pptLabelMemory = savedLabelMem;
    }
    const savedQueue = await window.ChurchStorage.kvGet('cuesheet', null);

    if (Array.isArray(savedQueue)) {
      state.queue = savedQueue.map((it) => Object.assign({}, it, { queueId: it.queueId || queueItemId() }));
      let repairedAny = false;
      state.queue.forEach((it) => {
        if (repairTruncatedHymnItem(it)) repairedAny = true;
      });
      if (repairedAny) {
        persistQueueDebounced();
      }
    }

    if (state.queue.length > 0) {
      state.viewingItemIndex = 0;
    }

    setAppMode(state.appMode, false);
    syncSettingsUI();
    updateScreenConnectionUI(broadcaster.isConnected);
    updateLibraryCounts();
    renderQueue();
    renderDeck();
    broadcastCurrentLiveSlide();
    initVersionAndUpdateUI();
  }

  init();
})();
