/**
 * 주찬양 자막 송출기 - 메인 방송실 콘솔 엔진 (최종수정 2026-12-25: 비표준 포트/file:// Origin 분리 안내 추가)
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
    customWorshipBgs: [], // 사용자 추가 예배 화보 배경 목록 (IndexedDB 저장)

    viewingItemIndex: -1, // 중앙에 펼쳐보고 있는 항목 인덱스
    liveItemIndex: -1,    // 실제 성도 스크린에 송출 중인 항목 인덱스
    liveSlideIndex: -1,   // 실제 송출 중인 절 인덱스

    hymnVersion: 'new',   // 'new' | 'old'
    isBlank: false,       // 암전 (완전 검은 화면)
    isTextHidden: false,  // 배경 유지, 자막만 숨김
    isQuickRenameMode: false, // 카드 위에서 첫구절 표시 연속 입력 모드

    urgentAlert: {
      active: false,
      text: '',
      position: 'bottom', // 'bottom' | 'top'
      durationSec: 30,
      expiresAtMs: 0
    },

    waitScreen: {
      active: false,
      mode: 'countdown', // 'countdown' | 'clock' | 'welcome'
      badge: '주일 예배 안내',
      title: '하나님께 예배드리는 복된 주일입니다',
      subtitle: '잠시 후 예배가 시작됩니다\n휴대폰은 무음으로 전환해 주시고 기도로 예배를 준비해 주세요',
      minutes: 5,
      targetEpochMs: 0,
      showClock: true
    },

    screenSettings: {
      theme: 'black',      // 'black' | 'navy' | 'warm' | 'forest'
      fontFamily: 'sans',  // 'sans' | 'serif'
      fontScale: 1.0,
      textOutline: 'normal',   // 'normal' (선명) | 'bold' (굵게) | 'none' (없음)
      showHeader: true,
      customBgImage: '',
      bgDim: 0.52,
      fadeEnabled: true,
      stopAtSongEnd: true, // 곡 끝에서 다음 순서로 자동 넘어감 방지
      sheetStyle: 'art',         // 'art' (예배 화보) | 'bright' (밝은 원본)
      sheetBgPreset: 'embrace_cross', // 내장/사용자 예배 화보 프리셋 ID | 'solid' | 'custom'
      sheetBgUsageOrder: [],     // 최근 선택(사용)한 예배 화보 배경 우선 정렬 ID 목록 (MRU)
      activeCustomSheetBg: null, // 활성 사용자 추가 화보 { id, name, mode, src } (스크린 창 실시간 동기화)
      sheetLayout: 'stagger',    // 'stagger' (계단 화보) | 'center' (중앙 크게)
      sheetTitleMode: 'first',   // 'first' (첫 장만) | 'always' (항상)
      showSlideCounter: true,    // 좌하단 1/N 진행 카운터 표시
      sheetBrightness: 1.0,      // 0.55 ~ 1.20
      sheetArtV2Migrated: true,
      sheetArtV3QueueMigrated: true,
      preferredMonitorIndex: -1, // -1: 확장 모니터 자동 선택
      screenFullscreenMode: 'auto' // 'auto' | 'full' | 'window'
    }
  };

  let activeLibTab = 'hymns-new';
  let activeLibRange = 'all'; // 'all' | '1-100' | '101-200' | ...
  let pendingWorshipBgTone = 'auto'; // 'auto' | 'bright' | 'night'
  let pendingPptImport = null; // PPT 불러오기 확인 모달 데이터
  let pendingRawImportFiles = []; // F5 옵션 변경 시 재분석용 원본 파일 목록
  let pptImportMode = 'smart'; // 'exact-original' | 'smart' | 'text-only' | 'keep-bg' | 'img-bright' | 'img-with-bg'
  let pptImportOptions = { hideF5Buttons: true, skipHidden: true };
  let dragQueueFromIdx = -1;
  let pptLabelMemory = {}; // 파일명+슬라이드수 기준 첫구절 표시 영구 기억 맵 (IndexedDB)
  let isAnalyzingPpt = false;
  let quickRenameDirty = false;
  let draftAlertPosition = 'bottom';
  let draftAlertDurationSec = 30;
  let draftWaitBadge = '주일 예배 안내';

  /* ========================================================================
     2. DOM 참조
     ======================================================================== */
  const elQueueList = document.getElementById('queueList');
  const elQueueCount = document.getElementById('queueCountPill');
  const elDeckTitle = document.getElementById('deckSongTitle');
  const elDeckCategory = document.getElementById('deckCategoryBadge');
  const elVerseGrid = document.getElementById('verseGrid');
  const elVerseGridWrap = elVerseGrid ? elVerseGrid.parentElement : null;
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
  const elPreviewSheetVeil = document.getElementById('previewSheetVeil');
  const elPreviewInnerHead = document.getElementById('previewInnerHead');
  const elPreviewHeadTitle = document.getElementById('previewHeadTitle');
  const elPreviewHeadSec = document.getElementById('previewHeadSec');
  const elPreviewInnerBody = document.getElementById('previewInnerBody');
  const elPreviewSlideImg = document.getElementById('previewSlideImg');
  const elPreviewSheetCanvas = document.getElementById('previewSheetCanvas');
  const elPreviewArtHead = document.getElementById('previewArtHead');
  const elPreviewArtNum = document.getElementById('previewArtNum');
  const elPreviewArtTitle = document.getElementById('previewArtTitle');
  const elPreviewArtSec = document.getElementById('previewArtSec');
  const elPreviewArtCounter = document.getElementById('previewArtCounter');
  const elPreviewGyuWatermark = document.getElementById('previewGyuWatermark');
  const elPreviewWaitOverlay = document.getElementById('previewWaitOverlay');
  const elPreviewWaitTitle = document.getElementById('previewWaitTitle');
  const elPreviewWaitTimer = document.getElementById('previewWaitTimer');
  const elPreviewWaitSub = document.getElementById('previewWaitSub');
  const elPreviewUrgentAlert = document.getElementById('previewUrgentAlert');
  const elPreviewUrgentAlertText = document.getElementById('previewUrgentAlertText');
  const elPreviewOverlay = document.getElementById('previewOverlayState');
  const elPreviewOverlayIcon = document.getElementById('previewOverlayIcon');
  const elPreviewOverlayLabel = document.getElementById('previewOverlayLabel');
  const elBtnOpenWaitModal = document.getElementById('btnOpenWaitModal');
  const elBtnQuickStopWait = document.getElementById('btnQuickStopWait');
  const elBtnOpenAlertModal = document.getElementById('btnOpenAlertModal');
  const elBtnQuickStopAlert = document.getElementById('btnQuickStopAlert');

  let livePreviewSeq = 0;
  let nextPreviewSeq = 0;
  let waitPreviewInterval = null;
  let alertConsoleTimer = null;

  const elNextBox = document.getElementById('nextPreviewBox');
  const elNextSecName = document.getElementById('nextPreviewSecName');
  const elNextStage = document.getElementById('nextPreviewStage');
  const elNextBg = document.getElementById('nextPreviewBg');
  const elNextVeil = document.getElementById('nextPreviewVeil');
  const elNextImg = document.getElementById('nextPreviewImg');
  const elNextCanvas = document.getElementById('nextPreviewCanvas');
  const elNextText = document.getElementById('nextPreviewText');

  // 중앙 절 카드 4K 캔버스 지연 렌더링용 IntersectionObserver (보이는 카드 우선 즉시 렌더링)
  let deckCanvasObserver = null;
  let deckCanvasRenderTasks = new WeakMap();
  let deckRefreshDebounceTimer = null;
  let lastRenderedDeckKey = '';
  let deckRenderSeq = 0;

  function resetDeckCanvasObserver() {
    if (deckCanvasObserver) {
      deckCanvasObserver.disconnect();
      deckCanvasObserver = null;
    }
    deckCanvasRenderTasks = new WeakMap();
    if (typeof IntersectionObserver !== 'undefined') {
      deckCanvasObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const target = entry.target;
          const task = deckCanvasRenderTasks.get(target);
          if (task) {
            deckCanvasRenderTasks.delete(target);
            deckCanvasObserver.unobserve(target);
            task();
          }
        });
      }, { root: elVerseGridWrap || null, rootMargin: '420px 0px' });
    }
  }

  function clearBuiltInSheetOverridesInQueue() {
    const remaster = window.ChurchSheetRemaster;
    if (!remaster) return false;
    let changed = false;
    state.queue.forEach((it) => {
      if (!it || !Array.isArray(it.sections)) return;
      it.sections.forEach((sec) => {
        if (
          sec.displayType === 'image' &&
          remaster.isBuiltInSheetUrl(sec.slideImage) &&
          sec.imageTheme &&
          sec.imageTheme !== 'normal'
        ) {
          sec.imageTheme = 'normal';
          changed = true;
        }
      });
    });
    if (changed) persistQueueDebounced();
    return changed;
  }

  const elToast = document.getElementById('appToast');
  const elToastText = document.getElementById('appToastText');
  const elBtnCloseToast = document.getElementById('btnCloseToast');
  const elSrLive = document.getElementById('appSrLive');
  const elDropOverlay = document.getElementById('dropOverlay');

  const libraryDialog = document.getElementById('libraryDialog');
  const librarySearchInput = document.getElementById('librarySearchInput');
  const elLibrarySearchMeta = document.getElementById('librarySearchMeta');
  const libraryListContainer = document.getElementById('libraryListContainer');
  const elLibTrayCount = document.getElementById('libTrayCount');
  const elLibStatusMsg = document.getElementById('libStatusMsg');
  const elLibQueueChips = document.getElementById('libQueueChips');
  const elBtnCloseLibraryDone = document.getElementById('btnCloseLibraryDone');

  const pptImportDialog = document.getElementById('pptImportDialog');
  const elPptImportStatusMsg = document.getElementById('pptImportStatusMsg');
  const worshipBgDialog = document.getElementById('worshipBgDialog');
  const elWorshipBgStatusMsg = document.getElementById('worshipBgStatusMsg');
  const worshipBgFileInput = document.getElementById('worshipBgFileInput');
  const worshipBgNameInput = document.getElementById('worshipBgNameInput');
  const elBtnOpenWorshipBgModal = document.getElementById('btnOpenWorshipBgModal');
  const elBtnActiveCustomBgPill = document.getElementById('btnActiveCustomBgPill');
  const elActiveCustomBgPillText = document.getElementById('activeCustomBgPillText');
  const elCustomWorshipBgGrid = document.getElementById('customWorshipBgGrid');
  const elBuiltinWorshipBgGrid = document.getElementById('builtinWorshipBgGrid');
  const elCntCustomWorshipBgs = document.getElementById('cntCustomWorshipBgs');
  const pptLoadingDialog = document.getElementById('pptLoadingDialog');
  const elPptLoadingTitle = document.getElementById('pptLoadingTitle');
  const elPptLoadingFile = document.getElementById('pptLoadingFile');
  const elPptLoadingDesc = document.getElementById('pptLoadingDesc');
  const helpDialog = document.getElementById('helpDialog');
  const alertBannerDialog = document.getElementById('alertBannerDialog');
  const elAlertDialogStatusMsg = document.getElementById('alertDialogStatusMsg');
  const waitScreenDialog = document.getElementById('waitScreenDialog');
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

  // PPT 미리보기 모달이 닫히면 대용량 원본 File 참조를 즉시 해제 (메모리 누수 방지)
  if (pptImportDialog) {
    pptImportDialog.addEventListener('close', () => {
      if (!isAnalyzingPpt) {
        pendingPptImport = null;
        pendingRawImportFiles = [];
      }
      if (elPptImportStatusMsg) elPptImportStatusMsg.hidden = true;
    });
  }

  if (worshipBgDialog) {
    worshipBgDialog.addEventListener('close', () => {
      if (elWorshipBgStatusMsg) elWorshipBgStatusMsg.hidden = true;
    });
  }

  function setModalInlineStatus(el, msg, tone = '') {
    if (!el) return;
    clearTimeout(el._hideTimer);
    if (!msg) {
      el.textContent = '';
      el.hidden = true;
      return;
    }
    el.textContent = msg;
    el.className = 'modal-inline-status' + (tone ? ' ' + tone : '');
    el.hidden = false;
    el._hideTimer = setTimeout(() => {
      el.hidden = true;
    }, 3600);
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
    // 모달 다이얼로그가 열려 있을 때는 배경 토스트 대신 각 모달 내부 상태 영역에 표시 (Modern Web Guidance)
    if (libraryDialog && libraryDialog.open) {
      const tone = (msg.startsWith('✅') || msg.startsWith('🎼')) ? 'confirm' : (msg.startsWith('🗑️') ? 'removed' : '');
      setLibraryStatus(msg, tone);
      return;
    }
    if (worshipBgDialog && worshipBgDialog.open) {
      const tone = msg.startsWith('⚠️') ? 'is-warn' : (msg.startsWith('🗑️') ? 'is-removed' : '');
      setModalInlineStatus(elWorshipBgStatusMsg, msg, tone);
      announceStatus(msg);
      return;
    }
    if (pptImportDialog && pptImportDialog.open) {
      const tone = msg.startsWith('⚠️') ? 'is-warn' : '';
      setModalInlineStatus(elPptImportStatusMsg, msg, tone);
      announceStatus(msg);
      return;
    }
    if (alertBannerDialog && alertBannerDialog.open) {
      const tone = msg.startsWith('⚠️') ? 'is-warn' : '';
      setModalInlineStatus(elAlertDialogStatusMsg, msg, tone);
      announceStatus(msg);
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

  function itemHasBuiltInSheetSlides(item) {
    const remaster = window.ChurchSheetRemaster;
    if (!remaster || !item || !Array.isArray(item.sections)) return false;
    return item.sections.some((s) => s.displayType === 'image' && Boolean(s.slideImage) && remaster.isBuiltInSheetUrl(s.slideImage));
  }

  function resolveEffectiveSheetStyle(secOrTheme) {
    const t = typeof secOrTheme === 'string' ? secOrTheme : (secOrTheme && secOrTheme.imageTheme);
    if (t === 'original') return 'bright';
    if (t === 'art-sheet' || t === 'dark-sheet' || t === 'warm-sheet') return 'art';
    return state.screenSettings.sheetStyle === 'bright' ? 'bright' : 'art';
  }

  /**
   * 전용 워터마크 (홀 圭 — 하나님께서 땅을 하사하심) SVG 엘리먼트 생성
   */
  function createGyuWatermarkEl(onLight = false) {
    const wrap = document.createElement('div');
    wrap.className = 'card-gyu-watermark' + (onLight ? ' on-light' : '');
    wrap.setAttribute('aria-hidden', 'true');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 36 44');
    svg.setAttribute('fill', 'none');

    const pOuter = document.createElementNS(ns, 'path');
    pOuter.setAttribute('d', 'M18 3.5 L29.5 13.5 L29.5 36.5 L26 40 L10 40 L6.5 36.5 L6.5 13.5 Z');
    pOuter.setAttribute('fill', 'currentColor');
    pOuter.setAttribute('fill-opacity', '0.08');
    pOuter.setAttribute('stroke', 'currentColor');
    pOuter.setAttribute('stroke-width', '1.6');
    pOuter.setAttribute('stroke-linejoin', 'round');

    const pFacet = document.createElementNS(ns, 'path');
    pFacet.setAttribute('d', 'M11.2 14 L18 8 L24.8 14');
    pFacet.setAttribute('stroke', 'currentColor');
    pFacet.setAttribute('stroke-width', '1.0');
    pFacet.setAttribute('stroke-opacity', '0.45');
    pFacet.setAttribute('stroke-linecap', 'round');
    pFacet.setAttribute('stroke-linejoin', 'round');

    const pGlint = document.createElementNS(ns, 'path');
    pGlint.setAttribute('d', 'M18 8.3 L19.2 9.8 L18 11.3 L16.8 9.8 Z');
    pGlint.setAttribute('fill', 'currentColor');
    pGlint.setAttribute('fill-opacity', '0.88');

    const pGyu = document.createElementNS(ns, 'path');
    pGyu.setAttribute('d', 'M18 13.2 V23.2 M12.6 17.8 H23.4 M10.4 23.2 H25.6 M18 25.4 V34.8 M12.2 29.6 H23.8 M9.6 34.8 H26.4');
    pGyu.setAttribute('stroke', 'currentColor');
    pGyu.setAttribute('stroke-width', '1.65');
    pGyu.setAttribute('stroke-linecap', 'round');

    svg.appendChild(pOuter);
    svg.appendChild(pFacet);
    svg.appendChild(pGlint);
    svg.appendChild(pGyu);
    wrap.appendChild(svg);
    return wrap;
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
    const sleepTag = (latestBridgeStatus && latestBridgeStatus.sleepPrevented)
      ? ' · 🛡️ 절전·화면보호기 방지 활성'
      : '';
    if (monitors.length > 1) {
      elMonitorBridgeNote.className = 'monitor-pop-foot connected';
      elMonitorBridgeNote.textContent = `✅ 확장 모드 감지됨 (${monitors.length}대${pptTag}${sleepTag}) — 띄우기 버튼 한 번으로 확장 모니터에 자동 전체화면 송출됩니다.`;
    } else {
      elMonitorBridgeNote.className = 'monitor-pop-foot';
      elMonitorBridgeNote.textContent = `ℹ️ 모니터 1대 연결됨${pptTag}${sleepTag} (Win+P → 확장으로 프로젝터 연결 후 [🔄 다시 감지] 클릭)`;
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

  function getLiveAlertSnapshot() {
    const a = state.urgentAlert;
    if (!a || !a.active || !a.text) {
      return { active: false, text: '', position: 'bottom', expiresAtMs: 0 };
    }
    if (a.expiresAtMs > 0 && Date.now() >= a.expiresAtMs) {
      state.urgentAlert.active = false;
      state.urgentAlert.expiresAtMs = 0;
      return { active: false, text: '', position: a.position || 'bottom', expiresAtMs: 0 };
    }
    return {
      active: true,
      text: a.text,
      position: a.position === 'top' ? 'top' : 'bottom',
      expiresAtMs: a.expiresAtMs || 0
    };
  }

  function getLiveWaitSnapshot() {
    const w = state.waitScreen;
    if (!w || !w.active) {
      return { active: false };
    }
    return {
      active: true,
      mode: w.mode || 'countdown',
      badge: w.badge || '예배 안내',
      title: w.title || '하나님께 예배드리는 복된 주일입니다',
      subtitle: w.subtitle || '',
      targetEpochMs: w.targetEpochMs || 0,
      showClock: w.showClock !== false
    };
  }

  function buildCurrentSlidePayload() {
    const item = state.queue[state.liveItemIndex];
    const sec = item && item.sections ? item.sections[state.liveSlideIndex] : null;
    const urgentAlert = getLiveAlertSnapshot();
    const waitScreen = getLiveWaitSnapshot();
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
        urgentAlert,
        waitScreen,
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
      sheetLyrics: sec.lyricsNew || '',
      subtitle: sec.subtitle || '',
      reference: sec.reference || '',
      footnote: sec.footnote || '',
      slideImage: sec.slideImage || '',
      imageTheme: sec.imageTheme || 'normal',
      bgImage: sec.bgImage || '',
      useSlideBg: Boolean(sec.useSlideBg),
      isBlank: state.isBlank,
      isTextHidden: state.isTextHidden,
      urgentAlert,
      waitScreen,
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
    const cleanScreenSettings = Object.assign({}, state.screenSettings);
    delete cleanScreenSettings.activeCustomSheetBg;
    window.ChurchStorage.kvSet('settings', {
      appMode: state.appMode,
      screenSettings: cleanScreenSettings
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
    const prevQueueScroll = elQueueList ? elQueueList.scrollTop : 0;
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
        quickRenameDirty = false;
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
      actions.appendChild(mkBtn('✕', '목록에서 제거', 'del', async () => {
        if (idx === state.liveItemIndex) {
          const ok = await askConfirm({
            title: '⚠️ 현재 송출 중인 항목 제거',
            targetName: item.title || '송출 중 항목',
            message: '지금 성도님 스크린에 송출 중인 항목입니다.\n목록에서 제거하면 스크린이 대기 화면으로 바뀝니다. 제거할까요?',
            confirmLabel: '🗑️ 제거하기'
          });
          if (!ok) return;
        }
        removeQueueItem(idx);
      }));

      meta.appendChild(actions);
      card.appendChild(meta);
      elQueueList.appendChild(card);
    });
    if (elQueueList) elQueueList.scrollTop = prevQueueScroll;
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
        quickRenameDirty = true;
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
            const hadChanges = quickRenameDirty;
            quickRenameDirty = false;
            if (curItem && hadChanges) {
              saveLabelMemoryForItem(curItem, true);
              saveToCustomLibrary(curItem);
            }
            state.isQuickRenameMode = false;
            renderDeck();
            if (hadChanges) {
              showToast('✅ 첫 구절 표시를 저장하고 [내 교회 보관함]에도 자동 반영했습니다!');
            }
          }
        } else if (e.key === 'Escape') {
          e.preventDefault();
          const curItem = state.queue[state.viewingItemIndex];
          const hadChanges = quickRenameDirty;
          quickRenameDirty = false;
          if (curItem && hadChanges) {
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
        quickRenameDirty = false;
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
      const remaster = window.ChurchSheetRemaster;
      const isBuiltIn = Boolean(remaster && remaster.isBuiltInSheetUrl(sec.slideImage));
      const cardStyle = (!isBuiltIn && effStyle === 'art') ? 'bright' : effStyle;
      const use4kCard = isBuiltIn && cardStyle !== 'bright';

      if (use4kCard) {
        const bgInfo = remaster.resolveSheetBackground(cardStyle, s, sec.bgImage || '', Boolean(sec.useSlideBg));
        const isNight = bgInfo.isNight;

        stage.className = 'verse-card-thumb-stage is-remaster-card' +
          (isNight ? ` sheet-mode-dark theme-${s.theme || 'black'}` : ' sheet-mode-art');

        if (bgInfo.bgUrl) {
          const bgEl = document.createElement('div');
          bgEl.className = 'verse-card-thumb-bg';
          bgEl.style.backgroundImage = 'url("' + bgInfo.bgUrl.replace(/"/g, '\\"') + '")';
          stage.appendChild(bgEl);
        }

        if (bgInfo.showVeil) {
          const veilEl = document.createElement('div');
          veilEl.className = 'verse-card-thumb-veil ' + (isNight ? 'veil-night' : 'veil-bright');
          stage.appendChild(veilEl);
        }

        const canvas = document.createElement('canvas');
        canvas.className = 'verse-card-canvas';
        canvas.width = 640;
        canvas.height = 360;
        canvas.setAttribute('aria-label', sec.name || '고선명 예배 악보');
        stage.appendChild(canvas);

        // 축소 화보 상단 제목·절 배지 (성도 스크린과 1:1 동일 반영)
        const showHeaderAny = s.showHeader !== false;
        const titleMode = s.sheetTitleMode || 'first';
        const showTitleNow = showHeaderAny && (titleMode === 'always' || (titleMode === 'first' && sIdx === 0));
        if (showHeaderAny) {
          const artHead = document.createElement('div');
          artHead.className = 'verse-card-art-head' + (isNight ? ' is-night' : '');

          const leftGrp = document.createElement('span');
          leftGrp.className = 'verse-card-art-title-group';
          if (showTitleNow) {
            const parsedTitle = remaster.parseHymnHeaderTitle(item.title || '');
            const emb = document.createElement('span');
            emb.className = 'verse-card-art-emblem';
            emb.textContent = '❖';
            leftGrp.appendChild(emb);
            if (parsedTitle.numLabel) {
              const numEl = document.createElement('span');
              numEl.className = 'verse-card-art-num';
              numEl.textContent = parsedTitle.numLabel;
              leftGrp.appendChild(numEl);
            }
            const tEl = document.createElement('span');
            tEl.className = 'verse-card-art-title';
            tEl.textContent = parsedTitle.cleanTitle;
            leftGrp.appendChild(tEl);
          }
          artHead.appendChild(leftGrp);

          if (sec.name) {
            const secPill = document.createElement('span');
            secPill.className = 'verse-card-art-sec';
            secPill.textContent = sec.name;
            artHead.appendChild(secPill);
          }
          stage.appendChild(artHead);
        }

        const totalSlides = Array.isArray(item.sections) ? item.sections.length : 0;
        if (s.showSlideCounter !== false && totalSlides > 1) {
          const cntEl = document.createElement('div');
          cntEl.className = 'verse-card-art-counter';
          cntEl.textContent = `${sIdx + 1}/${totalSlides}`;
          stage.appendChild(cntEl);
        }
        stage.appendChild(createGyuWatermarkEl(!isNight));

        const renderOpts = {
          slideImage: sec.slideImage,
          lyrics: sec.lyricsNew || getActiveSlideText(sec, item) || '',
          sectionName: sec.name || '',
          slideIndex: sIdx,
          isNight,
          layout: s.sheetLayout || 'stagger',
          fontFamily: s.fontFamily || 'sans',
          fontScale: s.fontScale || 1.0,
          textOutline: s.textOutline || 'normal',
          showHeaderSpace: showHeaderAny
        };

        const myDeckSeq = deckRenderSeq;
        const handleCardFallback = () => {
          if (myDeckSeq !== deckRenderSeq || !stage.isConnected) return;
          canvas.remove();
          stage.classList.remove('is-remaster-card');
          const fbImg = document.createElement('img');
          fbImg.className = 'verse-card-thumb';
          fbImg.src = sec.slideImage;
          fbImg.alt = sec.name || '슬라이드 이미지';
          stage.appendChild(fbImg);
        };

        const runRender = () => {
          if (myDeckSeq !== deckRenderSeq) return;
          const syncRes = remaster.tryRenderCachedSync && remaster.tryRenderCachedSync(canvas, renderOpts);
          if (syncRes) {
            if (!syncRes.pixelEdited) handleCardFallback();
            return;
          }
          remaster.renderToCanvas(canvas, renderOpts).then((res) => {
            if (myDeckSeq !== deckRenderSeq || !canvas.isConnected) return;
            if (res && res.cancelled) return;
            if (!res || !res.ok || !res.pixelEdited) {
              handleCardFallback();
            }
          });
        };

        // 캐시에 이미 있거나 앞쪽 8장 카드는 즉시 그리기 (깜빡임 0%!), 뒤쪽 카드는 스크롤 진입 시 지연 렌더링
        const cachedNow = remaster.tryRenderCachedSync && remaster.tryRenderCachedSync(canvas, renderOpts);
        if (cachedNow) {
          if (!cachedNow.pixelEdited) handleCardFallback();
        } else if (sIdx < 8 || !deckCanvasObserver) {
          runRender();
        } else {
          deckCanvasRenderTasks.set(canvas, runRender);
          deckCanvasObserver.observe(canvas);
        }
      } else {
        stage.className = 'verse-card-thumb-stage' +
          (cardStyle === 'dark' ? ` sheet-mode-dark theme-${s.theme || 'black'}` : '') +
          (cardStyle === 'warm' ? ` sheet-mode-warm theme-${s.theme || 'black'}` : '');

        if ((cardStyle === 'dark' || cardStyle === 'warm') && s.customBgImage) {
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
        stage.appendChild(createGyuWatermarkEl(isBuiltIn && cardStyle === 'bright'));
      }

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

  function scrollDeckCardIntoView(card, instant = false) {
    if (!card) return;
    const scroller = elVerseGridWrap;
    if (!scroller) {
      card.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'nearest' });
      return;
    }
    const sRect = scroller.getBoundingClientRect();
    const cRect = card.getBoundingClientRect();
    const pad = 16;
    // 현재 화면 안에 카드가 온전히 보이면 스크롤을 움직이지 않고 제자리 유지
    if (cRect.top >= sRect.top + pad && cRect.bottom <= sRect.bottom - pad) {
      return;
    }
    let targetTop = scroller.scrollTop;
    if (cRect.top < sRect.top + pad) {
      const band = card.closest('.verse-group-band');
      const anchorEl = (band && band.querySelector('.verse-card') === card) ? band : card;
      const aRect = anchorEl.getBoundingClientRect();
      targetTop = scroller.scrollTop + (aRect.top - sRect.top) - pad;
    } else if (cRect.bottom > sRect.bottom - pad) {
      targetTop = scroller.scrollTop + (cRect.bottom - sRect.bottom) + pad;
    }
    const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    targetTop = Math.max(0, Math.min(maxScroll, targetTop));
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({
      top: targetTop,
      behavior: (instant || reducedMotion) ? 'auto' : 'smooth'
    });
  }

  /**
   * 같은 곡 안에서 절 이동 시 DOM/캔버스를 갈아엎지 않고 송출·NEXT 상태만 제자리에서 즉시 갱신
   * (스크롤이 맨 위로 초기화됐다가 다시 내려오는 현상 원천 차단!)
   */
  function syncDeckLiveHighlight(item) {
    if (!item || !Array.isArray(item.sections)) return false;
    const deckKey = item.queueId || item.id || String(state.viewingItemIndex);
    if (deckKey !== lastRenderedDeckKey) return false;
    const cards = elVerseGrid.querySelectorAll('.verse-card[data-slide-idx]');
    if (cards.length !== item.sections.length) return false;

    const isViewingLiveItem = state.viewingItemIndex === state.liveItemIndex && state.liveSlideIndex >= 0;
    elStandbyBanner.classList.toggle('hidden', isViewingLiveItem);
    elBtnBroadcastFirst.style.display = isViewingLiveItem ? 'none' : '';

    const groups = buildSectionGroups(item.sections, item);
    renderQuickJumpBar(groups, isViewingLiveItem);

    cards.forEach((card) => {
      const sIdx = parseInt(card.dataset.slideIdx, 10);
      const isLive = isViewingLiveItem && sIdx === state.liveSlideIndex;
      const isNext = isViewingLiveItem && sIdx === state.liveSlideIndex + 1;
      card.classList.toggle('is-live', isLive);
      card.classList.toggle('is-next', isNext);

      const head = card.querySelector('.verse-card-head');
      if (!head) return;
      let badge = head.querySelector('.verse-state-badge');
      if (isLive || isNext) {
        if (!badge) {
          badge = document.createElement('span');
          head.appendChild(badge);
        }
        badge.className = 'verse-state-badge ' + (isLive ? 'live' : 'next');
        badge.textContent = isLive ? '● 송출 중' : 'NEXT';
      } else if (badge) {
        badge.remove();
      }
    });
    return true;
  }

  function renderDeck() {
    clearTimeout(deckRefreshDebounceTimer);
    deckRefreshDebounceTimer = null;
    deckRenderSeq += 1;
    resetDeckCanvasObserver();
    const item = state.queue[state.viewingItemIndex];
    const deckKey = item ? (item.queueId || item.id || String(state.viewingItemIndex)) : '';
    const isSameItem = Boolean(deckKey && deckKey === lastRenderedDeckKey);
    const prevScrollTop = (isSameItem && elVerseGridWrap) ? elVerseGridWrap.scrollTop : 0;

    // 기존 덱 카드 캔버스의 진행 중 렌더를 취소하고 GPU 메모리를 DOM 제거 전에 명시적으로 해제 (장시간 예배 메모리 누수 방지)
    const remasterForClean = window.ChurchSheetRemaster;
    elVerseGrid.querySelectorAll('canvas').forEach((c) => {
      if (remasterForClean && remasterForClean.cancelCanvas) {
        remasterForClean.cancelCanvas(c);
      }
      try { c.width = 0; c.height = 0; } catch (_) {}
    });
    elVerseGrid.innerHTML = '';
    elVerseGrid.classList.remove('is-grouped');

    if (!item) {
      lastRenderedDeckKey = '';
      if (elVerseGridWrap) elVerseGridWrap.scrollTop = 0;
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

    lastRenderedDeckKey = deckKey;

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

    // 내장 공식 찬송가 악보 스타일 전환 버튼 (예배 화보 ↔ 밝은 원본, 외부 PPT에는 미노출)
    const hasBuiltInSheets = itemHasBuiltInSheetSlides(item);
    elBtnToggleDarkSheet.style.display = hasBuiltInSheets ? '' : 'none';
    if (hasBuiltInSheets) {
      const remaster = window.ChurchSheetRemaster;
      const firstImgSec = item.sections.find((s) => s.displayType === 'image' && s.slideImage && remaster && remaster.isBuiltInSheetUrl(s.slideImage));
      const effStyle = resolveEffectiveSheetStyle(firstImgSec);
      if (effStyle === 'art') {
        elBtnToggleDarkSheet.textContent = '🖼️ 예배 화보 악보';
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

    if (elVerseGridWrap) {
      elVerseGridWrap.scrollTop = isSameItem ? prevScrollTop : 0;
    }
  }

  /* ========================================================================
     9. 송출 제어 (즉시 점프 / 이전 / 다음 / 암전 / 자막숨김)
     ======================================================================== */
  function goLive(itemIdx, slideIdx) {
    const item = state.queue[itemIdx];
    if (!item || !item.sections || item.sections.length === 0) return;
    const clampedSlide = Math.max(0, Math.min(item.sections.length - 1, slideIdx));
    const wasSameViewingItem = state.viewingItemIndex === itemIdx;

    state.viewingItemIndex = itemIdx;
    state.liveItemIndex = itemIdx;
    state.liveSlideIndex = clampedSlide;

    // 새 절을 직접 클릭해 송출할 때 암전/숨김/대기 화면 중이었다면 자동 해제하여 오송출·먹통 방지
    if (state.waitScreen && state.waitScreen.active) {
      state.waitScreen.active = false;
      syncWaitScreenUI();
    }
    if (state.isBlank) {
      state.isBlank = false;
      elBtnToggleBlank.classList.remove('active');
    }
    if (state.isTextHidden) {
      state.isTextHidden = false;
      elBtnToggleHideText.classList.remove('active');
    }

    renderQueue();
    const updatedInPlace = wasSameViewingItem && syncDeckLiveHighlight(item);
    if (!updatedInPlace) {
      renderDeck();
    }
    broadcastCurrentLiveSlide();

    // 현재 스크롤 위치에서 대상 절로만 이동 (다른 곡 끝절로 넘어온 경우는 즉시 배치)
    const activeCard = elVerseGrid.querySelector('.verse-card.is-live');
    if (activeCard) {
      scrollDeckCardIntoView(activeCard, !updatedInPlace);
    }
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
      if (state.screenSettings.stopAtSongEnd !== false) {
        showToast('🛡️ 이 곡의 마지막 절입니다. 다음 순서는 좌측 목록에서 선택해 주세요. (우측 설정에서 자동 넘김 변경 가능)');
        return;
      }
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
      if (state.screenSettings.stopAtSongEnd !== false) {
        showToast('🛡️ 이 곡의 첫 번째 절입니다. 이전 순서는 좌측 목록에서 선택해 주세요.');
        return;
      }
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
    let switchedToTextForOld = false;
    if (item) {
      item.hymnVersion = nextVer;
      // 공식 4K 악보 이미지는 새찬송가 가사 음절에 맞춰져 있으므로, 구가사 전환 시 큰 글자 자막으로 즉시 전환해 변화가 바로 보이게 함
      if (nextVer === 'old' && Array.isArray(item.sections) && item.sections.some((s) => s.displayType === 'image' && s.lyricsOld)) {
        item.sections.forEach((s) => {
          if (s.displayType === 'image' && (s.lyricsOld || s.lyricsNew)) {
            s.displayType = 'text';
            switchedToTextForOld = true;
          }
        });
      }
      persistQueueDebounced();
    } else {
      state.hymnVersion = nextVer;
    }
    renderDeck();
    broadcastCurrentLiveSlide();
    if (switchedToTextForOld) {
      showToast('📖 통일찬송가(구가사)로 전환해 큰 가사 모드로 표시합니다. ([M] 키로 악보 복귀)');
    } else {
      showToast(nextVer === 'old' ? '📖 통일찬송가(구버전) 가사로 전환했습니다.' : '📖 새찬송가 가사로 전환했습니다.');
    }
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
  function formatCountdownShort(remainingMs) {
    const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
    if (totalSec <= 0) return '곧 시작';
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad2 = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad2(mins)}:${pad2(secs)}` : `${pad2(mins)}:${pad2(secs)}`;
  }

  function formatNowClockShort() {
    try {
      if (typeof Temporal !== 'undefined' && Temporal.Now && Temporal.Now.plainTimeISO) {
        const pt = Temporal.Now.plainTimeISO();
        const ampm = pt.hour < 12 ? '오전' : '오후';
        const h12 = pt.hour % 12 || 12;
        return `${ampm} ${h12}:${String(pt.minute).padStart(2, '0')}:${String(pt.second).padStart(2, '0')}`;
      }
    } catch (_) {}
    const d = new Date();
    const h24 = d.getHours();
    const ampm = h24 < 12 ? '오전' : '오후';
    const h12 = h24 % 12 || 12;
    return `${ampm} ${h12}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  }

  function tickWaitPreview() {
    if (!state.waitScreen || !state.waitScreen.active || !elPreviewWaitTimer) return;
    const mode = state.waitScreen.mode || 'countdown';
    if (mode === 'countdown') {
      const remain = (state.waitScreen.targetEpochMs || 0) - Date.now();
      elPreviewWaitTimer.textContent = formatCountdownShort(remain);
      elPreviewWaitTimer.hidden = false;
    } else if (mode === 'clock') {
      elPreviewWaitTimer.textContent = formatNowClockShort();
      elPreviewWaitTimer.hidden = false;
    } else {
      elPreviewWaitTimer.hidden = true;
    }
  }

  function renderLiveMonitor(payload) {
    const mySeq = ++livePreviewSeq;
    const s = state.screenSettings;
    elPreviewStage.className = 'live-preview-stage theme-' + (s.theme || 'black');

    if (waitPreviewInterval) {
      clearInterval(waitPreviewInterval);
      waitPreviewInterval = null;
    }

    const waitActive = Boolean(payload.waitScreen && payload.waitScreen.active);
    if (waitActive) {
      elLiveCounter.textContent = payload.waitScreen.mode === 'countdown' ? '⏳ 카운트다운 중' : '⏳ 대기 화면 송출 중';
    } else if (payload.totalSlides > 0 && payload.slideIndex >= 0) {
      elLiveCounter.textContent = `${payload.sectionName || ''} (${payload.slideIndex + 1}/${payload.totalSlides})`;
    } else {
      elLiveCounter.textContent = '대기 중';
    }

    // 긴급 알림 배너 1:1 미러링
    if (elPreviewUrgentAlert && elPreviewUrgentAlertText) {
      const al = payload.urgentAlert;
      const alActive = Boolean(al && al.active && al.text && (!al.expiresAtMs || Date.now() < al.expiresAtMs));
      elPreviewUrgentAlert.classList.toggle('pos-top', Boolean(al && al.position === 'top'));
      elPreviewUrgentAlert.classList.toggle('visible', alActive);
      elPreviewUrgentAlertText.textContent = alActive ? al.text : '';
    }

    // 대기 화면 1:1 미러링
    if (elPreviewWaitOverlay) {
      elPreviewWaitOverlay.classList.toggle('visible', waitActive);
      if (waitActive) {
        if (elPreviewWaitTitle) elPreviewWaitTitle.textContent = payload.waitScreen.title || '예배 안내';
        if (elPreviewWaitSub) elPreviewWaitSub.textContent = payload.waitScreen.subtitle || '';
        const remaster = window.ChurchSheetRemaster;
        let waitBg = '';
        if (remaster) {
          const bi = remaster.resolveSheetBackground(s.sheetStyle || 'art', s, '', false);
          if (bi && bi.bgUrl) waitBg = bi.bgUrl;
        }
        if (!waitBg && s.customBgImage) waitBg = s.customBgImage;
        if (waitBg) {
          elPreviewBgImg.style.backgroundImage = 'url("' + waitBg.replace(/"/g, '\\"') + '")';
          elPreviewBgImg.classList.add('visible');
        } else {
          elPreviewBgImg.classList.remove('visible');
          elPreviewBgImg.style.backgroundImage = '';
        }
        elPreviewBgDim.classList.remove('visible');
        if (elPreviewSheetVeil) elPreviewSheetVeil.className = 'preview-sheet-veil';
        if (elPreviewSheetCanvas) elPreviewSheetCanvas.className = 'preview-sheet-canvas';
        if (elPreviewArtHead) elPreviewArtHead.className = 'preview-art-head';
        if (elPreviewArtCounter) elPreviewArtCounter.className = 'preview-art-counter';
        elPreviewInnerHead.classList.add('hidden');
        elPreviewInnerBody.textContent = '';
        elPreviewSlideImg.className = 'preview-slide-img';
        tickWaitPreview();
        if (payload.waitScreen.mode === 'countdown' || payload.waitScreen.mode === 'clock') {
          waitPreviewInterval = setInterval(tickWaitPreview, 250);
        }
        if (state.isBlank) {
          elPreviewOverlay.className = 'preview-overlay-state visible';
          elPreviewOverlayIcon.textContent = '⚫';
          elPreviewOverlayLabel.textContent = '암전 중 (BLANK)';
        } else {
          elPreviewOverlay.className = 'preview-overlay-state';
        }
        return;
      }
    }

    const isImageSlide = payload.displayType === 'image' && Boolean(payload.slideImage);
    const effSheetStyle = isImageSlide ? resolveEffectiveSheetStyle(payload.imageTheme) : '';
    const remaster = window.ChurchSheetRemaster;
    const isBuiltInSheet = isImageSlide && Boolean(remaster && remaster.isBuiltInSheetUrl(payload.slideImage));
    const use4kRemaster = isBuiltInSheet && effSheetStyle !== 'bright';

    // 초기화
    if (elPreviewSheetVeil) elPreviewSheetVeil.className = 'preview-sheet-veil';
    if (elPreviewSheetCanvas) elPreviewSheetCanvas.className = 'preview-sheet-canvas';
    if (elPreviewArtHead) elPreviewArtHead.className = 'preview-art-head';
    if (elPreviewArtCounter) elPreviewArtCounter.className = 'preview-art-counter';
    if (elPreviewGyuWatermark) elPreviewGyuWatermark.classList.remove('on-light');

    if (use4kRemaster) {
      const bgInfo = remaster.resolveSheetBackground(effSheetStyle, s, payload.bgImage || '', Boolean(payload.useSlideBg));
      const isNight = bgInfo.isNight;

      elPreviewStage.className = 'live-preview-stage theme-' + (s.theme || 'black') +
        (isNight ? ' sheet-art-night' : ' sheet-art-bright');
      if (elPreviewGyuWatermark) elPreviewGyuWatermark.classList.toggle('on-light', !isNight);

      elPreviewInnerHead.classList.add('hidden');
      elPreviewInnerBody.textContent = '';
      elPreviewSlideImg.className = 'preview-slide-img';

      if (bgInfo.bgUrl) {
        elPreviewBgImg.style.backgroundImage = 'url("' + bgInfo.bgUrl.replace(/"/g, '\\"') + '")';
        elPreviewBgImg.classList.add('visible');
      } else {
        elPreviewBgImg.classList.remove('visible');
        elPreviewBgImg.style.backgroundImage = '';
      }
      elPreviewBgDim.classList.remove('visible');

      if (bgInfo.showVeil && elPreviewSheetVeil) {
        elPreviewSheetVeil.classList.add('visible', isNight ? 'veil-night' : 'veil-bright');
      }

      const showHeaderAny = s.showHeader !== false;
      const titleMode = s.sheetTitleMode || 'first';
      const showTitleNow = showHeaderAny && (titleMode === 'always' || (titleMode === 'first' && (payload.slideIndex || 0) === 0));
      const parsedTitle = remaster.parseHymnHeaderTitle(payload.songTitle || '');

      if (elPreviewArtHead && showHeaderAny) {
        if (elPreviewArtNum) {
          elPreviewArtNum.textContent = parsedTitle.numLabel || '';
          elPreviewArtNum.style.display = parsedTitle.numLabel ? '' : 'none';
        }
        if (elPreviewArtTitle) elPreviewArtTitle.textContent = parsedTitle.cleanTitle || '';
        if (elPreviewArtSec) {
          elPreviewArtSec.textContent = payload.sectionName || '';
          elPreviewArtSec.style.display = payload.sectionName ? '' : 'none';
        }
        elPreviewArtHead.classList.add('visible');
        if (isNight) elPreviewArtHead.classList.add('is-night');
        if (!showTitleNow) elPreviewArtHead.classList.add('hide-title');
      }

      if (elPreviewArtCounter && s.showSlideCounter !== false && payload.totalSlides > 1 && payload.slideIndex >= 0) {
        elPreviewArtCounter.textContent = `${payload.slideIndex + 1}/${payload.totalSlides}`;
        elPreviewArtCounter.classList.add('visible');
      }

      if (elPreviewSheetCanvas) {
        elPreviewSheetCanvas.classList.add('visible');
        remaster.renderToCanvas(elPreviewSheetCanvas, {
          slideImage: payload.slideImage,
          lyrics: payload.sheetLyrics || payload.lyrics || '',
          sectionName: payload.sectionName || '',
          slideIndex: payload.slideIndex,
          isNight,
          layout: s.sheetLayout || 'stagger',
          fontFamily: s.fontFamily || 'sans',
          fontScale: s.fontScale || 1.0,
          textOutline: s.textOutline || 'normal',
          showHeaderSpace: showHeaderAny
        }).then((res) => {
          if (mySeq !== livePreviewSeq) return;
          if (res && res.cancelled) return;
          if (!res || !res.ok || !res.pixelEdited) {
            // file:// 폴백 또는 오류 시 안전한 CSS 이미지 미리보기로 자동 전환
            elPreviewSheetCanvas.className = 'preview-sheet-canvas';
            if (elPreviewSlideImg.getAttribute('src') !== payload.slideImage) {
              elPreviewSlideImg.src = payload.slideImage;
            }
            elPreviewSlideImg.className = 'preview-slide-img visible' +
              (isNight ? ' sheet-mode-dark' : (effSheetStyle === 'warm' ? ' sheet-mode-warm' : ' sheet-mode-art'));
          }
        });
      }
    } else {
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
        if (elPreviewGyuWatermark) elPreviewGyuWatermark.classList.toggle('on-light', isBuiltInSheet && effSheetStyle === 'bright');
        if (elPreviewSlideImg.getAttribute('src') !== payload.slideImage) {
          elPreviewSlideImg.src = payload.slideImage;
        }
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
    const myNextSeq = ++nextPreviewSeq;
    const liveItem = state.queue[state.liveItemIndex];

    const showTextOnly = (label, text, hasNext = false) => {
      if (elNextBox) elNextBox.classList.toggle('has-next', hasNext);
      elNextSecName.textContent = label;
      if (elNextStage) elNextStage.hidden = true;
      if (elNextBg) {
        elNextBg.classList.remove('visible');
        elNextBg.style.backgroundImage = '';
      }
      if (elNextVeil) elNextVeil.className = 'next-preview-veil';
      if (elNextCanvas) elNextCanvas.className = 'next-preview-canvas';
      if (elNextText) {
        elNextText.hidden = false;
        elNextText.textContent = text;
      }
    };

    const showSectionPreview = (label, sec, item, nextSlideIdx = 0) => {
      if (!sec) {
        showTextOnly(label, '(내용 없음)', true);
        return;
      }
      if (sec.displayType === 'image' && sec.slideImage && elNextStage && elNextImg) {
        const s = state.screenSettings;
        const effStyle = resolveEffectiveSheetStyle(sec);
        const remaster = window.ChurchSheetRemaster;
        const isBuiltIn = Boolean(remaster && remaster.isBuiltInSheetUrl(sec.slideImage));
        const nextStyle = (!isBuiltIn && effStyle === 'art') ? 'bright' : effStyle;
        const use4kNext = isBuiltIn && nextStyle !== 'bright' && Boolean(elNextCanvas);
        const usesLiveBg = nextStyle === 'art' || nextStyle === 'dark' || nextStyle === 'warm';

        if (elNextBox) elNextBox.classList.add('has-next');
        elNextSecName.textContent = label;
        if (elNextVeil) elNextVeil.className = 'next-preview-veil';
        if (elNextCanvas) elNextCanvas.className = 'next-preview-canvas';

        if (use4kNext) {
          const bgInfo = remaster.resolveSheetBackground(nextStyle, s, sec.bgImage || '', Boolean(sec.useSlideBg));
          elNextStage.className = 'next-preview-stage is-remaster-next' +
            (bgInfo.isNight ? ` sheet-mode-dark theme-${s.theme || 'black'}` : ' sheet-mode-art');
          elNextStage.hidden = false;
          if (elNextBg) {
            if (bgInfo.bgUrl) {
              elNextBg.style.backgroundImage = 'url("' + bgInfo.bgUrl.replace(/"/g, '\\"') + '")';
              elNextBg.classList.add('visible');
            } else {
              elNextBg.classList.remove('visible');
              elNextBg.style.backgroundImage = '';
            }
          }
          if (elNextVeil && bgInfo.showVeil) {
            elNextVeil.classList.add('visible', bgInfo.isNight ? 'veil-night' : 'veil-bright');
          }
          elNextCanvas.classList.add('visible');
          remaster.renderToCanvas(elNextCanvas, {
            slideImage: sec.slideImage,
            lyrics: sec.lyricsNew || getActiveSlideText(sec, item) || '',
            sectionName: sec.name || '',
            slideIndex: nextSlideIdx,
            isNight: bgInfo.isNight,
            layout: s.sheetLayout || 'stagger',
            fontFamily: s.fontFamily || 'sans',
            fontScale: s.fontScale || 1.0,
            textOutline: s.textOutline || 'normal',
            showHeaderSpace: s.showHeader !== false
          }).then((res) => {
            if (myNextSeq !== nextPreviewSeq) return;
            if (res && res.cancelled) return;
            if (!res || !res.ok || !res.pixelEdited) {
              elNextStage.classList.remove('is-remaster-next');
              elNextCanvas.className = 'next-preview-canvas';
              if (elNextImg.getAttribute('src') !== sec.slideImage) elNextImg.src = sec.slideImage;
            }
          });
        } else {
          elNextStage.className = 'next-preview-stage';
          elNextStage.hidden = false;
          if (elNextBg) {
            const activeBg = usesLiveBg ? ((sec.useSlideBg && sec.bgImage) ? sec.bgImage : (s.customBgImage || '')) : '';
            if (activeBg) {
              elNextBg.style.backgroundImage = 'url("' + activeBg.replace(/"/g, '\\"') + '")';
              elNextBg.classList.add('visible');
            } else {
              elNextBg.classList.remove('visible');
              elNextBg.style.backgroundImage = '';
            }
          }
          if (elNextImg.getAttribute('src') !== sec.slideImage) {
            elNextImg.src = sec.slideImage;
          }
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
      showSectionPreview(nextSec.name || `${state.liveSlideIndex + 2}절`, nextSec, liveItem, state.liveSlideIndex + 1);
    } else if (state.liveItemIndex + 1 < state.queue.length) {
      const nextItem = state.queue[state.liveItemIndex + 1];
      const firstSec = nextItem.sections && nextItem.sections[0];
      showSectionPreview(`다음 순서 → ${nextItem.title}`, firstSec, nextItem, 0);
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
      const keepOriginalTheme = item.sections.some((s) => s.imageTheme === 'original') ? 'original' : 'normal';
      const rebuilt = buildSectionsFromHymnSlides(hymn.slides, hymn.versesOld, hymn.sheets, hymn.verseStarts);
      if (wasSheet) {
        rebuilt.forEach((s) => {
          if (s.slideImage) {
            s.displayType = 'image';
            if (keepOriginalTheme === 'original') s.imageTheme = 'original';
          }
        });
      }
      item.sections = rebuilt;
      if (isOldHymn && !wasSheet && Array.isArray(hymn.versesOld) && hymn.versesOld.length === hymn.slides.length) {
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

  function renderLibraryRangeBar(isOldTab, isSearching = false) {
    const bar = document.getElementById('libraryRangeBar');
    if (!bar) return;

    if (isSearching || (activeLibTab !== 'hymns-new' && activeLibTab !== 'hymns-old')) {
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

  /* ========================================================================
     11-1. 스마트 다단검색 엔진 (띄어쓰기 무관 1차 + 공백 구분 2차/다단 AND + 초성)
     ======================================================================== */
  const SEARCH_CHOSUNG_LIST = [
    'ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ',
    'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'
  ];
  const SEARCH_DOUBLE_JAMO_MAP = {
    'ㄳ': 'ㄱㅅ', 'ㄵ': 'ㄴㅈ', 'ㄶ': 'ㄴㅎ', 'ㄺ': 'ㄹㄱ', 'ㄻ': 'ㄹㅁ',
    'ㄼ': 'ㄹㅂ', 'ㄽ': 'ㄹㅅ', 'ㄾ': 'ㄹㅌ', 'ㄿ': 'ㄹㅍ', 'ㅀ': 'ㄹㅎ', 'ㅄ': 'ㅂㅅ'
  };
  const SEARCH_PUNCT_RE = /[.,·•'"!?()[\]{}\-]/g;
  const SEARCH_PUNCT_SINGLE_RE = /[.,·•'"!?()[\]{}\-]/;

  const hymnNewSearchCache = new WeakMap();
  const hymnOldSearchCache = new WeakMap();
  const responsiveSearchCache = new WeakMap();
  const customSongSearchCache = new WeakMap();
  const templateSearchCache = new WeakMap();

  function splitDoubleConsonantsForSearch(str) {
    return String(str || '').replace(/[ㄳㄵㄶㄺㄻㄼㄽㄾㄿㅀㅄ]/g, (ch) => SEARCH_DOUBLE_JAMO_MAP[ch] || ch);
  }

  function getChosungChar(code) {
    const offset = code - 44032;
    if (offset >= 0 && offset < 11172) {
      return SEARCH_CHOSUNG_LIST[Math.floor(offset / 588)];
    }
    return '';
  }

  function getChosungText(str) {
    const s = String(str || '');
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      const cho = getChosungChar(code);
      out += cho || s.charAt(i);
    }
    return out;
  }

  function normalizeSearchLoose(str) {
    return String(str || '').toLowerCase().replace(/\s+/g, '').replace(SEARCH_PUNCT_RE, '');
  }

  function joinSearchParts(parts) {
    const seen = new Set();
    const cleaned = [];
    parts.forEach((p) => {
      const norm = normalizeSearchLoose(p);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        cleaned.push(norm);
      }
    });
    return cleaned.join('|');
  }

  function buildSearchIndexEntry({ primaryNum = '', secondaryNum = '', titleParts = [], categoryParts = [], numLabelParts = [], lyricsParts = [] }) {
    const titleLoose = joinSearchParts(titleParts);
    const categoryLoose = joinSearchParts(categoryParts);
    const numLabelLoose = joinSearchParts(numLabelParts);
    const lyricsLoose = joinSearchParts(lyricsParts);
    return {
      primaryNum: primaryNum ? String(primaryNum) : '',
      secondaryNum: secondaryNum ? String(secondaryNum) : '',
      titleLoose,
      titleCho: titleLoose ? getChosungText(titleLoose) : '',
      categoryLoose,
      categoryCho: categoryLoose ? getChosungText(categoryLoose) : '',
      numLabelLoose,
      numLabelCho: numLabelLoose ? getChosungText(numLabelLoose) : '',
      lyricsLoose,
      lyricsCho: lyricsLoose ? getChosungText(lyricsLoose) : ''
    };
  }

  function parseLibrarySearchQuery(rawQuery) {
    const rawStr = String(rawQuery || '');
    const trimmed = rawStr.trim();
    const rawTokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
    const terms = rawTokens.map((tok) => {
      const lower = tok.toLowerCase();
      const clean = splitDoubleConsonantsForSearch(lower);
      const stripped = splitDoubleConsonantsForSearch(lower.replace(SEARCH_PUNCT_RE, ''));
      const loose = stripped || clean;
      const isPureChosung = Boolean(loose) && /^[ㄱ-ㅎ]+$/.test(loose);
      const hasJamo = /[ㄱ-ㅎ]/.test(loose);
      let trailingJamo = null;
      if (!isPureChosung && hasJamo && loose.length >= 2 && /[ㄱ-ㅎ]$/.test(loose)) {
        const prefix = loose.slice(0, -1);
        if (!/[ㄱ-ㅎ]/.test(prefix)) {
          trailingJamo = { prefix, jamo: loose.slice(-1) };
        }
      }
      const numBare = /^\d+$/.test(loose) ? loose : '';
      const unitMatch = /^(\d+)[장번]$/.exec(loose);
      const numUnit = unitMatch ? unitMatch[1] : '';
      return {
        raw: tok,
        lower,
        clean,
        loose,
        isPureChosung,
        trailingJamo,
        numBare,
        numUnit
      };
    });
    const fullLoose = terms.map((t) => t.loose).join('');
    return {
      raw: rawStr,
      terms,
      fullLoose,
      fullIsPureChosung: Boolean(fullLoose) && /^[ㄱ-ㅎ]+$/.test(fullLoose),
      hasTrailingSpace: terms.length > 0 && /\s+$/.test(rawStr)
    };
  }

  function findTrailingJamoIndex(text, prefix, jamo, fromIdx = 0) {
    if (!text || !prefix || !jamo) return -1;
    let idx = text.indexOf(prefix, fromIdx);
    while (idx !== -1) {
      const nextPos = idx + prefix.length;
      if (nextPos < text.length) {
        const nextChar = text.charAt(nextPos);
        if (nextChar === jamo || getChosungChar(text.charCodeAt(nextPos)) === jamo) {
          return idx;
        }
      }
      idx = text.indexOf(prefix, idx + 1);
    }
    return -1;
  }

  function matchTermAgainstField(term, fieldLoose, fieldCho) {
    if (!fieldLoose || !term.loose) return 0;
    const q = term.loose;
    if (fieldLoose === q) return 4;
    if (fieldLoose.startsWith(q) || fieldLoose.includes('|' + q)) return 3;
    if (fieldLoose.includes(q)) return 2;
    if (term.isPureChosung && fieldCho) {
      if (fieldCho === q) return 2.6;
      if (fieldCho.startsWith(q) || fieldCho.includes('|' + q)) return 1.8;
      if (fieldCho.includes(q)) return 1.0;
    } else if (term.trailingJamo) {
      const pos = findTrailingJamoIndex(fieldLoose, term.trailingJamo.prefix, term.trailingJamo.jamo);
      if (pos === 0 || (pos > 0 && fieldLoose.charAt(pos - 1) === '|')) return 2.2;
      if (pos > 0) return 1.5;
    }
    return 0;
  }

  function evaluateLibrarySearch(entry, parsedQuery) {
    if (!parsedQuery || parsedQuery.terms.length === 0) {
      return { matched: true, score: 0 };
    }
    const { terms, fullLoose, fullIsPureChosung } = parsedQuery;
    const singleTerm = terms.length === 1;
    let score = 0;

    for (let i = 0; i < terms.length; i++) {
      const term = terms[i];
      const exactPrimary = Boolean(entry.primaryNum && (term.numBare === entry.primaryNum || term.numUnit === entry.primaryNum));
      const exactSecondary = Boolean(entry.secondaryNum && (term.numBare === entry.secondaryNum || term.numUnit === entry.secondaryNum));
      const partialPrimary = Boolean(entry.primaryNum && term.numBare && !exactPrimary && entry.primaryNum.includes(term.numBare));

      const titleHit = matchTermAgainstField(term, entry.titleLoose, entry.titleCho);
      const catHit = matchTermAgainstField(term, entry.categoryLoose, entry.categoryCho);
      const numLabelHit = !term.numBare ? matchTermAgainstField(term, entry.numLabelLoose, entry.numLabelCho) : 0;
      const lyricsHit = matchTermAgainstField(term, entry.lyricsLoose, entry.lyricsCho);

      if (!exactPrimary && !exactSecondary && !partialPrimary && !titleHit && !catHit && !numLabelHit && !lyricsHit) {
        return null;
      }

      if (exactPrimary) score += singleTerm ? 50000 : 16000;
      else if (exactSecondary) score += singleTerm ? 34000 : 12000;
      else if (partialPrimary) score += singleTerm ? 12000 : 4000;

      if (titleHit >= 4) score += 20000;
      else if (titleHit >= 3) score += 10500;
      else if (titleHit >= 2.2) score += 6500;
      else if (titleHit >= 2) score += 5000;
      else if (titleHit >= 1.8) score += 3500;
      else if (titleHit > 0) score += 2200;

      if (catHit > 0) score += 1800;
      if (numLabelHit > 0) score += 2200;

      if (lyricsHit >= 3) score += 3200;
      else if (lyricsHit >= 2) score += 1200;
      else if (lyricsHit > 0) score += 450;

      if (i === 0 && (exactPrimary || titleHit >= 2)) {
        score += 800;
      }
    }

    if (terms.length >= 2 && fullLoose) {
      if (entry.titleLoose === fullLoose || entry.titleLoose.startsWith(fullLoose) || entry.titleLoose.includes('|' + fullLoose)) {
        score += 24000;
      } else if (entry.titleLoose.includes(fullLoose)) {
        score += 18000;
      } else if (entry.numLabelLoose && entry.numLabelLoose.includes(fullLoose)) {
        score += 20000;
      } else if (entry.lyricsLoose.includes(fullLoose)) {
        score += 5500;
      } else if (fullIsPureChosung && entry.titleCho.includes(fullLoose)) {
        score += 7000;
      }
    }

    return { matched: true, score };
  }

  function getNewHymnSearchIndex(h) {
    let cached = hymnNewSearchCache.get(h);
    if (cached) return cached;
    const slidesArr = Array.isArray(h.slides) && h.slides.length > 0 ? h.slides : (h.versesNew || []);
    const versesOldArr = Array.isArray(h.versesOld) ? h.versesOld : [];
    const numLabelParts = [`새찬송가${h.newNum}장`, `새${h.newNum}장`];
    if (h.oldNum) {
      numLabelParts.push(`통일${h.oldNum}장`, `구${h.oldNum}장`, `구찬송가${h.oldNum}장`);
    }
    cached = buildSearchIndexEntry({
      primaryNum: h.newNum,
      secondaryNum: h.oldNum || '',
      titleParts: [h.title || '', h.firstLine || ''],
      categoryParts: [h.category || ''],
      numLabelParts,
      lyricsParts: [slidesArr.join(''), versesOldArr.join('')]
    });
    hymnNewSearchCache.set(h, cached);
    return cached;
  }

  function getOldHymnSearchIndex(o, linked, saved) {
    if (!saved) {
      const cached = hymnOldSearchCache.get(o);
      if (cached) return cached;
    }
    const numLabelParts = [`구찬송가${o.oldNum}장`, `통일${o.oldNum}장`, `구${o.oldNum}장`];
    if (o.newNum) {
      numLabelParts.push(`새찬송가${o.newNum}장`, `새${o.newNum}장`);
    }
    const lyricsParts = [];
    if (linked && Array.isArray(linked.slides)) lyricsParts.push(linked.slides.join(''));
    if (linked && Array.isArray(linked.versesOld)) lyricsParts.push(linked.versesOld.join(''));
    if (saved && Array.isArray(saved.sections)) {
      lyricsParts.push(saved.sections.map((s) => `${s.lyricsNew || ''} ${s.lyricsOld || ''} ${s.subtitle || ''}`).join(''));
    }
    const entry = buildSearchIndexEntry({
      primaryNum: o.oldNum,
      secondaryNum: o.newNum || '',
      titleParts: [o.oldTitle || '', o.title || '', linked ? (linked.title || '') : '', saved ? (saved.title || '') : ''],
      categoryParts: [o.category || '', linked ? (linked.category || '') : ''],
      numLabelParts,
      lyricsParts
    });
    if (!saved) hymnOldSearchCache.set(o, entry);
    return entry;
  }

  function getResponsiveSearchIndex(r) {
    let cached = responsiveSearchCache.get(r);
    if (cached) return cached;
    const lyricsText = (r.sections || []).map((s) => s.lyricsNew || '').join('');
    cached = buildSearchIndexEntry({
      primaryNum: r.num,
      titleParts: [r.title || ''],
      categoryParts: [r.category || '교독문'],
      numLabelParts: [`교독문${r.num}번`, `${r.num}번`],
      lyricsParts: [lyricsText]
    });
    responsiveSearchCache.set(r, cached);
    return cached;
  }

  function getSectionItemSearchIndex(item, cacheMap) {
    let cached = cacheMap.get(item);
    if (cached) return cached;
    const lyricsText = (item.sections || [])
      .map((s) => [s.name, s.subtitle, s.lyricsNew, s.lyricsOld, s.footnote].filter(Boolean).join(' '))
      .join('');
    cached = buildSearchIndexEntry({
      titleParts: [item.title || ''],
      categoryParts: [item.category || ''],
      lyricsParts: [lyricsText]
    });
    cacheMap.set(item, cached);
    return cached;
  }

  function collectHighlightSpans(text, parsedQuery) {
    if (!text || !parsedQuery || parsedQuery.terms.length === 0) return [];
    const origIdx = [];
    let compactStr = '';
    for (let i = 0; i < text.length; i++) {
      const ch = text.charAt(i);
      if (/\s/.test(ch) || SEARCH_PUNCT_SINGLE_RE.test(ch)) continue;
      compactStr += ch.toLowerCase();
      origIdx.push(i);
    }
    if (!compactStr) return [];

    let compactCho = '';
    const spans = [];
    const pushCompactSpan = (startCompact, len) => {
      if (startCompact < 0 || len <= 0 || startCompact + len > origIdx.length) return;
      spans.push([origIdx[startCompact], origIdx[startCompact + len - 1] + 1]);
    };

    if (parsedQuery.terms.length >= 2 && parsedQuery.fullLoose) {
      const fullIdx = compactStr.indexOf(parsedQuery.fullLoose);
      if (fullIdx !== -1) {
        pushCompactSpan(fullIdx, parsedQuery.fullLoose.length);
      }
    }

    parsedQuery.terms.forEach((term) => {
      if (!term.loose) return;
      let foundDirect = false;
      let from = 0;
      let count = 0;
      while (count < 3) {
        const pos = compactStr.indexOf(term.loose, from);
        if (pos === -1) break;
        pushCompactSpan(pos, term.loose.length);
        foundDirect = true;
        from = pos + term.loose.length;
        count++;
      }
      if (!foundDirect && term.numUnit) {
        const pos = compactStr.indexOf(term.numUnit);
        if (pos !== -1) {
          pushCompactSpan(pos, term.numUnit.length);
          foundDirect = true;
        }
      }
      if (!foundDirect && term.isPureChosung) {
        if (!compactCho) compactCho = getChosungText(compactStr);
        const pos = compactCho.indexOf(term.loose);
        if (pos !== -1) pushCompactSpan(pos, term.loose.length);
      } else if (!foundDirect && term.trailingJamo) {
        const pos = findTrailingJamoIndex(compactStr, term.trailingJamo.prefix, term.trailingJamo.jamo);
        if (pos !== -1) pushCompactSpan(pos, term.loose.length);
      }
    });

    if (spans.length <= 1) return spans;
    spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const merged = [spans[0]];
    for (let i = 1; i < spans.length; i++) {
      const prev = merged[merged.length - 1];
      const cur = spans[i];
      if (cur[0] <= prev[1]) {
        if (cur[1] > prev[1]) prev[1] = cur[1];
      } else {
        merged.push(cur);
      }
    }
    return merged;
  }

  function appendHighlightedText(parentEl, text, parsedQuery) {
    const str = String(text || '');
    const spans = collectHighlightSpans(str, parsedQuery);
    if (spans.length === 0) {
      parentEl.textContent = str;
      return;
    }
    const frag = document.createDocumentFragment();
    let cursor = 0;
    spans.forEach(([start, end]) => {
      if (start > cursor) {
        frag.appendChild(document.createTextNode(str.slice(cursor, start)));
      }
      const mark = document.createElement('mark');
      mark.className = 'lib-search-hit';
      mark.textContent = str.slice(start, end);
      frag.appendChild(mark);
      cursor = end;
    });
    if (cursor < str.length) {
      frag.appendChild(document.createTextNode(str.slice(cursor)));
    }
    parentEl.textContent = '';
    parentEl.appendChild(frag);
  }

  function getMatchedLyricsSnippet(textsArr, parsedQuery, maxLen = 52) {
    const list = (textsArr || []).filter((t) => typeof t === 'string' && t.trim());
    if (list.length === 0) return '';
    if (!parsedQuery || parsedQuery.terms.length === 0) {
      return list[0].replace(/\n/g, ' / ').slice(0, maxLen);
    }
    let bestText = list[0];
    let bestScore = -1;
    for (let i = 0; i < list.length; i++) {
      const loose = normalizeSearchLoose(list[i]);
      if (!loose) continue;
      let cho = '';
      let sc = 0;
      for (let j = 0; j < parsedQuery.terms.length; j++) {
        const term = parsedQuery.terms[j];
        if (term.isPureChosung && !cho) cho = getChosungText(loose);
        const h = matchTermAgainstField(term, loose, cho);
        if (h >= 2) sc += 10;
        else if (h > 0) sc += 3;
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestText = list[i];
      }
    }
    const flat = bestText.replace(/\n+/g, ' / ').replace(/\s{2,}/g, ' ').trim();
    if (flat.length <= maxLen) return flat;
    const spans = collectHighlightSpans(flat, parsedQuery);
    if (spans.length === 0 || spans[0][0] < maxLen - 14) {
      return flat.slice(0, maxLen);
    }
    const start = Math.max(0, spans[0][0] - 12);
    const end = Math.min(flat.length, start + maxLen);
    return (start > 0 ? '…' : '') + flat.slice(start, end) + (end < flat.length ? '…' : '');
  }

  function renderLibrarySearchMeta(parsedQuery, resultCount) {
    if (!elLibrarySearchMeta) return;
    if (!parsedQuery || parsedQuery.terms.length === 0) {
      elLibrarySearchMeta.hidden = true;
      elLibrarySearchMeta.innerHTML = '';
      return;
    }
    elLibrarySearchMeta.hidden = false;
    elLibrarySearchMeta.innerHTML = '';

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'lib-search-chips';

    parsedQuery.terms.forEach((term, idx) => {
      const chip = document.createElement('span');
      chip.className = 'lib-search-chip';

      const step = document.createElement('span');
      step.className = 'lib-search-chip-step';
      step.textContent = `${idx + 1}차`;
      chip.appendChild(step);

      const val = document.createElement('span');
      val.textContent = term.raw;
      chip.appendChild(val);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'lib-search-chip-del';
      del.setAttribute('aria-label', `${idx + 1}차 검색어 '${term.raw}' 제거`);
      del.textContent = '✕';
      del.addEventListener('click', () => {
        const nextTokens = parsedQuery.terms.filter((_, i) => i !== idx).map((t) => t.raw);
        librarySearchInput.value = nextTokens.join(' ');
        renderLibraryList();
        librarySearchInput.focus();
      });
      chip.appendChild(del);
      chipsWrap.appendChild(chip);
    });

    if (parsedQuery.hasTrailingSpace) {
      const hint = document.createElement('span');
      hint.className = 'lib-search-hint';
      hint.textContent = `➕ ${parsedQuery.terms.length + 1}차 검색어를 이어서 입력하세요`;
      chipsWrap.appendChild(hint);
    } else if (parsedQuery.terms.length === 1) {
      const hint = document.createElement('span');
      hint.className = 'lib-search-hint';
      hint.textContent = '띄어쓰기 후 2차 검색 가능';
      chipsWrap.appendChild(hint);
    }

    const rightWrap = document.createElement('div');
    rightWrap.className = 'lib-search-meta-right';

    const countEl = document.createElement('span');
    countEl.className = 'lib-search-count';
    countEl.textContent = `총 ${resultCount}건`;
    rightWrap.appendChild(countEl);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'lib-search-clear-btn';
    clearBtn.textContent = '✕ 초기화';
    clearBtn.addEventListener('click', () => {
      librarySearchInput.value = '';
      renderLibraryList();
      librarySearchInput.focus();
    });
    rightWrap.appendChild(clearBtn);

    elLibrarySearchMeta.appendChild(chipsWrap);
    elLibrarySearchMeta.appendChild(rightWrap);
  }

  function renderLibraryList() {
    const parsedQuery = parseLibrarySearchQuery(librarySearchInput.value);
    const isSearching = parsedQuery.terms.length > 0;
    libraryListContainer.innerHTML = '';
    renderLibraryRangeBar(activeLibTab === 'hymns-old', isSearching);

    let rows = [];

    if (activeLibTab === 'hymns-new') {
      const hymns = getNewHymnsDb().slice().sort((a, b) => a.newNum - b.newNum);
      let filtered = [];
      if (!isSearching) {
        filtered = hymns.filter((h) => inSelectedRange(h.newNum));
      } else {
        const scored = [];
        hymns.forEach((h) => {
          const res = evaluateLibrarySearch(getNewHymnSearchIndex(h), parsedQuery);
          if (res) scored.push({ item: h, score: res.score });
        });
        scored.sort((a, b) => (b.score - a.score) || (a.item.newNum - b.item.newNum));
        filtered = scored.map((x) => x.item);
      }

      rows = filtered.map((h) => {
        const slidesArr = Array.isArray(h.slides) && h.slides.length > 0 ? h.slides : (h.versesNew || []);
        const versesOldArr = Array.isArray(h.versesOld) ? h.versesOld : [];
        const sheetsArr = Array.isArray(h.sheets) ? h.sheets : [];
        const hasSheets = sheetsArr.length > 0;
        const oldTag = h.oldNum ? ` (통일 ${h.oldNum}장)` : '';
        const fullTitle = `새찬송가 ${h.newNum}장${oldTag} - ${h.title}`;
        const preview = getMatchedLyricsSnippet(
          versesOldArr.length > 0 ? slidesArr.concat(versesOldArr) : slidesArr,
          parsedQuery,
          52
        );

        const verseCount = Array.isArray(h.verseStarts) ? h.verseStarts.length : 0;
        const countTag = verseCount >= 2 ? `${verseCount}절 · ${slidesArr.length}슬라이드` : `${slidesArr.length}슬라이드`;

        return {
          matchId: 'hymn_new_' + h.newNum,
          title: fullTitle,
          sub: `${hasSheets ? '🖼️ 예배 화보 악보+가사' : '✅ 가사 수록'} (${countTag}) · ${preview}`,
          sheetLabel: hasSheets ? '📝 가사만' : '',
          onSheetAdd: hasSheets ? (btn) => {
            const sections = buildSectionsFromHymnSlides(slidesArr, h.versesOld, sheetsArr, h.verseStarts);
            addFromLibraryModal({
              id: 'hymn_new_' + h.newNum,
              title: fullTitle,
              category: '새찬송가',
              layoutType: 'text',
              hymnVersion: 'new',
              sections
            }, btn, false);
          } : null,
          actionLabel: hasSheets ? '🖼️ 예배 화보 추가' : '+ 가사 추가',
          onAdd: (btn) => {
            const sections = buildSectionsFromHymnSlides(slidesArr, h.versesOld, sheetsArr, h.verseStarts);
            if (hasSheets) {
              sections.forEach((s) => { if (s.slideImage) { s.displayType = 'image'; s.imageTheme = 'normal'; } });
            }
            addFromLibraryModal({
              id: 'hymn_new_' + h.newNum,
              title: fullTitle,
              category: '새찬송가',
              layoutType: 'text',
              hymnVersion: 'new',
              sections
            }, btn, hasSheets);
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
      const extraCustomOldScored = [];
      state.customSongs.forEach((s) => {
        if (s.category !== '구찬송가' || /^hymn_old_\d+$/.test(s.id || '')) return;
        const res = isSearching ? evaluateLibrarySearch(getSectionItemSearchIndex(s, customSongSearchCache), parsedQuery) : { matched: true, score: 0 };
        if (res) extraCustomOldScored.push({ item: s, score: res.score });
      });
      if (isSearching) extraCustomOldScored.sort((a, b) => b.score - a.score);
      extraCustomOldScored.forEach(({ item: s }) => {
        const secTexts = (s.sections || []).map((sec) => sec.lyricsNew || sec.lyricsOld || '').filter(Boolean);
        const snippet = isSearching ? getMatchedLyricsSnippet(secTexts, parsedQuery, 44) : '';
        rows.push({
          matchId: s.id || '',
          title: s.title,
          sub: `⭐ 우리 교회 저장 구찬송가 (${(s.sections || []).length}슬라이드)` + (snippet ? ` · ${snippet}` : ''),
          actionLabel: '+ 순서에 추가',
          onAdd: (btn) => {
            addFromLibraryModal(s, btn, false);
          }
        });
      });

      // 2) 통일찬송가 1~558장 전체 표시 (검색어 없으면 선택한 구간 전체 표시, 120개 제한 제거!)
      let filteredOld = [];
      if (!isSearching) {
        filteredOld = old558.filter((o) => inSelectedRange(o.oldNum));
      } else {
        const scoredOld = [];
        old558.forEach((o) => {
          const linked = o.newNum ? newMap.get(o.newNum) : null;
          const saved = customById.get('hymn_old_' + o.oldNum);
          const res = evaluateLibrarySearch(getOldHymnSearchIndex(o, linked, saved), parsedQuery);
          if (res) scoredOld.push({ item: o, score: res.score });
        });
        scoredOld.sort((a, b) => (b.score - a.score) || (a.item.oldNum - b.item.oldNum));
        filteredOld = scoredOld.map((x) => x.item);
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
          const savedSnippet = isSearching
            ? getMatchedLyricsSnippet((savedCustom.sections || []).map((sec) => sec.lyricsNew || sec.lyricsOld || ''), parsedQuery, 40)
            : '';
          subText = `⭐ 우리 교회 수정본 저장됨 (${(savedCustom.sections || []).length}슬라이드)` + (savedSnippet ? ` · ${savedSnippet}` : '');
        } else if (hasOldVerses && linkedSlides.length > 0) {
          const snippet = getMatchedLyricsSnippet(linkedNew.versesOld.concat(linkedSlides), parsedQuery, 44);
          subText = `${linkedSheets.length > 0 ? '🎼 구가사+악보' : '✅ 구가사 수록'} (${oldCountTag}) · ${snippet}`;
        } else if (linkedSlides.length > 0) {
          const snippet = getMatchedLyricsSnippet(linkedSlides, parsedQuery, 44);
          subText = `${linkedSheets.length > 0 ? '🎼 가사+악보 연동' : '✅ 가사 연동'} (${oldCountTag} · 새 ${o.newNum}장) · ${snippet}`;
        } else {
          subText = `구찬송가 전용 (${o.category || '찬송가'}) · 새찬송가 미수록 — 클릭해 가사 입력·저장`;
        }

        const buildOldHymnItem = (startAsSheet = false) => {
          if (savedCustom) {
            const copy = clone(savedCustom);
            repairTruncatedHymnItem(copy);
            (copy.sections || []).forEach((s) => {
              if (startAsSheet) {
                if (s.slideImage) s.displayType = 'image';
              } else if (s.lyricsNew || s.lyricsOld) {
                s.displayType = 'text';
              }
            });
            if (startAsSheet && hasOldVerses) {
              copy.hymnVersion = 'new';
            } else if (!startAsSheet && hasOldVerses) {
              copy.hymnVersion = 'old';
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
            // 공식 4K 악보는 새가사 음절 기준이므로 악보 모드 시 'new'로 일치시키고, 가사만 모드 시 구가사('old') 즉시 표시
            hymnVersion: (hasOldVerses && !startAsSheet) ? 'old' : 'new',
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
          sheetLabel: hasLyrics && hasOldSheets ? '📝 가사만' : '',
          onSheetAdd: hasLyrics && hasOldSheets ? (btn) => {
            const item = buildOldHymnItem(false);
            addFromLibraryModal(item, btn, false);
          } : null,
          actionLabel: hasLyrics ? (hasOldSheets ? '🖼️ 예배 화보 추가' : '+ 가사 추가') : '✎ 가사 입력 후 추가',
          secondaryLabel: hasLyrics ? '✎ 수정' : '',
          onSecondary: hasLyrics ? openOldEditor : null,
          onAdd: (btn) => {
            if (savedCustom || linkedSlides.length > 0) {
              const item = buildOldHymnItem(hasOldSheets);
              if (hasOldSheets && Array.isArray(item.sections)) {
                item.sections.forEach((s) => { if (s.slideImage) s.imageTheme = 'normal'; });
              }
              addFromLibraryModal(item, btn, hasOldSheets);
            } else {
              openOldEditor();
            }
          }
        });
      });
    } else if (activeLibTab === 'responsive') {
      const respList = window.CHURCH_RESPONSIVE_READINGS || [];
      let filtered = respList;
      if (isSearching) {
        const scored = [];
        respList.forEach((r) => {
          const res = evaluateLibrarySearch(getResponsiveSearchIndex(r), parsedQuery);
          if (res) scored.push({ item: r, score: res.score });
        });
        scored.sort((a, b) => (b.score - a.score) || (a.item.num - b.item.num));
        filtered = scored.map((x) => x.item);
      }
      rows = filtered.slice(0, 140).map((r) => {
        const snippet = getMatchedLyricsSnippet((r.sections || []).map((s) => s.lyricsNew || ''), parsedQuery, 52);
        return {
          matchId: r.id || '',
          title: r.title,
          sub: `✅ 공식 교독문 (${r.sections.length}단락 · 인도자/회중 자동 구분) · ${snippet}`,
          actionLabel: '+ 순서에 추가',
          onAdd: (btn) => {
            addFromLibraryModal(r, btn, false);
          }
        };
      });
    } else if (activeLibTab === 'custom') {
      let filteredCustom = state.customSongs;
      if (isSearching) {
        const scored = [];
        state.customSongs.forEach((s, idx) => {
          const res = evaluateLibrarySearch(getSectionItemSearchIndex(s, customSongSearchCache), parsedQuery);
          if (res) scored.push({ item: s, score: res.score, idx });
        });
        scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
        filteredCustom = scored.map((x) => x.item);
      }
      rows = filteredCustom.map((s) => {
        const secTexts = (s.sections || []).map((sec) => [sec.subtitle, sec.lyricsNew, sec.lyricsOld].filter(Boolean).join(' ')).filter(Boolean);
        const snippet = isSearching ? getMatchedLyricsSnippet(secTexts, parsedQuery, 48) : '';
        return {
          matchId: s.id || '',
          title: s.title,
          sub: `${s.category || '찬양'} · ${(s.sections || []).length}절 (내 교회 보관함)` + (snippet ? ` · ${snippet}` : ''),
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
        };
      });
    } else if (activeLibTab === 'templates') {
      const tpls = window.WORSHIP_TEMPLATES || [];
      let filteredTpls = tpls;
      if (isSearching) {
        const scored = [];
        tpls.forEach((t, idx) => {
          const res = evaluateLibrarySearch(getSectionItemSearchIndex(t, templateSearchCache), parsedQuery);
          if (res) scored.push({ item: t, score: res.score, idx });
        });
        scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
        filteredTpls = scored.map((x) => x.item);
      }
      rows = filteredTpls.map((t) => {
        const secTexts = (t.sections || []).map((sec) => [sec.subtitle, sec.lyricsNew, sec.lyricsOld].filter(Boolean).join(' ')).filter(Boolean);
        const snippet = isSearching ? getMatchedLyricsSnippet(secTexts, parsedQuery, 48) : '';
        return {
          matchId: t.id || '',
          title: t.title,
          sub: `${t.category} · ${t.sections.length}개 슬라이드` + (snippet ? ` · ${snippet}` : ''),
          actionLabel: '+ 순서에 추가',
          onAdd: (btn) => {
            addFromLibraryModal(t, btn, false);
          }
        };
      });
    }

    renderLibrarySearchMeta(parsedQuery, rows.length);

    if (rows.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding: 28px; text-align: center; color: #94a3b8; font-size: 13px;';
      if (activeLibTab === 'custom' && state.customSongs.length === 0 && !isSearching) {
        empty.textContent = '내 교회 보관함이 비어 있습니다. 자막 작성이나 PPT 불러오기 시 [내 교회 보관함에도 함께 저장]을 체크하면 여기에 누적됩니다.';
      } else if (isSearching && parsedQuery.terms.length >= 2) {
        empty.textContent = `모든 검색어(${parsedQuery.terms.map((t) => `'${t.raw}'`).join(' + ')})를 함께 포함하는 곡이 없습니다.`;
      } else {
        empty.textContent = '검색 결과가 없습니다.';
      }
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
      if (isSearching) appendHighlightedText(t, r.title, parsedQuery);
      else t.textContent = r.title;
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
      if (isSearching) appendHighlightedText(s, r.sub, parsedQuery);
      else s.textContent = r.sub;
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
        const isDistinctForegroundOrRender = hasImg && (sl.isBridgeExactRender || !sl.bgImage || sl.slideImage !== sl.bgImage);
        return {
          name: sl.name,
          displayType: 'text',
          lyricsNew: sl.lyricsNew,
          slideImage: isDistinctForegroundOrRender ? sl.slideImage : '',
          imageKey: isDistinctForegroundOrRender ? (sl.imageKey || '') : '',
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
     14. 예배 순서 JSON & 전체 데이터(보관함·화보·설정) 백업 / 복원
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

  function exportFullBackupJson() {
    const cleanScreenSettings = Object.assign({}, state.screenSettings);
    delete cleanScreenSettings.activeCustomSheetBg;
    const payload = {
      app: 'ChurchLyricsLive',
      backupType: 'full',
      version: 2,
      exportedAt: new Date().toISOString(),
      appMode: state.appMode,
      screenSettings: cleanScreenSettings,
      customSongs: state.customSongs || [],
      customWorshipBgs: state.customWorshipBgs || [],
      pptLabelMemory: pptLabelMemory || {},
      queue: state.queue || []
    };
    const filename = `주찬양_전체백업_${window.ChurchStorage.formatDateStamp()}.json`;
    window.ChurchStorage.downloadJsonFile(payload, filename);
    showToast(`📦 전체 백업 저장 완료! (보관함 ${payload.customSongs.length}곡 · 추가 화보 ${payload.customWorshipBgs.length}장 · 순서 ${payload.queue.length}개)`);
  }

  async function restoreFullBackupObject(parsed) {
    const isValidSongObj = (it) => Boolean(it && typeof it === 'object' && Array.isArray(it.sections) && it.sections.length > 0);
    const songs = Array.isArray(parsed.customSongs) ? parsed.customSongs.filter((s) => s && s.id && isValidSongObj(s)) : [];
    const bgs = Array.isArray(parsed.customWorshipBgs) ? parsed.customWorshipBgs.filter((b) => b && b.id && b.src) : [];
    const qList = Array.isArray(parsed.queue) ? parsed.queue.filter(isValidSongObj) : [];
    const hasSettings = Boolean(parsed.screenSettings && typeof parsed.screenSettings === 'object');

    const ok = await askConfirm({
      title: '📂 전체 데이터 백업 복원',
      targetName: `내 교회 보관함 ${songs.length}곡 · 추가 화보 ${bgs.length}장 · 예배 순서 ${qList.length}개`,
      message: '내 교회 보관함과 추가 예배 화보는 기존 데이터와 안전하게 병합되며,\n화면 설정과 예배 순서가 백업 내용으로 복원됩니다. 진행할까요?',
      confirmLabel: '📂 복원하기'
    });
    if (!ok) return;

    const remaster = window.ChurchSheetRemaster;
    const normalizeLegacySheetThemes = (it) => {
      if (!remaster || !it || !Array.isArray(it.sections)) return;
      it.sections.forEach((sec) => {
        if (sec.slideImage && remaster.isBuiltInSheetUrl(sec.slideImage) && (sec.imageTheme === 'dark-sheet' || sec.imageTheme === 'warm-sheet')) {
          sec.imageTheme = 'normal';
        }
      });
    };

    // 1) 내 교회 보관함 병합 저장
    for (const song of songs) {
      const safeSong = clone(song);
      repairTruncatedHymnItem(safeSong);
      normalizeLegacySheetThemes(safeSong);
      await window.ChurchStorage.saveCustomSong(safeSong);
      const idx = state.customSongs.findIndex((x) => x.id === safeSong.id);
      if (idx >= 0) state.customSongs[idx] = safeSong;
      else state.customSongs.unshift(safeSong);
    }

    // 2) 추가 예배 화보 병합 저장
    if (bgs.length > 0) {
      const existingMap = new Map((state.customWorshipBgs || []).map((b) => [b.id, b]));
      bgs.forEach((b) => {
        existingMap.set(b.id, b);
      });
      state.customWorshipBgs = Array.from(existingMap.values());
      await persistCustomWorshipBgs();
    }

    // 3) 라벨 기억 병합
    if (parsed.pptLabelMemory && typeof parsed.pptLabelMemory === 'object') {
      pptLabelMemory = Object.assign({}, pptLabelMemory, parsed.pptLabelMemory);
      await window.ChurchStorage.kvSet('ppt_label_memory', pptLabelMemory);
    }

    // 4) 화면 설정 & 모드 복원
    if (hasSettings) {
      const merged = Object.assign({}, state.screenSettings, parsed.screenSettings);
      if (merged.sheetStyle === 'dark' || merged.sheetStyle === 'warm') merged.sheetStyle = 'art';
      merged.sheetArtV2Migrated = true;
      merged.sheetArtV3QueueMigrated = true;
      const activeCustom = state.customWorshipBgs.find((b) => b.id === merged.sheetBgPreset) || null;
      merged.activeCustomSheetBg = activeCustom
        ? { id: activeCustom.id, name: activeCustom.name, mode: activeCustom.mode, src: activeCustom.src }
        : null;
      state.screenSettings = merged;
    }
    if (parsed.appMode === 'full' || parsed.appMode === 'simple') {
      state.appMode = parsed.appMode;
    }
    if (remaster && remaster.clearRenderedCache) {
      remaster.clearRenderedCache();
    }
    persistSettings();

    // 5) 예배 순서 복원 (즉시 영구 저장 보장)
    if (qList.length > 0) {
      state.queue = qList.map((it) => Object.assign({}, clone(it), { queueId: it.queueId || queueItemId() }));
      state.queue.forEach((it) => {
        repairTruncatedHymnItem(it);
        normalizeLegacySheetThemes(it);
      });
      state.viewingItemIndex = 0;
      state.liveItemIndex = -1;
      state.liveSlideIndex = -1;
      clearTimeout(saveQueueTimer);
      await window.ChurchStorage.kvSet('cuesheet', state.queue);
    }

    setAppMode(state.appMode, false);
    syncSettingsUI();
    updateLibraryCounts();
    renderQueue();
    renderDeck();
    broadcastCurrentLiveSlide();
    showToast(`✅ 전체 백업 복원 완료! (보관함 ${songs.length}곡 · 화보 ${bgs.length}장 · 순서 ${qList.length}개)`);
  }

  async function handleImportFullBackupJson(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') {
        showToast('⚠️ 올바른 백업 JSON 파일이 아닙니다.');
        return;
      }
      if (parsed.backupType === 'full' || Array.isArray(parsed.customSongs) || Array.isArray(parsed.customWorshipBgs)) {
        await restoreFullBackupObject(parsed);
        return;
      }
      // 일반 예배 순서 파일이면 자동으로 순서 복원으로 안내 처리
      await handleImportCueSheetJson(file);
    } catch (_) {
      showToast('⚠️ 백업 JSON 파일을 읽지 못했습니다.');
    }
  }

  async function handleImportCueSheetJson(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && parsed.backupType === 'full') {
        await restoreFullBackupObject(parsed);
        return;
      }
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
     14-B. 예배 현장 제어: 긴급 한 줄 알림 배너 & 예배 시작 전 대기 화면(카운트다운)
     ======================================================================== */
  function syncAlertBannerUI() {
    const snap = getLiveAlertSnapshot();
    const active = snap.active;
    if (elBtnOpenAlertModal) {
      elBtnOpenAlertModal.classList.toggle('is-active', active);
      elBtnOpenAlertModal.textContent = active ? '📣 알림 송출 중' : '📣 긴급 알림';
    }
    if (elBtnQuickStopAlert) {
      elBtnQuickStopAlert.hidden = !active;
    }
    const btnStopInModal = document.getElementById('btnStopAlertBanner');
    if (btnStopInModal) btnStopInModal.disabled = !active;
  }

  function sendUrgentAlert(text, position = 'bottom', durationSec = 30) {
    const clean = String(text || '').trim();
    if (!clean) {
      showToast('⚠️ 송출할 알림 문구를 입력해 주세요.');
      return false;
    }
    clearTimeout(alertConsoleTimer);
    alertConsoleTimer = null;

    const sec = Math.max(0, Number(durationSec) || 0);
    const expiresAtMs = sec > 0 ? (Date.now() + sec * 1000) : 0;
    state.urgentAlert = {
      active: true,
      text: clean,
      position: position === 'top' ? 'top' : 'bottom',
      durationSec: sec,
      expiresAtMs
    };

    if (expiresAtMs > 0) {
      alertConsoleTimer = setTimeout(() => {
        state.urgentAlert.active = false;
        state.urgentAlert.expiresAtMs = 0;
        syncAlertBannerUI();
        broadcastCurrentLiveSlide();
      }, sec * 1000 + 80);
    }

    syncAlertBannerUI();
    broadcaster.send({ type: 'SET_ALERT', urgentAlert: getLiveAlertSnapshot() }, false);
    broadcastCurrentLiveSlide();
    return true;
  }

  function stopUrgentAlert(notify = true) {
    clearTimeout(alertConsoleTimer);
    alertConsoleTimer = null;
    state.urgentAlert.active = false;
    state.urgentAlert.expiresAtMs = 0;
    syncAlertBannerUI();
    broadcaster.send({ type: 'SET_ALERT', urgentAlert: { active: false } }, false);
    broadcastCurrentLiveSlide();
    if (notify) showToast('⏹️ 긴급 알림 배너를 내렸습니다.');
  }

  function openAlertBannerDialog() {
    if (!alertBannerDialog) return;
    const inp = document.getElementById('alertMsgInput');
    if (inp && state.urgentAlert.text) inp.value = state.urgentAlert.text;
    draftAlertPosition = state.urgentAlert.position === 'top' ? 'top' : 'bottom';
    draftAlertDurationSec = Number(state.urgentAlert.durationSec ?? 30);
    document.querySelectorAll('#alertPositionRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.alertPos === draftAlertPosition);
    });
    document.querySelectorAll('#alertDurationRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.alertSec) === draftAlertDurationSec);
    });
    if (elAlertDialogStatusMsg) elAlertDialogStatusMsg.hidden = true;
    syncAlertBannerUI();
    alertBannerDialog.showModal();
  }

  function syncWaitScreenUI() {
    const active = Boolean(state.waitScreen && state.waitScreen.active);
    if (elBtnOpenWaitModal) {
      elBtnOpenWaitModal.classList.toggle('is-active', active);
      elBtnOpenWaitModal.textContent = active ? '⏳ 대기 송출 중' : '⏳ 대기 화면';
    }
    if (elBtnQuickStopWait) {
      elBtnQuickStopWait.hidden = !active;
    }
    const btnStopInModal = document.getElementById('btnStopWaitScreen');
    if (btnStopInModal) btnStopInModal.disabled = !active;
  }

  function resolveWaitTargetEpochMs(minutes, targetTimeStr) {
    const tStr = String(targetTimeStr || '').trim();
    if (/^\d{2}:\d{2}$/.test(tStr)) {
      const [hh, mm] = tStr.split(':').map((n) => parseInt(n, 10));
      try {
        if (typeof Temporal !== 'undefined' && Temporal.Now && Temporal.Now.zonedDateTimeISO) {
          const now = Temporal.Now.zonedDateTimeISO();
          let target = now.with({ hour: hh, minute: mm, second: 0, millisecond: 0 });
          if (Temporal.ZonedDateTime.compare(target, now) <= 0) {
            target = target.add({ days: 1 });
          }
          return target.epochMilliseconds;
        }
      } catch (_) {}
      const nowD = new Date();
      const targetD = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), hh, mm, 0, 0);
      if (targetD.getTime() <= nowD.getTime()) {
        targetD.setDate(targetD.getDate() + 1);
      }
      return targetD.getTime();
    }
    const mins = Math.max(1, Number(minutes) || 5);
    return Date.now() + mins * 60 * 1000;
  }

  function startWaitScreen(opts) {
    const mode = opts.mode || 'countdown';
    const targetEpochMs = mode === 'countdown'
      ? resolveWaitTargetEpochMs(opts.minutes, opts.targetTimeStr)
      : 0;
    state.waitScreen = {
      active: true,
      mode,
      badge: opts.badge || (mode === 'countdown' ? '예배 시작 카운트다운' : '예배 안내'),
      title: (opts.title || '').trim() || '하나님께 예배드리는 복된 주일입니다',
      subtitle: (opts.subtitle || '').trim() || '잠시 후 예배가 시작됩니다',
      minutes: Number(opts.minutes) || 5,
      targetEpochMs,
      showClock: opts.showClock !== false
    };
    if (state.isBlank) {
      state.isBlank = false;
      elBtnToggleBlank.classList.remove('active');
    }
    syncWaitScreenUI();
    broadcaster.send({ type: 'SET_WAIT_SCREEN', waitScreen: getLiveWaitSnapshot() }, false);
    broadcastCurrentLiveSlide();
    showToast(mode === 'countdown' ? '⏳ 예배 시작 카운트다운 대기 화면을 송출합니다.' : '⏳ 예배 환영 대기 화면을 송출합니다.');
  }

  function stopWaitScreen(notify = true) {
    state.waitScreen.active = false;
    syncWaitScreenUI();
    broadcaster.send({ type: 'SET_WAIT_SCREEN', waitScreen: { active: false } }, false);
    broadcastCurrentLiveSlide();
    if (notify) showToast('⏹️ 대기 화면을 종료하고 일반 송출로 돌아왔습니다.');
  }

  function openWaitScreenDialog() {
    if (!waitScreenDialog) return;
    const mode = state.waitScreen.mode || 'countdown';
    const mins = Number(state.waitScreen.minutes) || 5;
    draftWaitBadge = state.waitScreen.badge || '주일 예배 안내';
    document.querySelectorAll('#waitModeRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.waitMode === mode);
    });
    document.querySelectorAll('#waitPresetMinRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', parseInt(b.dataset.waitMin || '5', 10) === mins);
    });
    const cdOpts = document.getElementById('waitCountdownOptions');
    if (cdOpts) cdOpts.style.display = mode === 'countdown' ? '' : 'none';
    const titleInp = document.getElementById('waitTitleInput');
    const subInp = document.getElementById('waitSubtitleInput');
    const chkClock = document.getElementById('chkWaitShowClock');
    const timeInp = document.getElementById('waitTargetTimeInput');
    if (titleInp && state.waitScreen.title) titleInp.value = state.waitScreen.title;
    if (subInp && state.waitScreen.subtitle) subInp.value = state.waitScreen.subtitle;
    if (chkClock) chkClock.checked = state.waitScreen.showClock !== false;
    if (timeInp) timeInp.value = '';
    syncWaitScreenUI();
    waitScreenDialog.showModal();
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
    const chkStopEnd = document.getElementById('chkStopAtSongEnd');
    if (chkStopEnd) chkStopEnd.checked = s.stopAtSongEnd !== false;

    const hasCustomBg = Boolean(s.customBgImage);
    document.getElementById('btnClearCustomBg').style.display = hasCustomBg ? '' : 'none';
    document.getElementById('bgDimRow').style.display = hasCustomBg ? 'flex' : 'none';
    document.getElementById('bgDimSlider').value = String(s.bgDim ?? 0.52);
    document.documentElement.style.setProperty('--preview-bg-dim', String(s.bgDim ?? 0.52));

    const sheetStyle = s.sheetStyle === 'bright' ? 'bright' : 'art';
    document.querySelectorAll('#sheetStyleChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.sheetStyle === sheetStyle);
    });
    const sheetLayout = s.sheetLayout || 'stagger';
    document.querySelectorAll('#sheetLayoutChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.sheetLayout === sheetLayout);
    });
    const sheetTitleMode = s.sheetTitleMode || 'first';
    document.querySelectorAll('#sheetTitleModeChipRow .chip-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.sheetTitleMode === sheetTitleMode);
    });
    const chkCounter = document.getElementById('chkShowSlideCounter');
    if (chkCounter) chkCounter.checked = s.showSlideCounter !== false;

    const galleryRow = document.getElementById('sheetBgGalleryRow');
    if (galleryRow) galleryRow.style.display = sheetStyle === 'art' ? 'flex' : 'none';
    const artOptsRow = document.getElementById('sheetArtOptionsRow');
    if (artOptsRow) artOptsRow.style.display = sheetStyle === 'bright' ? 'none' : 'flex';
    renderSheetBgGallery();
    if (worshipBgDialog && worshipBgDialog.open) {
      renderWorshipBgModal();
    }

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

  function syncCustomWorshipBgRegistry() {
    window.CHURCH_CUSTOM_WORSHIP_BACKGROUNDS = Array.isArray(state.customWorshipBgs) ? state.customWorshipBgs : [];
  }

  async function persistCustomWorshipBgs() {
    syncCustomWorshipBgRegistry();
    const ok = await window.ChurchStorage.kvSet('custom_worship_bgs', state.customWorshipBgs);
    if (ok === false) {
      showToast('⚠️ 저장 공간이 부족해 예배 화보를 디스크에 저장하지 못했습니다.');
    }
    return ok !== false;
  }

  function buildNextUsageOrder(presetId) {
    const prev = Array.isArray(state.screenSettings.sheetBgUsageOrder)
      ? state.screenSettings.sheetBgUsageOrder
      : [];
    if (!presetId) return prev.slice();
    return [presetId].concat(prev.filter((id) => id && id !== presetId));
  }

  function sortByUsageOrder(items) {
    const order = Array.isArray(state.screenSettings.sheetBgUsageOrder)
      ? state.screenSettings.sheetBgUsageOrder
      : [];
    if (order.length === 0) return items.slice();
    const rankMap = new Map();
    order.forEach((id, idx) => rankMap.set(id, idx));
    return items
      .map((item, origIdx) => ({
        item,
        origIdx,
        rank: rankMap.has(item.id) ? rankMap.get(item.id) : (10000 + origIdx)
      }))
      .sort((a, b) => (a.rank - b.rank) || (a.origIdx - b.origIdx))
      .map((x) => x.item);
  }

  function getAllSelectableWorshipBgs() {
    const s = state.screenSettings;
    const builtIn = Array.isArray(window.CHURCH_WORSHIP_BACKGROUNDS) ? window.CHURCH_WORSHIP_BACKGROUNDS : [];
    const customList = Array.isArray(state.customWorshipBgs) ? state.customWorshipBgs : [];
    const all = [];
    // 기본 대표 화보 + 확장 성탄 화보 + 사용자 추가 화보 + 내 사진/단색
    builtIn.forEach((bg) => all.push(bg));
    customList.forEach((bg) => all.push(bg));
    if (s.customBgImage) {
      all.push({
        id: 'custom',
        name: '내 사진',
        subtitle: '직접 선택한 교회 배경 그림',
        mode: 'bright',
        src: s.customBgImage,
        isChurchPhoto: true
      });
    }
    all.push({
      id: 'solid',
      name: '🌙 단색',
      subtitle: '배경 사진 없는 깔끔한 어두운 단색',
      mode: 'night',
      src: '',
      isSolid: true
    });
    return sortByUsageOrder(all);
  }

  function selectWorshipBgPreset(presetId, toastText) {
    const customHit = (state.customWorshipBgs || []).find((b) => b.id === presetId) || null;
    clearBuiltInSheetOverridesInQueue();
    applySettingsChange({
      sheetStyle: 'art',
      sheetBgPreset: presetId,
      sheetBgUsageOrder: buildNextUsageOrder(presetId),
      activeCustomSheetBg: customHit ? { id: customHit.id, name: customHit.name, mode: customHit.mode, src: customHit.src } : null
    }, true);
    if (toastText) showToast(toastText);
  }

  function renderSheetBgGallery() {
    const el = document.getElementById('sheetBgGallery');
    if (!el) return;
    const s = state.screenSettings;
    const sheetStyle = s.sheetStyle === 'bright' ? 'bright' : 'art';
    const curPreset = s.sheetBgPreset || 'embrace_cross';
    const allOrdered = getAllSelectableWorshipBgs();
    const topEight = allOrdered.slice(0, 8);

    el.innerHTML = '';

    // 우측 패널에는 최근 선택(사용)한 최우선 순으로 8종을 깔끔하게 진열
    topEight.forEach((bg) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isNightBg = bg.mode === 'night';
      const isActive = sheetStyle === 'art' && curPreset === bg.id;
      btn.className = 'bg-preset-tile' + (isActive ? ' active' : '');

      if (bg.isSolid) {
        btn.title = '배경 사진 없이 깔끔한 어두운 단색 테마 위에 차분한 악보만 표시합니다';
        const solidBg = document.createElement('div');
        solidBg.className = 'bg-preset-tile-solid';
        btn.appendChild(solidBg);
      } else {
        btn.title = `${bg.name} — ${bg.subtitle || ''}${isNightBg ? ' (밤 예배용 화보)' : ' (따뜻한 밝은 화보)'}`;
        const img = document.createElement('img');
        img.className = 'bg-preset-tile-img';
        img.src = bg.src;
        img.alt = bg.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        btn.appendChild(img);

        if (isNightBg) {
          const badge = document.createElement('span');
          badge.className = 'bg-preset-badge-night';
          badge.textContent = '🌙';
          badge.setAttribute('aria-hidden', 'true');
          btn.appendChild(badge);
        }
      }

      const lbl = document.createElement('span');
      lbl.className = 'bg-preset-tile-label';
      lbl.textContent = bg.name;
      btn.appendChild(lbl);

      btn.addEventListener('click', () => {
        const msg = bg.isSolid
          ? '🌙 깔끔한 어두운 단색 배경 악보로 전환했습니다.'
          : bg.isChurchPhoto
            ? '🖼️ 등록하신 교회 배경 사진을 악보 화보에 적용했습니다.'
            : `🖼️ 모든 찬송가 화보를 [${bg.name}${bg.subtitle ? ' · ' + bg.subtitle : ''}]로 바꿨습니다.`;
        selectWorshipBgPreset(bg.id, msg);
      });

      el.appendChild(btn);
    });

    // 확장 버튼 카운트 (8개 슬롯 외 추가 보유 배경 수 표시)
    const hiddenCount = Math.max(0, allOrdered.length - topEight.length);
    if (elBtnOpenWorshipBgModal) {
      elBtnOpenWorshipBgModal.textContent = hiddenCount > 0 ? `➕ 더보기 · +${hiddenCount}` : '➕ 배경 추가';
    }
    const visibleIds = new Set(topEight.map((b) => b.id));
    const activeOutside = !visibleIds.has(curPreset) ? (allOrdered.find((b) => b.id === curPreset) || null) : null;
    if (elBtnActiveCustomBgPill && elActiveCustomBgPillText) {
      if (sheetStyle === 'art' && activeOutside) {
        const toneIcon = activeOutside.mode === 'night' ? '🌙' : '☀️';
        elActiveCustomBgPillText.textContent = `적용 중: ${toneIcon} ${activeOutside.name}`;
        elBtnActiveCustomBgPill.hidden = false;
      } else {
        elBtnActiveCustomBgPill.hidden = true;
      }
    }
  }

  function analyzeAndOptimizeWorshipBg(file, toneChoice = 'auto') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('파일을 읽지 못했습니다.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('지원하지 않는 이미지 형식입니다.'));
        img.onload = () => {
          const srcW = img.naturalWidth || img.width || 1920;
          const srcH = img.naturalHeight || img.height || 1080;
          const scale = Math.min(1, 1920 / srcW, 1080 / srcH);
          const tw = Math.max(1, Math.round(srcW * scale));
          const th = Math.max(1, Math.round(srcH * scale));

          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, tw, th);

          // 악보가 놓이는 상단 62% 평균 명도를 분석해 자동 톤 결정
          let detectedMode = 'bright';
          if (toneChoice === 'night' || toneChoice === 'bright') {
            detectedMode = toneChoice;
          } else {
            try {
              const sCanvas = document.createElement('canvas');
              sCanvas.width = 64;
              sCanvas.height = 36;
              const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
              sCtx.drawImage(canvas, 0, 0, 64, 36);
              const px = sCtx.getImageData(0, 0, 64, 22).data;
              sCanvas.width = 0;
              sCanvas.height = 0;
              let lumSum = 0;
              let cnt = 0;
              for (let i = 0; i < px.length; i += 4) {
                lumSum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
                cnt++;
              }
              const avgLum = cnt > 0 ? lumSum / cnt : 160;
              detectedMode = avgLum < 118 ? 'night' : 'bright';
            } catch (_) {
              detectedMode = 'bright';
            }
          }

          let dataUrl = '';
          try {
            dataUrl = canvas.toDataURL('image/webp', 0.84);
            if (!dataUrl.startsWith('data:image/webp')) {
              dataUrl = canvas.toDataURL('image/jpeg', 0.86);
            }
          } catch (_) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.86);
          }
          canvas.width = 0;
          canvas.height = 0;

          resolve({ src: dataUrl, mode: detectedMode });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function addCustomWorshipBackgrounds(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.type && f.type.startsWith('image/'));
    if (files.length === 0) return;

    const customNameRaw = worshipBgNameInput ? worshipBgNameInput.value.trim() : '';
    const addedItems = [];

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const processed = await analyzeAndOptimizeWorshipBg(f, pendingWorshipBgTone);
        const baseName = (f.name || '내 예배 화보').replace(/\.[^.]+$/, '').trim() || '내 예배 화보';
        const finalName = customNameRaw
          ? (files.length > 1 ? `${customNameRaw} ${i + 1}` : customNameRaw)
          : baseName;
        const item = {
          id: 'user_bg_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
          name: finalName.slice(0, 28),
          subtitle: processed.mode === 'night' ? '내 밤 예배 화보' : '내 밝은 예배 화보',
          mode: processed.mode,
          src: processed.src,
          isCustom: true,
          createdAt: Date.now()
        };
        state.customWorshipBgs.unshift(item);
        addedItems.push(item);
      } catch (err) {
        console.error(err);
      }
    }

    if (addedItems.length === 0) {
      showToast('⚠️ 선택한 이미지를 불러오지 못했습니다.');
      return;
    }

    if (worshipBgNameInput) worshipBgNameInput.value = '';
    await persistCustomWorshipBgs();
    const first = addedItems[0];
    selectWorshipBgPreset(
      first.id,
      addedItems.length === 1
        ? `✨ [${first.name}] 예배 화보를 추가하고 즉시 적용했습니다.`
        : `✨ 예배 화보 ${addedItems.length}장을 추가하고 [${first.name}]을 적용했습니다.`
    );
    renderWorshipBgModal();
  }

  function renderWorshipBgModal() {
    if (!elCustomWorshipBgGrid || !elBuiltinWorshipBgGrid) return;
    const s = state.screenSettings;
    const curPreset = s.sheetBgPreset || 'embrace_cross';
    const isArt = s.sheetStyle !== 'bright';
    const customList = sortByUsageOrder(state.customWorshipBgs || []);
    const builtInList = Array.isArray(window.CHURCH_WORSHIP_BACKGROUNDS) ? window.CHURCH_WORSHIP_BACKGROUNDS : [];
    const builtInPlusSolid = sortByUsageOrder(
      builtInList.concat([{
        id: 'solid',
        name: '🌙 단색',
        subtitle: '배경 사진 없이 깔끔한 어두운 단색 배경',
        mode: 'night',
        src: '',
        isSolid: true
      }])
    );

    if (elCntCustomWorshipBgs) elCntCustomWorshipBgs.textContent = String(customList.length);
    const elCntBuiltin = document.getElementById('cntBuiltinWorshipBgs');
    if (elCntBuiltin) elCntBuiltin.textContent = String(builtInPlusSolid.length);

    elCustomWorshipBgGrid.innerHTML = '';
    if (customList.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'worship-bg-empty';
      empty.textContent = '아직 추가한 예배 화보가 없습니다. 위 [📁 사진 선택해서 추가] 버튼으로 원하는 배경 사진을 등록해 보세요.';
      elCustomWorshipBgGrid.appendChild(empty);
    } else {
      customList.forEach((bg) => {
        const isActive = isArt && curPreset === bg.id;
        const card = document.createElement('div');
        card.className = 'worship-bg-modal-card' + (isActive ? ' active' : '');

        const thumbBtn = document.createElement('button');
        thumbBtn.type = 'button';
        thumbBtn.className = 'worship-bg-modal-thumb';
        thumbBtn.title = `${bg.name} 적용`;
        const img = document.createElement('img');
        img.src = bg.src;
        img.alt = bg.name;
        img.loading = 'lazy';
        thumbBtn.appendChild(img);
        if (isActive) {
          const tag = document.createElement('span');
          tag.className = 'worship-bg-modal-active-tag';
          tag.textContent = '✓ 적용 중';
          thumbBtn.appendChild(tag);
        }
        thumbBtn.addEventListener('click', () => {
          selectWorshipBgPreset(bg.id, `🖼️ 내 예배 화보 [${bg.name}]을 적용했습니다.`);
          renderWorshipBgModal();
        });
        card.appendChild(thumbBtn);

        const foot = document.createElement('div');
        foot.className = 'worship-bg-modal-foot';

        const nameEl = document.createElement('span');
        nameEl.className = 'worship-bg-modal-name';
        nameEl.textContent = bg.name;
        nameEl.title = bg.name;
        foot.appendChild(nameEl);

        const actions = document.createElement('div');
        actions.className = 'worship-bg-modal-actions';

        const toneBtn = document.createElement('button');
        toneBtn.type = 'button';
        toneBtn.className = 'worship-bg-mini-btn';
        toneBtn.textContent = bg.mode === 'night' ? '🌙 밤' : '☀️ 밝음';
        toneBtn.title = '클릭하면 검은 악보(☀️ 밝음) ↔ 흰 악보(🌙 밤) 톤을 전환합니다';
        toneBtn.addEventListener('click', async () => {
          bg.mode = bg.mode === 'night' ? 'bright' : 'night';
          bg.subtitle = bg.mode === 'night' ? '내 밤 예배 화보' : '내 밝은 예배 화보';
          await persistCustomWorshipBgs();
          if (state.screenSettings.sheetBgPreset === bg.id) {
            selectWorshipBgPreset(bg.id, `${bg.mode === 'night' ? '🌙 흰 악보(밤)' : '☀️ 검은 악보(밝음)'} 톤으로 바꿨습니다.`);
          } else {
            renderSheetBgGallery();
          }
          renderWorshipBgModal();
        });
        actions.appendChild(toneBtn);

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'worship-bg-mini-btn danger';
        delBtn.textContent = '삭제';
        delBtn.setAttribute('aria-label', `${bg.name} 삭제`);
        delBtn.addEventListener('click', async () => {
          const ok = await askConfirm({
            title: '🗑️ 추가한 예배 화보를 삭제할까요?',
            targetName: bg.name,
            message: '이 예배 화보 배경을 영구 삭제합니다.\n삭제 후에는 복원할 수 없습니다.',
            confirmLabel: '🗑️ 삭제'
          });
          if (!ok) return;
          state.customWorshipBgs = state.customWorshipBgs.filter((x) => x.id !== bg.id);
          if (Array.isArray(state.screenSettings.sheetBgUsageOrder)) {
            state.screenSettings.sheetBgUsageOrder = state.screenSettings.sheetBgUsageOrder.filter((id) => id !== bg.id);
          }
          await persistCustomWorshipBgs();
          if (state.screenSettings.sheetBgPreset === bg.id) {
            selectWorshipBgPreset('embrace_cross', `🗑️ '${bg.name}'을 삭제하고 기본 화보(햇살 십자가)로 돌아왔습니다.`);
          } else {
            renderSheetBgGallery();
            showToast(`🗑️ '${bg.name}' 예배 화보를 삭제했습니다.`);
          }
          renderWorshipBgModal();
        });
        actions.appendChild(delBtn);

        foot.appendChild(actions);
        card.appendChild(foot);
        elCustomWorshipBgGrid.appendChild(card);
      });
    }

    // 기본 예배 화보 (최근 사용 순으로 정렬 — 단색 포함)
    elBuiltinWorshipBgGrid.innerHTML = '';
    builtInPlusSolid.forEach((bg) => {
      const isActive = isArt && curPreset === bg.id;
      const card = document.createElement('div');
      card.className = 'worship-bg-modal-card' + (isActive ? ' active' : '');

      const thumbBtn = document.createElement('button');
      thumbBtn.type = 'button';
      thumbBtn.className = 'worship-bg-modal-thumb';
      thumbBtn.title = bg.isSolid ? '깔끔한 어두운 단색 배경 위에 차분한 악보만 표시' : `${bg.name} — ${bg.subtitle}`;
      if (bg.isSolid) {
        const solidFill = document.createElement('div');
        solidFill.className = 'bg-preset-tile-solid';
        thumbBtn.appendChild(solidFill);
      } else {
        const img = document.createElement('img');
        img.src = bg.src;
        img.alt = bg.name;
        img.loading = 'lazy';
        thumbBtn.appendChild(img);
      }
      if (isActive) {
        const tag = document.createElement('span');
        tag.className = 'worship-bg-modal-active-tag';
        tag.textContent = '✓ 적용 중';
        thumbBtn.appendChild(tag);
      }
      thumbBtn.addEventListener('click', () => {
        const msg = bg.isSolid
          ? '🌙 깔끔한 어두운 단색 배경 악보로 전환했습니다.'
          : `🖼️ 모든 찬송가 화보를 [${bg.name} · ${bg.subtitle}]로 바꿨습니다.`;
        selectWorshipBgPreset(bg.id, msg);
        renderWorshipBgModal();
      });
      card.appendChild(thumbBtn);

      const foot = document.createElement('div');
      foot.className = 'worship-bg-modal-foot';
      const nameEl = document.createElement('span');
      nameEl.className = 'worship-bg-modal-name';
      nameEl.textContent = bg.isSolid ? '🌙 단색' : `${bg.mode === 'night' ? '🌙 ' : ''}${bg.name}`;
      foot.appendChild(nameEl);
      card.appendChild(foot);
      elBuiltinWorshipBgGrid.appendChild(card);
    });
  }

  function openWorshipBgModal() {
    if (!worshipBgDialog) return;
    renderWorshipBgModal();
    worshipBgDialog.showModal();
  }

  function applySettingsChange(patch, refreshDeck = false) {
    const prev = state.screenSettings;
    state.screenSettings = Object.assign({}, prev, patch);
    // 4K 캔버스 캐시 무효화 조건: 스타일·구도·글꼴·크기·외곽선 변경 시 이전 1920×1080 GPU 캐시 즉시 정리
    const cacheInvalidated = (
      prev.sheetLayout !== state.screenSettings.sheetLayout ||
      prev.fontFamily !== state.screenSettings.fontFamily ||
      prev.fontScale !== state.screenSettings.fontScale ||
      prev.textOutline !== state.screenSettings.textOutline ||
      prev.showHeader !== state.screenSettings.showHeader
    );
    if (cacheInvalidated && window.ChurchSheetRemaster && window.ChurchSheetRemaster.clearRenderedCache) {
      window.ChurchSheetRemaster.clearRenderedCache();
    }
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
    document.getElementById('btnClearQueue').addEventListener('click', async () => {
      if (state.queue.length === 0) return;
      const ok = await askConfirm({
        title: '🗑️ 오늘의 예배 순서를 모두 비울까요?',
        targetName: `총 ${state.queue.length}개 항목`,
        message: '현재 목록에 담긴 모든 찬양과 예배 순서를 비웁니다.\n(내 교회 보관함에 저장된 곡은 그대로 유지됩니다.)',
        confirmLabel: '🗑️ 모두 비우기'
      });
      if (!ok) return;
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
      const remaster = window.ChurchSheetRemaster;
      if (!item || !item.sections || !remaster) return;
      const firstImg = item.sections.find((s) => s.displayType === 'image' && s.slideImage && remaster.isBuiltInSheetUrl(s.slideImage));
      if (!firstImg) return;
      const cur = resolveEffectiveSheetStyle(firstImg);
      const next = cur === 'art'
        ? { theme: 'original', toast: '☀️ 이 곡을 밝은 원본 악보로 전환했습니다.' }
        : { theme: 'art-sheet', toast: '🖼️ 이 곡을 예배 화보 4K 악보로 전환했습니다.' };
      item.sections.forEach((s) => {
        if (s.displayType === 'image' && remaster.isBuiltInSheetUrl(s.slideImage)) s.imageTheme = next.theme;
      });
      persistQueueDebounced();
      renderDeck();
      if (state.viewingItemIndex === state.liveItemIndex) broadcastCurrentLiveSlide();
      showToast(next.toast);
    });
    elBtnQuickRenameMode.addEventListener('click', async () => {
      if (state.viewingItemIndex < 0) return;
      const curItem = state.queue[state.viewingItemIndex];
      const entering = !state.isQuickRenameMode;
      const hadChanges = quickRenameDirty;
      state.isQuickRenameMode = entering;
      quickRenameDirty = false;
      renderDeck();
      if (entering) {
        const firstInp = elVerseGrid.querySelector('input[data-quick-rename-idx="0"]');
        if (firstInp) { firstInp.focus(); firstInp.select(); }
        showToast('🏷️ 각 슬라이드 첫 구절을 적고 Enter를 누르세요 (같은 후렴 그림은 자동 동기화됩니다).');
      } else if (hadChanges) {
        if (curItem) {
          saveLabelMemoryForItem(curItem, true);
          await saveToCustomLibrary(curItem);
        }
        showToast('✅ 첫 구절 표시를 저장하고 [내 교회 보관함]에도 자동 반영했습니다!');
      } else {
        showToast('🏷️ 첫 구절 표시 입력을 종료했습니다.');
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
        const nextStyle = btn.dataset.sheetStyle === 'bright' ? 'bright' : 'art';
        // 큐시트 전체 내장 찬송가의 개별 스타일 오버라이드를 해제해 모든 곡에 즉시 일괄 적용 (외부 PPT 원본은 100% 보호!)
        clearBuiltInSheetOverridesInQueue();
        applySettingsChange({ sheetStyle: nextStyle }, true);
        const label = nextStyle === 'art' ? '🖼️ 예배 화보 4K 악보' : '☀️ 밝은 원본 악보';
        showToast(`모든 찬송가 악보를 [${label}]로 변경했습니다.`);
      });
    });

    // 예배 화보 배경 추가 · 관리 모달 이벤트
    if (elBtnOpenWorshipBgModal) {
      elBtnOpenWorshipBgModal.addEventListener('click', openWorshipBgModal);
    }
    if (elBtnActiveCustomBgPill) {
      elBtnActiveCustomBgPill.addEventListener('click', openWorshipBgModal);
    }
    const btnAddWorshipBgFiles = document.getElementById('btnAddWorshipBgFiles');
    if (btnAddWorshipBgFiles && worshipBgFileInput) {
      btnAddWorshipBgFiles.addEventListener('click', () => {
        worshipBgFileInput.value = '';
        worshipBgFileInput.click();
      });
      worshipBgFileInput.addEventListener('change', async () => {
        if (worshipBgFileInput.files && worshipBgFileInput.files.length > 0) {
          await addCustomWorshipBackgrounds(worshipBgFileInput.files);
        }
      });
    }
    document.querySelectorAll('#worshipBgToneChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        pendingWorshipBgTone = btn.dataset.bgTone || 'auto';
        document.querySelectorAll('#worshipBgToneChipRow .chip-btn').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });
    document.querySelectorAll('#sheetLayoutChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        applySettingsChange({ sheetLayout: btn.dataset.sheetLayout || 'stagger' }, true);
      });
    });
    document.querySelectorAll('#sheetTitleModeChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        applySettingsChange({ sheetTitleMode: btn.dataset.sheetTitleMode || 'first' }, true);
      });
    });
    const chkShowSlideCounter = document.getElementById('chkShowSlideCounter');
    if (chkShowSlideCounter) {
      chkShowSlideCounter.addEventListener('change', (e) => {
        applySettingsChange({ showSlideCounter: e.target.checked }, true);
      });
    }
    const sheetBrSlider = document.getElementById('sheetBrightnessSlider');
    if (sheetBrSlider) {
      sheetBrSlider.addEventListener('input', (e) => {
        applySettingsChange({ sheetBrightness: parseFloat(e.target.value) }, false);
      });
    }
    const btnProjectorPreset = document.getElementById('btnProjectorSharpPreset');
    if (btnProjectorPreset) {
      btnProjectorPreset.addEventListener('click', () => {
        applySettingsChange({
          fontFamily: 'sans',
          textOutline: 'bold',
          sheetLayout: 'center',
          fontScale: 1.05,
          sheetBrightness: 1.0,
          showHeader: true
        }, true);
        showToast('📽️ 빔프로젝터 초선명 추천 설정 적용 (고딕 · 굵은 외곽선 · 중앙 크게 · 105%)');
      });
    }
    document.querySelectorAll('#fontChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => applySettingsChange({ fontFamily: btn.dataset.font }, true));
    });
    document.querySelectorAll('#outlineChipRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => applySettingsChange({ textOutline: btn.dataset.outline }, true));
    });
    const fontScaleSliderEl = document.getElementById('fontScaleSlider');
    fontScaleSliderEl.addEventListener('input', (e) => {
      const next = Math.max(0.7, Math.min(1.5, Math.round((parseFloat(e.target.value) || 1.0) * 100) / 100));
      applySettingsChange({ fontScale: next }, false);
      clearTimeout(deckRefreshDebounceTimer);
      deckRefreshDebounceTimer = setTimeout(() => { renderDeck(); }, 90);
    });
    fontScaleSliderEl.addEventListener('change', (e) => {
      const next = Math.max(0.7, Math.min(1.5, Math.round((parseFloat(e.target.value) || 1.0) * 100) / 100));
      clearTimeout(deckRefreshDebounceTimer);
      deckRefreshDebounceTimer = null;
      if (state.screenSettings.fontScale !== next) {
        applySettingsChange({ fontScale: next }, true);
      } else {
        renderDeck();
      }
    });
    document.getElementById('btnFontSmaller').addEventListener('click', () => {
      const cur = Number(state.screenSettings.fontScale) || 1.0;
      const next = Math.max(0.7, Math.round((cur - 0.05) * 100) / 100);
      applySettingsChange({ fontScale: next }, false);
      clearTimeout(deckRefreshDebounceTimer);
      deckRefreshDebounceTimer = setTimeout(() => { renderDeck(); }, 80);
    });
    document.getElementById('btnFontLarger').addEventListener('click', () => {
      const cur = Number(state.screenSettings.fontScale) || 1.0;
      const next = Math.min(1.5, Math.round((cur + 0.05) * 100) / 100);
      applySettingsChange({ fontScale: next }, false);
      clearTimeout(deckRefreshDebounceTimer);
      deckRefreshDebounceTimer = setTimeout(() => { renderDeck(); }, 80);
    });
    document.getElementById('chkShowHeader').addEventListener('change', (e) => {
      applySettingsChange({ showHeader: e.target.checked }, true);
    });
    document.getElementById('chkFadeEnabled').addEventListener('change', (e) => {
      applySettingsChange({ fadeEnabled: e.target.checked }, false);
    });
    const chkStopEndEl = document.getElementById('chkStopAtSongEnd');
    if (chkStopEndEl) {
      chkStopEndEl.addEventListener('change', (e) => {
        applySettingsChange({ stopAtSongEnd: e.target.checked }, false);
        showToast(e.target.checked
          ? '🛡️ 곡 끝에서 다음 순서로 자동 넘어가지 않도록 보호합니다.'
          : '▶ 곡 끝에서 다음 순서로 자동 이동하도록 설정했습니다.');
      });
    }

    // 전체 백업 / 복원 이벤트
    const btnExportFull = document.getElementById('btnExportFullBackup');
    const btnImportFull = document.getElementById('btnImportFullBackup');
    const fullBackupInput = document.getElementById('fullBackupImportInput');
    if (btnExportFull) {
      btnExportFull.addEventListener('click', exportFullBackupJson);
    }
    if (btnImportFull && fullBackupInput) {
      btnImportFull.addEventListener('click', () => {
        fullBackupInput.value = '';
        fullBackupInput.click();
      });
      fullBackupInput.addEventListener('change', () => {
        if (fullBackupInput.files && fullBackupInput.files[0]) {
          handleImportFullBackupJson(fullBackupInput.files[0]);
        }
      });
    }

    // 예배 현장 빠른 제어 (대기 화면 · 긴급 알림) 이벤트
    if (elBtnOpenAlertModal) {
      elBtnOpenAlertModal.addEventListener('click', openAlertBannerDialog);
    }
    if (elBtnQuickStopAlert) {
      elBtnQuickStopAlert.addEventListener('click', () => stopUrgentAlert(true));
    }
    if (elBtnOpenWaitModal) {
      elBtnOpenWaitModal.addEventListener('click', openWaitScreenDialog);
    }
    if (elBtnQuickStopWait) {
      elBtnQuickStopWait.addEventListener('click', () => stopWaitScreen(true));
    }

    document.querySelectorAll('#alertPresetRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = document.getElementById('alertMsgInput');
        if (inp) {
          inp.value = btn.dataset.alertPreset || '';
          inp.focus();
          const bStart = inp.value.indexOf('[');
          const bEnd = inp.value.indexOf(']');
          if (bStart >= 0 && bEnd > bStart) {
            inp.setSelectionRange(bStart, bEnd + 1);
          }
        }
      });
    });
    document.querySelectorAll('#alertPositionRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        draftAlertPosition = btn.dataset.alertPos === 'top' ? 'top' : 'bottom';
        document.querySelectorAll('#alertPositionRow .chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    document.querySelectorAll('#alertDurationRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        draftAlertDurationSec = parseInt(btn.dataset.alertSec || '30', 10);
        document.querySelectorAll('#alertDurationRow .chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    const btnSendAlert = document.getElementById('btnSendAlertBanner');
    const btnStopAlert = document.getElementById('btnStopAlertBanner');
    const alertMsgInput = document.getElementById('alertMsgInput');
    const triggerSendAlert = () => {
      const txt = alertMsgInput ? alertMsgInput.value : '';
      if (sendUrgentAlert(txt, draftAlertPosition, draftAlertDurationSec)) {
        if (alertBannerDialog && alertBannerDialog.open) alertBannerDialog.close();
        showToast('📣 긴급 알림 배너를 송출했습니다.');
      }
    };
    if (btnSendAlert) btnSendAlert.addEventListener('click', triggerSendAlert);
    if (alertMsgInput) {
      alertMsgInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          triggerSendAlert();
        }
      });
    }
    if (btnStopAlert) {
      btnStopAlert.addEventListener('click', () => {
        stopUrgentAlert(false);
        if (alertBannerDialog && alertBannerDialog.open) alertBannerDialog.close();
        showToast('⏹️ 긴급 알림 배너를 내렸습니다.');
      });
    }

    // 대기 화면 / 카운트다운 모달 이벤트
    document.querySelectorAll('#waitModeRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.waitMode || 'countdown';
        document.querySelectorAll('#waitModeRow .chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
        const cdOpts = document.getElementById('waitCountdownOptions');
        if (cdOpts) cdOpts.style.display = nextMode === 'countdown' ? '' : 'none';
      });
    });
    document.querySelectorAll('#waitPresetMinRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#waitPresetMinRow .chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
        const timeInp = document.getElementById('waitTargetTimeInput');
        if (timeInp) timeInp.value = '';
      });
    });
    const waitTimeInpEl = document.getElementById('waitTargetTimeInput');
    if (waitTimeInpEl) {
      waitTimeInpEl.addEventListener('input', () => {
        if (waitTimeInpEl.value) {
          document.querySelectorAll('#waitPresetMinRow .chip-btn').forEach((b) => b.classList.remove('active'));
        }
      });
    }
    document.querySelectorAll('#waitTitlePresetRow .chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        draftWaitBadge = btn.dataset.waitBadge || '예배 안내';
        const titleInp = document.getElementById('waitTitleInput');
        if (titleInp && btn.dataset.waitTitle) titleInp.value = btn.dataset.waitTitle;
      });
    });
    const btnStartWait = document.getElementById('btnStartWaitScreen');
    const btnStopWait = document.getElementById('btnStopWaitScreen');
    if (btnStartWait) {
      btnStartWait.addEventListener('click', () => {
        const activeModeBtn = document.querySelector('#waitModeRow .chip-btn.active');
        const activeMinBtn = document.querySelector('#waitPresetMinRow .chip-btn.active');
        const titleInp = document.getElementById('waitTitleInput');
        const subInp = document.getElementById('waitSubtitleInput');
        const chkClock = document.getElementById('chkWaitShowClock');
        const timeInp = document.getElementById('waitTargetTimeInput');
        startWaitScreen({
          mode: activeModeBtn ? (activeModeBtn.dataset.waitMode || 'countdown') : 'countdown',
          minutes: activeMinBtn ? parseInt(activeMinBtn.dataset.waitMin || '5', 10) : 5,
          targetTimeStr: timeInp ? timeInp.value : '',
          badge: draftWaitBadge || '주일 예배 안내',
          title: titleInp ? titleInp.value : '',
          subtitle: subInp ? subInp.value : '',
          showClock: chkClock ? chkClock.checked : true
        });
        if (waitScreenDialog && waitScreenDialog.open) waitScreenDialog.close();
      });
    }
    if (btnStopWait) {
      btnStopWait.addEventListener('click', () => {
        stopWaitScreen(false);
        if (waitScreenDialog && waitScreenDialog.open) waitScreenDialog.close();
        showToast('⏹️ 대기 화면을 종료했습니다.');
      });
    }

    const bgInput = document.getElementById('customBgInput');
    document.getElementById('btnPickCustomBg').addEventListener('click', () => {
      bgInput.value = '';
      bgInput.click();
    });
    bgInput.addEventListener('change', async () => {
      const file = bgInput.files && bgInput.files[0];
      if (!file) return;
      let dataUrl = '';
      try {
        dataUrl = await window.ChurchImporter.optimizeImageDataUrl(file, 1920, 1080);
      } catch (_) {
        dataUrl = '';
      }
      if (!dataUrl) {
        showToast('⚠️ 선택한 이미지를 읽지 못했습니다. 손상되었거나 지원하지 않는 형식입니다.');
        return;
      }
      applySettingsChange({ customBgImage: dataUrl }, true);
      showToast('🖼️ 교회 배경 이미지를 적용했습니다.');
    });
    document.getElementById('btnClearCustomBg').addEventListener('click', () => {
      const patch = { customBgImage: '' };
      if (state.screenSettings.sheetBgPreset === 'custom') {
        patch.sheetBgPreset = 'embrace_cross';
      }
      applySettingsChange(patch, true);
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

    // 전역 단축키 (입력 필드·모달·Ctrl/Alt/Meta 조합 시 자동 비활성화)
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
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
        btnVer.title = '파일(file://) 직접 열기 모드 · 바탕화면 아이콘 또는 [교회자막_실행.bat]으로 실행하면 교회 보관함·확장모니터 원클릭·자동 업데이트가 활성화됩니다';
        showToast('ℹ️ 파일(file://) 모드로 열렸습니다. 저장된 교회 보관함·확장모니터 송출은 바탕화면 아이콘으로 실행해 주세요.');
      }
      return;
    }

    const isLoopback = window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost';
    const currentPort = window.location.port || '';
    const isFallbackPort = isLoopback && currentPort && currentPort !== '38471';
    if (isFallbackPort) {
      showToast(`⚠️ 보조 포트(${currentPort})로 열렸습니다. 기존 교회 보관함(38471)이 안 보이면 앱을 닫고 바탕화면 아이콘으로 다시 실행해 주세요.`);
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
        const prevApplyLabel = btnVer.textContent;
        btnVer.textContent = '⏳ 적용 중...';
        try {
          const res = await fetch('/api/update/apply', { method: 'POST' });
          const data = await res.json();
          if (data && data.ok && data.applied) {
            btnVer.textContent = '🔄 재시작 중...';
            showToast(`✅ v${data.toVersion} 업그레이드 완료! 브리지 재시작 후 자동으로 새 버전을 불러옵니다...`);
            // 새 로컬 브리지(C# 컴파일 포함 2~5초)가 완전히 다시 뜰 때까지 /api/ping 확인 후 안전 새로고침
            const waitForBridgeAndReload = async () => {
              await new Promise((r) => setTimeout(r, 900));
              for (let attempt = 0; attempt < 36; attempt++) {
                try {
                  const ping = await fetch('/api/ping?t=' + Date.now(), { cache: 'no-store' });
                  if (ping.ok) {
                    window.location.reload();
                    return;
                  }
                } catch (_) {}
                await new Promise((r) => setTimeout(r, 350));
              }
              window.location.reload();
            };
            waitForBridgeAndReload();
            return;
          }
          btnVer.textContent = prevApplyLabel;
          showToast('⚠️ 업데이트 적용 실패: ' + ((data && data.error) || '알 수 없는 오류'));
        } catch (err) {
          btnVer.textContent = prevApplyLabel;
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
        const merged = Object.assign({}, state.screenSettings, savedSettings.screenSettings);
        // 삭제된 스타일(dark/warm)을 'art'(예배 화보)로 부드럽게 통합 (선택했던 밤/단색 화보는 그대로 유지!)
        if (merged.sheetStyle === 'dark' || merged.sheetStyle === 'warm') {
          merged.sheetStyle = 'art';
        }
        // v1.1 업그레이드 1회 마이그레이션: 기존 기본값(dark)을 새 기본값(예배 화보 'art')으로 부드럽게 승격
        if (!savedSettings.screenSettings.sheetArtV2Migrated) {
          merged.sheetStyle = 'art';
          merged.sheetBgPreset = merged.sheetBgPreset || 'embrace_cross';
          merged.sheetLayout = merged.sheetLayout || 'stagger';
          merged.sheetTitleMode = merged.sheetTitleMode || 'first';
          merged.showSlideCounter = merged.showSlideCounter !== false;
          merged.sheetArtV2Migrated = true;
          state.screenSettings = merged;
          persistSettings();
        } else {
          state.screenSettings = merged;
        }
      }
    }

    // 사용자 추가 예배 화보 배경 복원
    const savedCustomBgs = await window.ChurchStorage.kvGet('custom_worship_bgs', []);
    state.customWorshipBgs = Array.isArray(savedCustomBgs) ? savedCustomBgs : [];
    syncCustomWorshipBgRegistry();
    if (!Array.isArray(state.screenSettings.sheetBgUsageOrder)) {
      state.screenSettings.sheetBgUsageOrder = [];
    }
    if (state.screenSettings.sheetBgPreset && state.screenSettings.sheetBgUsageOrder.length === 0 && state.screenSettings.sheetBgPreset !== 'embrace_cross') {
      state.screenSettings.sheetBgUsageOrder = [state.screenSettings.sheetBgPreset];
    }
    const curCustomBgHit = state.customWorshipBgs.find((b) => b.id === state.screenSettings.sheetBgPreset) || null;
    state.screenSettings.activeCustomSheetBg = curCustomBgHit
      ? { id: curCustomBgHit.id, name: curCustomBgHit.name, mode: curCustomBgHit.mode, src: curCustomBgHit.src }
      : null;

    state.customSongs = await window.ChurchStorage.getAllCustomSongs();
    const savedLabelMem = await window.ChurchStorage.kvGet('ppt_label_memory', {});
    if (savedLabelMem && typeof savedLabelMem === 'object') {
      pptLabelMemory = savedLabelMem;
    }
    const savedQueue = await window.ChurchStorage.kvGet('cuesheet', null);

    if (Array.isArray(savedQueue)) {
      state.queue = savedQueue.map((it) => Object.assign({}, it, { queueId: it.queueId || queueItemId() }));
      let repairedAny = false;
      const remaster = window.ChurchSheetRemaster;
      // 기존 v1.0/v1.1.0 업그레이드 PC에서만 1회 실행 (신규 설치 PC의 '가사만' 선택을 덮어쓰지 않도록 보호!)
      const needQueueArtMigration = Boolean(
        savedSettings &&
        savedSettings.screenSettings &&
        !savedSettings.screenSettings.sheetArtV3QueueMigrated
      );
      state.queue.forEach((it) => {
        if (repairTruncatedHymnItem(it)) repairedAny = true;
        if (remaster && Array.isArray(it.sections)) {
          it.sections.forEach((sec) => {
            if (sec.slideImage && remaster.isBuiltInSheetUrl(sec.slideImage)) {
              if (needQueueArtMigration && sec.displayType !== 'image') {
                sec.displayType = 'image';
                repairedAny = true;
              }
              if (sec.imageTheme === 'dark-sheet' || sec.imageTheme === 'warm-sheet' || (needQueueArtMigration && sec.imageTheme && sec.imageTheme !== 'normal')) {
                sec.imageTheme = 'normal';
                repairedAny = true;
              }
            }
          });
        }
      });
      if (needQueueArtMigration) {
        state.screenSettings.sheetArtV3QueueMigrated = true;
        persistSettings();
      }
      if (repairedAny) {
        persistQueueDebounced();
      }
    }

    if (state.queue.length > 0) {
      state.viewingItemIndex = 0;
    }

    setAppMode(state.appMode, false);
    syncSettingsUI();
    syncAlertBannerUI();
    syncWaitScreenUI();
    updateScreenConnectionUI(broadcaster.isConnected);
    updateLibraryCounts();
    renderQueue();
    renderDeck();
    broadcastCurrentLiveSlide();
    initVersionAndUpdateUI();
  }

  init();
})();
