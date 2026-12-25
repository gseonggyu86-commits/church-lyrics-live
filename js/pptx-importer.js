/**
 * 주찬양 자막 송출기 - 오프라인 PPT / PPTX / 이미지 / 텍스트 파서
 * 외부 라이브러리나 인터넷 없이 브라우저 내에서 직접 처리합니다.
 * - .pptx: 내장 ZIP/Deflate + DrawingML XML 파서 (텍스트 + 악보/바탕그림 이미지 추출)
 * - .ppt (97-2003 구형): 내장 OLE2/CFB 바이너리 파서 (한글 UTF-16LE 텍스트 + JPG/PNG 추출, WMF/EMF 안내)
 * - .png/.jpg/.webp/.gif/.svg: 다중 이미지 슬라이드 묶음 등록
 * - .txt: UTF-8 / EUC-KR 자동 감지 및 빈 줄 기준 절 자동 분할
 */
(function (global) {
  'use strict';

  const naturalCollator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

  function stripExt(name) {
    return (name || '새 항목').replace(/\.[^.]+$/, '').trim() || '새 항목';
  }

  function extractFirstFourChars(rawText) {
    const lines = (rawText || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return '';

    const mainLine = lines.find((l) => !/^\(.*\)$/.test(l)) || lines[0];
    let cleaned = mainLine
      .replace(/^(?:인도자|인도|사회자|목사|회중|성도|다같이|함께)\s*[:：]\s*/, '')
      .replace(/^\d+\s*(?:[:.]\d+)?\s*[절.)]?\s*/, '')
      .replace(/^[^\p{L}\p{N}]+/u, '')
      .trim();
    if (!cleaned) cleaned = mainLine;

    let out = '';
    let charCount = 0;
    for (const ch of cleaned) {
      if (/\s/.test(ch)) {
        if (out.length > 0 && !out.endsWith(' ') && charCount < 4) out += ' ';
        continue;
      }
      if (/[^\p{L}\p{N}]/u.test(ch)) continue;
      out += ch;
      charCount++;
      if (charCount >= 4) break;
    }
    return out.trim();
  }

  function isF5NavTextLine(line, strictPositional = false) {
    const t = (line || '').trim();
    if (!t) return false;
    // 슬라이드 페이지 카운터 (예: 1/16, 12 / 16)
    if (/^\d{1,3}\s*\/\s*\d{1,3}$/.test(t)) return true;
    // 구찬송가·새찬송가 장수 점프 버튼 (예: 1-90, 91-180, 451-558)
    if (/^\d{1,3}\s*[-~]\s*\d{1,3}$/.test(t)) return true;
    // 원문자 절 이동 버튼 (①~⑫)
    if (/^[①-⑫❶-❿]+$/.test(t.replace(/\s+/g, ''))) return true;
    // F5 리모컨 버튼 기호/단어
    if (/^(목차|처음으로|처음|이전|다음|홈|HOME|NEXT|PREV|INDEX|MENU|◀|▶|◄|►|◁|▷)$/.test(t)) return true;
    // 하단/구석에 단독으로 놓인 절 점프 숫자 버튼 (1, 2, 3, 4)
    if (strictPositional && /^(?:[1-9]|1[0-2])$/.test(t)) return true;
    return false;
  }

  const CIRCLED_DIGIT_MAP = {
    '①': 1, '②': 2, '③': 3, '④': 4, '⑤': 5, '⑥': 6, '⑦': 7, '⑧': 8, '⑨': 9, '⑩': 10, '⑪': 11, '⑫': 12,
    '❶': 1, '❷': 2, '❸': 3, '❹': 4, '❺': 5, '❻': 6, '❼': 7, '❽': 8, '❾': 9, '❿': 10
  };

  function circledToInt(ch) {
    return CIRCLED_DIGIT_MAP[ch] || 0;
  }

  function stripBadgeWrappers(raw) {
    return (raw || '')
      .trim()
      .replace(/^[\[\(<【〔「『\-·•=\s]+/, '')
      .replace(/[\]\)>】〕」』\-·•=\s]+$/, '')
      .trim();
  }

  function parseStandaloneSectionBadge(raw) {
    const t = stripBadgeWrappers(raw);
    if (!t || t.length > 24) return null;

    let m = t.match(/^(?:제\s*)?([1-9]|1[0-2])\s*절(?:\s*(?:\.\s*|\((?:전반|후반|\d+\s*\/\s*\d+)\)|[-·]\s*(?:전반|후반|\d+)))?$/);
    if (m) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절' };
    }
    m = t.match(/^(?:Verse|Ver\.?|V\.?)\s*([1-9]|1[0-2])$/i);
    if (m) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절' };
    }
    if (/^(?:프리\s*코러스|Pre[\s-]?Chorus)(?:\s*\d+)?$/i.test(t)) {
      return { type: 'pre', num: 0, label: '프리코러스' };
    }
    if (/^(?:후렴구?|코러스|Chorus|Refrain)(?:\s*\d+)?(?:\s*\((?:전반|후반|\d+\s*\/\s*\d+)\))?$/i.test(t)) {
      return { type: 'chorus', num: 0, label: '후렴' };
    }
    if (/^(?:브릿지|브리지|Bridge)(?:\s*\d+)?$/i.test(t)) {
      return { type: 'bridge', num: 0, label: '브릿지' };
    }
    if (/^(?:전주|Intro)$/i.test(t)) return { type: 'intro', num: 0, label: '전주' };
    if (/^(?:간주|Interlude)$/i.test(t)) return { type: 'interlude', num: 0, label: '간주' };
    if (/^(?:후주|Outro)$/i.test(t)) return { type: 'outro', num: 0, label: '후주' };
    if (/^(?:엔딩|Ending|마무리|Tag|코다|Coda)$/i.test(t)) return { type: 'ending', num: 0, label: '엔딩' };
    if (/^(?:아\s*[-~·]?\s*멘|Amen)$/i.test(t)) return { type: 'amen', num: 0, label: '아멘' };
    if (/^(?:표지|제목|타이틀|Cover|Title)$/i.test(t)) return { type: 'cover', num: 0, label: '표지' };
    return null;
  }

  function parseInlineSectionPrefix(firstLine) {
    const line = (firstLine || '').trim();
    if (!line) return null;

    // 1) 명시적 절 라벨 접두어: [1절] 가사, 1절) 가사, 1절: 가사, 제1절 가사, 1절 가사
    let m = line.match(/^(?:[\[\(<【〔]?\s*)?(?:제\s*)?([1-9]|1[0-2])\s*절(?:\s*[\]\)>】〕])?\s*(?:[:.)\-·]\s*|\s+)(.+)$/);
    if (m && m[2].trim()) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절', strength: 'strong', stripPrefix: true, remainder: m[2].trim() };
    }

    // 2) 영문 Verse 1: 가사 / [Verse 1] 가사
    m = line.match(/^(?:[\[\(<]?\s*)?(?:Verse|Ver\.?|V\.?)\s*([1-9]|1[0-2])(?:\s*[\]\)>])?\s*[:.)\-·]\s*(.+)$/i);
    if (m && m[2].trim()) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절', strength: 'strong', stripPrefix: true, remainder: m[2].trim() };
    }

    // 3) 명시적 후렴/브릿지/프리코러스 접두어: [후렴] 가사, 후렴) 가사, 후렴: 가사
    m = line.match(/^(?:[\[\(<【〔]?\s*)?(프리\s*코러스|Pre[\s-]?Chorus|후렴구?|코러스|Chorus|브릿지|브리지|Bridge|엔딩|Ending)(?:\s*[\]\)>】〕])?\s*(?:[:.)\-·]\s*|\s+)(.+)$/i);
    if (m && m[2].trim()) {
      const tag = m[1].toLowerCase();
      let type = 'chorus';
      let label = '후렴';
      if (/프리|pre/.test(tag)) { type = 'pre'; label = '프리코러스'; }
      else if (/브릿|브리|bridge/.test(tag)) { type = 'bridge'; label = '브릿지'; }
      else if (/엔딩|ending/.test(tag)) { type = 'ending'; label = '엔딩'; }
      return { type, num: 0, label, strength: 'strong', stripPrefix: true, remainder: m[2].trim() };
    }

    // 4) 숫자. / 숫자) / 원문자 접두어: 1. 죄 짐 맡은, 2) 시험 걱정, ① 주 하나님
    m = line.match(/^([1-9]|1[0-2])\s*[.)]\s*(.+)$/);
    if (m && m[2].trim() && !/^\d/.test(m[2].trim())) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절', strength: 'strong', stripPrefix: false, remainder: line };
    }
    m = line.match(/^([①-⑫❶-❿])\s*(.+)$/);
    if (m && m[2].trim()) {
      const num = circledToInt(m[1]);
      if (num >= 1 && num <= 12) {
        return { type: 'verse', num, label: num + '절', strength: 'strong', stripPrefix: false, remainder: line };
      }
    }

    // 5) 약한 단독 숫자 + 공백 + 한글 가사 (예: '1 따스한 성령님') — 시퀀스 검증 후에만 채택
    m = line.match(/^([1-8])\s+([가-힣].+)$/);
    if (m && m[2].trim().length >= 3) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절', strength: 'soft', stripPrefix: false, remainder: line };
    }

    return null;
  }

  function parseF5JumpButtonText(rawText) {
    const t = (rawText || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 40) return null;

    // 일반 내비게이션/범위/장수 버튼은 절 구분 신호에서 제외
    if (/^(목차|처음|처음으로|이전|다음|끝|종료|홈|HOME|NEXT|PREV|INDEX|MENU|◀|▶|◄|►|◁|▷)$/i.test(t)) return null;
    if (/^\d{1,3}\s*[-~/]\s*\d{1,3}$/.test(t)) return null;
    if (/^(?:새찬송가\s*|통일\s*|찬송가\s*)?\d{1,3}\s*장$/.test(t)) return null;

    // 1) 단독 절/후렴/브릿지/표지 배지
    const badge = parseStandaloneSectionBadge(t);
    if (badge) {
      return Object.assign({}, badge, { hint: '', isBareNumber: false });
    }

    // 2) 원문자 단독 또는 원문자 + 첫구절 힌트 (예: '①', '① 따스한 성령님')
    let m = t.match(/^([①-⑫❶-❿])(?:\s*[:.)\-·]?\s*(.*))?$/);
    if (m) {
      const num = circledToInt(m[1]);
      if (num >= 1 && num <= 12) {
        const hint = (m[2] || '').trim();
        return { type: 'verse', num, label: num + '절', hint, isBareNumber: false };
      }
    }

    // 3) 절 라벨 + 첫구절 힌트 (예: '1절 따스한 성령님', '1절 - 주의 사랑')
    m = t.match(/^(?:제\s*)?([1-9]|1[0-2])\s*절\s*[:.)\-·]?\s*(.+)$/);
    if (m) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절', hint: m[2].trim(), isBareNumber: false };
    }

    // 4) 숫자 + 첫구절 힌트 (예: '1 따스한 성령님', '2. 사랑과 진리의')
    m = t.match(/^([1-9]|1[0-2])(?:\s*[.)\-·]\s*|\s+)([가-힣A-Za-z].+)$/);
    if (m) {
      const hint = m[2].trim();
      if (!/^(?:장|쪽|페이지|슬라이드|page|slide)\b/i.test(hint)) {
        const num = parseInt(m[1], 10);
        return { type: 'verse', num, label: num + '절', hint, isBareNumber: false };
      }
    }

    // 5) 후렴/브릿지/프리코러스 + 첫구절 힌트 (예: '후렴 할렐루야')
    m = t.match(/^(프리\s*코러스|Pre[\s-]?Chorus|후렴구?|코러스|Chorus|브릿지|브리지|Bridge)(?:\s*[:.)\-·]\s*|\s+)(.+)$/i);
    if (m) {
      const tag = m[1].toLowerCase();
      let type = 'chorus';
      let label = '후렴';
      if (/프리|pre/.test(tag)) { type = 'pre'; label = '프리코러스'; }
      else if (/브릿|브리|bridge/.test(tag)) { type = 'bridge'; label = '브릿지'; }
      return { type, num: 0, label, hint: m[2].trim(), isBareNumber: false };
    }

    // 6) 단독 숫자 버튼 (예: '1', '2', '3', '4')
    m = t.match(/^([1-9]|1[0-2])$/);
    if (m) {
      const num = parseInt(m[1], 10);
      return { type: 'verse', num, label: num + '절', hint: '', isBareNumber: true };
    }

    return null;
  }

  function extractVerseHeaderAndCleanBody(rawText, stripF5 = true) {
    const lines = (rawText || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    let detectedName = '';
    const kept = [];

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (stripF5 && isF5NavTextLine(l, false)) continue;

      // 상단 작은 장수 표식 (예: '100 장', '337장') — 가사 본문에서 제외 (단, 표지 단독 슬라이드는 유지)
      if (i <= 1 && lines.length >= 2 && /^(?:새찬송가\s*|통일\s*|찬송가\s*)?\d{1,3}\s*장$/.test(l)) continue;

      // 상단 절/후렴 단독 배지 (예: '[1절]', '1 절', '2절', '후렴', '브릿지', 'Verse 1')
      if (!detectedName && i <= 2) {
        const badge = parseStandaloneSectionBadge(l);
        if (badge) {
          detectedName = badge.label;
          // '아멘' 단독 슬라이드는 가사 본문도 남겨두어 텍스트 자막 모드에서도 보이게 유지
          if (badge.type === 'amen') {
            kept.push(l);
          }
          continue;
        }
      }
      kept.push(l);
    }

    // 첫 본문 줄에 '[1절] 가사...', '후렴: 가사...' 같은 명시적 태그가 붙어 있으면 분리
    if (kept.length > 0) {
      const inline = parseInlineSectionPrefix(kept[0]);
      if (inline && inline.stripPrefix) {
        if (!detectedName) detectedName = inline.label;
        kept[0] = inline.remainder;
      }
    }

    return {
      detectedName,
      lyrics: kept.join('\n').trim()
    };
  }

  // 여러 슬라이드에 반복 등장하는 F5 버튼 텍스트(예: 1, 2, 3, 4 / 1-90 / '1 따스한 성령님' 등) 일괄 제거 + 힌트 수집
  function scrubF5NoiseAcrossSlides(slides, outRepeatedNavHints = null) {
    if (!Array.isArray(slides) || slides.length === 0) return 0;
    const total = slides.length;
    const lineSlideFreq = new Map();

    slides.forEach((sl) => {
      const uniq = new Set(
        (sl.lyricsNew || '')
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean)
      );
      uniq.forEach((line) => {
        if (line.length <= 24) {
          lineSlideFreq.set(line, (lineSlideFreq.get(line) || 0) + 1);
        }
      });
    });

    const repeatedShortNoise = new Set();
    const repeatedNumberedHintLines = [];
    if (total >= 3) {
      for (const [line, freq] of lineSlideFreq.entries()) {
        const ratio = freq / total;
        if (ratio >= 0.5) {
          if (/^(?:[1-9]|1[0-2])$/.test(line) || /^\d{1,3}\s*[-~/]\s*\d{1,3}$/.test(line) || /^[①-⑫❶-❿]$/.test(line)) {
            repeatedShortNoise.add(line);
          } else if (freq >= 3 && /^(?:[1-9]|1[0-2]|[①-⑫❶-❿])\s+[가-힣]/.test(line)) {
            repeatedNumberedHintLines.push(line);
          }
        }
      }
      // 2개 이상의 서로 다른 번호('1 따스한 성령님', '2 사랑과 진리의' 등)가 절반 이상 슬라이드에 반복되면 F5 절 이동 바!
      const distinctNums = new Set();
      repeatedNumberedHintLines.forEach((line) => {
        const parsed = parseF5JumpButtonText(line);
        if (parsed && parsed.type === 'verse') distinctNums.add(parsed.num);
      });
      if (distinctNums.size >= 2) {
        repeatedNumberedHintLines.forEach((line) => {
          repeatedShortNoise.add(line);
          if (Array.isArray(outRepeatedNavHints) && !outRepeatedNavHints.includes(line)) {
            outRepeatedNavHints.push(line);
          }
        });
      }
    }

    let removedCount = 0;
    slides.forEach((sl) => {
      const rawLines = (sl.lyricsNew || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const filtered = [];
      for (const l of rawLines) {
        if (repeatedShortNoise.has(l) || isF5NavTextLine(l, false)) {
          removedCount++;
          continue;
        }
        filtered.push(l);
      }
      const nonDigitCount = filtered.filter((l) => !/^(?:[1-9]|1[0-2]|[①-⑫❶-❿]|\d+\s*[-/]\s*\d+)$/.test(l)).length;
      const finalLines = nonDigitCount === 0 && filtered.length > 0 ? [] : filtered;
      if (nonDigitCount === 0 && filtered.length > 0) removedCount += filtered.length;

      const cleaned = extractVerseHeaderAndCleanBody(finalLines.join('\n'));
      sl.lyricsNew = cleaned.lyrics;
      if (!sl.detectedName && cleaned.detectedName) {
        sl.detectedName = cleaned.detectedName;
      }
    });

    return removedCount;
  }

  function guessSectionName(text, index, detectedName = '') {
    if (detectedName) {
      const snippet = extractFirstFourChars(text || '');
      return snippet && !detectedName.includes(snippet) ? `${detectedName} (${snippet})` : detectedName;
    }
    const clean = (text || '').trim();
    if (!clean) return '슬라이드 ' + index;
    const firstLine = clean.split('\n')[0].trim();
    const snippet = extractFirstFourChars(clean);
    const inline = parseInlineSectionPrefix(firstLine);
    if (inline && inline.strength === 'strong') {
      if (inline.type === 'verse') {
        return snippet ? `${inline.num}절 (${snippet})` : `${inline.num}절`;
      }
      const rest = extractFirstFourChars(inline.remainder || clean.split('\n').slice(1).join('\n'));
      return rest ? `${inline.label} (${rest})` : inline.label;
    }
    const badge = parseStandaloneSectionBadge(firstLine);
    if (badge) {
      const rest = extractFirstFourChars(clean.split('\n').slice(1).join('\n'));
      return rest && badge.type !== 'amen' ? `${badge.label} (${rest})` : badge.label;
    }
    return snippet || ('슬라이드 ' + index);
  }

  function normalizeChorusKey(raw) {
    return (raw || '')
      .replace(/^\s*(?:제\s*)?\d{1,2}\s*[절.)]\s*/g, '')
      .replace(/^\s*[①-⑫❶-❿]\s*/g, '')
      .replace(/(?:\s*\(?아\s*[-~·]?\s*멘\)?|\s*\(?(?:x|×)\s*\d+\)?|\s*\(\d+\s*번\))+\s*$/gi, '')
      .replace(/[^\p{L}\p{N}]/gu, '')
      .toLowerCase();
  }

  function normalizeHangulOnly(raw) {
    return (raw || '')
      .replace(/^\s*(?:제\s*)?\d{1,2}\s*[절.)]\s*/g, '')
      .replace(/(?:\s*\(?아\s*[-~·]?\s*멘\)?)+\s*$/g, '')
      .replace(/[^가-힣]/g, '');
  }

  function isAmenOnlyText(raw) {
    const clean = (raw || '').replace(/[\[\]()【】\s.,!?~·\-]/g, '');
    return clean.length > 0 && clean.length <= 8 && /^(?:아멘|amen)$/i.test(clean);
  }

  // 내장 공식 찬송가(645장) 및 찬양 DB를 참고해 무표기 PPT의 절 시작/후렴 위치를 안전하게 보조 매칭
  function matchBuiltinSongStructure(slides, title) {
    const slideNorms = slides.map((sl) => normalizeHangulOnly(sl.lyricsNew || ''));
    const textSlideIndices = [];
    slideNorms.forEach((n, idx) => {
      if (n.length >= 6) textSlideIndices.push(idx);
    });
    if (textSlideIndices.length < 2) return null;

    const fullConcat = slideNorms.join('');
    const titleStr = (title || '').trim();
    const titleNumMatch = titleStr.match(/(?:새찬송가|새|통일|구|찬송가)?\s*(\d{1,3})\s*장?/);
    const hintedNum = titleNumMatch ? parseInt(titleNumMatch[1], 10) : 0;

    function prefixMatchScore(slideNorm, anchorNorm) {
      if (!slideNorm || !anchorNorm || anchorNorm.length < 6) return 0;
      const cmpLen = Math.min(14, slideNorm.length, anchorNorm.length);
      if (cmpLen < 6) return 0;
      const sPre = slideNorm.slice(0, cmpLen);
      const aPre = anchorNorm.slice(0, cmpLen);
      if (sPre === aPre) return cmpLen;
      const shortLen = Math.min(8, cmpLen);
      if (shortLen >= 6 && slideNorm.startsWith(anchorNorm.slice(0, shortLen))) {
        return shortLen;
      }
      return 0;
    }

    // 1) 새찬송가 1~645장 공식 DB 매칭 (새가사 + 구가사 동시 지원)
    const hymns = Array.isArray(global.CHURCH_HYMNS_NEW_645) ? global.CHURCH_HYMNS_NEW_645 : [];
    if (hymns.length > 0) {
      // 제목 번호 일치 후보를 앞쪽에 배치
      const ordered = [];
      const seenH = new Set();
      if (hintedNum > 0) {
        hymns.forEach((h) => {
          if (h.newNum === hintedNum || h.oldNum === hintedNum) {
            ordered.push(h);
            seenH.add(h.newNum);
          }
        });
      }
      for (const h of hymns) {
        if (!seenH.has(h.newNum)) ordered.push(h);
      }

      let bestMatch = null;
      for (const h of ordered) {
        if (!Array.isArray(h.slides) || !Array.isArray(h.verseStarts) || h.verseStarts.length < 2) continue;

        // 빠른 1차 필터: 1절 첫 7글자가 PPT 본문 어딘가에 등장하는지 확인
        const v1Idx = h.verseStarts[0];
        const v1New = normalizeHangulOnly(h.slides[v1Idx] || '');
        const v1Old = (Array.isArray(h.versesOld) && h.versesOld[v1Idx]) ? normalizeHangulOnly(h.versesOld[v1Idx]) : '';
        const key1New = v1New.slice(0, 7);
        const key1Old = v1Old.slice(0, 7);
        if (
          (!key1New || key1New.length < 6 || !fullConcat.includes(key1New)) &&
          (!key1Old || key1Old.length < 6 || !fullConcat.includes(key1Old))
        ) {
          continue;
        }

        // 각 절(1..V)의 시작 슬라이드를 단조 증가 순서로 매칭
        const matchedVerses = [];
        let cursor = 0;
        let totalScore = 0;
        for (let vOrder = 0; vOrder < h.verseStarts.length; vOrder++) {
          const hsIdx = h.verseStarts[vOrder];
          const ancNew = normalizeHangulOnly(h.slides[hsIdx] || '');
          const ancOld = (Array.isArray(h.versesOld) && h.versesOld[hsIdx]) ? normalizeHangulOnly(h.versesOld[hsIdx]) : '';

          let bestSlideIdx = -1;
          let bestSc = 0;
          for (let i = cursor; i < slides.length; i++) {
            const sn = slideNorms[i];
            if (sn.length < 6) continue;
            const sc = Math.max(prefixMatchScore(sn, ancNew), prefixMatchScore(sn, ancOld));
            if (sc > bestSc) {
              bestSc = sc;
              bestSlideIdx = i;
              if (sc >= 12) break;
            }
          }
          if (bestSlideIdx >= 0 && bestSc >= 7) {
            matchedVerses.push({ slideIdx: bestSlideIdx, num: vOrder + 1, score: bestSc });
            totalScore += bestSc;
            cursor = bestSlideIdx + 1;
          }
        }

        if (matchedVerses.length >= 2) {
          if (!bestMatch || matchedVerses.length > bestMatch.matchedVerses.length ||
             (matchedVerses.length === bestMatch.matchedVerses.length && totalScore > bestMatch.totalScore)) {
            bestMatch = {
              sourceLabel: `새찬송가 ${h.newNum}장(${h.title})`,
              matchedVerses,
              totalScore
            };
          }
          if (matchedVerses.length === h.verseStarts.length && totalScore >= matchedVerses.length * 10) {
            break;
          }
        }
      }

      if (bestMatch) {
        return bestMatch;
      }
    }

    // 2) 내장 찬양 DB (복음성가/CCM) 보조 매칭
    const songs = Array.isArray(global.CHURCH_SONGS_LIBRARY) ? global.CHURCH_SONGS_LIBRARY : [];
    if (songs.length > 0) {
      let bestSongMatch = null;
      for (const song of songs) {
        if (!Array.isArray(song.sections) || song.sections.length < 2) continue;
        // 각 절/후렴의 첫 슬라이드 앵커 추출
        const anchors = [];
        let lastKey = '';
        for (const sec of song.sections) {
          const parsed = parseStandaloneSectionBadge((sec.name || '').replace(/\s*\(.*\)\s*$/, ''));
          if (!parsed || (parsed.type !== 'verse' && parsed.type !== 'chorus' && parsed.type !== 'bridge' && parsed.type !== 'pre')) continue;
          const gKey = parsed.type === 'verse' ? ('v_' + parsed.num) : parsed.type;
          if (gKey === lastKey) continue;
          lastKey = gKey;
          const anc = normalizeHangulOnly(sec.lyricsNew || '');
          if (anc.length >= 7) {
            anchors.push({ parsed, anc });
          }
        }
        if (anchors.length < 2) continue;
        if (!fullConcat.includes(anchors[0].anc.slice(0, 7))) continue;

        const matched = [];
        let cursor = 0;
        let scoreSum = 0;
        for (const a of anchors) {
          let foundIdx = -1;
          let foundSc = 0;
          for (let i = cursor; i < slides.length; i++) {
            const sc = prefixMatchScore(slideNorms[i], a.anc);
            if (sc > foundSc) {
              foundSc = sc;
              foundIdx = i;
              if (sc >= 12) break;
            }
          }
          if (foundIdx >= 0 && foundSc >= 8) {
            matched.push({ slideIdx: foundIdx, type: a.parsed.type, num: a.parsed.num, label: a.parsed.label, score: foundSc });
            scoreSum += foundSc;
            cursor = foundIdx + 1;
          }
        }
        if (matched.length >= 2) {
          if (!bestSongMatch || matched.length > bestSongMatch.matchedSections.length ||
             (matched.length === bestSongMatch.matchedSections.length && scoreSum > bestSongMatch.totalScore)) {
            bestSongMatch = {
              sourceLabel: song.title || '내장 찬양',
              matchedSections: matched,
              totalScore: scoreSum
            };
          }
        }
      }
      if (bestSongMatch) return bestSongMatch;
    }

    return null;
  }

  /**
   * 통합 PPT 절·후렴 자동 인식 엔진 (PowerPoint 브리지 / .pptx / 구형 .ppt 공용)
   * 1) 명시적 절·후렴 배지 및 인라인 접두어 (1절, [2절], 1., ①, 후렴, 브릿지, 아멘 등)
   * 2) F5 송출용 이동 버튼 하이퍼링크 대상 슬라이드 매핑 (이미지 전용 PPT 포함!)
   * 3) F5 하단 반복 이동 바 텍스트 힌트 매칭 (하이퍼링크 없을 때 폴백)
   * 4) 내장 새찬송가 645장 / 찬양 DB 교차 매칭
   * 5) 첫 장 표지/제목 슬라이드 자동 감지
   * 6) 텍스트·이미지 통합 반복 후렴 자동 감지
   * 7) 이어받기(carry-forward) + 연속 절 묶음(전반/후반, 1/N) 포맷팅
   */
  function assignSmartVerseLabels(slides, context = {}) {
    if (!Array.isArray(slides) || slides.length === 0) {
      return { notes: [], summary: '', hasStructuredSections: false };
    }

    const total = slides.length;
    const markers = new Array(total).fill(null);
    const softNumCandidates = [];
    const notes = [];
    let usedF5Links = false;
    let usedHymnDbLabel = '';

    // 원슬라이드 번호 -> 현재 slides[] 배열 인덱스 매핑
    const origToSlideIdx = new Map();
    slides.forEach((sl, idx) => {
      const orig = sl.origSlideNum || (idx + 1);
      origToSlideIdx.set(orig, idx);
    });

    // ------------------------------------------------------------------
    // Pass 1: 각 슬라이드 자체의 명시적 배지 / 인라인 접두어 / 아멘 수집
    // ------------------------------------------------------------------
    slides.forEach((sl, idx) => {
      if (sl.detectedName) {
        const badge = parseStandaloneSectionBadge(sl.detectedName);
        if (badge) {
          markers[idx] = Object.assign({}, badge, { source: 'explicit' });
          return;
        }
      }

      const txt = (sl.lyricsNew || '').trim();
      if (txt) {
        if (isAmenOnlyText(txt)) {
          markers[idx] = { type: 'amen', num: 0, label: '아멘', source: 'explicit' };
          return;
        }
        const firstLine = txt.split('\n')[0].trim();
        const inline = parseInlineSectionPrefix(firstLine);
        if (inline) {
          if (inline.strength === 'strong') {
            markers[idx] = { type: inline.type, num: inline.num, label: inline.label, source: 'explicit' };
            return;
          }
          if (inline.strength === 'soft') {
            softNumCandidates.push({ idx, num: inline.num });
          }
        }
      }

      if (sl.smallNumHint && sl.smallNumHint >= 1 && sl.smallNumHint <= 8) {
        softNumCandidates.push({ idx, num: sl.smallNumHint });
      }
    });

    // 약한 단독 숫자 후보('1', '2', '3' 등) 시퀀스 검증: 1절과 2절이 순서대로 존재할 때만 채택
    if (softNumCandidates.length >= 2) {
      const byNum = new Map();
      softNumCandidates.forEach((c) => {
        if (!byNum.has(c.num)) byNum.set(c.num, c.idx);
      });
      if (byNum.has(1) && byNum.has(2) && byNum.get(1) < byNum.get(2)) {
        softNumCandidates.forEach((c) => {
          if (!markers[c.idx]) {
            markers[c.idx] = { type: 'verse', num: c.num, label: c.num + '절', source: 'explicit' };
          }
        });
      }
    }

    // ------------------------------------------------------------------
    // Pass 2: F5 이동 버튼 하이퍼링크 대상 슬라이드 매핑
    // ------------------------------------------------------------------
    const f5JumpHints = Array.isArray(context.f5JumpHints) ? context.f5JumpHints : [];
    if (f5JumpHints.length > 0) {
      const parsedJumps = [];
      f5JumpHints.forEach((h) => {
        if (!h || !h.targetOrigSlide) return;
        const targetIdx = origToSlideIdx.has(h.targetOrigSlide)
          ? origToSlideIdx.get(h.targetOrigSlide)
          : (h.targetOrigSlide - 1);
        if (targetIdx < 0 || targetIdx >= total) return;
        const parsed = parseF5JumpButtonText(h.text || '');
        if (!parsed) return;
        parsedJumps.push({ targetIdx, parsed });
      });

      // 단순 페이지 번호 버튼(1..12가 슬라이드 대부분을 1장씩 가리키는 경우) 오인 방지
      const bareEntries = parsedJumps.filter((j) => j.parsed.isBareNumber);
      const bareTargets = new Set(bareEntries.map((j) => j.targetIdx));
      const ignoreBareNumbers = bareTargets.size >= 7 && (bareTargets.size / Math.max(1, total)) >= 0.72;

      parsedJumps.forEach(({ targetIdx, parsed }) => {
        if (parsed.isBareNumber && ignoreBareNumbers) return;
        const hintSnippet = parsed.hint ? extractFirstFourChars(parsed.hint) : '';
        if (hintSnippet && !slides[targetIdx].hintSnippet) {
          slides[targetIdx].hintSnippet = hintSnippet;
        }
        if (!markers[targetIdx]) {
          markers[targetIdx] = {
            type: parsed.type,
            num: parsed.num,
            label: parsed.label,
            source: 'f5-link'
          };
          usedF5Links = true;
        }
      });
    }

    // ------------------------------------------------------------------
    // Pass 3: 하이퍼링크가 풀린 F5 하단 반복 이동 바 텍스트 힌트 매칭
    // ------------------------------------------------------------------
    const repeatedNavHints = Array.isArray(context.repeatedNavHints) ? context.repeatedNavHints : [];
    if (repeatedNavHints.length > 0) {
      repeatedNavHints.forEach((rawHint) => {
        const parsed = parseF5JumpButtonText(rawHint);
        if (!parsed || !parsed.hint) return;
        const hintNorm = normalizeHangulOnly(parsed.hint);
        if (hintNorm.length < 3) return;
        for (let i = 0; i < total; i++) {
          if (markers[i]) continue;
          const slideNorm = normalizeHangulOnly(slides[i].lyricsNew || '');
          if (slideNorm && slideNorm.startsWith(hintNorm.slice(0, Math.min(8, hintNorm.length)))) {
            markers[i] = { type: parsed.type, num: parsed.num, label: parsed.label, source: 'f5-nav' };
            usedF5Links = true;
            break;
          }
        }
      });
    }

    // ------------------------------------------------------------------
    // Pass 4: 내장 공식 찬송가 / 찬양 DB 교차 매칭 (명시적 절 표기가 부족할 때만)
    // ------------------------------------------------------------------
    const distinctVersesSoFar = new Set(
      markers.filter((m) => m && m.type === 'verse').map((m) => m.num)
    );
    if (distinctVersesSoFar.size < 2) {
      const dbMatch = matchBuiltinSongStructure(slides, context.title || '');
      if (dbMatch) {
        if (Array.isArray(dbMatch.matchedVerses)) {
          let appliedDb = 0;
          dbMatch.matchedVerses.forEach((mv) => {
            if (!markers[mv.slideIdx]) {
              markers[mv.slideIdx] = { type: 'verse', num: mv.num, label: mv.num + '절', source: 'hymn-db' };
              appliedDb++;
            }
          });
          if (appliedDb > 0) usedHymnDbLabel = dbMatch.sourceLabel;
        } else if (Array.isArray(dbMatch.matchedSections)) {
          let appliedDb = 0;
          dbMatch.matchedSections.forEach((ms) => {
            if (!markers[ms.slideIdx]) {
              markers[ms.slideIdx] = { type: ms.type, num: ms.num, label: ms.label, source: 'hymn-db' };
              appliedDb++;
            }
          });
          if (appliedDb > 0) usedHymnDbLabel = dbMatch.sourceLabel;
        }
      }
    }

    // ------------------------------------------------------------------
    // Pass 5: 첫 장 표지 / 제목 슬라이드 자동 감지
    // ------------------------------------------------------------------
    if (total >= 2 && !markers[0]) {
      const sl0Text = (slides[0].lyricsNew || '').trim();
      const sl1Text = (slides[1].lyricsNew || '').trim();
      const sl0Norm = normalizeHangulOnly(sl0Text);
      const sl1Norm = normalizeHangulOnly(sl1Text);
      const titleNorm = normalizeHangulOnly(context.title || '');

      const slide1IsVerse1 = Boolean(markers[1] && markers[1].type === 'verse' && markers[1].num === 1);
      const sl0Lines = sl0Text ? sl0Text.split('\n').filter(Boolean) : [];
      const hasCoverMeta = /(?:새?찬송가|통일\s*찬송가|\d{1,3}\s*장|작사|작곡|사\s*\/\s*곡|\bKey\b|\bBPM\b|[A-G][#b]?\s*코드)/i.test(sl0Text);
      const titleMatchesSl0 = Boolean(
        titleNorm.length >= 3 &&
        sl0Norm.length >= 3 &&
        sl0Norm.length <= 28 &&
        (sl0Norm.includes(titleNorm) || titleNorm.includes(sl0Norm))
      );
      const sl0ShortCoverLike = (
        total >= 3 &&
        sl0Lines.length >= 1 &&
        sl0Lines.length <= 3 &&
        sl0Text.length <= 42 &&
        sl1Norm.length >= 8 &&
        sl0Norm !== sl1Norm &&
        (hasCoverMeta || titleMatchesSl0)
      );
      const remainingWithLyrics = slides.slice(1).filter((s) => normalizeHangulOnly(s.lyricsNew || '').length >= 6).length;
      const sl0ImageCoverBeforeLyrics = (
        total >= 3 &&
        !sl0Text &&
        remainingWithLyrics >= Math.ceil((total - 1) * 0.6)
      );

      if (slide1IsVerse1 || sl0ShortCoverLike || sl0ImageCoverBeforeLyrics) {
        markers[0] = { type: 'cover', num: 0, label: '표지', source: 'cover-detect' };
      }
    }

    // ------------------------------------------------------------------
    // Pass 6: 텍스트·이미지 통합 반복 후렴 자동 감지
    // ------------------------------------------------------------------
    const repKeys = new Array(total).fill('');
    const repCounts = new Map();
    const skipRepeatTypes = new Set(['cover', 'amen', 'intro', 'interlude', 'outro']);

    slides.forEach((sl, idx) => {
      const m = markers[idx];
      if (m && (skipRepeatTypes.has(m.type) || m.type === 'verse')) return;

      const txtKey = normalizeChorusKey(sl.lyricsNew || '');
      let key = '';
      if (txtKey.length >= 6) {
        key = 'T:' + txtKey;
      } else if (sl.imageKey) {
        key = 'I:' + sl.imageKey;
      }
      if (key) {
        repKeys[idx] = key;
        repCounts.set(key, (repCounts.get(key) || 0) + 1);
      }
    });

    const repeatedKeys = new Set();
    for (const [k, c] of repCounts.entries()) {
      if (c >= 2) repeatedKeys.add(k);
    }

    // 전체 곡이 통째로 2회 복사된 경우(비반복 본절이 0장)는 후렴 오인 방지
    if (repeatedKeys.size > 0) {
      let nonRepeatedContentCount = 0;
      for (let i = 0; i < total; i++) {
        const m = markers[i];
        if (m && skipRepeatTypes.has(m.type)) continue;
        if (!repKeys[i] || !repeatedKeys.has(repKeys[i])) {
          nonRepeatedContentCount++;
        }
      }
      if (nonRepeatedContentCount >= 1) {
        for (let i = 0; i < total; i++) {
          if (repKeys[i] && repeatedKeys.has(repKeys[i])) {
            if (!markers[i] || markers[i].type === 'chorus') {
              markers[i] = {
                type: 'chorus',
                num: 0,
                label: '후렴',
                source: markers[i] ? markers[i].source : 'repeat',
                isAutoRepeatChorus: true
              };
            }
            if (slides[i].displayType === 'image') {
              slides[i].isRepeatedImage = true;
            }
          }
        }
      }
    }

    // ------------------------------------------------------------------
    // Pass 7: 절 이어받기(Carry-Forward) & 비반복 블록 자동 절 번호 부여
    // ------------------------------------------------------------------
    const hasAnyVerseMarker = markers.some((m) => m && m.type === 'verse');
    const hasAutoRepeatChorus = markers.some((m) => m && m.type === 'chorus' && m.isAutoRepeatChorus);
    const hasAnyOtherSection = markers.some((m) => m && ['pre', 'chorus', 'bridge', 'ending'].includes(m.type));

    // '2절' 표기는 있는데 그 앞에 '1절' 표기가 생략된 흔한 교회 PPT 패턴 보정
    if (hasAnyVerseMarker) {
      const firstVerseIdx = markers.findIndex((m) => m && m.type === 'verse');
      if (firstVerseIdx > 0 && markers[firstVerseIdx].num === 2) {
        for (let i = 0; i < firstVerseIdx; i++) {
          if (!markers[i]) {
            markers[i] = { type: 'verse', num: 1, label: '1절', source: 'inferred' };
            break;
          }
        }
      }
    }

    const finalSections = new Array(total).fill(null);

    if (hasAnyVerseMarker) {
      let active = null;
      let lastVerseNum = 0;

      for (let i = 0; i < total; i++) {
        const m = markers[i];
        if (m) {
          finalSections[i] = m;
          if (m.type === 'verse') {
            lastVerseNum = Math.max(lastVerseNum, m.num);
            active = { type: 'verse', num: m.num, label: m.num + '절', isAutoRepeatChorus: false };
          } else if (m.type === 'chorus') {
            active = { type: 'chorus', num: 0, label: '후렴', isAutoRepeatChorus: Boolean(m.isAutoRepeatChorus) };
          } else if (m.type === 'pre' || m.type === 'bridge' || m.type === 'ending') {
            active = { type: m.type, num: 0, label: m.label, isAutoRepeatChorus: false };
          } else if (m.type === 'cover' || m.type === 'intro') {
            active = null;
          }
        } else {
          if (active && active.isAutoRepeatChorus) {
            // 자동 감지된 반복 후렴 뒤에 나온 비반복 슬라이드는 다음 절 시작!
            const nextV = lastVerseNum + 1;
            lastVerseNum = nextV;
            active = { type: 'verse', num: nextV, label: nextV + '절', isAutoRepeatChorus: false };
            finalSections[i] = { type: 'verse', num: nextV, label: nextV + '절', source: 'inferred' };
          } else if (active) {
            finalSections[i] = { type: active.type, num: active.num, label: active.label, source: 'carry' };
          }
        }
      }
    } else if (hasAutoRepeatChorus) {
      // 명시적 절 표기는 없지만 반복 후렴 블록이 감지된 경우: 후렴 사이의 연속 비반복 블록 = 1절, 2절, 3절...
      let verseCounter = 0;
      let inVerseRun = false;
      for (let i = 0; i < total; i++) {
        const m = markers[i];
        if (m) {
          finalSections[i] = m;
          if (m.type === 'chorus' || m.type === 'bridge' || m.type === 'pre' || m.type === 'interlude') {
            inVerseRun = false;
          }
        } else {
          if (!inVerseRun) {
            verseCounter++;
            inVerseRun = true;
          }
          finalSections[i] = { type: 'verse', num: verseCounter, label: verseCounter + '절', source: 'inferred' };
        }
      }
    } else if (hasAnyOtherSection) {
      let active = null;
      for (let i = 0; i < total; i++) {
        const m = markers[i];
        if (m) {
          finalSections[i] = m;
          if (['pre', 'chorus', 'bridge', 'ending'].includes(m.type)) {
            active = m;
          } else if (m.type === 'cover' || m.type === 'intro') {
            active = null;
          }
        } else if (active) {
          finalSections[i] = { type: active.type, num: 0, label: active.label, source: 'carry' };
        }
      }
    } else {
      for (let i = 0; i < total; i++) {
        if (markers[i]) finalSections[i] = markers[i];
      }
    }

    // ------------------------------------------------------------------
    // Pass 8: 연속 같은 절 묶음의 깔끔한 부제 부여 (전반/후반, 1/N) + 요약 생성
    // ------------------------------------------------------------------
    const summaryParts = [];
    let structuredCount = 0;
    let i = 0;
    while (i < total) {
      const sec = finalSections[i];
      if (!sec) {
        const sl = slides[i];
        const hasLyrics = (sl.lyricsNew || '').replace(/\s+/g, '').length >= 2;
        sl.name = hasLyrics
          ? (extractFirstFourChars(sl.lyricsNew) || ('슬라이드 ' + sl.slideNum))
          : ('슬라이드 ' + sl.slideNum);
        sl.autoName = sl.name;
        i++;
        continue;
      }

      const runKey = sec.type + ':' + (sec.num || 0) + ':' + sec.label;
      let end = i + 1;
      while (end < total && finalSections[end]) {
        const nextSec = finalSections[end];
        if ((nextSec.type + ':' + (nextSec.num || 0) + ':' + nextSec.label) !== runKey) break;
        end++;
      }

      const runLen = end - i;
      structuredCount += runLen;
      summaryParts.push(runLen >= 2 ? `${sec.label}(${runLen})` : sec.label);

      for (let j = i; j < end; j++) {
        const pos = j - i + 1;
        const sl = slides[j];
        const hasLyrics = (sl.lyricsNew || '').replace(/\s+/g, '').length >= 4;
        const imgHint = (!hasLyrics && pos === 1 && sl.hintSnippet) ? sl.hintSnippet : '';

        if (runLen === 1) {
          sl.name = imgHint ? `${sec.label} (${imgHint})` : sec.label;
        } else if (runLen === 2) {
          const half = pos === 1 ? '전반' : '후반';
          sl.name = imgHint ? `${sec.label} (${half} · ${imgHint})` : `${sec.label} (${half})`;
        } else {
          sl.name = imgHint ? `${sec.label} (${pos}/${runLen} · ${imgHint})` : `${sec.label} (${pos}/${runLen})`;
        }
        sl.autoName = sl.name;
      }
      i = end;
    }

    const summary = (summaryParts.length > 0 && structuredCount >= 2) ? summaryParts.join(' · ') : '';
    if (usedF5Links) {
      notes.push('🔗 F5 절 이동 버튼 링크/힌트에서 절 시작 위치를 자동 추출했습니다.');
    }
    if (usedHymnDbLabel) {
      notes.push(`📖 내장 ${usedHymnDbLabel} 가사 구조를 참고해 절 구분을 자동 매칭했습니다.`);
    }
    if (summary) {
      notes.push(`🏷️ 절 자동 구분: ${summary}`);
    }

    return {
      notes,
      summary,
      hasStructuredSections: Boolean(summary)
    };
  }

  /**
   * 사용자가 미리보기에서 시작 슬라이드에만 '1절', '2절', '후렴' 등을 입력했을 때
   * 뒤따르는 슬라이드들을 자동으로 같은 절(전반/후반, 1/N)로 이어 묶어주는 도우미
   */
  function propagateManualVerseLabels(slides) {
    if (!Array.isArray(slides) || slides.length === 0) return 0;
    const total = slides.length;
    const explicitAnchors = new Array(total).fill(null);

    let prevBaseKey = '';
    slides.forEach((sl, idx) => {
      const raw = (sl.name || '').trim();
      const base = raw.replace(/\s*\((?:전반|후반|\d+\s*\/\s*\d+)(?:\s*·[^)]*)?\)\s*$/, '').trim();
      const parsed = parseStandaloneSectionBadge(base);
      const isAutoSub = /\((?:후반|[2-9]\d*\s*\/\s*\d+)\)/.test(raw);
      if (parsed) {
        const key = parsed.type + ':' + (parsed.num || 0) + ':' + parsed.label;
        // 이미 이전에 자동 붙은 '(후반)', '(2/4)'은 새 시작점이 아닌 이어받기 대상으로 취급
        if (!isAutoSub || key !== prevBaseKey) {
          explicitAnchors[idx] = parsed;
        }
        prevBaseKey = key;
      } else {
        prevBaseKey = '';
      }
    });

    if (!explicitAnchors.some(Boolean)) return 0;

    const assigned = new Array(total).fill(null);
    let active = null;
    for (let i = 0; i < total; i++) {
      if (explicitAnchors[i]) {
        assigned[i] = explicitAnchors[i];
        if (['verse', 'pre', 'chorus', 'bridge', 'ending'].includes(explicitAnchors[i].type)) {
          active = explicitAnchors[i];
        } else if (explicitAnchors[i].type === 'cover' || explicitAnchors[i].type === 'intro') {
          active = null;
        }
      } else if (active) {
        assigned[i] = active;
      }
    }

    let updated = 0;
    let i = 0;
    while (i < total) {
      const sec = assigned[i];
      if (!sec) { i++; continue; }
      const runKey = sec.type + ':' + (sec.num || 0) + ':' + sec.label;
      let end = i + 1;
      while (end < total && assigned[end]) {
        const nextSec = assigned[end];
        if ((nextSec.type + ':' + (nextSec.num || 0) + ':' + nextSec.label) !== runKey) break;
        end++;
      }
      const runLen = end - i;
      for (let j = i; j < end; j++) {
        const pos = j - i + 1;
        const sl = slides[j];
        let nextName = sec.label;
        if (runLen === 2) nextName = `${sec.label} (${pos === 1 ? '전반' : '후반'})`;
        else if (runLen >= 3) nextName = `${sec.label} (${pos}/${runLen})`;
        if (sl.name !== nextName) {
          sl.name = nextName;
          updated++;
        }
      }
      i = end;
    }
    return updated;
  }

  function arrayBufferToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
  }

  function mimeFromExt(path) {
    const lower = (path || '').toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.bmp')) return 'image/bmp';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    return '';
  }

  // 대용량 이미지를 리사이즈하고, 투명 PNG 악보(검은 음표/어두운 글자)가 검정 바탕에 묻히지 않도록 자동 판별·보정
  async function optimizeImageDataUrl(blobOrDataUrl, maxWidth = 1920, maxHeight = 1080, options = {}) {
    return new Promise((resolve) => {
      const img = new Image();
      let objectUrl = '';
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) {
            cleanup();
            resolve({ dataUrl: typeof blobOrDataUrl === 'string' ? blobOrDataUrl : '', isDarkTransparent: false });
            return;
          }
          const scale = Math.min(1, maxWidth / w, maxHeight / h);
          const tw = Math.max(1, Math.round(w * scale));
          const th = Math.max(1, Math.round(h * scale));

          const canvas = document.createElement('canvas');
          canvas.width = tw;
          canvas.height = th;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.clearRect(0, 0, tw, th);
          ctx.drawImage(img, 0, 0, tw, th);

          // 투명 배경 + 어두운 잉크(악보/검은 글자) 여부 샘플링 검사
          let isDarkTransparent = false;
          if (options.detectDarkTransparent !== false) {
            try {
              const stepX = Math.max(1, Math.floor(tw / 80));
              const stepY = Math.max(1, Math.floor(th / 60));
              const imgData = ctx.getImageData(0, 0, tw, th).data;
              let totalSamples = 0;
              let transparentSamples = 0;
              let opaqueSamples = 0;
              let lumSum = 0;

              for (let y = 0; y < th; y += stepY) {
                for (let x = 0; x < tw; x += stepX) {
                  const idx = (y * tw + x) * 4;
                  const a = imgData[idx + 3];
                  totalSamples++;
                  if (a < 120) {
                    transparentSamples++;
                  } else {
                    opaqueSamples++;
                    lumSum += 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
                  }
                }
              }

              const transRatio = totalSamples > 0 ? transparentSamples / totalSamples : 0;
              const avgLum = opaqueSamples > 0 ? lumSum / opaqueSamples : 255;
              if (transRatio >= 0.12 && avgLum < 150) {
                isDarkTransparent = true;
              }
            } catch (_) {}
          }

          // 어두운 잉크 투명 PNG(찬송가 악보 등)는 선명한 밝은 용지(#f8fafc) 위에 합성해 가독성 100% 확보
          if (isDarkTransparent || options.matteColor) {
            const matte = options.matteColor || '#f8fafc';
            ctx.globalCompositeOperation = 'destination-over';
            ctx.fillStyle = matte;
            ctx.fillRect(0, 0, tw, th);
            ctx.globalCompositeOperation = 'source-over';
          }

          let out = '';
          try {
            out = canvas.toDataURL('image/webp', 0.94);
            if (!out.startsWith('data:image/webp')) {
              out = canvas.toDataURL('image/png');
            }
          } catch (_) {
            out = canvas.toDataURL('image/jpeg', 0.93);
          }
          canvas.width = 0;
          canvas.height = 0;
          cleanup();
          resolve({ dataUrl: out, isDarkTransparent });
        } catch (_) {
          cleanup();
          resolve({ dataUrl: typeof blobOrDataUrl === 'string' ? blobOrDataUrl : '', isDarkTransparent: false });
        }
      };
      img.onerror = () => {
        cleanup();
        resolve({ dataUrl: typeof blobOrDataUrl === 'string' ? blobOrDataUrl : '', isDarkTransparent: false });
      };

      function cleanup() {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      }

      if (typeof blobOrDataUrl === 'string') {
        img.src = blobOrDataUrl;
      } else {
        objectUrl = URL.createObjectURL(blobOrDataUrl);
        img.src = objectUrl;
      }
    });
  }

  async function optimizeImageToString(blobOrDataUrl, maxWidth = 1920, maxHeight = 1080) {
    const res = await optimizeImageDataUrl(blobOrDataUrl, maxWidth, maxHeight, { detectDarkTransparent: true });
    return res.dataUrl || '';
  }

  async function bytesToOptimizedDataUrl(bytes, mime) {
    if (mime === 'image/svg+xml') {
      return 'data:image/svg+xml;base64,' + arrayBufferToBase64(bytes);
    }
    const rawDataUrl = 'data:' + mime + ';base64,' + arrayBufferToBase64(bytes);
    // PNG는 투명 악보 자동 보정을 위해 크기에 관계없이 캔버스 검사 수행
    const shouldInspect = mime === 'image/png' || bytes.length > 180 * 1024;
    if (!shouldInspect) {
      return rawDataUrl;
    }
    const blob = new Blob([bytes], { type: mime });
    const res = await optimizeImageDataUrl(blob, 1920, 1080, { detectDarkTransparent: mime === 'image/png' });
    return (res && res.dataUrl) ? res.dataUrl : rawDataUrl;
  }

  // 투명 PNG 악보를 PPT 마스터 배경 이미지 위에 직접 합성 (원본 바탕 유지 옵션용)
  async function compositeForegroundOverBackground(fgBytes, fgMime, bgBytes, bgMime) {
    if (!fgBytes || !bgBytes) return '';
    return new Promise((resolve) => {
      const bgImg = new Image();
      const fgImg = new Image();
      const bgUrl = URL.createObjectURL(new Blob([bgBytes], { type: bgMime }));
      const fgUrl = URL.createObjectURL(new Blob([fgBytes], { type: fgMime }));

      let loaded = 0;
      const done = () => {
        URL.revokeObjectURL(bgUrl);
        URL.revokeObjectURL(fgUrl);
      };
      const tryRender = () => {
        loaded++;
        if (loaded < 2) return;
        try {
          const w = Math.min(1920, Math.max(bgImg.naturalWidth || 1280, fgImg.naturalWidth || 1280));
          const h = Math.min(1080, Math.max(bgImg.naturalHeight || 720, fgImg.naturalHeight || 720));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bgImg, 0, 0, w, h);
          // 악보 이미지를 중앙 맞춤(비율 유지)으로 합성
          const scale = Math.min(w / (fgImg.naturalWidth || w), h / (fgImg.naturalHeight || h));
          const dw = (fgImg.naturalWidth || w) * scale;
          const dh = (fgImg.naturalHeight || h) * scale;
          ctx.drawImage(fgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
          let out = '';
          try {
            out = canvas.toDataURL('image/webp', 0.9);
            if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.9);
          } catch (_) {
            out = canvas.toDataURL('image/jpeg', 0.9);
          }
          canvas.width = 0;
          canvas.height = 0;
          done();
          resolve(out);
        } catch (_) {
          done();
          resolve('');
        }
      };
      bgImg.onload = tryRender;
      fgImg.onload = tryRender;
      bgImg.onerror = () => { done(); resolve(''); };
      fgImg.onerror = () => { done(); resolve(''); };
      bgImg.src = bgUrl;
      fgImg.src = fgUrl;
    });
  }

  /* ========================================================================
     1. 순수 JS ZIP 해제기 (브라우저 내장 DecompressionStream 사용)
     ======================================================================== */
  async function inflateRawBytes(compressedBytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('이 브라우저는 내장 압축 해제(DecompressionStream)를 지원하지 않습니다. 최신 Chrome 또는 Edge를 사용해 주세요.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([compressedBytes]).stream().pipeThrough(ds);
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }

  function parseZipDirectory(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const len = bytes.length;

    // EOCD 시그니처 (0x06054b50) 뒤에서 탐색
    const minPos = Math.max(0, len - 65557);
    let eocdOffset = -1;
    for (let i = len - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) {
      throw new Error('유효한 PPTX(ZIP) 파일 구조가 아닙니다.');
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const decoder = new TextDecoder('utf-8');

    const entries = new Map();
    let ptr = cdOffset;
    for (let n = 0; n < totalEntries && ptr + 46 <= len; n++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const uncompSize = view.getUint32(ptr + 24, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const rawName = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
      const fileName = decoder.decode(rawName).replace(/\\/g, '/');

      entries.set(fileName, {
        fileName,
        method,
        compSize,
        uncompSize,
        localHeaderOffset
      });

      ptr += 46 + nameLen + extraLen + commentLen;
    }

    async function readEntryBytes(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      const lho = entry.localHeaderOffset;
      if (lho + 30 > len || view.getUint32(lho, true) !== 0x04034b50) return null;
      const fnLen = view.getUint16(lho + 26, true);
      const exLen = view.getUint16(lho + 28, true);
      const dataStart = lho + 30 + fnLen + exLen;
      const slice = bytes.subarray(dataStart, dataStart + entry.compSize);
      if (entry.method === 0) return slice;
      if (entry.method === 8) return inflateRawBytes(slice);
      return null;
    }

    async function readEntryText(name) {
      const b = await readEntryBytes(name);
      if (!b) return null;
      return new TextDecoder('utf-8').decode(b);
    }

    return { entries, readEntryBytes, readEntryText };
  }

  function resolveZipRelativePath(baseFile, target) {
    if (!target) return '';
    if (target.startsWith('/')) return target.slice(1);
    const parts = baseFile.split('/');
    parts.pop();
    for (const seg of target.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return parts.join('/');
  }

  /* ========================================================================
     1-B. 로컬 브리지 PowerPoint 엔진 100% 원본 렌더링 임포터 (.ppt/.pptx/.pps/.ppsx/.pptm)
     ======================================================================== */
  async function renderPptViaBridge(file, options = {}) {
    const hideF5 = options.hideF5Buttons === false ? '0' : '1';
    const skipHidden = options.skipHidden === false ? '0' : '1';
    const url = `/api/ppt/render?filename=${encodeURIComponent(file.name || 'slide.pptx')}&hideF5=${hideF5}&skipHidden=${skipHidden}`;

    const buf = await file.arrayBuffer();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf
    });
    if (!res.ok) {
      throw new Error('로컬 브리지 PPT 변환 응답 오류 (' + res.status + ')');
    }
    const data = await res.json();
    if (!data || !data.ok || !Array.isArray(data.slides)) {
      throw new Error((data && data.error) ? data.error : 'PowerPoint 변환에 실패했습니다.');
    }

    const rawSlides = data.slides.map((s, idx) => {
      const slideNum = idx + 1;
      return {
        slideNum,
        origSlideNum: s.origSlideNum || slideNum,
        detectedName: s.detectedName || '',
        smallNumHint: s.smallNumHint || 0,
        titleHint: s.titleHint || '',
        lyricsNew: (s.lyricsNew || '').trim(),
        slideImage: s.slideImage || '',
        renderedImage: s.slideImage || '',
        imageKey: s.imageKey || ('pptcom_' + slideNum),
        bgImage: '',
        displayType: 'image',
        useSlideBg: false,
        isBridgeExactRender: true
      };
    });

    const repeatedNavHints = Array.isArray(data.repeatedNavHints) ? data.repeatedNavHints.slice() : [];
    // 교차 슬라이드 F5 텍스트 잔여물 2차 정리 + 반복 하단 힌트 수집 (사용자가 F5 제거를 켠 경우에만 적용)
    if (options.hideF5Buttons !== false) {
      scrubF5NoiseAcrossSlides(rawSlides, repeatedNavHints);
    }

    const title = stripExt(file.name);
    const labelReport = assignSmartVerseLabels(rawSlides, {
      title,
      f5JumpHints: Array.isArray(data.f5JumpHints) ? data.f5JumpHints : [],
      repeatedNavHints
    });

    const infoNotes = [];
    const dimTag = (data.width && data.height) ? `${data.width}×${data.height} 원본 비율 유지` : '고화질 원본 유지';
    infoNotes.push(`✨ PowerPoint 엔진으로 배경·악보·글꼴을 100% 원본 그대로 렌더링했습니다 (${dimTag}).`);
    if (data.f5ShapesHidden > 0) {
      infoNotes.push(`🧹 F5 송출용 이동 버튼/페이지 번호 ${data.f5ShapesHidden}개를 화면에서 깔끔하게 자동 숨김 처리했습니다.`);
    }
    if (data.hiddenSlidesSkipped > 0) {
      infoNotes.push(`👁️ 숨긴 슬라이드 ${data.hiddenSlidesSkipped}장을 자동으로 제외했습니다.`);
    }
    if (labelReport.notes && labelReport.notes.length > 0) {
      infoNotes.push(...labelReport.notes);
    }

    return {
      title,
      sourceType: 'ppt-bridge',
      sourceFile: file,
      isBridgeExactRender: true,
      hasStructuredSections: labelReport.hasStructuredSections,
      sectionSummary: labelReport.summary,
      f5ShapesHidden: data.f5ShapesHidden || 0,
      hiddenSlidesSkipped: data.hiddenSlidesSkipped || 0,
      slides: rawSlides,
      unsupportedVectorCount: 0,
      infoNotes,
      warnings: []
    };
  }

  /* ========================================================================
     2. .pptx / .ppsx / .pptm 오프라인 파서 (슬라이드 마스터 배경 + F5 버튼 필터링)
     ======================================================================== */
  async function parsePptxFile(file, options = {}) {
    const buffer = await file.arrayBuffer();
    const zip = parseZipDirectory(buffer);
    const domParser = new DOMParser();
    const hideF5 = options.hideF5Buttons !== false;
    const skipHidden = options.skipHidden !== false;

    // 1) 슬라이드 순서 및 슬라이드 크기 결정 (presentation.xml + rels)
    let slidePaths = [];
    let slideCx = 9144000; // 기본 4:3 (10 inch in EMU)
    let slideCy = 6858000; // 기본 4:3 (7.5 inch in EMU)
    const presXmlText = await zip.readEntryText('ppt/presentation.xml');
    const presRelsText = await zip.readEntryText('ppt/_rels/presentation.xml.rels');

    if (presXmlText && presRelsText) {
      const presDoc = domParser.parseFromString(presXmlText, 'application/xml');
      const szNodes = presDoc.getElementsByTagNameNS('*', 'sldSz');
      if (szNodes.length > 0) {
        const cxVal = parseInt(szNodes[0].getAttribute('cx') || '0', 10);
        const cyVal = parseInt(szNodes[0].getAttribute('cy') || '0', 10);
        if (cxVal > 0 && cyVal > 0) {
          slideCx = cxVal;
          slideCy = cyVal;
        }
      }

      const relsDoc = domParser.parseFromString(presRelsText, 'application/xml');
      const relMap = new Map();
      const relNodes = relsDoc.getElementsByTagName('Relationship');
      for (const node of relNodes) {
        const id = node.getAttribute('Id');
        const target = node.getAttribute('Target');
        if (id && target) relMap.set(id, resolveZipRelativePath('ppt/presentation.xml', target));
      }

      const sldIds = presDoc.getElementsByTagNameNS('*', 'sldId');
      for (const sld of sldIds) {
        const rId = sld.getAttribute('r:id') || sld.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        const targetPath = relMap.get(rId);
        if (targetPath && zip.entries.has(targetPath)) {
          slidePaths.push(targetPath);
        }
      }
    }

    // 폴백: ppt/slides/slideN.xml 숫자 순 정렬
    if (slidePaths.length === 0) {
      slidePaths = Array.from(zip.entries.keys())
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort((a, b) => naturalCollator.compare(a, b));
    }

    const mediaCache = new Map();
    const rawMediaCache = new Map();
    async function loadMediaBytes(mediaPath) {
      if (rawMediaCache.has(mediaPath)) return rawMediaCache.get(mediaPath);
      const mime = mimeFromExt(mediaPath);
      if (!mime) return null;
      const bytes = await zip.readEntryBytes(mediaPath);
      const entry = (bytes && bytes.length > 0) ? { bytes, mime } : null;
      rawMediaCache.set(mediaPath, entry);
      return entry;
    }

    async function loadMediaDataUrl(mediaPath) {
      if (mediaCache.has(mediaPath)) return mediaCache.get(mediaPath);
      const entry = await loadMediaBytes(mediaPath);
      if (!entry) return '';
      const dataUrl = await bytesToOptimizedDataUrl(entry.bytes, entry.mime);
      mediaCache.set(mediaPath, dataUrl);
      return dataUrl;
    }

    // 레이아웃 / 마스터 배경 이미지 캐시 탐색기 (slide → slideLayout → slideMaster 완전 상속!)
    const layoutMasterBgCache = new Map();
    async function resolveBgFromXmlPart(partPath, allowMasterRecurse) {
      if (!partPath) return null;
      if (layoutMasterBgCache.has(partPath)) return layoutMasterBgCache.get(partPath);

      const partXml = await zip.readEntryText(partPath);
      const relsPath = partPath.replace(/([^/]+)$/, '_rels/$1.rels');
      const relsXml = await zip.readEntryText(relsPath);
      let foundMediaPath = '';
      let masterPath = '';

      if (partXml && relsXml) {
        const pDoc = domParser.parseFromString(partXml, 'application/xml');
        const rDoc = domParser.parseFromString(relsXml, 'application/xml');
        const rMap = new Map();
        for (const node of rDoc.getElementsByTagName('Relationship')) {
          const id = node.getAttribute('Id');
          const target = node.getAttribute('Target');
          const type = node.getAttribute('Type') || '';
          if (id && target) {
            const full = resolveZipRelativePath(partPath, target);
            rMap.set(id, full);
            if (type.includes('slideMaster')) masterPath = full;
          }
        }

        // 1) <p:bg> 안의 배경 이미지 우선 탐색
        const bgNodes = pDoc.getElementsByTagNameNS('*', 'bg');
        for (const bg of bgNodes) {
          const blips = bg.getElementsByTagNameNS('*', 'blip');
          for (const blip of blips) {
            const rId = blip.getAttribute('r:embed') || blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
            const target = rMap.get(rId);
            if (target && mimeFromExt(target)) {
              foundMediaPath = target;
              break;
            }
          }
          if (foundMediaPath) break;
        }

        // 2) 레이아웃/마스터에 배경처럼 깔린 대형 <p:pic> (슬라이드 면적의 45% 이상) 탐색
        if (!foundMediaPath) {
          const slideArea = Math.max(1, slideCx * slideCy);
          let bestArea = 0;
          for (const pic of pDoc.getElementsByTagNameNS('*', 'pic')) {
            const blips = pic.getElementsByTagNameNS('*', 'blip');
            if (blips.length === 0) continue;
            const rId = blips[0].getAttribute('r:embed') || blips[0].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
            const target = rMap.get(rId);
            if (!target || !mimeFromExt(target)) continue;
            const extNodes = pic.getElementsByTagNameNS('*', 'ext');
            let area = 0;
            if (extNodes.length > 0) {
              area = parseInt(extNodes[0].getAttribute('cx') || '0', 10) * parseInt(extNodes[0].getAttribute('cy') || '0', 10);
            }
            if (area >= slideArea * 0.45 && area > bestArea) {
              bestArea = area;
              foundMediaPath = target;
            }
          }
        }
      }

      if (!foundMediaPath && allowMasterRecurse && masterPath) {
        const masterBg = await resolveBgFromXmlPart(masterPath, false);
        layoutMasterBgCache.set(partPath, masterBg);
        return masterBg;
      }

      const result = foundMediaPath ? { mediaPath: foundMediaPath, dataUrl: await loadMediaDataUrl(foundMediaPath) } : null;
      layoutMasterBgCache.set(partPath, result);
      return result;
    }

    function getShapeGeometryRatio(node) {
      let x = 0; let y = 0; let cx = 0; let cy = 0;
      const offNodes = node.getElementsByTagNameNS('*', 'off');
      if (offNodes.length > 0) {
        x = parseInt(offNodes[0].getAttribute('x') || '0', 10);
        y = parseInt(offNodes[0].getAttribute('y') || '0', 10);
      }
      const extNodes = node.getElementsByTagNameNS('*', 'ext');
      if (extNodes.length > 0) {
        cx = parseInt(extNodes[0].getAttribute('cx') || '0', 10);
        cy = parseInt(extNodes[0].getAttribute('cy') || '0', 10);
      }
      const slideArea = Math.max(1, slideCx * slideCy);
      return {
        x, y, cx, cy,
        topRatio: y / Math.max(1, slideCy),
        bottomRatio: (y + cy) / Math.max(1, slideCy),
        areaRatio: (cx * cy) / slideArea
      };
    }

    const slides = [];
    const compositeCache = new Map();
    const slidePathToOrigNum = new Map();
    slidePaths.forEach((sp, i) => slidePathToOrigNum.set(sp, i + 1));
    const f5JumpHints = [];
    const f5JumpSeen = new Set();
    const scannedPartsForLinks = new Set();

    function extractNodeText(el) {
      const parts = [];
      const txBodies = el.getElementsByTagNameNS('*', 'txBody');
      for (const txBody of txBodies) {
        const pNodes = txBody.getElementsByTagNameNS('*', 'p');
        for (const p of pNodes) {
          let lineStr = '';
          const walker = el.ownerDocument.createTreeWalker(p, NodeFilter.SHOW_ELEMENT);
          let cur = walker.nextNode();
          while (cur) {
            if (cur.localName === 't') lineStr += cur.textContent || '';
            else if (cur.localName === 'br') lineStr += '\n';
            else if (cur.localName === 'tab') lineStr += ' ';
            cur = walker.nextNode();
          }
          const trimmed = lineStr.replace(/\r/g, '').trim();
          if (trimmed) parts.push(trimmed);
        }
      }
      return parts.join('\n').trim();
    }

    function collectXmlJumpHints(doc, relMap) {
      const spList = doc.getElementsByTagNameNS('*', 'sp');
      for (const sp of spList) {
        const hlinks = [
          ...Array.from(sp.getElementsByTagNameNS('*', 'hlinkClick')),
          ...Array.from(sp.getElementsByTagNameNS('*', 'hlinkMouseOver'))
        ];
        if (hlinks.length === 0) continue;
        const txt = extractNodeText(sp);
        if (!txt || txt.length > 40) continue;
        for (const hl of hlinks) {
          const actionAttr = (hl.getAttribute('action') || '').toLowerCase();
          const rId = hl.getAttribute('r:id') || hl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || '';
          let targetOrigSlide = 0;
          if (rId && relMap.has(rId)) {
            const targetPath = relMap.get(rId);
            if (slidePathToOrigNum.has(targetPath)) {
              targetOrigSlide = slidePathToOrigNum.get(targetPath);
            }
          } else if (actionAttr.includes('jump=firstslide')) {
            targetOrigSlide = 1;
          } else if (actionAttr.includes('jump=lastslide')) {
            targetOrigSlide = slidePaths.length;
          }
          if (targetOrigSlide > 0) {
            const key = targetOrigSlide + '|' + txt.replace(/\s+/g, '');
            if (!f5JumpSeen.has(key)) {
              f5JumpSeen.add(key);
              f5JumpHints.push({ targetOrigSlide, text: txt });
            }
          }
        }
      }
    }

    async function scanPartForJumpHints(partPath) {
      if (!partPath || scannedPartsForLinks.has(partPath)) return;
      scannedPartsForLinks.add(partPath);
      const partXml = await zip.readEntryText(partPath);
      const relsPath = partPath.replace(/([^/]+)$/, '_rels/$1.rels');
      const relsXml = await zip.readEntryText(relsPath);
      if (!partXml || !relsXml) return;
      const pDoc = domParser.parseFromString(partXml, 'application/xml');
      const rDoc = domParser.parseFromString(relsXml, 'application/xml');
      const rMap = new Map();
      let masterPath = '';
      for (const node of rDoc.getElementsByTagName('Relationship')) {
        const id = node.getAttribute('Id');
        const target = node.getAttribute('Target');
        const type = node.getAttribute('Type') || '';
        if (id && target) {
          const full = resolveZipRelativePath(partPath, target);
          rMap.set(id, full);
          if (type.includes('slideMaster')) masterPath = full;
        }
      }
      collectXmlJumpHints(pDoc, rMap);
      if (masterPath) await scanPartForJumpHints(masterPath);
    }

    let unsupportedVectorCount = 0;
    let hiddenSlidesSkipped = 0;
    let f5FilteredCount = 0;

    for (let idx = 0; idx < slidePaths.length; idx++) {
      const slidePath = slidePaths[idx];
      const slideXmlText = await zip.readEntryText(slidePath);
      if (!slideXmlText) continue;

      const doc = domParser.parseFromString(slideXmlText, 'application/xml');

      // 슬라이드 관계 파일(.rels) 로드
      const relsPath = slidePath.replace('ppt/slides/', 'ppt/slides/_rels/') + '.rels';
      const slideRelsText = await zip.readEntryText(relsPath);
      const slideRelMap = new Map();
      let layoutPath = '';
      if (slideRelsText) {
        const rDoc = domParser.parseFromString(slideRelsText, 'application/xml');
        for (const node of rDoc.getElementsByTagName('Relationship')) {
          const id = node.getAttribute('Id');
          const target = node.getAttribute('Target');
          const type = node.getAttribute('Type') || '';
          if (id && target) {
            const fullPath = resolveZipRelativePath(slidePath, target);
            slideRelMap.set(id, fullPath);
            if (type.includes('slideLayout')) layoutPath = fullPath;
          }
        }
      }

      // F5 하이퍼링크 점프 버튼 맵 수집 (숨김 슬라이드 여부와 무관하게 목차/마스터 링크 확보)
      collectXmlJumpHints(doc, slideRelMap);
      if (layoutPath) await scanPartForJumpHints(layoutPath);

      // 숨긴 슬라이드(show="0") 제외
      const rootSld = doc.documentElement;
      if (skipHidden && rootSld && rootSld.getAttribute('show') === '0') {
        hiddenSlidesSkipped++;
        continue;
      }

      // 텍스트 추출 (플레이스홀더 + F5 하이퍼링크/이동 버튼 + 페이지 카운터 제외)
      const shapeBlocks = [];
      let shapeDetectedName = '';
      let slideSmallNumHint = 0;
      const spNodes = doc.getElementsByTagNameNS('*', 'sp');
      for (const sp of spNodes) {
        const phNodes = sp.getElementsByTagNameNS('*', 'ph');
        let isMetaPlaceholder = false;
        for (const ph of phNodes) {
          const phType = (ph.getAttribute('type') || '').toLowerCase();
          if (['sldnum', 'dt', 'ftr', 'hdr'].includes(phType)) {
            isMetaPlaceholder = true;
            break;
          }
        }
        if (isMetaPlaceholder) continue;

        const geom = getShapeGeometryRatio(sp);

        if (hideF5) {
          // F5 실행 단추 도형(actionButton*) 제외
          const prstGeom = sp.getElementsByTagNameNS('*', 'prstGeom')[0];
          const prst = prstGeom ? (prstGeom.getAttribute('prst') || '') : '';
          if (/^actionButton/i.test(prst)) {
            f5FilteredCount++;
            continue;
          }
          // 하이퍼링크(슬라이드 점프 등)가 걸린 소형/중형 F5 버튼 도형 제외
          const hasHlink = sp.getElementsByTagNameNS('*', 'hlinkClick').length > 0 ||
                           sp.getElementsByTagNameNS('*', 'hlinkMouseOver').length > 0;
          if (hasHlink && geom.areaRatio < 0.25) {
            f5FilteredCount++;
            continue;
          }
        }

        const blockText = extractNodeText(sp);
        if (!blockText) continue;

        if (hideF5) {
          const isBottomCorner = geom.topRatio >= 0.76 || geom.bottomRatio <= 0.14;
          if (isF5NavTextLine(blockText, isBottomCorner && geom.areaRatio < 0.08)) {
            f5FilteredCount++;
            continue;
          }
        }

        // 상단/구석 단독 절·후렴 배지 감지
        const badge = parseStandaloneSectionBadge(blockText);
        if (badge) {
          if (badge.type === 'amen') {
            if (!shapeDetectedName) shapeDetectedName = '아멘';
          } else if (geom.topRatio <= 0.35 || geom.areaRatio < 0.12) {
            if (!shapeDetectedName) shapeDetectedName = badge.label;
            continue;
          }
        }

        // 좌상단 작은 단독 숫자 절 배지 ('1.', '①', 또는 '1'~'8')
        if (!shapeDetectedName && geom.areaRatio < 0.06 && geom.topRatio <= 0.45 && (geom.x / Math.max(1, slideCx)) <= 0.40) {
          const tTrim = blockText.trim();
          const dotM = tTrim.match(/^([1-8])\s*[.)]$/);
          if (dotM) {
            shapeDetectedName = dotM[1] + '절';
            continue;
          }
          const cNum = circledToInt(tTrim);
          if (cNum >= 1 && cNum <= 8) {
            shapeDetectedName = cNum + '절';
            continue;
          }
          if (/^[1-8]$/.test(tTrim) && slideSmallNumHint === 0) {
            slideSmallNumHint = parseInt(tTrim, 10);
            continue;
          }
        }

        shapeBlocks.push({ y: geom.y, x: geom.x, text: blockText });
      }

      shapeBlocks.sort((a, b) => (a.y - b.y) || (a.x - b.x));
      const paragraphs = shapeBlocks.map((b) => b.text);

      // 테이블 셀 텍스트도 보조 추출 (혹시 표 안에 가사가 들어있는 PPT 대응)
      if (paragraphs.length === 0) {
        const tblNodes = doc.getElementsByTagNameNS('*', 'tbl');
        for (const tbl of tblNodes) {
          const tNodes = tbl.getElementsByTagNameNS('*', 't');
          const fallbackLines = [];
          for (const t of tNodes) {
            const val = (t.textContent || '').trim();
            if (val && (!hideF5 || !isF5NavTextLine(val, false))) fallbackLines.push(val);
          }
          if (fallbackLines.length > 0) paragraphs.push(fallbackLines.join(' '));
        }
      }

      const rawExtractedText = paragraphs.join('\n').replace(/\n{3,}/g, '\n\n').trim();
      const cleanedParts = extractVerseHeaderAndCleanBody(rawExtractedText, hideF5);
      const extractedText = cleanedParts.lyrics;

      // 1) 슬라이드 자체 배경 이미지 (<p:bg>) 탐색
      let bgImage = '';
      let bgMediaPath = '';
      const bgNodes = doc.getElementsByTagNameNS('*', 'bg');
      for (const bg of bgNodes) {
        const blips = bg.getElementsByTagNameNS('*', 'blip');
        for (const blip of blips) {
          const rId = blip.getAttribute('r:embed') || blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
          const target = slideRelMap.get(rId);
          if (target) {
            if (/\.(wmf|emf)$/i.test(target)) {
              unsupportedVectorCount++;
            } else {
              bgImage = await loadMediaDataUrl(target);
              if (bgImage) {
                bgMediaPath = target;
                break;
              }
            }
          }
        }
        if (bgImage) break;
      }

      // 2) 슬라이드 레이아웃 → 슬라이드 마스터 배경 상속 탐색 (전경 그림 유무와 관계없이 항상 확인!)
      if (!bgImage && layoutPath) {
        const inheritedBg = await resolveBgFromXmlPart(layoutPath, true);
        if (inheritedBg && inheritedBg.dataUrl) {
          bgImage = inheritedBg.dataUrl;
          bgMediaPath = inheritedBg.mediaPath;
        }
      }

      // 3) 슬라이드 내 그림 (<p:pic>) 탐색 (F5 하이퍼링크 아이콘 제외, 가장 큰 본문/악보 그림 선택)
      let slideImage = '';
      let slideMediaPath = '';
      let slideImageKey = '';
      let maxPicArea = 0;
      const picNodes = doc.getElementsByTagNameNS('*', 'pic');
      for (const pic of picNodes) {
        const geom = getShapeGeometryRatio(pic);
        if (hideF5) {
          const hasHlink = pic.getElementsByTagNameNS('*', 'hlinkClick').length > 0 ||
                           pic.getElementsByTagNameNS('*', 'hlinkMouseOver').length > 0;
          if (hasHlink && geom.areaRatio < 0.12) {
            f5FilteredCount++;
            continue;
          }
        }

        const blips = pic.getElementsByTagNameNS('*', 'blip');
        let rId = '';
        if (blips.length > 0) {
          rId = blips[0].getAttribute('r:embed') || blips[0].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed');
        }
        const target = slideRelMap.get(rId);
        if (!target) continue;
        if (/\.(wmf|emf)$/i.test(target)) {
          unsupportedVectorCount++;
          continue;
        }
        const area = Math.max(1, geom.cx * geom.cy);
        const dataUrl = await loadMediaDataUrl(target);
        if (dataUrl && area >= maxPicArea) {
          maxPicArea = area;
          slideImage = dataUrl;
          slideMediaPath = target;
          slideImageKey = 'pptx_' + target;
        }
      }

      // 텍스트가 있는데 바탕그림이 없고 큰 그림이 1개 깔려 있으면 바탕그림 후보로 활용
      if (!bgImage && slideImage && extractedText) {
        bgImage = slideImage;
        bgMediaPath = slideMediaPath;
      }

      // 투명 PNG 악보 + 마스터/슬라이드 배경이 둘 다 있으면 'PPT 원본 바탕 합성본'도 미리 준비
      let slideImageWithBg = '';
      if (slideMediaPath && bgMediaPath && slideMediaPath !== bgMediaPath && /\.png$/i.test(slideMediaPath)) {
        const cKey = slideMediaPath + '::' + bgMediaPath;
        if (!compositeCache.has(cKey)) {
          const fgEnt = await loadMediaBytes(slideMediaPath);
          const bgEnt = await loadMediaBytes(bgMediaPath);
          const comp = (fgEnt && bgEnt)
            ? await compositeForegroundOverBackground(fgEnt.bytes, fgEnt.mime, bgEnt.bytes, bgEnt.mime)
            : '';
          compositeCache.set(cKey, comp);
        }
        slideImageWithBg = compositeCache.get(cKey) || '';
      }

      const slideNum = slides.length + 1;
      const isMostlyImage = Boolean(slideImage) && extractedText.replace(/\s+/g, '').length < 6;
      const mergedDetectedName = shapeDetectedName || cleanedParts.detectedName;

      slides.push({
        slideNum,
        origSlideNum: idx + 1,
        detectedName: mergedDetectedName,
        smallNumHint: slideSmallNumHint,
        name: guessSectionName(extractedText, slideNum, mergedDetectedName),
        lyricsNew: extractedText,
        slideImage: slideImage || bgImage,
        slideImageWithBg,
        imageKey: slideImageKey,
        bgImage,
        displayType: isMostlyImage ? 'image' : 'text',
        useSlideBg: Boolean(bgImage && !isMostlyImage)
      });
    }

    // 교차 슬라이드 반복 F5 버튼 텍스트 추가 정리 + 힌트 수집
    const repeatedNavHints = [];
    if (hideF5) {
      f5FilteredCount += scrubF5NoiseAcrossSlides(slides, repeatedNavHints);
    }
    slides.forEach((sl) => {
      const isMostlyImage = Boolean(sl.slideImage) && (sl.lyricsNew || '').replace(/\s+/g, '').length < 6;
      sl.displayType = isMostlyImage ? 'image' : 'text';
      sl.useSlideBg = Boolean(sl.bgImage && !isMostlyImage);
    });

    const title = stripExt(file.name);
    const labelReport = assignSmartVerseLabels(slides, {
      title,
      f5JumpHints,
      repeatedNavHints
    });

    const infoNotes = [];
    if (f5FilteredCount > 0) {
      infoNotes.push(`🧹 F5 송출용 이동 버튼/번호 텍스트 ${f5FilteredCount}건을 가사에서 자동 제외했습니다.`);
    }
    if (hiddenSlidesSkipped > 0) {
      infoNotes.push(`👁️ 숨긴 슬라이드 ${hiddenSlidesSkipped}장을 자동으로 제외했습니다.`);
    }
    if (labelReport.notes && labelReport.notes.length > 0) {
      infoNotes.push(...labelReport.notes);
    }

    return {
      title,
      sourceType: 'pptx',
      sourceFile: file,
      hasStructuredSections: labelReport.hasStructuredSections,
      sectionSummary: labelReport.summary,
      slides,
      unsupportedVectorCount,
      infoNotes,
      warnings: unsupportedVectorCount > 0
        ? [`일부 슬라이드(${unsupportedVectorCount}건)에 구형 벡터 그림(WMF/EMF)이 포함되어 있습니다. 악보나 그림이 빠져 보이면 로컬 브리지 실행 또는 [PPT_고화질_변환도우미.bat]로 변환해 주세요.`]
        : []
    };
  }

  /* ========================================================================
     3. 구형 .ppt (PowerPoint 97-2003 OLE2 / CFB) 내장 바이너리 파서
     ======================================================================== */
  function readOle2Streams(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    if (bytes.length < 512) throw new Error('파일 크기가 너무 작습니다.');

    // OLE2 시그니처 확인: D0 CF 11 E0 A1 B1 1A E1
    const sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    for (let i = 0; i < 8; i++) {
      if (bytes[i] !== sig[i]) {
        throw new Error('구형 PowerPoint(.ppt) 파일 형식이 아닙니다.');
      }
    }

    const sectorShift = view.getUint16(30, true);
    const miniSectorShift = view.getUint16(32, true);
    const sectorSize = 1 << sectorShift;
    const miniSectorSize = 1 << miniSectorShift;
    const firstDirSector = view.getUint32(48, true);
    const miniStreamCutoff = view.getUint32(56, true);
    const firstMiniFatSector = view.getUint32(60, true);
    const numMiniFatSectors = view.getUint32(64, true);
    const firstDifatSector = view.getUint32(68, true);
    const numDifatSectors = view.getUint32(72, true);

    const ENDOFCHAIN = 0xFFFFFFFE;
    const FREESECT = 0xFFFFFFFF;

    function sectorOffset(secId) {
      return (secId + 1) * sectorSize;
    }

    // 1) DIFAT 수집
    const fatSectors = [];
    for (let i = 0; i < 109; i++) {
      const s = view.getUint32(76 + i * 4, true);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    let difatSec = firstDifatSector;
    let difatLoops = 0;
    const entriesPerSector = sectorSize / 4;
    while (difatSec !== ENDOFCHAIN && difatSec !== FREESECT && difatLoops < numDifatSectors + 4) {
      const off = sectorOffset(difatSec);
      if (off + sectorSize > bytes.length) break;
      for (let i = 0; i < entriesPerSector - 1; i++) {
        const s = view.getUint32(off + i * 4, true);
        if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
      }
      difatSec = view.getUint32(off + (entriesPerSector - 1) * 4, true);
      difatLoops++;
    }

    // 2) FAT 테이블 구축
    const fat = [];
    for (const fSec of fatSectors) {
      const off = sectorOffset(fSec);
      if (off + sectorSize > bytes.length) continue;
      for (let i = 0; i < entriesPerSector; i++) {
        fat.push(view.getUint32(off + i * 4, true));
      }
    }

    function readChain(startSec, maxBytes) {
      const chunks = [];
      let total = 0;
      let sec = startSec;
      const visited = new Set();
      while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < fat.length && !visited.has(sec)) {
        visited.add(sec);
        const off = sectorOffset(sec);
        if (off + sectorSize <= bytes.length) {
          chunks.push(bytes.subarray(off, off + sectorSize));
          total += sectorSize;
        }
        if (maxBytes && total >= maxBytes) break;
        sec = fat[sec];
      }
      const outLen = maxBytes ? Math.min(total, maxBytes) : total;
      const out = new Uint8Array(outLen);
      let pos = 0;
      for (const c of chunks) {
        const take = Math.min(c.length, outLen - pos);
        if (take <= 0) break;
        out.set(c.subarray(0, take), pos);
        pos += take;
      }
      return out;
    }

    // 3) 디렉터리 엔트리 읽기
    const dirBytes = readChain(firstDirSector, 0);
    const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
    const decoder16 = new TextDecoder('utf-16le');
    const entries = [];

    for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
      const nameLen = dirView.getUint16(off + 64, true);
      const objType = dirBytes[off + 66]; // 1: storage, 2: stream, 5: root
      if (objType === 0 || nameLen < 2 || nameLen > 64) continue;
      const name = decoder16.decode(dirBytes.subarray(off, off + nameLen - 2));
      const startSec = dirView.getUint32(off + 116, true);
      const streamSize = dirView.getUint32(off + 120, true);
      entries.push({ name, objType, startSec, streamSize });
    }

    // 4) MiniStream / MiniFAT 준비
    const rootEntry = entries.find((e) => e.objType === 5);
    let miniStream = new Uint8Array(0);
    const miniFat = [];
    if (rootEntry && rootEntry.streamSize > 0) {
      miniStream = readChain(rootEntry.startSec, rootEntry.streamSize);
      if (firstMiniFatSector !== ENDOFCHAIN && firstMiniFatSector !== FREESECT && numMiniFatSectors > 0) {
        const mfBytes = readChain(firstMiniFatSector, numMiniFatSectors * sectorSize);
        const mfView = new DataView(mfBytes.buffer, mfBytes.byteOffset, mfBytes.byteLength);
        for (let i = 0; i + 4 <= mfBytes.length; i += 4) {
          miniFat.push(mfView.getUint32(i, true));
        }
      }
    }

    function readMiniChain(startSec, size) {
      const out = new Uint8Array(size);
      let pos = 0;
      let sec = startSec;
      const visited = new Set();
      while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < miniFat.length && pos < size && !visited.has(sec)) {
        visited.add(sec);
        const off = sec * miniSectorSize;
        if (off < miniStream.length) {
          const take = Math.min(miniSectorSize, size - pos, miniStream.length - off);
          out.set(miniStream.subarray(off, off + take), pos);
          pos += take;
        }
        sec = miniFat[sec];
      }
      return out;
    }

    const streams = new Map();
    for (const e of entries) {
      if (e.objType !== 2) continue;
      const data = e.streamSize < miniStreamCutoff
        ? readMiniChain(e.startSec, e.streamSize)
        : readChain(e.startSec, e.streamSize);
      streams.set(e.name.toLowerCase(), data);
    }
    return streams;
  }

  function cleanLegacyPptText(str) {
    return (str || '')
      .replace(/\r\n/g, '\n')
      .replace(/[\r\x0b]/g, '\n')
      .replace(/[\x00-\x08\x0e-\x1f]/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function parseLegacyPptFile(file, options = {}) {
    const hideF5 = options.hideF5Buttons !== false;
    const buffer = await file.arrayBuffer();
    const streams = readOle2Streams(buffer);
    const pptDoc = streams.get('powerpoint document');
    const picturesStream = streams.get('pictures');

    if (!pptDoc) {
      throw new Error('PowerPoint 문서 스트림을 찾을 수 없습니다. (암호화되었거나 손상된 구형 파일일 수 있습니다.)');
    }

    const view = new DataView(pptDoc.buffer, pptDoc.byteOffset, pptDoc.byteLength);
    const utf16 = new TextDecoder('utf-16le');
    const latin1 = new TextDecoder('windows-1252');

    // 1) Pictures 스트림 파싱 (오프셋 -> 원본 이미지 정보 매핑 + 내장 JPG/PNG 추출)
    const picByOffset = new Map();
    const picRecords = [];
    let unsupportedVectorCount = 0;

    if (picturesStream && picturesStream.length > 8) {
      const pView = new DataView(picturesStream.buffer, picturesStream.byteOffset, picturesStream.byteLength);
      let pos = 0;
      while (pos + 8 <= picturesStream.length) {
        const recType = pView.getUint16(pos + 2, true);
        const recLen = pView.getUint32(pos + 4, true);
        const bodyStart = pos + 8;
        const bodyEnd = Math.min(picturesStream.length, bodyStart + recLen);

        let imgBytes = null;
        let imgMime = '';

        if (recType === 0xF01A || recType === 0xF01B || recType === 0xF01C) {
          unsupportedVectorCount++;
        } else if (recType === 0xF01D || recType === 0xF02A) {
          const payload = picturesStream.subarray(bodyStart, bodyEnd);
          let soi = -1;
          for (let i = 0; i < Math.min(64, payload.length - 3); i++) {
            if (payload[i] === 0xFF && payload[i + 1] === 0xD8 && payload[i + 2] === 0xFF) {
              soi = i;
              break;
            }
          }
          if (soi >= 0) {
            imgBytes = payload.subarray(soi);
            imgMime = 'image/jpeg';
          }
        } else if (recType === 0xF01E) {
          const payload = picturesStream.subarray(bodyStart, bodyEnd);
          let sigPos = -1;
          for (let i = 0; i < Math.min(64, payload.length - 8); i++) {
            if (payload[i] === 0x89 && payload[i + 1] === 0x50 && payload[i + 2] === 0x4E && payload[i + 3] === 0x47) {
              sigPos = i;
              break;
            }
          }
          if (sigPos >= 0) {
            imgBytes = payload.subarray(sigPos);
            imgMime = 'image/png';
          }
        }

        const recObj = { idx: picRecords.length, offset: pos, len: recLen, imgBytes, imgMime, dataUrl: null };
        picByOffset.set(pos, recObj);
        picRecords.push(recObj);

        if (recLen === 0) break;
        pos = bodyEnd;
      }
    }

    async function getPicDataUrl(recObj) {
      if (!recObj || !recObj.imgBytes || !recObj.imgMime) return '';
      if (recObj.dataUrl === null) {
        recObj.dataUrl = await bytesToOptimizedDataUrl(recObj.imgBytes, recObj.imgMime);
      }
      return recObj.dataUrl;
    }

    // 2) PowerPoint Document 순회: BStoreContainer(BSE), MainMaster 배경, SlideListWithText, 개별 Slide
    const bseToPicRec = [];
    const masterBgPibs = [];
    const slwtSlides = [];
    const directSlides = []; // { texts: [], pibs: [], fills: [] }

    function walkRecords(start, end, ctx) {
      let pos = start;
      while (pos + 8 <= end) {
        const verInst = view.getUint16(pos, true);
        const ver = verInst & 0x0F;
        const inst = verInst >> 4;
        const recType = view.getUint16(pos + 2, true);
        const recLen = view.getUint32(pos + 4, true);
        const bodyStart = pos + 8;
        const bodyEnd = Math.min(end, bodyStart + recLen);

        if (recLen > end - bodyStart + 1024) break;

        // 노트(0x03F0), 핸드아웃(0x0FC9) 스킵
        if (recType === 0x03F0 || recType === 0x0FC9) {
          pos = bodyEnd;
          continue;
        }

        // 마스터 슬라이드(0x03F8): 텍스트는 무시하고 배경 그림(fillBlip/pib)만 수집
        if (recType === 0x03F8 && ver === 0x0F) {
          walkRecords(bodyStart, bodyEnd, { mode: 'master', currentBucket: null, currentSlideObj: null });
          pos = bodyEnd;
          continue;
        }

        if (recType === 0xF007 && recLen >= 36) {
          const foDelay = view.getUint32(bodyStart + 28, true);
          bseToPicRec.push(picByOffset.get(foDelay) || null);
        } else if (recType === 0x0FF0 && ver === 0x0F) {
          if (inst === 0) {
            walkRecords(bodyStart, bodyEnd, { mode: 'slwt', currentBucket: null, currentSlideObj: null });
          }
        } else if (recType === 0x03EE && ver === 0x0F) {
          const slideObj = { texts: [], pibs: [], fills: [] };
          directSlides.push(slideObj);
          walkRecords(bodyStart, bodyEnd, { mode: 'slide', currentBucket: slideObj.texts, currentSlideObj: slideObj });
        } else if (recType === 0x03F3 && ctx.mode === 'slwt') {
          const bucket = [];
          slwtSlides.push(bucket);
          ctx.currentBucket = bucket;
        } else if (recType === 0xF00B && (ctx.currentSlideObj || ctx.mode === 'master')) {
          for (let k = 0; k < inst && bodyStart + (k + 1) * 6 <= bodyEnd; k++) {
            const propId = view.getUint16(bodyStart + k * 6, true) & 0x3FFF;
            const propVal = view.getUint32(bodyStart + k * 6 + 2, true);
            if (ctx.mode === 'master') {
              if ((propId === 0x0186 || propId === 0x0104) && propVal > 0) masterBgPibs.push(propVal);
            } else if (ctx.currentSlideObj) {
              if (propId === 0x0104 && propVal > 0) ctx.currentSlideObj.pibs.push(propVal);
              else if (propId === 0x0186 && propVal > 0) ctx.currentSlideObj.fills.push(propVal);
            }
          }
        } else if (recType === 0x0FA0 && ctx.mode !== 'master') {
          const txt = cleanLegacyPptText(utf16.decode(pptDoc.subarray(bodyStart, bodyEnd)));
          if (txt && ctx.currentBucket) ctx.currentBucket.push(txt);
        } else if (recType === 0x0FA8 && ctx.mode !== 'master') {
          const txt = cleanLegacyPptText(latin1.decode(pptDoc.subarray(bodyStart, bodyEnd)));
          if (txt && ctx.currentBucket) ctx.currentBucket.push(txt);
        } else if (ver === 0x0F) {
          walkRecords(bodyStart, bodyEnd, ctx);
        }

        pos = bodyEnd;
      }
    }

    walkRecords(0, pptDoc.length, { mode: 'root', currentBucket: null, currentSlideObj: null });

    // 마스터 배경 그림 후보 탐색
    let masterBgRec = null;
    for (const bse1 of masterBgPibs) {
      const rec = bseToPicRec[bse1 - 1];
      if (rec && rec.imgBytes && (!masterBgRec || rec.len > masterBgRec.len)) {
        masterBgRec = rec;
      }
    }
    if (!masterBgRec && bseToPicRec[0] && bseToPicRec[0].imgMime === 'image/jpeg') {
      masterBgRec = bseToPicRec[0];
    }

    // 3) 슬라이드별 텍스트 + 대표 그림(가장 큰 용량의 슬라이드 본문 악보/그림) 결합
    const totalSlidesCount = Math.max(slwtSlides.length, directSlides.length);
    const slides = [];
    let matchedAnyImage = false;
    const compositeCache = new Map();

    for (let i = 0; i < totalSlidesCount; i++) {
      const a = slwtSlides[i] || [];
      const slideObj = directSlides[i] || { texts: [], pibs: [], fills: [] };
      const seen = new Set();
      const mergedLines = [];
      for (const block of a.concat(slideObj.texts)) {
        if (!seen.has(block)) {
          seen.add(block);
          mergedLines.push(block);
        }
      }
      const lyricsNew = mergedLines.join('\n').trim();

      let bestPicRec = null;
      for (const bse1 of slideObj.pibs) {
        const rec = bseToPicRec[bse1 - 1];
        if (rec && rec.imgBytes && (!bestPicRec || rec.len > bestPicRec.len)) {
          bestPicRec = rec;
        }
      }
      let bgPicRec = null;
      for (const bse1 of slideObj.fills) {
        const rec = bseToPicRec[bse1 - 1];
        if (rec && rec.imgBytes && (!bgPicRec || rec.len > bgPicRec.len)) {
          bgPicRec = rec;
        }
      }
      const effectiveBgRec = bgPicRec || masterBgRec;

      const slideImage = bestPicRec ? await getPicDataUrl(bestPicRec) : '';
      const bgImage = effectiveBgRec ? await getPicDataUrl(effectiveBgRec) : (lyricsNew && slideImage ? slideImage : '');

      // 투명 악보 PNG + 마스터/슬라이드 배경이 둘 다 있으면 '원본 바탕 합성본'도 미리 준비
      let slideImageWithBg = '';
      if (bestPicRec && bestPicRec.imgMime === 'image/png' && effectiveBgRec && effectiveBgRec !== bestPicRec) {
        const cKey = bestPicRec.idx + '_' + effectiveBgRec.idx;
        if (!compositeCache.has(cKey)) {
          const comp = await compositeForegroundOverBackground(
            bestPicRec.imgBytes, bestPicRec.imgMime,
            effectiveBgRec.imgBytes, effectiveBgRec.imgMime
          );
          compositeCache.set(cKey, comp);
        }
        slideImageWithBg = compositeCache.get(cKey) || '';
      }

      if (slideImage || bgImage) matchedAnyImage = true;

      const slideNum = i + 1;
      const isImageOnly = Boolean(slideImage) && lyricsNew.replace(/\s+/g, '').length < 6;

      if (lyricsNew || slideImage || bgImage) {
        slides.push({
          slideNum,
          name: isImageOnly ? ('슬라이드 ' + slideNum) : guessSectionName(lyricsNew, slideNum),
          lyricsNew,
          slideImage: slideImage || bgImage,
          slideImageWithBg,
          imageKey: bestPicRec ? ('ppt_pic_' + bestPicRec.idx) : '',
          bgImage,
          displayType: isImageOnly ? 'image' : 'text',
          useSlideBg: false
        });
      }
    }

    // 교차 슬라이드 F5 버튼 텍스트(1-90, ①②③, 1/16 등) 자동 정리 + 절 자동 인식
    const repeatedNavHintsLegacy = [];
    const f5RemovedLegacy = hideF5 ? scrubF5NoiseAcrossSlides(slides, repeatedNavHintsLegacy) : 0;
    slides.forEach((sl) => {
      const isImgOnly = Boolean(sl.slideImage) && (sl.lyricsNew || '').replace(/\s+/g, '').length < 6;
      sl.displayType = isImgOnly ? 'image' : 'text';
    });

    const titleLegacy = stripExt(file.name);
    const labelReportLegacy = assignSmartVerseLabels(slides, {
      title: titleLegacy,
      repeatedNavHints: repeatedNavHintsLegacy
    });

    // 폴백: 슬라이드 매핑이 전혀 안 되었지만 Pictures 스트림에 그림이 있는 경우
    if (slides.length === 0 && picRecords.length > 0) {
      for (let i = 0; i < picRecords.length; i++) {
        const imgUrl = await getPicDataUrl(picRecords[i]);
        if (imgUrl) {
          matchedAnyImage = true;
          slides.push({
            slideNum: slides.length + 1,
            name: '악보/그림 ' + (slides.length + 1),
            lyricsNew: '',
            slideImage: imgUrl,
            bgImage: '',
            displayType: 'image',
            useSlideBg: false
          });
        }
      }
    }

    const infoNotes = [];
    if (f5RemovedLegacy > 0) {
      infoNotes.push(`🧹 구형 PPT에 포함된 F5 이동 버튼/번호 텍스트 ${f5RemovedLegacy}건을 가사에서 자동 정리했습니다.`);
    }
    if (labelReportLegacy.notes && labelReportLegacy.notes.length > 0) {
      infoNotes.push(...labelReportLegacy.notes);
    }

    const warnings = [];
    if (unsupportedVectorCount > 0) {
      warnings.push(`이 구형 PPT 파일에 특수 벡터 그림(WMF/EMF ${unsupportedVectorCount}개)이 들어 있습니다. 악보나 그림이 빠졌다면 폴더의 [PPT_고화질_변환도우미.bat]에 파일을 드래그해 PNG 이미지로 변환 후 올려주세요.`);
    }
    if (slides.length === 0) {
      warnings.push('구형 .ppt 파일에서 글자나 일반 이미지를 찾지 못했습니다. 폴더의 [PPT_고화질_변환도우미.bat]에 이 파일을 끌어다 놓으면 100% 원본 그대로 변환할 수 있습니다.');
    } else if (matchedAnyImage) {
      warnings.push('구형 .ppt 파일의 슬라이드별 악보/이미지를 자동 매칭해 불러왔습니다. PowerPoint 원본 그대로 쓰시려면 로컬 브리지 실행(교회자막_실행.bat) 또는 [PPT_고화질_변환도우미.bat]을 이용해 주세요.');
    }

    return {
      title: titleLegacy,
      sourceType: 'ppt',
      sourceFile: file,
      hasStructuredSections: labelReportLegacy.hasStructuredSections,
      sectionSummary: labelReportLegacy.summary,
      slides,
      unsupportedVectorCount,
      infoNotes,
      warnings
    };
  }

  /* ========================================================================
     4. 텍스트 파일 (.txt) 및 이미지 파일 묶음 파서
     ======================================================================== */
  async function parseTextFile(file) {
    const buffer = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buffer);
    // 한글 깨짐(\uFFFD) 감지 시 EUC-KR 재시도
    if (text.includes('\uFFFD')) {
      try {
        text = new TextDecoder('euc-kr').decode(buffer);
      } catch (_) {}
    }
    const blocks = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split(/\n\s*\n+/)
      .map((b) => b.trim())
      .filter(Boolean);

    const title = stripExt(file.name);
    const slides = blocks.map((b, idx) => {
      const cleaned = extractVerseHeaderAndCleanBody(b);
      return {
        slideNum: idx + 1,
        origSlideNum: idx + 1,
        detectedName: cleaned.detectedName,
        name: guessSectionName(cleaned.lyrics || b, idx + 1, cleaned.detectedName),
        lyricsNew: cleaned.lyrics || b,
        slideImage: '',
        bgImage: '',
        displayType: 'text',
        useSlideBg: false
      };
    });

    const labelReport = assignSmartVerseLabels(slides, { title });

    return {
      title,
      sourceType: 'txt',
      hasStructuredSections: labelReport.hasStructuredSections,
      sectionSummary: labelReport.summary,
      slides,
      unsupportedVectorCount: 0,
      infoNotes: labelReport.notes || [],
      warnings: []
    };
  }

  function fastBytesFingerprint(bytes) {
    if (!bytes || bytes.length === 0) return '';
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    const step = Math.max(1, Math.floor(bytes.length / 2048));
    for (let i = 0; i < bytes.length; i += step) {
      h1 = Math.imul(h1 ^ bytes[i], 0x01000193);
      h2 = Math.imul(h2 ^ bytes[bytes.length - 1 - i], 0x85ebca6b);
    }
    return 'img_' + bytes.length + '_' + (h1 >>> 0).toString(16) + '_' + (h2 >>> 0).toString(16);
  }

  async function parseImageFiles(files) {
    const sorted = Array.from(files).sort((a, b) => naturalCollator.compare(a.name, b.name));
    const slides = [];
    for (let i = 0; i < sorted.length; i++) {
      const f = sorted[i];
      const mime = f.type || mimeFromExt(f.name) || 'image/png';
      const bytes = new Uint8Array(await f.arrayBuffer());
      const dataUrl = await bytesToOptimizedDataUrl(bytes, mime);
      slides.push({
        slideNum: i + 1,
        origSlideNum: i + 1,
        name: sorted.length === 1 ? stripExt(f.name) : '슬라이드 ' + (i + 1),
        lyricsNew: '',
        slideImage: dataUrl,
        imageKey: fastBytesFingerprint(bytes),
        bgImage: '',
        displayType: 'image',
        useSlideBg: false
      });
    }

    const baseTitle = sorted.length === 1
      ? stripExt(sorted[0].name)
      : stripExt(sorted[0].name).replace(/[\s_-]*\d+$/, '') || '이미지 슬라이드 묶음';

    let labelReport = { notes: [], summary: '', hasStructuredSections: false };
    if (sorted.length >= 3) {
      labelReport = assignSmartVerseLabels(slides, { title: baseTitle });
    }

    return {
      title: baseTitle,
      sourceType: 'images',
      hasStructuredSections: labelReport.hasStructuredSections,
      sectionSummary: labelReport.summary,
      slides,
      unsupportedVectorCount: 0,
      infoNotes: labelReport.notes || [],
      warnings: []
    };
  }

  /**
   * 통합 파일 임포트 진입점
   * - 로컬 브리지 + PowerPoint 설치 PC에서는 .ppt/.pptx/.pps/.ppsx/.pptm을 100% 원본 렌더링으로 자동 처리
   * - PowerPoint 미설치/오프라인 단독 실행 시 내장 ZIP/OLE2 파서로 안전 폴백
   */
  async function importFiles(fileList, options = {}) {
    const files = Array.from(fileList || []);
    const results = [];
    const imageBatch = [];
    const usePptBridge = Boolean(options.usePowerPointBridge);
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const lower = (file.name || '').toLowerCase();
      const isPptFamily = /\.(pptx|ppt|ppsx|pps|pptm)$/i.test(lower);
      if (isPptFamily) {
        if (onProgress) {
          onProgress({ fileName: file.name, current: i + 1, total: files.length, isBridge: usePptBridge });
        }
        let handledByBridge = false;
        let bridgeErrorMsg = '';
        if (usePptBridge) {
          try {
            results.push(await renderPptViaBridge(file, options));
            handledByBridge = true;
          } catch (bridgeErr) {
            bridgeErrorMsg = (bridgeErr && bridgeErr.message) ? bridgeErr.message : '';
            console.warn('PowerPoint 브리지 변환 폴백:', bridgeErr);
          }
        }
        if (!handledByBridge) {
          const parsedFallback = /\.(pptx|ppsx|pptm)$/i.test(lower)
            ? await parsePptxFile(file, options)
            : await parseLegacyPptFile(file, options);
          if (bridgeErrorMsg && parsedFallback) {
            parsedFallback.warnings = Array.isArray(parsedFallback.warnings) ? parsedFallback.warnings : [];
            parsedFallback.warnings.unshift(`PowerPoint 원본 엔진 변환 대신 내장 파서로 열었습니다 (${bridgeErrorMsg}).`);
          }
          results.push(parsedFallback);
        }
      } else if (lower.endsWith('.txt')) {
        if (onProgress) {
          onProgress({ fileName: file.name, current: i + 1, total: files.length, isBridge: false });
        }
        results.push(await parseTextFile(file));
      } else if (/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(lower)) {
        imageBatch.push(file);
      }
    }

    if (imageBatch.length > 0) {
      if (onProgress) {
        const label = imageBatch.length === 1 ? imageBatch[0].name : `${imageBatch[0].name} 외 ${imageBatch.length - 1}개 이미지`;
        onProgress({ fileName: label, current: files.length, total: files.length, isBridge: false });
      }
      results.push(await parseImageFiles(imageBatch));
    }

    return results;
  }

  global.ChurchImporter = {
    importFiles,
    renderPptViaBridge,
    optimizeImageDataUrl: optimizeImageToString,
    guessSectionName,
    extractFirstFourChars,
    assignSmartVerseLabels,
    propagateManualVerseLabels
  };
})(window);
