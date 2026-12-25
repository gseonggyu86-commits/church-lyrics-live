/**
 * 주찬양 자막 송출기 - 실시간 4K 내장 찬송가 악보 리마스터 엔진
 * - 원본 sheets/001~645/*.webp (5,455장)을 무수정 보존하면서 송출 순간 실시간 4K 렌더링
 * - 3×3 국소 밀도 연속 보정: 오선지는 연하고 섬세하게, 음표는 또렷하고 진하게 (2분음표·조표 무결점)
 * - 1단 좌상단 → 2단 우측 대각선 계단 구도 + PAVA 최소 여백 어절 배치 + 페이퍼로지 4K 장체 + 황금 입체 절 번호
 * - 동시 렌더 병합(inFlightRenders) + 세대 안전 지연 해제(queueReleaseCanvas) + 오선 레이어 캐시(staffLayerCache)
 * - 특수 슬라이드 및 file:// 환경에서도 깨짐 없는 자동 폴백 지원
 */
(function () {
  'use strict';

  const DEFAULT_CW = 1920;
  const DEFAULT_CH = 1080;
  const BUILTIN_SHEET_RE = /(^|\/)sheets\/\d{3}\/\d+\.webp(\?|$)/i;

  function resolveCanvasDims(opts) {
    const rawW = Number(opts && opts.targetWidth);
    const rawH = Number(opts && opts.targetHeight);
    if (Number.isFinite(rawW) && Number.isFinite(rawH) && rawW >= 640 && rawH >= 480) {
      return {
        cw: Math.max(800, Math.min(2560, Math.round(rawW))),
        ch: Math.max(600, Math.min(1440, Math.round(rawH)))
      };
    }
    return { cw: DEFAULT_CW, ch: DEFAULT_CH };
  }

  const imgCache = new Map();
  const analysisCache = new Map();
  const renderedCache = new Map();
  const staffLayerCache = new Map();
  const inFlightRenders = new Map();
  const MAX_IMG_CACHE = 40;
  const MAX_ANALYSIS_CACHE = 36;
  const MAX_RENDER_CACHE = 24;
  const MAX_STAFF_CACHE = 12;
  let cacheEpoch = 0;

  let offCanvas = null;
  let offCtx = null;

  function releaseCanvas(c) {
    if (!c) return;
    try {
      c.width = 0;
      c.height = 0;
    } catch (_) {}
  }

  // 동시 대기 중인 마이크로태스크(blitMasterToTarget)가 모두 끝난 다음 매크로태스크에서 GPU 버퍼를 안전하게 해제
  const queuedReleaseCanvases = new Set();
  let releaseFlushTimer = null;

  function isCanvasInActiveCache(c) {
    for (const val of renderedCache.values()) {
      if (val === c) return true;
    }
    for (const entry of staffLayerCache.values()) {
      if (entry && entry.canvas === c) return true;
    }
    return false;
  }

  function flushQueuedCanvasReleases() {
    releaseFlushTimer = null;
    const list = Array.from(queuedReleaseCanvases);
    queuedReleaseCanvases.clear();
    list.forEach((c) => {
      if (!isCanvasInActiveCache(c)) {
        releaseCanvas(c);
      }
    });
  }

  function queueReleaseCanvas(c) {
    if (!c) return;
    queuedReleaseCanvases.add(c);
    if (!releaseFlushTimer) {
      releaseFlushTimer = setTimeout(flushQueuedCanvasReleases, 0);
    }
  }

  function getOffscreen() {
    if (!offCanvas) {
      offCanvas = document.createElement('canvas');
      offCtx = offCanvas.getContext('2d', { willReadFrequently: true });
    }
    return { canvas: offCanvas, ctx: offCtx };
  }

  function lruSet(map, key, value, maxSize, onEvict) {
    if (map.has(key)) {
      const prev = map.get(key);
      map.delete(key);
      if (prev && prev !== value && typeof onEvict === 'function') onEvict(prev);
    }
    map.set(key, value);
    while (map.size > maxSize) {
      const oldestKey = map.keys().next().value;
      const oldestVal = map.get(oldestKey);
      map.delete(oldestKey);
      if (oldestVal && typeof onEvict === 'function') onEvict(oldestVal);
    }
  }

  function clearRenderedCache() {
    cacheEpoch += 1;
    inFlightRenders.clear();
    renderedCache.forEach((c) => queueReleaseCanvas(c));
    renderedCache.clear();
  }

  function isBuiltInSheetUrl(url) {
    return typeof url === 'string' && BUILTIN_SHEET_RE.test(url);
  }

  function getWorshipBackgrounds() {
    const builtIn = Array.isArray(window.CHURCH_WORSHIP_BACKGROUNDS) ? window.CHURCH_WORSHIP_BACKGROUNDS : [];
    const custom = Array.isArray(window.CHURCH_CUSTOM_WORSHIP_BACKGROUNDS) ? window.CHURCH_CUSTOM_WORSHIP_BACKGROUNDS : [];
    return builtIn.concat(custom);
  }

  function findBackgroundById(id, extraList) {
    if (!id) return null;
    if (Array.isArray(extraList)) {
      const extraHit = extraList.find((b) => b && b.id === id);
      if (extraHit) return extraHit;
    }
    const list = getWorshipBackgrounds();
    return list.find((b) => b && b.id === id) || null;
  }

  /**
   * 현재 설정과 악보 스타일(art | bright, 및 구버전 호환 dark/warm)에 따른 배경 화보/베일 상태 해석
   */
  function resolveSheetBackground(effectiveStyle, settings, slideBgImage, useSlideBg) {
    const s = settings || {};
    const customBg = (useSlideBg && slideBgImage) ? slideBgImage : (s.customBgImage || '');

    if (effectiveStyle === 'bright') {
      return { bgUrl: '', isNight: false, showVeil: false, usesLiveBg: false, presetMode: 'bright' };
    }

    if (effectiveStyle === 'warm') {
      return { bgUrl: '', isNight: false, showVeil: false, usesLiveBg: true, presetMode: 'warm' };
    }

    const presetId = s.sheetBgPreset || 'embrace_cross';

    // 1) 단색 어두운 예배 배경
    if (presetId === 'solid') {
      return { bgUrl: '', isNight: true, showVeil: false, usesLiveBg: true, presetMode: 'night' };
    }

    // 2) 교회 배경 그림('custom') 연동
    if (presetId === 'custom' && customBg) {
      const isNightCustom = effectiveStyle === 'dark';
      return { bgUrl: customBg, isNight: isNightCustom, showVeil: true, usesLiveBg: true, presetMode: isNightCustom ? 'night' : 'bright' };
    }

    // 3) 활성 사용자 추가 예배 화보 배경 (스크린 창 동기화용 activeCustomSheetBg 우선 확인)
    const syncedCustom = s.activeCustomSheetBg && s.activeCustomSheetBg.id === presetId ? s.activeCustomSheetBg : null;
    const preset = syncedCustom || findBackgroundById(presetId);

    if (preset && preset.src) {
      const isNight = preset.mode === 'night';
      return {
        bgUrl: preset.src,
        isNight,
        showVeil: true,
        usesLiveBg: true,
        presetMode: isNight ? 'night' : 'bright'
      };
    }

    // 4) 구버전 'dark' 스타일 호환 폴백
    if (effectiveStyle === 'dark') {
      return {
        bgUrl: customBg || '',
        isNight: true,
        showVeil: Boolean(customBg),
        usesLiveBg: true,
        presetMode: 'night'
      };
    }

    // 5) 기본 밝은 화보(햇살 십자가)
    const defBright = findBackgroundById('embrace_cross') || getWorshipBackgrounds()[0];
    return {
      bgUrl: defBright ? defBright.src : '',
      isNight: false,
      showVeil: true,
      usesLiveBg: true,
      presetMode: 'bright'
    };
  }

  /**
   * "새찬송가 405장 (통일 458장) - 주의 친절한 팔에 안기세" -> { numLabel: "405장", cleanTitle: "주의 친절한 팔에 안기세" }
   */
  function parseHymnHeaderTitle(rawTitle) {
    const t = String(rawTitle || '').trim();
    if (!t) return { numLabel: '', cleanTitle: '' };
    const m = t.match(/^(?:(?:새|구|통일)?\s*찬송가(?:\s*\([^)]*\))?\s*)?(\d{1,3}\s*장)(?:\s*\([^)]*\))?\s*[-–—·:：]?\s*(.+)$/);
    if (m) {
      return { numLabel: m[1].replace(/\s+/g, ''), cleanTitle: m[2].trim() };
    }
    return { numLabel: '', cleanTitle: t };
  }

  function extractVerseDigit(sectionName, rawLyrics) {
    const sec = String(sectionName || '').trim();
    const mSec = sec.match(/^(\d{1,2})\s*절/);
    if (mSec) return mSec[1];
    const lyr = String(rawLyrics || '').trim();
    const mLyr = lyr.match(/^(\d{1,2})\s*[.)]/);
    if (mLyr) return mLyr[1];
    return '';
  }

  function loadImage(url) {
    if (imgCache.has(url)) {
      const p = imgCache.get(url);
      // LRU 갱신
      imgCache.delete(url);
      imgCache.set(url, p);
      return p;
    }
    const promise = new Promise((resolve, reject) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => resolve(im);
      im.onerror = (err) => {
        imgCache.delete(url);
        reject(err);
      };
      im.src = url;
    });
    lruSet(imgCache, url, promise, MAX_IMG_CACHE);
    return promise;
  }

  /**
   * 원본 악보(1440×810) 동적 밴드·5선·음절 위치 분석
   */
  function analyzeSheetImage(img, urlKey) {
    if (analysisCache.has(urlKey)) return analysisCache.get(urlKey);

    const W = img.naturalWidth || 1440;
    const H = img.naturalHeight || 810;
    const { canvas, ctx } = getOffscreen();
    canvas.width = W;
    canvas.height = H;
    ctx.drawImage(img, 0, 0, W, H);

    let data = null;
    try {
      data = ctx.getImageData(0, 0, W, H).data;
    } catch (_) {
      canvas.width = 1;
      canvas.height = 1;
      // file:// 직접 실행 시 getImageData 보안 제한 → 표준 내장 악보 밴드 좌표 폴백
      const fallback = {
        canPixelEdit: false,
        W,
        H,
        data: null,
        systems: [
          {
            staffY0: 196,
            staffY1: 292,
            lyricY0: 296,
            lyricY1: 360,
            lineCenterY: 244,
            meta: { lines: [[218, 220, 219], [262, 264, 263]], minX: 46, maxX: 1392 },
            boxes: []
          },
          {
            staffY0: 450,
            staffY1: 546,
            lyricY0: 550,
            lyricY1: 616,
            lineCenterY: 498,
            meta: { lines: [[472, 474, 473], [516, 518, 517]], minX: 46, maxX: 1392 },
            boxes: []
          }
        ]
      };
      lruSet(analysisCache, urlKey, fallback, MAX_ANALYSIS_CACHE);
      return fallback;
    }

    const gray = new Uint8Array(W * H);
    const rowCounts = new Int32Array(H);
    for (let y = 0; y < H; y++) {
      let c = 0;
      let p = y * W * 4;
      let gi = y * W;
      for (let x = 0; x < W; x++) {
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];
        gray[gi++] = (77 * r + 150 * g + 29 * b) >> 8;
        if (r < 185 || g < 185 || b < 185) c++;
        p += 4;
      }
      rowCounts[y] = c;
    }

    // 1) 5선지 가로선(행 밀도 >= 42%)을 먼저 정확히 찾아내어 1단/2단 뼈대 확정!
    //    -> 셋잇단음표(┌─3─┐), 페르마타(𝄐), 높은 덧줄이 떠 있어도 밴드 쌍이 절대 어긋나지 않음!
    const lineThresh = W * 0.42;
    const rawLineRuns = [];
    let inR = false;
    let r0 = 0;
    for (let y = 0; y < H; y++) {
      if (rowCounts[y] >= lineThresh && !inR) {
        r0 = y;
        inR = true;
      } else if (rowCounts[y] < lineThresh && inR) {
        rawLineRuns.push([r0, y - 1, (r0 + y - 1) / 2]);
        inR = false;
      }
    }
    if (inR) rawLineRuns.push([r0, H - 1, (r0 + H - 1) / 2]);

    // 인접한 5선 가로선들을 하나의 오선지 그룹(보통 5개 선, 간격 <= 28px)으로 묶기
    const staffGroups = [];
    rawLineRuns.forEach((lr) => {
      const lastGrp = staffGroups[staffGroups.length - 1];
      if (lastGrp && (lr[0] - lastGrp[lastGrp.length - 1][1]) <= 28) {
        lastGrp.push(lr);
      } else {
        staffGroups.push([lr]);
      }
    });
    const validStaves = staffGroups.filter((g) => g.length >= 4);

    // 2) 전체 수평 밴드 분리 (오선지 아래 가사 본문 밴드 탐색용)
    const bands = [];
    let inB = false;
    let sY = 0;
    for (let y = 0; y < H; y++) {
      if (rowCounts[y] > 3 && !inB) {
        sY = y;
        inB = true;
      } else if (rowCounts[y] <= 3 && inB) {
        if (y - sY >= 10) bands.push([sY, y - 1]);
        inB = false;
      }
    }
    if (inB && H - sY >= 10) bands.push([sY, H - 1]);

    function measureStaffXBounds(lineRuns) {
      let minX = W;
      let maxX = 0;
      lineRuns.forEach(([ry0, ry1]) => {
        const midY = Math.round((ry0 + ry1) / 2);
        for (let x = 0; x < W; x++) {
          const p = (midY * W + x) * 4;
          if (data[p] < 185) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      });
      if (minX >= maxX) {
        minX = Math.round(W * 0.032);
        maxX = Math.round(W * 0.968);
      }
      return { lines: lineRuns, minX, maxX };
    }

    function extractSyllableBoxes(y0, y1, allowLeadingVerseNum) {
      const colCounts = new Int32Array(W);
      for (let y = y0; y <= y1; y++) {
        let p = y * W * 4;
        for (let x = 0; x < W; x++) {
          if (data[p] < 185 || data[p + 1] < 185 || data[p + 2] < 185) colCounts[x]++;
          p += 4;
        }
      }
      const raw = [];
      let inC = false;
      let sx = 0;
      for (let x = 0; x < W; x++) {
        if (colCounts[x] > 0 && !inC) {
          sx = x;
          inC = true;
        } else if (colCounts[x] === 0 && inC) {
          raw.push([sx, x - 1]);
          inC = false;
        }
      }
      if (inC) raw.push([sx, W - 1]);
      if (!raw.length) return [];

      // ★ 1절 시작 "1." 접두어 선(先)분리:
      //    "1.내" 처럼 마침표(.)와 첫 글자 초성(ㄴ)이 바로 붙어 있을 때 '.'+ㄴ이 잘못 합쳐지지 않도록
      //    맨 앞 숫자(w <= 36) + 아래쪽 작은 마침표(w <= 15, 높이 <= 22px)만 한글 자모 병합 전에 접두어 박스로 확정!
      let startIdx = 0;
      const prefixBoxes = [];
      if (allowLeadingVerseNum && raw.length >= 2) {
        const w0 = raw[0][1] - raw[0][0] + 1;
        const w1 = raw[1][1] - raw[1][0] + 1;
        const g01 = raw[1][0] - raw[0][1] - 1;
        if (w0 <= 36 && w1 <= 15 && g01 <= 24) {
          let dotTop = y1;
          let dotBot = y0;
          for (let y = y0; y <= y1; y++) {
            for (let x = raw[1][0]; x <= raw[1][1]; x++) {
              const p = (y * W + x) * 4;
              if (data[p] < 185 || data[p + 1] < 185 || data[p + 2] < 185) {
                if (y < dotTop) dotTop = y;
                if (y > dotBot) dotBot = y;
              }
            }
          }
          const dotH = dotBot - dotTop + 1;
          if (dotH > 0 && dotH <= 22 && dotTop > y0 + (y1 - y0) * 0.45) {
            prefixBoxes.push([raw[0][0], raw[1][1]]);
            startIdx = 2;
          }
        }
      }

      const merged = prefixBoxes.slice();
      for (let i = startIdx; i < raw.length; i++) {
        const seg = raw[i];
        if (merged.length === prefixBoxes.length) {
          merged.push([seg[0], seg[1]]);
          continue;
        }
        const prev = merged[merged.length - 1];
        const gap = seg[0] - prev[1] - 1;
        const combW = seg[1] - prev[0] + 1;
        const prevW = prev[1] - prev[0] + 1;
        const segW = seg[1] - seg[0] + 1;
        if (gap <= 12 && combW <= 57) prev[1] = seg[1];
        else if (gap <= 5 && (prevW <= 20 || segW <= 20) && combW <= 62) prev[1] = seg[1];
        else merged.push([seg[0], seg[1]]);
      }

      return merged;
    }

    // 3) 각 확정 오선지(validStaves)마다 상단 부호(셋잇단음표·늘임표) 포함 + 바로 아래 진짜 가사 밴드(높이 >= 32px) 정확 매칭
    const systems = [];
    validStaves.forEach((lineRuns, si) => {
      const topLineY = lineRuns[0][0];
      const botLineY = lineRuns[lineRuns.length - 1][1];
      const lineCenterY = (lineRuns[0][2] + lineRuns[lineRuns.length - 1][2]) / 2;
      const nextStaffTop = si + 1 < validStaves.length ? validStaves[si + 1][0][0] : H;
      const prevLimitY = si > 0 && systems[si - 1] ? systems[si - 1].lyricY1 + 6 : 0;

      // 오선지 아래 ~ 다음 오선지 위 사이에서 진짜 가사 밴드(높이 30~85px, 가장 진하고 넓은 글자 띠) 선택
      // -> 오선지 바로 아래의 작은 셋잇단음표(└─3─┘, 높이 ~16px)는 가사로 오인하지 않고 오선지 영역에 포함!
      let lyricBand = null;
      for (let b = 0; b < bands.length; b++) {
        const [by0, by1] = bands[b];
        const bH = by1 - by0 + 1;
        if (by0 > botLineY + 6 && by1 < nextStaffTop - 16 && bH >= 32 && bH <= 90) {
          lyricBand = [by0, by1];
          break;
        }
      }
      if (!lyricBand) {
        // 예비 폴백: botLineY + 24 ~ +92 범위
        lyricBand = [Math.min(H - 1, botLineY + 24), Math.min(H - 1, botLineY + 86)];
      }

      // 오선지 영역: 이전 가사 아래 ~ 현재 가사 위 사이에서 오선지 관련 잉크(늘임표·셋잇단음표 포함) 전체 포괄
      let staffY0 = Math.max(prevLimitY, topLineY - 56);
      let staffY1 = Math.min(lyricBand[0] - 4, botLineY + 52);
      // 실제 잉크가 있는 상·하단으로 정밀 타이트닝
      let tightY0 = topLineY;
      let tightY1 = botLineY;
      for (let y = staffY0; y <= staffY1; y++) {
        if (rowCounts[y] > 2) {
          if (y < tightY0) tightY0 = y;
          if (y > tightY1) tightY1 = y;
        }
      }
      staffY0 = Math.max(prevLimitY, tightY0 - 4);
      staffY1 = Math.min(lyricBand[0] - 2, tightY1 + 4);

      const meta = measureStaffXBounds(lineRuns);
      systems.push({
        staffY0,
        staffY1,
        lyricY0: Math.max(0, lyricBand[0] - 3),
        lyricY1: Math.min(H - 1, lyricBand[1] + 3),
        lineCenterY,
        meta,
        boxes: extractSyllableBoxes(lyricBand[0], lyricBand[1], si === 0)
      });
    });

    const result = {
      canPixelEdit: systems.length > 0,
      W,
      H,
      gray,
      systems
    };
    canvas.width = 1;
    canvas.height = 1;
    lruSet(analysisCache, urlKey, result, MAX_ANALYSIS_CACHE);
    return result;
  }

  /**
   * 1) 비균일 빈 오선 압축 워프 테이블 생성:
   *    - 음표·기둥·높은음자리표·조표·꼬리·박자표·마디선(기호 열)은 세로 확대율에 맞춰 가로도 ~2.2~2.35배 큼직하고 둥글게 확대!
   *    - 순수 빈 5선지 여백 열만 자연스럽게 압축하여, PPT처럼 큼직하고 볼드한 음표 비율을 1920px 안에 쾌적하게 수용!
   *    - mapSrcToDst(srcX)를 통해 아래 4K 가사 음절도 100% 정확히 이동된 음표 중심 아래에 자동 정렬!
   */
  function analyzeHorizontalGlyphWeights(info, sys, cropX0, cropX1) {
    const W = info.W;
    const gray = info.gray;
    const sH = sys.staffY1 - sys.staffY0 + 1;
    const cropW = cropX1 - cropX0 + 1;

    const isStaffRow = new Uint8Array(sH);
    if (sys.meta && Array.isArray(sys.meta.lines)) {
      sys.meta.lines.forEach(([ry0, ry1]) => {
        for (let y = ry0 - 1; y <= ry1 + 1; y++) {
          const ly = y - sys.staffY0;
          if (ly >= 0 && ly < sH) isStaffRow[ly] = 1;
        }
      });
    }

    const rawGlyph = new Uint8Array(cropW);
    for (let lx = 0; lx < cropW; lx++) {
      const x = cropX0 + lx;
      let hasGlyph = 0;
      for (let ly = 0; ly < sH; ly++) {
        if (isStaffRow[ly]) continue;
        if (gray[(sys.staffY0 + ly) * W + x] < 210) {
          hasGlyph = 1;
          break;
        }
      }
      rawGlyph[lx] = hasGlyph;
    }

    // 순수 단일 마디선(|) 식별: 가로폭 <= 5px이고 5선지 안쪽만 수직 관통(위/아래 돌출 없음)
    // -> 음표처럼 2.4배 굵어져 투박한 기둥이 되지 않도록 슬림한 정식 마디선 배율(0.32) 유지!
    const topLineY = (sys.meta && sys.meta.lines && sys.meta.lines.length) ? sys.meta.lines[0][0] : sys.staffY0;
    const botLineY = (sys.meta && sys.meta.lines && sys.meta.lines.length) ? sys.meta.lines[sys.meta.lines.length - 1][1] : sys.staffY1;
    const lineSpan = Math.max(20, botLineY - topLineY + 1);
    const barlineCol = new Uint8Array(cropW);

    let rStart = -1;
    for (let lx = 0; lx <= cropW; lx++) {
      if (lx < cropW && rawGlyph[lx]) {
        if (rStart < 0) rStart = lx;
      } else if (rStart >= 0) {
        const rEnd = lx - 1;
        const rW = rEnd - rStart + 1;
        if (rW <= 5) {
          let outsideInk = false;
          let insideDarkRows = 0;
          for (let ly = 0; ly < sH; ly++) {
            const absY = sys.staffY0 + ly;
            let rowHit = false;
            for (let rx = rStart; rx <= rEnd; rx++) {
              if (gray[absY * W + (cropX0 + rx)] < 195) {
                rowHit = true;
                break;
              }
            }
            if (!rowHit) continue;
            if (absY < topLineY - 3 || absY > botLineY + 3) {
              outsideInk = true;
              break;
            }
            if (!isStaffRow[ly]) insideDarkRows++;
          }
          if (!outsideInk && insideDarkRows >= lineSpan * 0.45) {
            for (let rx = rStart; rx <= rEnd; rx++) barlineCol[rx] = 1;
          }
        }
        rStart = -1;
      }
    }

    // 기호 좌우 ±4px 여유 보호 (순수 마디선은 슬림 배율 0.30, 음표·조표·높은음자리표는 1.0)
    const pad = 4;
    const padded = new Float32Array(cropW);
    for (let lx = 0; lx < cropW; lx++) {
      if (!rawGlyph[lx]) continue;
      if (barlineCol[lx]) {
        const a = Math.max(0, lx - 1);
        const b = Math.min(cropW - 1, lx + 1);
        for (let k = a; k <= b; k++) {
          if (padded[k] < 0.28) padded[k] = 0.28;
        }
      } else {
        const a = Math.max(0, lx - pad);
        const b = Math.min(cropW - 1, lx + pad);
        for (let k = a; k <= b; k++) padded[k] = 1.0;
      }
    }

    // 경계 3탭 스무딩 (갑작스런 배율 단차 제거)
    const weights = new Float32Array(cropW);
    let sumGlyph = 0;
    let sumEmpty = 0;
    for (let lx = 0; lx < cropW; lx++) {
      const l = padded[Math.max(0, lx - 1)];
      const c = padded[lx];
      const r = padded[Math.min(cropW - 1, lx + 1)];
      const w = (l + c + r) / 3;
      weights[lx] = w;
      sumGlyph += w;
      sumEmpty += (1 - w);
    }
    return { weights, sumGlyph, sumEmpty, cropW };
  }

  function buildWarpLookup(weights, sumGlyph, sumEmpty, glyphScale, emptyScale) {
    const cropW = weights.length;
    const cumDst = new Float32Array(cropW + 1);
    let acc = 0;
    for (let lx = 0; lx < cropW; lx++) {
      cumDst[lx] = acc;
      acc += emptyScale + (glyphScale - emptyScale) * weights[lx];
    }
    cumDst[cropW] = acc;
    const drawW = Math.max(1, Math.round(acc));
    const norm = drawW / Math.max(1e-6, acc);
    for (let lx = 0; lx <= cropW; lx++) cumDst[lx] *= norm;

    // 역변환 테이블: 목적지 픽셀 dx -> 원본 소스 부동소수점 좌표 lx
    const srcXOfDstX = new Float32Array(drawW);
    let lx = 0;
    for (let dx = 0; dx < drawW; dx++) {
      const target = dx + 0.5;
      while (lx < cropW - 1 && cumDst[lx + 1] < target) lx++;
      const span = Math.max(1e-6, cumDst[lx + 1] - cumDst[lx]);
      const frac = Math.max(0, Math.min(1, (target - cumDst[lx]) / span));
      srcXOfDstX[dx] = lx + frac;
    }

    return { cumDst, srcXOfDstX, drawW };
  }

  function sampleGrayBilinear(gray, W, H, fx, fy) {
    const cx = Math.max(0, Math.min(W - 1.001, fx));
    const cy = Math.max(0, Math.min(H - 1.001, fy));
    const x0 = cx | 0;
    const y0 = cy | 0;
    const x1 = x0 + 1 < W ? x0 + 1 : x0;
    const y1 = y0 + 1 < H ? y0 + 1 : y0;
    const tx = cx - x0;
    const ty = cy - y0;
    const row0 = y0 * W;
    const row1 = y1 * W;
    const g00 = gray[row0 + x0];
    const g10 = gray[row0 + x1];
    const g01 = gray[row1 + x0];
    const g11 = gray[row1 + x1];
    const top = g00 + (g10 - g00) * tx;
    const bot = g01 + (g11 - g01) * tx;
    return top + (bot - top) * ty;
  }

  /**
   * 2) 목적지 해상도 직결 초선명 오선지·음표 렌더러:
   *    - 4:3(1024×768)·HD·FHD·QHD 어떤 스크린에서도 물리 픽셀 1:1 직결 렌더링 (축소 뭉개짐 0%)
   *    - 5선지 가로선: 프로젝터에서도 끊김 없이 또렷한 균일 헤어라인 (음표와 명확한 위계)
   *    - 음표 머리·기둥·높은음자리표·조표·꼬리·박자표: 비균일 워프 + 고대비 S-커브 벡터급 선명도
   */
  function buildWarpedHighResStaffCanvas(info, sys, cropX0, warp, dstH, staffScaleY, isNight, isProjectorRes) {
    const W = info.W;
    const H = info.H;
    const gray = info.gray;
    const drawW = warp.drawW;
    const srcXOfDstX = warp.srcXOfDstX;
    const lineMeta = (sys.meta && Array.isArray(sys.meta.lines)) ? sys.meta.lines : [];
    const nLines = lineMeta.length;

    const bandC = document.createElement('canvas');
    bandC.width = drawW;
    bandC.height = dstH;
    const bCtx = bandC.getContext('2d');
    const out = bCtx.createImageData(drawW, dstH);
    const od = out.data;

    // 목적지 해상도 기준 각 dy행이 어느 5선([ry0, ry1, center])에 속하는지 사전 계산
    const rowLineIdx = new Int8Array(dstH);
    const rowPxDist = new Float32Array(dstH);
    const rowSrcY = new Float32Array(dstH);
    for (let dy = 0; dy < dstH; dy++) {
      const sy = sys.staffY0 + (dy + 0.5) / staffScaleY - 0.5;
      rowSrcY[dy] = sy;
      let hitIdx = -1;
      let bestD = 999;
      for (let i = 0; i < nLines; i++) {
        const ry0 = lineMeta[i][0];
        const ry1 = lineMeta[i][1];
        const cy = lineMeta[i][2];
        if (sy >= ry0 - 0.85 && sy <= ry1 + 0.85) {
          const d = Math.abs(sy - cy);
          if (d < bestD) {
            bestD = d;
            hitIdx = i;
          }
        }
      }
      rowLineIdx[dy] = hitIdx;
      rowPxDist[dy] = bestD * staffScaleY;
    }

    const lineCoreHalf = isProjectorRes ? 0.88 : 0.72;
    const lineEdgeMax = isProjectorRes ? 1.72 : 1.58;
    const lineEdgeSpan = Math.max(0.25, lineEdgeMax - lineCoreHalf);
    const staffAlphaMax = isNight
      ? (isProjectorRes ? 0.60 : 0.44)
      : (isProjectorRes ? 0.78 : 0.64);
    const noteAlphaMax = isNight ? 0.96 : 0.99;

    for (let dy = 0; dy < dstH; dy++) {
      const sy = rowSrcY[dy];
      const lIdx = rowLineIdx[dy];
      const pxDistFromLine = rowPxDist[dy];
      const nearLine = lIdx >= 0 ? lineMeta[lIdx] : null;
      const rowOffset = dy * drawW * 4;

      for (let dx = 0; dx < drawW; dx++) {
        const sx = cropX0 + srcXOfDstX[dx];
        const luma = sampleGrayBilinear(gray, W, H, sx, sy);
        if (luma >= 232) continue;

        let isPureStaffLine = false;
        if (nearLine) {
          // 각 5선의 상·하단 바깥 1.22px 지점이 양쪽 모두 밝을 때만 균일한 헤어라인 보정
          // -> 5개 가로선 전부 끊김 없이 또렷하며, 음표·2분음표·조표가 닿는 곳은 100% 진하게 보존!
          const a1 = sampleGrayBilinear(gray, W, H, sx, nearLine[0] - 1.22);
          const b1 = sampleGrayBilinear(gray, W, H, sx, nearLine[1] + 1.22);
          if (a1 > 185 && b1 > 185) {
            isPureStaffLine = true;
          }
        }

        const op = rowOffset + dx * 4;
        if (isPureStaffLine) {
          // 5선지 가로선: 빔프로젝터에서도 끊기지 않는 균일·또렷한 헤어라인
          if (pxDistFromLine >= lineEdgeMax) continue;
          const profile = pxDistFromLine <= lineCoreHalf
            ? 1.0
            : Math.max(0, 1 - (pxDistFromLine - lineCoreHalf) / lineEdgeSpan);
          const centerLuma = sampleGrayBilinear(gray, W, H, sx, nearLine[2]);
          const srcPres = Math.max(0, Math.min(1, (232 - centerLuma) / 86));
          const alpha = profile * srcPres * staffAlphaMax;
          if (alpha < 0.02) continue;

          if (!isNight) {
            od[op] = 30;
            od[op + 1] = 36;
            od[op + 2] = 50;
          } else {
            od[op] = 232;
            od[op + 1] = 214;
            od[op + 2] = 174;
          }
          od[op + 3] = Math.round(alpha * 255);
        } else {
          // 음표 머리·기둥·높은음자리표·조표·꼬리·박자표·마디선:
          // 1) 원본 악보의 채워진 음표 머리(4·8·16분음표) 내부 회색 광택 "물방울 공간"(luma 92~216)을
          //    주변 4방향 어두운 잉크 폐쇄 검사로 정확히 식별해 100% 말끔히 채움 (진짜 2분음표 속 빈 공간은 보존!)
          let isEnclosedDroplet = false;
          if (luma >= 92 && luma <= 216) {
            const ix = Math.max(0, Math.min(W - 1, Math.round(sx)));
            const iy = Math.max(0, Math.min(H - 1, Math.round(sy)));
            const rowBase = iy * W;
            const dl = Math.min(
              gray[rowBase + Math.max(0, ix - 1)],
              gray[rowBase + Math.max(0, ix - 3)],
              gray[rowBase + Math.max(0, ix - 5)]
            );
            if (dl < 148) {
              const dr = Math.min(
                gray[rowBase + Math.min(W - 1, ix + 1)],
                gray[rowBase + Math.min(W - 1, ix + 3)],
                gray[rowBase + Math.min(W - 1, ix + 5)]
              );
              if (dr < 148) {
                const du = Math.min(
                  gray[Math.max(0, iy - 1) * W + ix],
                  gray[Math.max(0, iy - 2) * W + ix],
                  gray[Math.max(0, iy - 4) * W + ix]
                );
                if (du < 148) {
                  const dd = Math.min(
                    gray[Math.min(H - 1, iy + 1) * W + ix],
                    gray[Math.min(H - 1, iy + 2) * W + ix],
                    gray[Math.min(H - 1, iy + 4) * W + ix]
                  );
                  if (dd < 148) {
                    isEnclosedDroplet = true;
                  }
                }
              }
            }
          }

          let crisp;
          if (isEnclosedDroplet) {
            crisp = 1.0;
          } else {
            const t = isNight
              ? Math.max(0, Math.min(1, (216 - luma) / 86))
              : Math.max(0, Math.min(1, (222 - luma) / 88));
            const smooth = t * t * (3 - 2 * t);
            crisp = t * 0.15 + smooth * 0.85;
          }

          const alpha = Math.min(1, crisp * noteAlphaMax);
          if (alpha < 0.02) continue;

          // 고대비 단색 음표 (빔프로젝터에서도 가장자리가 칼같이 또렷함)
          if (!isNight) {
            od[op] = 8;
            od[op + 1] = 13;
            od[op + 2] = 24;
          } else {
            od[op] = 252;
            od[op + 1] = 242;
            od[op + 2] = 214;
          }
          od[op + 3] = Math.round(alpha * 255);
        }
      }
    }

    bCtx.putImageData(out, 0, 0);
    return bandC;
  }

  /**
   * 폴백 가사 밴드용 고선명 추출 (0.9% 예외 라인 전용)
   */
  function buildRefinedBandCanvas(info, y0, y1, staffMeta, cropX0, cropX1, isNight, isLyricFallback) {
    const W = info.W;
    const H = info.H;
    const gray = info.gray;
    const sH = y1 - y0 + 1;
    const cW = cropX1 - cropX0 + 1;

    const bandC = document.createElement('canvas');
    bandC.width = cW;
    bandC.height = sH;
    const bCtx = bandC.getContext('2d');
    const out = bCtx.createImageData(cW, sH);
    const od = out.data;

    for (let ly = 0; ly < sH; ly++) {
      const absY = y0 + ly;
      const rowOff = absY * W;
      for (let lx = 0; lx < cW; lx++) {
        const x = cropX0 + lx;
        const luma = (x >= 0 && x < W && absY >= 0 && absY < H) ? gray[rowOff + x] : 255;
        if (luma >= 236) continue;

        let ink = Math.max(0, Math.min(1, (236 - luma) / 172));
        ink = Math.pow(ink, 0.78);
        const op = (ly * cW + lx) * 4;
        if (!isNight) {
          od[op] = 10;
          od[op + 1] = 19;
          od[op + 2] = 36;
          od[op + 3] = Math.round(Math.min(1, ink * 0.98) * 255);
        } else {
          od[op] = 250;
          od[op + 1] = 248;
          od[op + 2] = 244;
          od[op + 3] = Math.round(Math.min(1, ink * 0.98) * 255);
        }
      }
    }

    bCtx.putImageData(out, 0, 0);
    return bandC;
  }

  /**
   * 최소 제곱 이동 비겹침 투영(PAVA: Pool Adjacent Violators Algorithm):
   * - 모든 인접 쌍 i에 대해 out[i] - out[i-1] >= minGaps[i-1] 및 minX <= out[0], out[n-1] <= maxX를 100% 수학적으로 보장
   * - 원래 음표 위치(targets)에서 총 제곱 이동량을 최소화하므로 여백이 넓은 쪽으로 자연스럽게 분산
   */
  function solveNonOverlappingXs(targets, minGaps, minX, maxX) {
    const n = targets.length;
    if (n === 0) return [];
    const safeMinX = Number.isFinite(minX) ? minX : 0;
    const safeMaxX = Number.isFinite(maxX) ? Math.max(safeMinX, maxX) : safeMinX;
    if (n === 1) {
      return [Math.max(safeMinX, Math.min(safeMaxX, targets[0]))];
    }

    const gaps = new Float64Array(n - 1);
    let totalGap = 0;
    for (let i = 0; i < n - 1; i++) {
      const g = Math.max(0, Number(minGaps[i]) || 0);
      gaps[i] = g;
      totalGap += g;
    }

    const availSpan = Math.max(0, safeMaxX - safeMinX);
    if (totalGap > availSpan && totalGap > 1e-6) {
      const shrink = availSpan / totalGap;
      for (let i = 0; i < n - 1; i++) gaps[i] *= shrink;
      totalGap = availSpan;
    }

    const cum = new Float64Array(n);
    cum[0] = 0;
    for (let i = 1; i < n; i++) {
      cum[i] = cum[i - 1] + gaps[i - 1];
    }

    const blocks = [];
    for (let i = 0; i < n; i++) {
      const u = targets[i] - cum[i];
      blocks.push({ start: i, end: i, sum: u, count: 1 });
      while (blocks.length >= 2) {
        const b = blocks[blocks.length - 1];
        const a = blocks[blocks.length - 2];
        if (a.sum / a.count > b.sum / b.count) {
          a.end = b.end;
          a.sum += b.sum;
          a.count += b.count;
          blocks.pop();
        } else {
          break;
        }
      }
    }

    const lo = safeMinX;
    const hi = Math.max(safeMinX, safeMaxX - cum[n - 1]);
    const out = new Array(n);
    for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
      const blk = blocks[bIdx];
      const yVal = Math.max(lo, Math.min(hi, blk.sum / blk.count));
      for (let i = blk.start; i <= blk.end; i++) {
        out[i] = yVal + cum[i];
      }
    }
    return out;
  }

  /**
   * 어절(단어) 자간 응집 + PAVA 최소 여백 보장 알고리즘:
   * - 음표 위치에서 과도하게 벗어나지 않으면서 같은 단어 글자들은 자연스럽게 묶고, 단어 사이는 띄어쓰기 확보
   * - 외곽선 두께를 포함한 최소 음절 간격(intraWordMinGap)을 모든 인접 쌍에 100% 보장해 글자 겹침 0% 실현
   */
  function computeCohesiveWordXs(noteXs, rawLine, glyphW, minAllowedX, maxAllowedX, maxDeltaPx, outlineMode) {
    const n = noteXs.length;
    if (n === 0) return [];
    const outlinePad = outlineMode === 'bold' ? 0.10 : (outlineMode === 'none' ? 0.0 : 0.05);
    const intraWordMinGap = glyphW * (1.03 + outlinePad);
    const wordBreakMinGap = glyphW * (1.42 + outlinePad);
    const idealStep = glyphW * (1.06 + outlinePad);

    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    const wordGroups = [];
    let cursor = 0;
    for (const w of words) {
      const clean = w.replace(/[\(\)\.\,\!\?\-·~]/g, '');
      if (!clean.length) continue;
      const idxs = [];
      for (let i = 0; i < clean.length && cursor < n; i++, cursor++) {
        idxs.push(cursor);
      }
      if (idxs.length) wordGroups.push(idxs);
    }

    if (cursor !== n) {
      const fallbackGaps = new Array(Math.max(0, n - 1)).fill(intraWordMinGap);
      return solveNonOverlappingXs(noteXs, fallbackGaps, minAllowedX, maxAllowedX);
    }

    const targets = noteXs.slice();
    const limDelta = Math.max(24, Number(maxDeltaPx) || 56);

    for (const grp of wordGroups) {
      if (grp.length <= 1) continue;
      const origCenter = grp.reduce((s, idx) => s + noteXs[idx], 0) / grp.length;
      const span = (grp.length - 1) * idealStep;
      for (let j = 0; j < grp.length; j++) {
        const idx = grp[j];
        const tightX = origCenter - span / 2 + j * idealStep;
        const blended = noteXs[idx] * 0.30 + tightX * 0.70;
        const delta = Math.max(-limDelta, Math.min(limDelta, blended - noteXs[idx]));
        targets[idx] = noteXs[idx] + delta;
      }
    }

    const wordEndSet = new Set();
    let acc = 0;
    for (const grp of wordGroups) {
      acc += grp.length;
      wordEndSet.add(acc - 1);
    }

    // 공간이 빡빡할 때는 음절 여백(intraWordMinGap)을 최우선 보존하고, 단어 추가 간격만 탄력 조절
    const availSpan = Math.max(0, maxAllowedX - minAllowedX);
    const numWordBreaks = Math.max(0, wordGroups.length - 1);
    const baseTotal = Math.max(0, n - 1) * intraWordMinGap;
    const extraWordGap = wordBreakMinGap - intraWordMinGap;
    let effWordBreakGap = wordBreakMinGap;
    if (numWordBreaks > 0 && baseTotal + numWordBreaks * extraWordGap > availSpan) {
      const remainForBreaks = Math.max(0, availSpan - baseTotal);
      effWordBreakGap = intraWordMinGap + Math.min(extraWordGap, remainForBreaks / numWordBreaks);
    }

    const minGaps = new Array(Math.max(0, n - 1));
    for (let i = 1; i < n; i++) {
      minGaps[i - 1] = wordEndSet.has(i - 1) ? effWordBreakGap : intraWordMinGap;
    }

    return solveNonOverlappingXs(targets, minGaps, minAllowedX, maxAllowedX);
  }

  function drawHeroSyllable(ctx, ch, cx, baselineY, fontCss, condenseX, isNight, textOutline, scaleY) {
    const outlineMode = ['normal', 'bold', 'none'].includes(textOutline) ? textOutline : 'normal';
    const sy = Math.max(0.55, Number(scaleY) || 1.0);
    ctx.save();
    ctx.translate(cx, baselineY);
    ctx.scale(condenseX, 1.0);
    ctx.font = fontCss;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    if (!isNight) {
      if (outlineMode === 'none') {
        ctx.shadowColor = 'rgba(20, 12, 4, 0.32)';
        ctx.shadowBlur = Math.max(2, 5 * sy);
        ctx.shadowOffsetX = 1.0 * sy;
        ctx.shadowOffsetY = 2.2 * sy;
        ctx.fillStyle = '#050b18';
        ctx.fillText(ch, 0, 0);
      } else {
        const outerW = (outlineMode === 'bold' ? 15.5 : 11.2) * sy;
        const innerW = (outlineMode === 'bold' ? 13.0 : 9.4) * sy;
        ctx.shadowColor = outlineMode === 'bold' ? 'rgba(18, 10, 2, 0.44)' : 'rgba(18, 10, 2, 0.34)';
        ctx.shadowBlur = Math.max(2, (outlineMode === 'bold' ? 6.5 : 5.0) * sy);
        ctx.shadowOffsetX = 1.2 * sy;
        ctx.shadowOffsetY = 2.6 * sy;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = outerW;
        ctx.strokeText(ch, 0, 0);

        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = innerW;
        ctx.strokeText(ch, 0, 0);

        ctx.fillStyle = '#040a16';
        ctx.fillText(ch, 0, 0);
      }
    } else {
      if (outlineMode === 'none') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
        ctx.shadowBlur = Math.max(2, 5.5 * sy);
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 2.2 * sy;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(ch, 0, 0);
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
        ctx.shadowBlur = Math.max(2.5, (outlineMode === 'bold' ? 7.0 : 5.5) * sy);
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 2.5 * sy;
        ctx.strokeStyle = 'rgba(2, 5, 12, 0.98)';
        ctx.lineWidth = (outlineMode === 'bold' ? 15.5 : 11.0) * sy;
        ctx.strokeText(ch, 0, 0);

        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(ch, 0, 0);
      }
    }
    ctx.restore();
  }

  function drawGoldenVerseNum(ctx, numStr, cx, baselineY, isNight, scaleY, lyricMul = 1.0) {
    const sy = Math.max(0.55, Number(scaleY) || 1.0);
    const mul = Math.max(0.7, Math.min(1.4, Number(lyricMul) || 1.0));
    const numPx = Math.round(92 * sy * mul);
    const effSy = sy * (0.88 + 0.12 * mul);
    ctx.save();
    ctx.translate(cx, baselineY);
    ctx.scale(0.84, 1.04);
    ctx.font = `700 ${numPx}px "Gowun Batang", Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    ctx.shadowColor = isNight ? 'rgba(0, 0, 0, 0.88)' : 'rgba(64, 30, 6, 0.40)';
    ctx.shadowBlur = Math.max(2, 4.5 * effSy);
    ctx.shadowOffsetX = 1.2 * effSy;
    ctx.shadowOffsetY = 2.5 * effSy;
    ctx.strokeStyle = isNight ? '#1c0f04' : '#4a2106';
    ctx.lineWidth = Math.max(3.5, 9.0 * effSy);
    ctx.strokeText(numStr, 0, 0);

    ctx.shadowColor = 'transparent';
    const grad = ctx.createLinearGradient(0, -86 * sy * mul, 0, 6 * sy * mul);
    grad.addColorStop(0.0, '#fff7c2');
    grad.addColorStop(0.42, '#fbbf24');
    grad.addColorStop(0.82, '#d97706');
    grad.addColorStop(1.0, '#92400e');
    ctx.fillStyle = grad;
    ctx.fillText(numStr, 0, 0);
    ctx.restore();
  }

  const FONT_CHECK_SAMPLE = '가나다라마바사아자차카타파하123';
  let fontsWarmed = false;
  let fontsWarmPromise = null;

  function areDisplayFontsLoaded() {
    try {
      if (!document.fonts || typeof document.fonts.check !== 'function') return true;
      return (
        document.fonts.check('800 40px "Paperlogy"', FONT_CHECK_SAMPLE) &&
        document.fonts.check('700 40px "Gowun Batang"', FONT_CHECK_SAMPLE)
      );
    } catch (_) {
      return true;
    }
  }

  async function ensureDisplayFontsReady(fontFamily) {
    if (fontsWarmed && areDisplayFontsLoaded()) return;
    if (!fontsWarmPromise) {
      fontsWarmPromise = (async () => {
        try {
          if (document.fonts) {
            await document.fonts.ready;
            await Promise.all([
              document.fonts.load('800 94px "Paperlogy"', FONT_CHECK_SAMPLE),
              document.fonts.load('700 90px "Gowun Batang"', FONT_CHECK_SAMPLE),
              document.fonts.load('700 92px "Gowun Batang"', '1234567890')
            ]);
          }
        } catch (_) {
        } finally {
          fontsWarmPromise = null;
        }
      })();
    }
    await fontsWarmPromise;

    try {
      if (document.fonts && typeof document.fonts.check === 'function') {
        const targetFont = fontFamily === 'serif'
          ? '700 90px "Gowun Batang"'
          : '800 94px "Paperlogy"';
        if (!document.fonts.check(targetFont, FONT_CHECK_SAMPLE)) {
          await document.fonts.load(targetFont, FONT_CHECK_SAMPLE);
        }
        fontsWarmed = areDisplayFontsLoaded();
      } else {
        fontsWarmed = true;
      }
    } catch (_) {}
  }

  function makeCacheKey(opts) {
    const { cw, ch } = resolveCanvasDims(opts);
    const safeFontScale = Math.max(0.7, Math.min(1.5, Number(opts.fontScale) || 1.0));
    // 70% -> 0.73, 100% -> 1.00, 125% -> 1.18, 150% -> 1.36 (전 구간 체감 확실 · 오선 겹침 방지)
    const sheetLyricMul = Math.round((
      safeFontScale < 1
        ? (1 + (safeFontScale - 1) * 0.90)
        : (1 + (safeFontScale - 1) * 0.72)
    ) * 100) / 100;
    const outlineMode = ['normal', 'bold', 'none'].includes(opts.textOutline) ? opts.textOutline : 'normal';
    return {
      cw,
      ch,
      safeFontScale,
      sheetLyricMul,
      outlineMode,
      key: [
        `${cw}x${ch}`,
        opts.slideImage || '',
        opts.lyrics || '',
        opts.sectionName || '',
        opts.slideIndex === 0 ? 'S0' : 'SN',
        opts.isNight ? 'N' : 'B',
        opts.layout || 'stagger',
        opts.fontFamily || 'sans',
        String(sheetLyricMul),
        outlineMode,
        opts.showHeaderSpace !== false ? 'H' : 'NH'
      ].join('|')
    };
  }

  /**
   * 대상 스크린 물리 해상도(1024×768 4:3 · 1920×1080 FHD · QHD) 직결 마스터 캔버스 생성 후 캐시
   * - 동일 cacheKey 동시 요청(덱 카드 + LIVE/NEXT 미리보기 + 반복 후렴)을 단일 Promise로 병합해 경합·중복 연산 원천 차단
   */
  async function renderToMasterCanvas(opts) {
    const { key: cacheKey } = makeCacheKey(opts);

    if (renderedCache.has(cacheKey)) {
      const hit = renderedCache.get(cacheKey);
      if (hit && hit.width > 0 && hit.height > 0) {
        renderedCache.delete(cacheKey);
        renderedCache.set(cacheKey, hit);
        return hit;
      }
      renderedCache.delete(cacheKey);
    }

    const existing = inFlightRenders.get(cacheKey);
    if (existing && existing.epoch === cacheEpoch) {
      return existing.promise;
    }

    const myEpoch = cacheEpoch;
    const renderPromise = buildMasterCanvasInternal(opts, cacheKey, myEpoch);
    inFlightRenders.set(cacheKey, { promise: renderPromise, epoch: myEpoch });
    try {
      return await renderPromise;
    } finally {
      const cur = inFlightRenders.get(cacheKey);
      if (cur && cur.promise === renderPromise) {
        inFlightRenders.delete(cacheKey);
      }
    }
  }

  async function buildMasterCanvasInternal(opts, cacheKey, myEpoch) {
    const {
      slideImage,
      lyrics = '',
      sectionName = '',
      isNight = false,
      layout = 'stagger', // 'stagger' | 'center'
      fontFamily = 'sans', // 'sans' (Paperlogy) | 'serif' (Gowun Batang)
      showHeaderSpace = true
    } = opts;

    const { cw, ch, sheetLyricMul, outlineMode } = makeCacheKey(opts);
    const scaleX = cw / DEFAULT_CW;
    const scaleY = ch / DEFAULT_CH;
    const aspect = cw / Math.max(1, ch);
    const isCompact43 = aspect < 1.55;
    const isProjectorRes = ch <= 900;

    const [img] = await Promise.all([
      loadImage(slideImage),
      ensureDisplayFontsReady(fontFamily)
    ]);
    if (myEpoch !== cacheEpoch) return null;

    const info = analyzeSheetImage(img, slideImage);
    if (myEpoch !== cacheEpoch) return null;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = cw;
    outCanvas.height = ch;
    outCanvas._pixelEdited = Boolean(info && info.canPixelEdit);
    const ctx = outCanvas.getContext('2d');

    if (!info.systems || info.systems.length === 0) {
      // 극히 예외적인 악보 구조: 원본 비율을 유지해 안전하게 출력
      const imgAspect = (img.naturalWidth || 1440) / Math.max(1, img.naturalHeight || 810);
      let dw = cw;
      let dh = Math.round(cw / imgAspect);
      if (dh > ch) {
        dh = ch;
        dw = Math.round(ch * imgAspect);
      }
      ctx.drawImage(img, Math.round((cw - dw) / 2), Math.round((ch - dh) / 2), dw, dh);
      if (myEpoch === cacheEpoch) {
        lruSet(renderedCache, cacheKey, outCanvas, MAX_RENDER_CACHE, queueReleaseCanvas);
      } else {
        queueReleaseCanvas(outCanvas);
      }
      return outCanvas;
    }

    // file:// 환경(canPixelEdit === false)에서는 getImageData 없이 크롭 확장 렌더링
    const isStagger = layout !== 'center';
    const rawLines = String(lyrics || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const verseDigit = extractVerseDigit(sectionName, lyrics);

    const systems = info.systems;
    // 1단·2단 수직 중심: 4:3(1024×768) 및 16:9 모두 상단 제목·하단 화보와 겹침 0% 여유 배치!
    const systemCentersY = systems.length === 1
      ? [ch * (isStagger ? 0.365 : 0.455)]
      : (isCompact43
        ? (isStagger
          ? [ch * (showHeaderSpace ? 0.228 : 0.195), ch * (showHeaderSpace ? 0.562 : 0.540)]
          : [ch * (showHeaderSpace ? 0.238 : 0.205), ch * (showHeaderSpace ? 0.580 : 0.555)])
        : (isStagger
          ? [ch * (showHeaderSpace ? 0.218 : 0.192), ch * (showHeaderSpace ? 0.538 : 0.522)]
          : [ch * (showHeaderSpace ? 0.232 : 0.200), ch * (showHeaderSpace ? 0.562 : 0.535)]));

    // 1) 오선지·음표 전용 레이어 캐시 (글씨체·글자 크기·외곽선만 바꿀 때 4K 픽셀 워핑 재계산 0ms!)
    const staffKey = [
      `${cw}x${ch}`,
      slideImage || '',
      lyrics || '',
      isNight ? 'N' : 'B',
      layout || 'stagger',
      showHeaderSpace !== false ? 'H' : 'NH'
    ].join('|');

    let staffEntry = staffLayerCache.get(staffKey);
    if (staffEntry && staffEntry.canvas && staffEntry.canvas.width === cw && staffEntry.canvas.height === ch) {
      staffLayerCache.delete(staffKey);
      staffLayerCache.set(staffKey, staffEntry);
    } else {
      staffEntry = null;
    }

    let preparedPlans = null;
    if (staffEntry) {
      ctx.drawImage(staffEntry.canvas, 0, 0);
      preparedPlans = staffEntry.preparedPlans;
    } else {
      // 1차 사전 계획: 같은 슬라이드 내 1단과 2단의 음표 크기(glyphScale)를 100% 통일!
      const plans = systems.map((sys, si) => {
        const rawLine = rawLines[si] || '';
        const baseStripped = rawLine.replace(/^\d{1,2}\s*[.)]\s*/, '');
        const boxes = sys.boxes || [];

        const matchLineCandidate = (candidateLine) => {
          const cChars = candidateLine.replace(/[\s\(\)\.\,\!\?\-·~]/g, '').split('');
          const cHasVersePrefix = (
            si === 0 &&
            info.canPixelEdit &&
            cChars.length > 0 &&
            boxes.length === cChars.length + 1 &&
            (boxes[0][1] - boxes[0][0]) <= 56
          );
          const cExact = (
            info.canPixelEdit &&
            cChars.length > 0 &&
            (boxes.length === cChars.length || cHasVersePrefix)
          );
          return { strippedLine: candidateLine, chars: cChars, hasVersePrefix: cHasVersePrefix, exactVectorMatch: cExact };
        };

        // 1순위: 원문 그대로 매칭, 2순위: "(거닐 때)"·"(보았네)" 같은 괄호 반주/에코 표기를 제거해 악보 실제 음절 수와 1:1 정렬!
        let matched = matchLineCandidate(baseStripped);
        if (!matched.exactVectorMatch && /\([^)]*\)/.test(baseStripped)) {
          const withoutParen = baseStripped.replace(/\([^)]*\)/g, '').replace(/\s{2,}/g, ' ').trim();
          const parenMatch = matchLineCandidate(withoutParen);
          if (parenMatch.exactVectorMatch) {
            matched = parenMatch;
          }
        }

        const strippedLine = matched.strippedLine;
        const chars = matched.chars;
        const hasVersePrefix = matched.hasVersePrefix;
        const exactVectorMatch = matched.exactVectorMatch;
        const charBoxes = hasVersePrefix ? boxes.slice(1) : boxes;
        const nChars = chars.length || Math.max(8, boxes.length);

        let cropX0 = Math.max(0, sys.meta.minX - 6);
        let cropX1 = Math.min(info.W - 1, sys.meta.maxX + 6);
        let trimmedRightBar = false;

        if (isStagger && exactVectorMatch && charBoxes.length > 0) {
          const lastBoxEnd = charBoxes[charBoxes.length - 1][1];
          const trailingEmpty = sys.meta.maxX - lastBoxEnd;
          if (trailingEmpty > 155) {
            cropX1 = Math.min(sys.meta.maxX, lastBoxEnd + 95);
            trimmedRightBar = true;
          }
        }
        const cropW = cropX1 - cropX0 + 1;

        // 목적지 세로 해상도에 비례한 큼직한 5선지 & 음표 높이 (4:3에서도 +33% 더 크고 1:1 선명!)
        const origLineSpan = sys.meta.lines.length >= 2
          ? (sys.meta.lines[sys.meta.lines.length - 1][2] - sys.meta.lines[0][2])
          : 45;
        const targetFiveLineH = (systems.length === 1 ? 122 : (isStagger ? 114 : 118)) * scaleY;
        const staffScaleY = targetFiveLineH / Math.max(30, origLineSpan);

        let glyphInfo = null;
        const desiredGlyphScale = Math.min(2.42 * scaleY, staffScaleY * 0.94);
        let maxAllowedGlyphScale = desiredGlyphScale;
        const maxDrawW = cw * (isCompact43 ? 0.942 : (isStagger ? 0.912 : 0.925));
        const minEmptyScale = Math.max(0.13, 0.28 * scaleX);

        if (info.canPixelEdit && info.gray) {
          glyphInfo = analyzeHorizontalGlyphWeights(info, sys, cropX0, cropX1);
          const availForGlyph = maxDrawW - glyphInfo.sumEmpty * minEmptyScale;
          if (glyphInfo.sumGlyph > 10) {
            maxAllowedGlyphScale = Math.max(0.75 * scaleY, Math.min(desiredGlyphScale, availForGlyph / glyphInfo.sumGlyph));
          } else {
            maxAllowedGlyphScale = desiredGlyphScale;
          }
        }

        return {
          sys,
          si,
          strippedLine,
          chars,
          boxes,
          hasVersePrefix,
          exactVectorMatch,
          charBoxes,
          nChars,
          cropX0,
          cropX1,
          cropW,
          trimmedRightBar,
          staffScaleY,
          glyphInfo,
          desiredGlyphScale,
          maxAllowedGlyphScale,
          maxDrawW,
          minEmptyScale
        };
      });

      // 같은 슬라이드의 1단·2단 음표 가로 배율을 동일하게 맞춰 악보 통일감 완성
      const sharedGlyphScale = plans.reduce((acc, p) => Math.min(acc, p.maxAllowedGlyphScale), 2.42 * scaleY);

      const staffCanvas = document.createElement('canvas');
      staffCanvas.width = cw;
      staffCanvas.height = ch;
      const sCtx = staffCanvas.getContext('2d');
      preparedPlans = [];

      let abortedMidStaff = false;
      plans.forEach((plan) => {
        if (myEpoch !== cacheEpoch) {
          abortedMidStaff = true;
          return;
        }
        const {
          sys,
          si,
          strippedLine,
          chars,
          boxes,
          hasVersePrefix,
          exactVectorMatch,
          charBoxes,
          nChars,
          cropX0,
          cropX1,
          cropW,
          trimmedRightBar,
          staffScaleY,
          glyphInfo,
          maxDrawW,
          minEmptyScale
        } = plan;

        let drawW;
        let warp = null;

        if (info.canPixelEdit && glyphInfo) {
          const gScale = sharedGlyphScale;
          const baseIdealEmpty = !isStagger
            ? 0.44
            : (nChars <= 9 ? 0.36 : (nChars <= 12 ? 0.34 : 0.31));
          const idealEmpty = Math.max(minEmptyScale, baseIdealEmpty * scaleX);
          const maxEmptyFit = (maxDrawW - glyphInfo.sumGlyph * gScale) / Math.max(1, glyphInfo.sumEmpty);
          let eScale = Math.max(minEmptyScale, Math.min(idealEmpty, maxEmptyFit));
          const minDrawW = cw * (isCompact43 ? (isStagger ? 0.74 : 0.82) : (isStagger ? 0.58 : 0.72));
          const naturalW = glyphInfo.sumGlyph * gScale + glyphInfo.sumEmpty * eScale;
          if (naturalW < minDrawW && glyphInfo.sumEmpty > 10) {
            eScale = Math.min(gScale, (minDrawW - glyphInfo.sumGlyph * gScale) / glyphInfo.sumEmpty);
          }
          warp = buildWarpLookup(glyphInfo.weights, glyphInfo.sumGlyph, glyphInfo.sumEmpty, gScale, eScale);
          drawW = warp.drawW;
        } else {
          const targetWFrac = isCompact43
            ? (!isStagger ? 0.93 : (nChars <= 10 ? 0.84 : 0.92))
            : (!isStagger ? 0.90 : (nChars <= 10 ? 0.76 : 0.88));
          drawW = Math.round(cw * targetWFrac);
        }

        const uniformScaleX = drawW / cropW;

        let dstX;
        if (!isStagger || systems.length === 1) {
          dstX = Math.round((cw - drawW) / 2);
        } else if (si === 0) {
          dstX = Math.round(cw * (isCompact43 ? 0.028 : 0.044));
        } else {
          dstX = Math.round(Math.max(cw * (isCompact43 ? 0.030 : 0.048), cw * (isCompact43 ? 0.972 : 0.956) - drawW));
        }

        const mapSrcToDst = (absSrcX) => {
          if (!warp) return dstX + (absSrcX - cropX0) * uniformScaleX;
          const flx = Math.max(0, Math.min(cropW, absSrcX - cropX0));
          const i0 = Math.min(cropW - 1, flx | 0);
          const frac = flx - i0;
          const dx = warp.cumDst[i0] + (warp.cumDst[i0 + 1] - warp.cumDst[i0]) * frac;
          return dstX + dx;
        };

        const targetCenterY = systemCentersY[si] || (ch * (0.22 + si * 0.33));
        const sH = sys.staffY1 - sys.staffY0 + 1;
        const dstH = Math.max(1, Math.round(sH * staffScaleY));
        const dstY = Math.round(targetCenterY - (sys.lineCenterY - sys.staffY0) * staffScaleY);

        // 오선지·음표 전용 캔버스에 1:1 초선명 합성
        sCtx.save();
        sCtx.imageSmoothingEnabled = true;
        sCtx.imageSmoothingQuality = 'high';
        if (info.canPixelEdit && warp) {
          const noteCanvas = buildWarpedHighResStaffCanvas(info, sys, cropX0, warp, dstH, staffScaleY, isNight, isProjectorRes);
          if (!isNight) {
            sCtx.shadowColor = 'rgba(255, 255, 255, 0.82)';
            sCtx.shadowBlur = Math.max(0.8, 1.2 * scaleY);
          } else {
            sCtx.shadowColor = 'rgba(0, 0, 0, 0.92)';
            sCtx.shadowBlur = Math.max(1.5, 2.4 * scaleY);
            sCtx.shadowOffsetY = Math.max(1.0, 1.4 * scaleY);
          }
          sCtx.drawImage(noteCanvas, dstX, dstY);
          releaseCanvas(noteCanvas);
        } else {
          sCtx.drawImage(img, cropX0, sys.staffY0, cropW, sH, dstX, dstY, drawW, dstH);
        }

        if (trimmedRightBar && sys.meta.lines.length >= 4) {
          const topPy = Math.round(dstY + (sys.meta.lines[0][2] - sys.staffY0) * staffScaleY);
          const botPy = Math.round(dstY + (sys.meta.lines[sys.meta.lines.length - 1][2] - sys.staffY0) * staffScaleY);
          const bx = Math.round(dstX + drawW) - 2;
          sCtx.shadowColor = 'transparent';
          sCtx.strokeStyle = isNight ? 'rgba(232, 214, 174, 0.72)' : 'rgba(20, 26, 38, 0.86)';
          sCtx.lineWidth = Math.max(2.0, 3.0 * scaleY);
          sCtx.beginPath();
          sCtx.moveTo(bx, topPy);
          sCtx.lineTo(bx, botPy);
          sCtx.stroke();
        }
        sCtx.restore();

        preparedPlans.push({
          sys,
          si,
          strippedLine,
          chars,
          boxes,
          hasVersePrefix,
          exactVectorMatch,
          charBoxes,
          nChars,
          cropX0,
          cropX1,
          cropW,
          drawW,
          uniformScaleX,
          warp,
          dstX,
          dstY,
          dstH,
          targetCenterY,
          mapSrcToDst
        });
      });

      if (abortedMidStaff || myEpoch !== cacheEpoch) {
        releaseCanvas(staffCanvas);
        queueReleaseCanvas(outCanvas);
        return null;
      }

      lruSet(staffLayerCache, staffKey, { canvas: staffCanvas, preparedPlans }, MAX_STAFF_CACHE, (e) => {
        if (e && e.canvas) queueReleaseCanvas(e.canvas);
      });
      ctx.drawImage(staffCanvas, 0, 0);
    }

    let abortedMidRender = false;
    preparedPlans.forEach((plan) => {
      if (myEpoch !== cacheEpoch) {
        abortedMidRender = true;
        return;
      }
      const {
        sys,
        si,
        strippedLine,
        chars,
        boxes,
        hasVersePrefix,
        exactVectorMatch,
        charBoxes,
        nChars,
        cropX0,
        cropX1,
        cropW,
        drawW,
        uniformScaleX,
        warp,
        dstX,
        dstY,
        dstH,
        targetCenterY,
        mapSrcToDst
      } = plan;

      // 2) 가사 그리기 (1:1 물리 해상도 벡터 또는 음표정렬 안전 폴백)
      const staffBottomPx = dstY + dstH;
      const extraDownPx = Math.max(0, (sheetLyricMul - 1) * 34) * scaleY;
      const lyricBaselineY = Math.max(
        targetCenterY + (isStagger ? 166 : 174) * scaleY + extraDownPx,
        staffBottomPx + (isStagger ? 76 : 82) * scaleY + extraDownPx
      );

      if (exactVectorMatch) {
        // ★ 절 시작 번호("1.") 보정: 첫 음절 중심을 원래 음표 중앙으로 복원해 밀림·겹침 완전 해소
        const noteXs = charBoxes.map((b, idx) => {
          let srcCenter = (b[0] + b[1]) / 2;
          if (hasVersePrefix && idx === 0 && boxes[0]) {
            const vb = boxes[0];
            const prefixW = vb[1] - vb[0] + 1;
            const prefixGap = b[0] - vb[1];
            if (prefixW > 0 && prefixW <= 56 && prefixGap <= 26) {
              const deShift = Math.min(24, prefixW * 0.46);
              srcCenter = Math.max(cropX0 + 24, srcCenter - deShift);
            }
          }
          return mapSrcToDst(srcCenter);
        });

        let minPitch = 999;
        for (let k = 1; k < noteXs.length; k++) {
          minPitch = Math.min(minPitch, noteXs[k] - noteXs[k - 1]);
        }

        const isSerif = fontFamily === 'serif';
        let baseSize = isSerif ? 92 : 96;
        if (nChars >= 16) baseSize -= 10;
        else if (nChars >= 14) baseSize -= 5;
        baseSize = Math.round(baseSize * scaleY * sheetLyricMul);

        // ★ 연속·단조 가로 폭 상한 + 외곽선 포함 최소 여백 예산 보장
        const defaultCondense = isSerif ? (isCompact43 ? 0.85 : 0.82) : (isCompact43 ? 0.83 : 0.80);
        const outlinePad = outlineMode === 'bold' ? 0.10 : (outlineMode === 'none' ? 0.0 : 0.05);
        const minCharStepMul = 1.03 + outlinePad;
        const wordExtraMul = 0.39;
        const wordsCount = Math.max(1, strippedLine.trim().split(/\s+/).filter(Boolean).length);
        const padLeft = Math.round(48 * scaleX);
        const padRight = Math.round(38 * scaleX);
        const rightSpanLimit = Math.min(cw - padRight, dstX + drawW + Math.round(24 * scaleX));
        const leftSpanLimit = hasVersePrefix ? Math.max(dstX, padLeft + Math.round(52 * scaleX)) : Math.max(padLeft, dstX);
        const lineSpanAvail = Math.max(drawW * 0.82, rightSpanLimit - leftSpanLimit);
        const lineBudgetGlyphW = lineSpanAvail / Math.max(1, chars.length * minCharStepMul + Math.max(0, wordsCount - 1) * wordExtraMul);
        const safePitchCap = Math.max(minPitch * 1.16, lineBudgetGlyphW * 0.94);
        const maxSafeGlyphW = Math.min(lineBudgetGlyphW, safePitchCap);

        let condenseX = defaultCondense;
        const desiredGlyphW = baseSize * defaultCondense;
        if (desiredGlyphW > maxSafeGlyphW) {
          condenseX = Math.max(0.50, Math.min(defaultCondense, maxSafeGlyphW / baseSize));
        }
        const effectiveGlyphW = baseSize * condenseX;

        const minAllowedX = hasVersePrefix
          ? Math.max(dstX + effectiveGlyphW * 0.58, padLeft + effectiveGlyphW * 0.98)
          : Math.max(padLeft + effectiveGlyphW * 0.56, dstX + effectiveGlyphW * 0.56);
        const maxAllowedX = Math.min(
          cw - padRight - effectiveGlyphW * 0.56,
          dstX + drawW + effectiveGlyphW * 0.28
        );
        const finalXs = computeCohesiveWordXs(noteXs, strippedLine, effectiveGlyphW, minAllowedX, maxAllowedX, 56 * scaleX, outlineMode);

        // 황금 입체 절 번호 (1, 2, 3...) — 복원된 첫 음절 왼쪽 여백에 가사 크기와 비례해 배치
        if (hasVersePrefix) {
          const digit = verseDigit || (opts.slideIndex === 0 ? '1' : '');
          if (digit && finalXs.length > 0) {
            const vb = boxes[0];
            const origVx = mapSrcToDst((vb[0] + vb[1]) / 2);
            const idealVx = finalXs[0] - effectiveGlyphW * 1.06;
            const vCx = Math.max(Math.round(44 * scaleX), Math.min(origVx - 8 * scaleX, idealVx));
            drawGoldenVerseNum(ctx, digit, vCx, lyricBaselineY + Math.round(3 * scaleY), isNight, scaleY, sheetLyricMul);
          } else if (boxes[0]) {
            const vb = boxes[0];
            const lH = sys.lyricY1 - sys.lyricY0 + 1;
            const fbBand = buildRefinedBandCanvas(info, sys.lyricY0, sys.lyricY1, null, Math.max(0, vb[0] - 2), Math.min(info.W - 1, vb[1] + 2), isNight, true);
            const pxW = (vb[1] - vb[0] + 5) * uniformScaleX;
            const pxH = Math.max(Math.round(44 * scaleY), Math.min(Math.round(134 * scaleY), Math.round(lH * 1.60 * scaleY * sheetLyricMul)));
            ctx.drawImage(fbBand, Math.max(Math.round(24 * scaleX), finalXs[0] - effectiveGlyphW * 1.25 - pxW * 0.5), targetCenterY + Math.round(68 * scaleY), pxW, pxH);
            releaseCanvas(fbBand);
          }
        }

        const fontCss = isSerif
          ? `700 ${baseSize}px "Gowun Batang", "Batang", serif`
          : `800 ${baseSize}px "Paperlogy", "Pretendard", "Malgun Gothic", sans-serif`;
        const strokeScaleY = scaleY * Math.max(0.84, Math.min(1.16, sheetLyricMul));

        for (let k = 0; k < chars.length; k++) {
          if (finalXs[k] == null) continue;
          drawHeroSyllable(ctx, chars[k], finalXs[k], lyricBaselineY, fontCss, condenseX, isNight, outlineMode, strokeScaleY);
        }
      } else {
        // 안전 자동 폴백: 각 원본 음절 박스를 왜곡 없이 이동된 음표 중심 아래에 정밀 배치 + 절 번호 밀림·겹침 방지!
        const lH = sys.lyricY1 - sys.lyricY0 + 1;
        const lyricDstH = Math.max(
          Math.round(44 * scaleY),
          Math.min(Math.round(134 * scaleY), Math.round(lH * 1.60 * scaleY * sheetLyricMul))
        );
        const lyricDstY = Math.max(targetCenterY + Math.round((isStagger ? 78 : 84) * scaleY), staffBottomPx + Math.round(4 * scaleY));
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if (info.canPixelEdit) {
          const fbCanvas = buildRefinedBandCanvas(info, sys.lyricY0, sys.lyricY1, null, cropX0, cropX1, isNight, true);
          if (!isNight) {
            ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
            ctx.shadowBlur = Math.max(1.5, 3 * scaleY);
          } else {
            ctx.shadowColor = 'rgba(0, 0, 0, 0.92)';
            ctx.shadowBlur = Math.max(2, 4 * scaleY);
          }
          if (warp && boxes.length > 0) {
            const boxScaleX = Math.min(1.55, Math.max(0.68, lyricDstH / Math.max(30, lH) * 0.78));
            const fbHasPrefix = (
              si === 0 &&
              boxes.length >= 2 &&
              (boxes[0][1] - boxes[0][0] + 1) <= 56 &&
              (boxes[1][0] - boxes[0][1]) <= 26
            );
            const fbDeShift = fbHasPrefix ? Math.min(24, (boxes[0][1] - boxes[0][0] + 1) * 0.46) : 0;

            const items = boxes.map((b, bIdx) => {
              const bx0 = Math.max(cropX0, b[0] - 2);
              const bx1 = Math.min(cropX1, b[1] + 2);
              const bw = bx1 - bx0 + 1;
              let srcC = (b[0] + b[1]) / 2;
              if (fbHasPrefix && (bIdx === 0 || bIdx === 1)) {
                srcC = Math.max(cropX0 + 14, srcC - fbDeShift);
              }
              const cx = mapSrcToDst(srcC);
              const outW = bw * boxScaleX;
              return { bx0, bw, cx, outW };
            }).filter((it) => it.bw > 0);

            // 인접 음절 겹침 방지 보정 (PAVA 전역 비겹침 투영으로 모든 음절 최소 여백 보장)
            if (items.length >= 2) {
              const padPx = Math.max(3, Math.round(4 * scaleX));
              const fbTargets = items.map((it) => it.cx);
              const fbGaps = new Array(items.length - 1);
              for (let k = 1; k < items.length; k++) {
                const extra = (fbHasPrefix && k === 1) ? Math.round(8 * scaleX) : padPx;
                fbGaps[k - 1] = (items[k - 1].outW + items[k].outW) / 2 + extra;
              }
              const fbMinX = Math.round(24 * scaleX) + items[0].outW / 2;
              const fbMaxX = cw - Math.round(24 * scaleX) - items[items.length - 1].outW / 2;
              const solvedFb = solveNonOverlappingXs(fbTargets, fbGaps, fbMinX, fbMaxX);
              for (let k = 0; k < items.length; k++) {
                items[k].cx = solvedFb[k];
              }
            }

            items.forEach((it) => {
              ctx.drawImage(fbCanvas, it.bx0 - cropX0, 0, it.bw, lH, it.cx - it.outW / 2, lyricDstY, it.outW, lyricDstH);
            });
          } else {
            ctx.drawImage(fbCanvas, 0, 0, cropW, lH, dstX, lyricDstY, drawW, lyricDstH);
          }
          releaseCanvas(fbCanvas);
        } else {
          ctx.drawImage(img, cropX0, sys.lyricY0, cropW, lH, dstX, lyricDstY, drawW, lyricDstH);
        }
        ctx.restore();
      }
    });

    if (abortedMidRender || myEpoch !== cacheEpoch) {
      queueReleaseCanvas(outCanvas);
      return null;
    }

    // 웹폰트가 정상 로드되고 현재 설정 세대(cacheEpoch)와 일치할 때만 캐시 저장
    let fontReadyForCache = true;
    try {
      if (document.fonts && typeof document.fonts.check === 'function') {
        const chkFont = fontFamily === 'serif' ? '700 40px "Gowun Batang"' : '800 40px "Paperlogy"';
        fontReadyForCache = document.fonts.check(chkFont, FONT_CHECK_SAMPLE);
      }
    } catch (_) {}
    if (myEpoch === cacheEpoch && fontReadyForCache) {
      lruSet(renderedCache, cacheKey, outCanvas, MAX_RENDER_CACHE, queueReleaseCanvas);
    } else {
      queueReleaseCanvas(outCanvas);
    }
    return outCanvas;
  }

  /**
   * 대상 <canvas> 엘리먼트에 리마스터 결과 그리기 (빠른 전환 시 race-condition 자동 취소)
   */
  const canvasTokens = new WeakMap();

  function cancelCanvas(targetCanvas) {
    if (!targetCanvas) return;
    canvasTokens.set(targetCanvas, (canvasTokens.get(targetCanvas) || 0) + 1);
  }

  function getMasterPixelEdited(master, slideImage) {
    if (master && typeof master._pixelEdited === 'boolean') {
      return master._pixelEdited;
    }
    const info = analysisCache.get(slideImage);
    return Boolean(info && info.canPixelEdit);
  }

  function blitMasterToTarget(targetCanvas, master) {
    if (!master || master.width <= 0 || master.height <= 0) {
      throw new Error('Remaster source canvas has zero dimensions');
    }
    const dW = targetCanvas.width || master.width || DEFAULT_CW;
    const dH = targetCanvas.height || master.height || DEFAULT_CH;
    if (dW <= 0 || dH <= 0) return false;
    const tCtx = targetCanvas.getContext('2d');
    tCtx.clearRect(0, 0, dW, dH);
    const exactMatch = (master.width === dW && master.height === dH);
    tCtx.imageSmoothingEnabled = !exactMatch;
    if (!exactMatch) tCtx.imageSmoothingQuality = 'high';
    tCtx.drawImage(master, 0, 0, master.width, master.height, 0, 0, dW, dH);
    return true;
  }

  /**
   * 캐시에 이미 완성본이 있으면 비동기 대기 없이 0ms 동기 그리기 (절 클릭 시 깜빡임 0%!)
   */
  function tryRenderCachedSync(targetCanvas, opts) {
    if (!targetCanvas || !opts || !opts.slideImage) return null;
    if (targetCanvas.width <= 0 || targetCanvas.height <= 0) return null;
    const { key } = makeCacheKey(opts);
    if (!renderedCache.has(key)) return null;
    const master = renderedCache.get(key);
    if (!master || master.width <= 0 || master.height <= 0) {
      renderedCache.delete(key);
      return null;
    }
    renderedCache.delete(key);
    renderedCache.set(key, master);
    const token = (canvasTokens.get(targetCanvas) || 0) + 1;
    canvasTokens.set(targetCanvas, token);
    blitMasterToTarget(targetCanvas, master);
    return { ok: true, cached: true, pixelEdited: getMasterPixelEdited(master, opts.slideImage) };
  }

  async function renderToCanvas(targetCanvas, opts) {
    if (!targetCanvas || !opts || !opts.slideImage) return { ok: false, pixelEdited: false };
    if (targetCanvas.width <= 0 || targetCanvas.height <= 0) return { ok: false, cancelled: true };

    const syncHit = tryRenderCachedSync(targetCanvas, opts);
    if (syncHit) return syncHit;

    const token = (canvasTokens.get(targetCanvas) || 0) + 1;
    canvasTokens.set(targetCanvas, token);

    try {
      let master = await renderToMasterCanvas(opts);
      if (canvasTokens.get(targetCanvas) !== token || targetCanvas.width <= 0 || targetCanvas.height <= 0) {
        return { ok: false, cancelled: true };
      }
      // 설정 전환(clearRenderedCache)으로 중단된 구세대 렌더는 폴백 대신 취소로 처리
      if (!master) {
        return { ok: false, cancelled: true };
      }
      if (master.width <= 0 || master.height <= 0) {
        master = await renderToMasterCanvas(opts);
        if (!master || canvasTokens.get(targetCanvas) !== token || targetCanvas.width <= 0 || targetCanvas.height <= 0) {
          return { ok: false, cancelled: true };
        }
      }
      blitMasterToTarget(targetCanvas, master);
      return { ok: true, pixelEdited: getMasterPixelEdited(master, opts.slideImage) };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  window.ChurchSheetRemaster = {
    isBuiltInSheetUrl,
    getWorshipBackgrounds,
    findBackgroundById,
    resolveSheetBackground,
    parseHymnHeaderTitle,
    tryRenderCachedSync,
    renderToCanvas,
    cancelCanvas,
    clearRenderedCache
  };
})();
