/**
 * 주찬양 자막 송출기 - 실시간 4K 내장 찬송가 악보 리마스터 엔진
 * - 원본 sheets/001~645/*.webp (5,455장)을 무수정 보존하면서 송출 순간 실시간 4K 렌더링
 * - 3×3 국소 밀도 연속 보정: 오선지는 연하고 섬세하게, 음표는 또렷하고 진하게 (2분음표·조표 무결점)
 * - 1단 좌상단 → 2단 우측 대각선 계단 구도 + 스마트 어절 자간 응집 + 페이퍼로지 4K 장체 + 황금 입체 절 번호
 * - 특수 슬라이드 및 file:// 환경에서도 깨짐 없는 자동 폴백 지원
 */
(function () {
  'use strict';

  const CW = 1920;
  const CH = 1080;
  const BUILTIN_SHEET_RE = /(^|\/)sheets\/\d{3}\/\d+\.webp(\?|$)/i;

  const imgCache = new Map();
  const analysisCache = new Map();
  const renderedCache = new Map();
  const MAX_IMG_CACHE = 40;
  const MAX_ANALYSIS_CACHE = 36;
  const MAX_RENDER_CACHE = 24;

  let offCanvas = null;
  let offCtx = null;

  function releaseCanvas(c) {
    if (!c) return;
    try {
      c.width = 0;
      c.height = 0;
    } catch (_) {}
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
    renderedCache.forEach((c) => releaseCanvas(c));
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
   * 2) 1080p 목적지 해상도 직결 초선명 오선지·음표 렌더러:
   *    - 순수 5선지 가로선: 2.5배 확대해도 두껍게 뭉개지지 않고 ~2.3px 섬세하고 가느다란 헤어라인(56%)으로 유지
   *    - 음표 머리·기둥·높은음자리표·조표·꼬리·박자표: 비균일 워프로 큼직하고 둥글게 확대 + S-커브 벡터급 선명도(95%)
   */
  function buildWarpedHighResStaffCanvas(info, sys, cropX0, warp, dstH, staffScaleY, isNight) {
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

    // 1080p 기준 각 dy행이 어느 5선([ry0, ry1, center])에 속하는지 사전 계산 (2px·3px 선 모두 완벽 대응)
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

    for (let dy = 0; dy < dstH; dy++) {
      const sy = rowSrcY[dy];
      const lIdx = rowLineIdx[dy];
      const pxDistFromLine = rowPxDist[dy];
      const nearLine = lIdx >= 0 ? lineMeta[lIdx] : null;
      const rowOffset = dy * drawW * 4;

      for (let dx = 0; dx < drawW; dx++) {
        const sx = cropX0 + srcXOfDstX[dx];
        const luma = sampleGrayBilinear(gray, W, H, sx, sy);
        if (luma >= 230) continue;

        let isPureStaffLine = false;
        if (nearLine) {
          // 각 5선의 상·하단 바깥 1.22px 지점이 양쪽 모두 밝을 때만 균일한 2.2px 헤어라인 보정
          // -> 5개 가로선 전부 끊김 없이 균일하게 섬세하며, 음표·2분음표·조표가 닿는 곳은 100% 진하게 보존!
          const a1 = sampleGrayBilinear(gray, W, H, sx, nearLine[0] - 1.22);
          const b1 = sampleGrayBilinear(gray, W, H, sx, nearLine[1] + 1.22);
          if (a1 > 185 && b1 > 185) {
            isPureStaffLine = true;
          }
        }

        const op = rowOffset + dx * 4;
        if (isPureStaffLine) {
          // 5선지 가로선: 2.2px 섬세하고 가벼운 헤어라인 (음표보다 분명하게 연함)
          if (pxDistFromLine >= 1.55) continue;
          const profile = pxDistFromLine <= 0.65
            ? 1.0
            : Math.max(0, 1 - (pxDistFromLine - 0.65) / 0.90);
          const centerLuma = sampleGrayBilinear(gray, W, H, sx, nearLine[2]);
          const srcPres = Math.max(0, Math.min(1, (230 - centerLuma) / 92));
          // 야간 화보: 5선지는 은은한 따뜻한 골드 실선(0.27)으로 한 톤 낮춰 순백 가사와 눈부심·어지러움 방지
          const alpha = profile * srcPres * (isNight ? 0.27 : 0.52);
          if (alpha < 0.02) continue;

          if (!isNight) {
            od[op] = 46;
            od[op + 1] = 52;
            od[op + 2] = 64;
          } else {
            od[op] = 212;
            od[op + 1] = 192;
            od[op + 2] = 152;
          }
          od[op + 3] = Math.round(alpha * 255);
        } else {
          // 음표 머리·기둥·높은음자리표·조표·꼬리·박자표·마디선:
          // 1) 원본 악보의 채워진 음표 머리(4·8·16분음표) 내부에 들어있는 회색 광택 "물방울 공간"(luma 95~216)을
          //    주변 4방향 어두운 잉크 폐쇄 검사로 정확히 식별해 100% 말끔히 채움 (진짜 2분음표 속 빈 공간 luma 233~253은 보존!)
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
              ? Math.max(0, Math.min(1, (206 - luma) / 96))
              : Math.max(0, Math.min(1, (214 - luma) / 104));
            const smooth = t * t * (3 - 2 * t);
            crisp = t * 0.25 + smooth * 0.75;
          }

          const alpha = Math.min(1, crisp * (isNight ? 0.80 : 0.95));
          if (alpha < 0.02) continue;

          // 물방울 광택(sheen) 제거 → 밝은/어두운 화보 모두 깔끔하게 완전히 채워진 단색 음표
          if (!isNight) {
            od[op] = 16;
            od[op + 1] = 22;
            od[op + 2] = 35;
          } else {
            od[op] = 232;
            od[op + 1] = 210;
            od[op + 2] = 162;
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
   * 어절(단어) 자간 응집 알고리즘:
   * 음표 위치에서 과도하게 벗어나지 않으면서 같은 단어 글자들은 자연스럽게 묶고, 단어 사이는 띄어쓰기 확보
   */
  function computeCohesiveWordXs(noteXs, rawLine, glyphW, minAllowedX, maxAllowedX) {
    const words = rawLine.trim().split(/\s+/).filter(Boolean);
    const wordGroups = [];
    let cursor = 0;
    for (const w of words) {
      const clean = w.replace(/[\(\)\.\,\!\?\-·~]/g, '');
      if (!clean.length) continue;
      const idxs = [];
      for (let i = 0; i < clean.length && cursor < noteXs.length; i++, cursor++) {
        idxs.push(cursor);
      }
      if (idxs.length) wordGroups.push(idxs);
    }
    if (cursor !== noteXs.length) return noteXs.slice();

    const out = noteXs.slice();
    const idealStep = glyphW * 0.94;

    for (const grp of wordGroups) {
      if (grp.length <= 1) continue;
      const origCenter = grp.reduce((s, idx) => s + noteXs[idx], 0) / grp.length;
      const span = (grp.length - 1) * idealStep;
      for (let j = 0; j < grp.length; j++) {
        const idx = grp[j];
        const tightX = origCenter - span / 2 + j * idealStep;
        const blended = noteXs[idx] * 0.30 + tightX * 0.70;
        const delta = Math.max(-56, Math.min(56, blended - noteXs[idx]));
        out[idx] = noteXs[idx] + delta;
      }
    }

    const wordBreakMinGap = glyphW * 1.28;
    const intraWordMinGap = glyphW * 0.88;
    const wordEndSet = new Set();
    let acc = 0;
    for (const grp of wordGroups) {
      acc += grp.length;
      wordEndSet.add(acc - 1);
    }

    for (let i = 1; i < out.length; i++) {
      const minGap = wordEndSet.has(i - 1) ? wordBreakMinGap : intraWordMinGap;
      if (out[i] - out[i - 1] < minGap) {
        const push = (minGap - (out[i] - out[i - 1])) / 2;
        out[i - 1] -= push;
        out[i] += push;
      }
    }

    if (out.length && out[0] < minAllowedX) {
      const shift = minAllowedX - out[0];
      for (let i = 0; i < out.length; i++) out[i] += shift;
    }
    if (out.length && out[out.length - 1] > maxAllowedX) {
      const shift = out[out.length - 1] - maxAllowedX;
      for (let i = 0; i < out.length; i++) out[i] -= shift;
    }
    return out;
  }

  function drawHeroSyllable(ctx, ch, cx, baselineY, fontCss, condenseX, isNight, textOutline) {
    const outlineMode = ['normal', 'bold', 'none'].includes(textOutline) ? textOutline : 'normal';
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
        ctx.shadowColor = 'rgba(20, 12, 4, 0.28)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 1.5;
        ctx.shadowOffsetY = 3.5;
        ctx.fillStyle = '#071122';
        ctx.fillText(ch, 0, 0);
      } else {
        const outerW = outlineMode === 'bold' ? 17.5 : 12.5;
        const innerW = outlineMode === 'bold' ? 15.0 : 10.5;
        ctx.shadowColor = outlineMode === 'bold' ? 'rgba(20, 12, 4, 0.44)' : 'rgba(20, 12, 4, 0.36)';
        ctx.shadowBlur = outlineMode === 'bold' ? 16 : 14;
        ctx.shadowOffsetX = 2.0;
        ctx.shadowOffsetY = 5.0;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = outerW;
        ctx.strokeText(ch, 0, 0);

        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = innerW;
        ctx.strokeText(ch, 0, 0);

        ctx.fillStyle = '#071122';
        ctx.fillText(ch, 0, 0);
      }
    } else {
      if (outlineMode === 'none') {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 3;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(ch, 0, 0);
      } else {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
        ctx.shadowBlur = outlineMode === 'bold' ? 16 : 13;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 4;
        ctx.strokeStyle = 'rgba(4, 7, 16, 0.96)';
        ctx.lineWidth = outlineMode === 'bold' ? 16.5 : 11.5;
        ctx.strokeText(ch, 0, 0);

        ctx.shadowColor = 'transparent';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(ch, 0, 0);
      }
    }
    ctx.restore();
  }

  function drawGoldenVerseNum(ctx, numStr, cx, baselineY, isNight) {
    ctx.save();
    ctx.translate(cx, baselineY);
    ctx.scale(0.84, 1.04);
    ctx.font = '700 92px "Gowun Batang", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;

    ctx.shadowColor = isNight ? 'rgba(0, 0, 0, 0.85)' : 'rgba(64, 30, 6, 0.38)';
    ctx.shadowBlur = 11;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 4.5;
    ctx.strokeStyle = isNight ? '#1c0f04' : '#4a2106';
    ctx.lineWidth = 9.5;
    ctx.strokeText(numStr, 0, 0);

    ctx.shadowColor = 'transparent';
    const grad = ctx.createLinearGradient(0, -86, 0, 6);
    grad.addColorStop(0.0, '#fff7c2');
    grad.addColorStop(0.42, '#fbbf24');
    grad.addColorStop(0.82, '#d97706');
    grad.addColorStop(1.0, '#92400e');
    ctx.fillStyle = grad;
    ctx.fillText(numStr, 0, 0);
    ctx.restore();
  }

  let fontsWarmed = false;
  async function ensureDisplayFontsReady() {
    if (fontsWarmed) return;
    try {
      await document.fonts.ready;
      await Promise.all([
        document.fonts.load('800 94px "Paperlogy"'),
        document.fonts.load('700 90px "Gowun Batang"')
      ]);
    } catch (_) {}
    fontsWarmed = true;
  }

  function makeCacheKey(opts) {
    const safeFontScale = Math.max(0.7, Math.min(1.5, Number(opts.fontScale) || 1.0));
    const sheetLyricMul = Math.round((1 + (safeFontScale - 1) * 0.38) * 100) / 100;
    const outlineMode = ['normal', 'bold', 'none'].includes(opts.textOutline) ? opts.textOutline : 'normal';
    return {
      safeFontScale,
      sheetLyricMul,
      outlineMode,
      key: [
        opts.slideImage || '',
        opts.lyrics || '',
        opts.sectionName || '',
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
   * 1920×1080 마스터 오프스크린 캔버스에 리마스터 결과 생성 후 캐시
   */
  async function renderToMasterCanvas(opts) {
    const {
      slideImage,
      lyrics = '',
      sectionName = '',
      isNight = false,
      layout = 'stagger', // 'stagger' | 'center'
      fontFamily = 'sans', // 'sans' (Paperlogy) | 'serif' (Gowun Batang)
      showHeaderSpace = true
    } = opts;

    const { sheetLyricMul, outlineMode, key: cacheKey } = makeCacheKey(opts);

    if (renderedCache.has(cacheKey)) {
      const hit = renderedCache.get(cacheKey);
      renderedCache.delete(cacheKey);
      renderedCache.set(cacheKey, hit);
      return hit;
    }

    const [img] = await Promise.all([
      loadImage(slideImage),
      ensureDisplayFontsReady()
    ]);

    const info = analyzeSheetImage(img, slideImage);
    const outCanvas = document.createElement('canvas');
    outCanvas.width = CW;
    outCanvas.height = CH;
    const ctx = outCanvas.getContext('2d');

    if (!info.systems || info.systems.length === 0) {
      // 극히 예외적인 악보 구조: 원본 이미지를 안전하게 전체 맞춤 출력
      ctx.drawImage(img, 0, 0, CW, CH);
      lruSet(renderedCache, cacheKey, outCanvas, MAX_RENDER_CACHE, releaseCanvas);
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
    // 1단·2단 수직 중심: 상단 제목·늘임표·셋잇단음표·하단 십자가/성경책 모두 겹침 0% 여유 배치!
    const systemCentersY = systems.length === 1
      ? [CH * (isStagger ? 0.365 : 0.455)]
      : (isStagger
        ? [CH * (showHeaderSpace ? 0.218 : 0.192), CH * (showHeaderSpace ? 0.538 : 0.522)]
        : [CH * (showHeaderSpace ? 0.232 : 0.200), CH * (showHeaderSpace ? 0.562 : 0.535)]);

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

      // PPT급 큼직한 5선지 & 음표 높이 (114~122px)
      const origLineSpan = sys.meta.lines.length >= 2
        ? (sys.meta.lines[sys.meta.lines.length - 1][2] - sys.meta.lines[0][2])
        : 45;
      const targetFiveLineH = systems.length === 1 ? 122 : (isStagger ? 114 : 118);
      const staffScaleY = targetFiveLineH / Math.max(30, origLineSpan);

      let glyphInfo = null;
      let maxAllowedGlyphScale = 2.40;
      const desiredGlyphScale = Math.min(2.42, staffScaleY * 0.94);
      const maxDrawW = CW * (isStagger ? 0.912 : 0.925);
      const minEmptyScale = 0.28;

      if (info.canPixelEdit && info.gray) {
        glyphInfo = analyzeHorizontalGlyphWeights(info, sys, cropX0, cropX1);
        const availForGlyph = maxDrawW - glyphInfo.sumEmpty * minEmptyScale;
        if (glyphInfo.sumGlyph > 10) {
          maxAllowedGlyphScale = Math.max(1.05, Math.min(desiredGlyphScale, availForGlyph / glyphInfo.sumGlyph));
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
    const sharedGlyphScale = plans.reduce((acc, p) => Math.min(acc, p.maxAllowedGlyphScale), 2.42);

    plans.forEach((plan) => {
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
        // 1단·2단 계단 구도: 짧은/여유 프레이즈는 자연스러운 간격으로 72~85%, 조밀한 프레이즈는 최대 91% 활용
        const idealEmpty = !isStagger
          ? 0.44
          : (nChars <= 9 ? 0.36 : (nChars <= 12 ? 0.34 : 0.31));
        const maxEmptyFit = (maxDrawW - glyphInfo.sumGlyph * gScale) / Math.max(1, glyphInfo.sumEmpty);
        let eScale = Math.max(minEmptyScale, Math.min(idealEmpty, maxEmptyFit));
        const minDrawW = CW * (isStagger ? 0.58 : 0.72);
        const naturalW = glyphInfo.sumGlyph * gScale + glyphInfo.sumEmpty * eScale;
        if (naturalW < minDrawW && glyphInfo.sumEmpty > 10) {
          eScale = Math.min(gScale, (minDrawW - glyphInfo.sumGlyph * gScale) / glyphInfo.sumEmpty);
        }
        warp = buildWarpLookup(glyphInfo.weights, glyphInfo.sumGlyph, glyphInfo.sumEmpty, gScale, eScale);
        drawW = warp.drawW;
      } else {
        const targetWFrac = !isStagger ? 0.90 : (nChars <= 10 ? 0.76 : 0.88);
        drawW = Math.round(CW * targetWFrac);
      }

      const uniformScaleX = drawW / cropW;

      let dstX;
      if (!isStagger || systems.length === 1) {
        dstX = Math.round((CW - drawW) / 2);
      } else if (si === 0) {
        dstX = Math.round(CW * 0.044);
      } else {
        dstX = Math.round(Math.max(CW * 0.048, CW * 0.956 - drawW));
      }

      const mapSrcToDst = (absSrcX) => {
        if (!warp) return dstX + (absSrcX - cropX0) * uniformScaleX;
        const flx = Math.max(0, Math.min(cropW, absSrcX - cropX0));
        const i0 = Math.min(cropW - 1, flx | 0);
        const frac = flx - i0;
        const dx = warp.cumDst[i0] + (warp.cumDst[i0 + 1] - warp.cumDst[i0]) * frac;
        return dstX + dx;
      };

      const targetCenterY = systemCentersY[si] || (CH * (0.218 + si * 0.320));
      const sH = sys.staffY1 - sys.staffY0 + 1;
      const dstH = Math.max(1, Math.round(sH * staffScaleY));
      const dstY = Math.round(targetCenterY - (sys.lineCenterY - sys.staffY0) * staffScaleY);

      // 1) 오선지·음표 그리기 (1080p 초선명 1:1 합성)
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (info.canPixelEdit && warp) {
        const noteCanvas = buildWarpedHighResStaffCanvas(info, sys, cropX0, warp, dstH, staffScaleY, isNight);
        if (!isNight) {
          ctx.shadowColor = 'rgba(255, 255, 255, 0.72)';
          ctx.shadowBlur = 1.8;
        } else {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.78)';
          ctx.shadowBlur = 4;
          ctx.shadowOffsetY = 1.5;
        }
        ctx.drawImage(noteCanvas, dstX, dstY);
        releaseCanvas(noteCanvas);
      } else {
        ctx.drawImage(img, cropX0, sys.staffY0, cropW, sH, dstX, dstY, drawW, dstH);
      }

      if (trimmedRightBar && sys.meta.lines.length >= 4) {
        const topPy = Math.round(dstY + (sys.meta.lines[0][2] - sys.staffY0) * staffScaleY);
        const botPy = Math.round(dstY + (sys.meta.lines[sys.meta.lines.length - 1][2] - sys.staffY0) * staffScaleY);
        const bx = Math.round(dstX + drawW) - 2;
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = isNight ? 'rgba(224, 200, 154, 0.58)' : 'rgba(26, 32, 44, 0.78)';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(bx, topPy);
        ctx.lineTo(bx, botPy);
        ctx.stroke();
      }
      ctx.restore();

      // 2) 가사 그리기 (4K 페이퍼로지/고운바탕 장체 벡터 또는 음표정렬 안전 폴백)
      const staffBottomPx = dstY + dstH;
      const lyricBaselineY = Math.max(
        targetCenterY + (isStagger ? 166 : 174),
        staffBottomPx + (isStagger ? 78 : 84)
      );

      if (exactVectorMatch) {
        // ★ 절 시작 번호("1.") 보정:
        //    원본 찬송가 악보는 "1.나"를 한 덩어리로 첫 음표 아래에 중앙 정렬해 첫 글자("나")가
        //    평균 +20px 오른쪽으로 밀려 두 번째 글자("어")와 바짝 붙습니다.
        //    번호 폭의 46%만큼 첫 음절 중심을 원래 음표 중앙으로 복원해 밀림·겹침을 완전히 해소합니다!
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
        baseSize = Math.round(baseSize * sheetLyricMul);

        let condenseX = isSerif ? 0.82 : 0.80;
        const baseGlyphW = baseSize * condenseX;
        if (minPitch < baseGlyphW * 0.90) {
          condenseX = Math.max(0.56, (minPitch * 0.93) / baseSize);
        }
        const effectiveGlyphW = baseSize * condenseX;

        const minAllowedX = hasVersePrefix
          ? Math.max(dstX + effectiveGlyphW * 0.58, 48 + effectiveGlyphW * 0.98)
          : (dstX + effectiveGlyphW * 0.58);
        const maxAllowedX = dstX + drawW - effectiveGlyphW * 0.52;
        const finalXs = computeCohesiveWordXs(noteXs, strippedLine, effectiveGlyphW, minAllowedX, maxAllowedX);

        // 황금 입체 절 번호 (1, 2, 3...) — 복원된 첫 음절 왼쪽 여백에 자연스럽게 배치
        if (hasVersePrefix) {
          const digit = verseDigit || (opts.slideIndex === 0 ? '1' : '');
          if (digit && finalXs.length > 0) {
            const vb = boxes[0];
            const origVx = mapSrcToDst((vb[0] + vb[1]) / 2);
            const idealVx = finalXs[0] - effectiveGlyphW * 1.06;
            const vCx = Math.max(46, Math.min(origVx - 8, idealVx));
            drawGoldenVerseNum(ctx, digit, vCx, lyricBaselineY + 3, isNight);
          } else if (boxes[0]) {
            const vb = boxes[0];
            const lH = sys.lyricY1 - sys.lyricY0 + 1;
            const fbBand = buildRefinedBandCanvas(info, sys.lyricY0, sys.lyricY1, null, Math.max(0, vb[0] - 2), Math.min(info.W - 1, vb[1] + 2), isNight, true);
            const pxW = (vb[1] - vb[0] + 5) * uniformScaleX;
            ctx.drawImage(fbBand, Math.max(24, finalXs[0] - effectiveGlyphW * 1.25 - pxW * 0.5), targetCenterY + 68, pxW, Math.min(96, lH * 1.65));
            releaseCanvas(fbBand);
          }
        }

        const fontCss = isSerif
          ? `700 ${baseSize}px "Gowun Batang", "Batang", serif`
          : `800 ${baseSize}px "Paperlogy", "Pretendard", "Malgun Gothic", sans-serif`;

        for (let k = 0; k < chars.length; k++) {
          if (finalXs[k] == null) continue;
          drawHeroSyllable(ctx, chars[k], finalXs[k], lyricBaselineY, fontCss, condenseX, isNight, outlineMode);
        }
      } else {
        // 안전 자동 폴백: 각 원본 음절 박스를 왜곡 없이 이동된 음표 중심 아래에 정밀 배치 + 절 번호 밀림·겹침 방지!
        const lH = sys.lyricY1 - sys.lyricY0 + 1;
        const lyricDstH = Math.min(96, Math.round(lH * 1.65 * sheetLyricMul));
        const lyricDstY = Math.max(targetCenterY + (isStagger ? 78 : 84), staffBottomPx + 4);
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        if (info.canPixelEdit) {
          const fbCanvas = buildRefinedBandCanvas(info, sys.lyricY0, sys.lyricY1, null, cropX0, cropX1, isNight, true);
          if (!isNight) {
            ctx.shadowColor = 'rgba(255, 255, 255, 0.95)';
            ctx.shadowBlur = 4;
          } else {
            ctx.shadowColor = 'rgba(0, 0, 0, 0.9)';
            ctx.shadowBlur = 6;
          }
          if (warp && boxes.length > 0) {
            const boxScaleX = Math.min(1.32, Math.max(0.92, lyricDstH / Math.max(30, lH) * 0.76));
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

            // 인접 음절 겹침 방지 보정
            if (fbHasPrefix && items.length >= 2) {
              const minPrefixGap = (items[0].outW + items[1].outW) / 2 + 8;
              if (items[1].cx - items[0].cx < minPrefixGap) {
                items[0].cx = Math.max(24 + items[0].outW / 2, items[1].cx - minPrefixGap);
              }
            }
            for (let k = 1; k < items.length; k++) {
              const minDist = (items[k - 1].outW + items[k].outW) / 2 + 2;
              if (items[k].cx - items[k - 1].cx < minDist) {
                const push = (minDist - (items[k].cx - items[k - 1].cx)) / 2;
                items[k - 1].cx -= push;
                items[k].cx += push;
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

    // 웹폰트가 정상 로드된 상태일 때만 캐시 저장 (폰트 로딩 전 기본글꼴이 캐시에 고착되는 현상 방지)
    let fontReadyForCache = true;
    try {
      if (document.fonts && typeof document.fonts.check === 'function') {
        const chkFont = fontFamily === 'serif' ? '700 40px "Gowun Batang"' : '800 40px "Paperlogy"';
        fontReadyForCache = document.fonts.check(chkFont);
      }
    } catch (_) {}
    if (fontReadyForCache) {
      lruSet(renderedCache, cacheKey, outCanvas, MAX_RENDER_CACHE, releaseCanvas);
    }
    return outCanvas;
  }

  /**
   * 대상 <canvas> 엘리먼트에 리마스터 결과 그리기 (빠른 전환 시 race-condition 자동 취소)
   */
  const canvasTokens = new WeakMap();

  /**
   * 캐시에 이미 완성본이 있으면 비동기 대기 없이 0ms 동기 그리기 (절 클릭 시 깜빡임 0%!)
   */
  function tryRenderCachedSync(targetCanvas, opts) {
    if (!targetCanvas || !opts || !opts.slideImage) return null;
    const { key } = makeCacheKey(opts);
    if (!renderedCache.has(key)) return null;
    const master = renderedCache.get(key);
    const token = (canvasTokens.get(targetCanvas) || 0) + 1;
    canvasTokens.set(targetCanvas, token);
    const dW = targetCanvas.width || CW;
    const dH = targetCanvas.height || CH;
    const tCtx = targetCanvas.getContext('2d');
    tCtx.clearRect(0, 0, dW, dH);
    tCtx.imageSmoothingEnabled = true;
    tCtx.imageSmoothingQuality = 'high';
    tCtx.drawImage(master, 0, 0, CW, CH, 0, 0, dW, dH);
    const info = analysisCache.get(opts.slideImage);
    return { ok: true, cached: true, pixelEdited: Boolean(info && info.canPixelEdit) };
  }

  async function renderToCanvas(targetCanvas, opts) {
    if (!targetCanvas || !opts || !opts.slideImage) return { ok: false, pixelEdited: false };
    const syncHit = tryRenderCachedSync(targetCanvas, opts);
    if (syncHit) return syncHit;

    const token = (canvasTokens.get(targetCanvas) || 0) + 1;
    canvasTokens.set(targetCanvas, token);

    try {
      const master = await renderToMasterCanvas(opts);
      if (canvasTokens.get(targetCanvas) !== token) {
        return { ok: false, cancelled: true };
      }
      const dW = targetCanvas.width || CW;
      const dH = targetCanvas.height || CH;
      const tCtx = targetCanvas.getContext('2d');
      tCtx.clearRect(0, 0, dW, dH);
      tCtx.imageSmoothingEnabled = true;
      tCtx.imageSmoothingQuality = 'high';
      tCtx.drawImage(master, 0, 0, CW, CH, 0, 0, dW, dH);

      const info = analysisCache.get(opts.slideImage);
      const result = { ok: true, pixelEdited: Boolean(info && info.canPixelEdit) };
      // 폰트 미로드 등으로 캐시에 보관되지 않은 임시 마스터 캔버스는 즉시 GPU 메모리 해제
      if (!renderedCache.has(makeCacheKey(opts).key)) {
        releaseCanvas(master);
      }
      return result;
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
    clearRenderedCache
  };
})();
