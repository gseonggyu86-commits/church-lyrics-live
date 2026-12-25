/**
 * 주찬양 자막 송출기 - 자막/예배순서 편집기 및 자동 절 분할 엔진
 */
(function (global) {
  'use strict';

  const dialog = document.getElementById('editorDialog');
  const titleEl = document.getElementById('editorDialogTitle');
  const inputTitle = document.getElementById('edItemTitle');
  const selectCategory = document.getElementById('edItemCategory');
  const selectLayout = document.getElementById('edItemLayout');
  const bulkDetails = document.getElementById('bulkPasteDetails');
  const bulkTextarea = document.getElementById('edBulkTextarea');
  const slidesContainer = document.getElementById('edSlidesContainer');
  const chkSaveToCustomLib = document.getElementById('chkSaveToCustomLib');
  const slideImageInput = document.getElementById('edSlideImageInput');

  let workingSlides = [];
  let editingItemId = null;
  let editingHymnVersion = null;
  let editingSourceTitle = '';
  let onSaveCallback = null;

  function showEditorNotice(msg) {
    const el = document.getElementById('editorStatusMsg');
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.hidden = true;
      return;
    }
    el.textContent = msg;
    el.hidden = false;
  }

  function uid(prefix) {
    return (prefix || 'item') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  }

  function makeEmptySlide(layout, index) {
    const type = layout || 'text';
    if (type === 'title') {
      return { name: '제목 카드', displayType: 'title', subtitle: '주일 예배', lyricsNew: '', footnote: '' };
    }
    if (type === 'scripture') {
      return { name: index + '절', displayType: 'scripture', reference: inputTitle.value.trim(), lyricsNew: '' };
    }
    if (type === 'responsive') {
      return { name: index + '단락', displayType: 'responsive', lyricsNew: '인도자: \n회중: ' };
    }
    return { name: index + '절', displayType: 'text', lyricsNew: '' };
  }

  function renderSlidesEditor(focusIndex = -1) {
    slidesContainer.innerHTML = '';

    if (workingSlides.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding: 18px; text-align: center; color: #94a3b8; border: 1px dashed #3e5273; border-radius: 10px; font-size: 12.5px;';
      empty.textContent = '아직 절(슬라이드)이 없습니다. 위 버튼으로 절을 추가하거나 가사를 붙여넣어 자동 분할하세요.';
      slidesContainer.appendChild(empty);
      return;
    }

    workingSlides.forEach((sec, idx) => {
      const box = document.createElement('div');
      box.className = 'editor-slide-box';
      box.dataset.slideIndex = String(idx);

      // 상단 바: 번호, 절 이름, 표시형식, 이동/삭제
      const head = document.createElement('div');
      head.className = 'editor-slide-head';

      const numBadge = document.createElement('span');
      numBadge.className = 'shortcut-key';
      numBadge.textContent = String(idx + 1);
      head.appendChild(numBadge);

      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'input-field';
      nameInput.style.flex = '1';
      nameInput.value = sec.name || (idx + 1) + '절';
      nameInput.placeholder = '절 이름 (예: 1절, 후렴, 요 3:16)';
      nameInput.addEventListener('input', () => {
        sec.name = nameInput.value;
      });
      head.appendChild(nameInput);

      const typeSel = document.createElement('select');
      typeSel.className = 'select-field';
      typeSel.style.width = '145px';
      [
        ['text', '📝 기본 자막'],
        ['scripture', '📖 성경봉독'],
        ['responsive', '📜 교독문'],
        ['title', '🎤 제목 카드'],
        ['image', '🖼️ 이미지/악보']
      ].forEach(([val, lbl]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = lbl;
        if ((sec.displayType || 'text') === val) opt.selected = true;
        typeSel.appendChild(opt);
      });
      typeSel.addEventListener('change', () => {
        sec.displayType = typeSel.value;
        renderSlidesEditor(idx);
      });
      head.appendChild(typeSel);

      const btnUp = document.createElement('button');
      btnUp.type = 'button';
      btnUp.className = 'icon-mini-btn';
      btnUp.title = '위로 이동';
      btnUp.textContent = '↑';
      btnUp.disabled = idx === 0;
      btnUp.addEventListener('click', () => {
        if (idx > 0) {
          const tmp = workingSlides[idx - 1];
          workingSlides[idx - 1] = workingSlides[idx];
          workingSlides[idx] = tmp;
          renderSlidesEditor(idx - 1);
        }
      });
      head.appendChild(btnUp);

      const btnDown = document.createElement('button');
      btnDown.type = 'button';
      btnDown.className = 'icon-mini-btn';
      btnDown.title = '아래로 이동';
      btnDown.textContent = '↓';
      btnDown.disabled = idx === workingSlides.length - 1;
      btnDown.addEventListener('click', () => {
        if (idx < workingSlides.length - 1) {
          const tmp = workingSlides[idx + 1];
          workingSlides[idx + 1] = workingSlides[idx];
          workingSlides[idx] = tmp;
          renderSlidesEditor(idx + 1);
        }
      });
      head.appendChild(btnDown);

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'icon-mini-btn del';
      btnDel.title = '이 절 삭제';
      btnDel.textContent = '✕';
      btnDel.addEventListener('click', () => {
        workingSlides.splice(idx, 1);
        renderSlidesEditor();
      });
      head.appendChild(btnDel);

      box.appendChild(head);

      // 형식별 본문 입력 필드
      const dtype = sec.displayType || 'text';
      if (dtype === 'image') {
        const imgWrap = document.createElement('div');
        imgWrap.style.cssText = 'display: flex; align-items: center; gap: 12px; flex-wrap: wrap;';
        if (sec.slideImage) {
          const thumb = document.createElement('img');
          thumb.src = sec.slideImage;
          thumb.alt = sec.name || '이미지 미리보기';
          thumb.style.cssText = 'width: 180px; aspect-ratio: 16/9; object-fit: contain; background: #000; border-radius: 6px; border: 1px solid #334155;';
          imgWrap.appendChild(thumb);
        }
        const pickBtn = document.createElement('button');
        pickBtn.type = 'button';
        pickBtn.className = 'btn btn-xs';
        pickBtn.textContent = sec.slideImage ? '🖼️ 이미지 교체' : '🖼️ 이미지(악보) 파일 선택';
        pickBtn.addEventListener('click', () => {
          slideImageInput.dataset.targetSlideIdx = String(idx);
          slideImageInput.value = '';
          slideImageInput.click();
        });
        imgWrap.appendChild(pickBtn);
        box.appendChild(imgWrap);

        const isBuiltInSheet = Boolean(sec.slideImage && /(^|\/)sheets\/\d{3}\/\d+\.webp(\?|$)/i.test(sec.slideImage));
        const hasSheetLyrics = Boolean(sec.lyricsNew || sec.lyricsOld || isBuiltInSheet);
        if (hasSheetLyrics) {
          const taImg = document.createElement('textarea');
          taImg.className = 'textarea-field';
          taImg.rows = 2;
          taImg.placeholder = '악보/자막 가사 (4K 예배 화보 악보와 [M] 큰 글자 자막에 함께 반영됩니다)';
          taImg.value = sec.lyricsNew || '';
          taImg.addEventListener('input', () => { sec.lyricsNew = taImg.value; });
          box.appendChild(taImg);

          if (sec.lyricsOld || ['찬송가', '새찬송가', '구찬송가'].includes(selectCategory.value)) {
            const detOld = document.createElement('details');
            detOld.style.cssText = 'font-size: 11.5px; color: #94a3b8;';
            if (editingHymnVersion === 'old' || selectCategory.value === '구찬송가') {
              detOld.open = Boolean(sec.lyricsOld);
            }
            const sumOld = document.createElement('summary');
            sumOld.style.cursor = 'pointer';
            sumOld.textContent = sec.lyricsOld ? '통일찬송가(구가사) 편집' : '+ 통일찬송가(구가사) 별도 입력';
            detOld.appendChild(sumOld);
            const taOldImg = document.createElement('textarea');
            taOldImg.className = 'textarea-field';
            taOldImg.rows = 2;
            taOldImg.style.marginTop = '6px';
            taOldImg.placeholder = '비워두면 새가사가 그대로 송출됩니다.';
            taOldImg.value = sec.lyricsOld || '';
            taOldImg.addEventListener('input', () => { sec.lyricsOld = taOldImg.value; });
            detOld.appendChild(taOldImg);
            box.appendChild(detOld);
          }
        }
      } else {
        if (dtype === 'scripture') {
          const refInput = document.createElement('input');
          refInput.type = 'text';
          refInput.className = 'input-field';
          refInput.placeholder = '말씀 장·절 표시 (예: 요한복음 3장 16절)';
          refInput.value = sec.reference || '';
          refInput.addEventListener('input', () => { sec.reference = refInput.value; });
          box.appendChild(refInput);
        } else if (dtype === 'title') {
          const subInput = document.createElement('input');
          subInput.type = 'text';
          subInput.className = 'input-field';
          subInput.placeholder = '상단 소제목 (예: 주일 말씀 선포)';
          subInput.value = sec.subtitle || '';
          subInput.addEventListener('input', () => { sec.subtitle = subInput.value; });
          box.appendChild(subInput);
        }

        const ta = document.createElement('textarea');
        ta.className = 'textarea-field';
        ta.rows = dtype === 'title' ? 2 : 3;
        ta.placeholder = dtype === 'title'
          ? '큰 제목 입력 (예: 은혜로 살아가는 삶)'
          : dtype === 'responsive'
            ? '인도자: ...\n회중: ...\n다같이: ...'
            : '이 절에 표시할 자막 가사를 입력하세요 (줄바꿈으로 행 구분)';
        ta.value = sec.lyricsNew || '';
        ta.addEventListener('input', () => { sec.lyricsNew = ta.value; });
        box.appendChild(ta);

        if (dtype === 'title') {
          const footInput = document.createElement('input');
          footInput.type = 'text';
          footInput.className = 'input-field';
          footInput.placeholder = '하단 부가 정보 (예: 본문: 고린도전서 15:10 | 설교: 담임목사)';
          footInput.value = sec.footnote || '';
          footInput.addEventListener('input', () => { sec.footnote = footInput.value; });
          box.appendChild(footInput);
        }

        // 찬송가 구가사가 이미 있거나 찬송가 분류인 경우 편집 제공
        if (dtype === 'text' && (sec.lyricsOld || ['찬송가', '새찬송가', '구찬송가'].includes(selectCategory.value))) {
          const det = document.createElement('details');
          det.style.cssText = 'font-size: 11.5px; color: #94a3b8;';
          if (editingHymnVersion === 'old' || selectCategory.value === '구찬송가') {
            det.open = Boolean(sec.lyricsOld);
          }
          const sum = document.createElement('summary');
          sum.style.cursor = 'pointer';
          sum.textContent = sec.lyricsOld ? '통일찬송가(구가사) 편집' : '+ 통일찬송가(구가사) 별도 입력';
          det.appendChild(sum);
          const taOld = document.createElement('textarea');
          taOld.className = 'textarea-field';
          taOld.rows = 2;
          taOld.style.marginTop = '6px';
          taOld.placeholder = '비워두면 새가사가 그대로 송출됩니다.';
          taOld.value = sec.lyricsOld || '';
          taOld.addEventListener('input', () => { sec.lyricsOld = taOld.value; });
          det.appendChild(taOld);
          box.appendChild(det);
        }
      }

      slidesContainer.appendChild(box);
    });

    if (focusIndex >= 0) {
      const target = slidesContainer.querySelector(`[data-slide-index="${focusIndex}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const ta = target.querySelector('textarea');
        if (ta) setTimeout(() => ta.focus(), 60);
      }
    }
  }

  // 자동 분할 유틸리티
  function applyBulkSplit(mode) {
    const raw = (bulkTextarea.value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
    if (!raw) return;

    const layout = selectLayout.value || 'text';
    const refTitle = inputTitle.value.trim();
    const generated = [];

    if (mode === 'blank') {
      const blocks = raw.split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
      blocks.forEach((b, i) => {
        generated.push({
          name: global.ChurchImporter ? global.ChurchImporter.guessSectionName(b, i + 1) : (i + 1) + '절',
          displayType: layout,
          reference: layout === 'scripture' ? refTitle : undefined,
          lyricsNew: b
        });
      });
    } else if (mode === 'lines2' || mode === 'lines4') {
      const perSlide = mode === 'lines2' ? 2 : 4;
      const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
      for (let i = 0; i < lines.length; i += perSlide) {
        const chunk = lines.slice(i, i + perSlide).join('\n');
        const idx = generated.length + 1;
        generated.push({
          name: global.ChurchImporter ? global.ChurchImporter.guessSectionName(chunk, idx) : idx + '절',
          displayType: layout,
          reference: layout === 'scripture' ? refTitle : undefined,
          lyricsNew: chunk
        });
      }
    } else if (mode === 'scripture') {
      // "16 하나님이..." 또는 "3:16 하나님이..." 패턴으로 절 자동 분할
      selectCategory.value = '말씀/성경';
      selectLayout.value = 'scripture';
      const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
      let currentChunk = [];
      let currentVerseLabel = '';

      const flush = () => {
        if (currentChunk.length === 0) return;
        const text = currentChunk.join('\n');
        const idx = generated.length + 1;
        const label = currentVerseLabel || idx + '절';
        generated.push({
          name: label,
          displayType: 'scripture',
          reference: refTitle ? (refTitle + ' ' + label).trim() : label,
          lyricsNew: text
        });
        currentChunk = [];
        currentVerseLabel = '';
      };

      for (const line of lines) {
        const m = line.match(/^(?:(\d+:\d+)|(\d+)\s*[절.]?)\s+(.+)$/);
        if (m) {
          flush();
          currentVerseLabel = m[1] ? m[1] : m[2] + '절';
          currentChunk.push(line);
        } else {
          currentChunk.push(line);
        }
      }
      flush();
    }

    if (generated.length > 0) {
      workingSlides = generated;
      renderSlidesEditor(0);
      bulkDetails.open = false;
    }
  }

  // 이벤트 바인딩
  document.getElementById('btnBulkSplitBlank').addEventListener('click', () => applyBulkSplit('blank'));
  document.getElementById('btnBulkSplit2Lines').addEventListener('click', () => applyBulkSplit('lines2'));
  document.getElementById('btnBulkSplit4Lines').addEventListener('click', () => applyBulkSplit('lines4'));
  document.getElementById('btnBulkSplitScripture').addEventListener('click', () => applyBulkSplit('scripture'));

  document.getElementById('btnEdAddTextSlide').addEventListener('click', () => {
    workingSlides.push(makeEmptySlide(selectLayout.value || 'text', workingSlides.length + 1));
    renderSlidesEditor(workingSlides.length - 1);
  });

  document.getElementById('btnEdAddImageSlide').addEventListener('click', () => {
    slideImageInput.dataset.targetSlideIdx = '__NEW__';
    slideImageInput.value = '';
    slideImageInput.click();
  });

  slideImageInput.addEventListener('change', async () => {
    const file = slideImageInput.files && slideImageInput.files[0];
    if (!file) return;
    showEditorNotice('');
    let dataUrl = '';
    try {
      dataUrl = await global.ChurchImporter.optimizeImageDataUrl(file);
    } catch (_) {
      dataUrl = '';
    }
    if (!dataUrl) {
      showEditorNotice('⚠️ 선택한 이미지 파일을 읽지 못했습니다. 손상되었거나 지원하지 않는 형식입니다.');
      return;
    }
    const target = slideImageInput.dataset.targetSlideIdx;
    if (target === '__NEW__') {
      workingSlides.push({
        name: file.name.replace(/\.[^.]+$/, '') || '이미지 ' + (workingSlides.length + 1),
        displayType: 'image',
        lyricsNew: '',
        slideImage: dataUrl
      });
      renderSlidesEditor(workingSlides.length - 1);
    } else {
      const idx = parseInt(target, 10);
      if (workingSlides[idx]) {
        workingSlides[idx].displayType = 'image';
        workingSlides[idx].slideImage = dataUrl;
        renderSlidesEditor(idx);
      }
    }
  });

  selectLayout.addEventListener('change', () => {
    const newLayout = selectLayout.value;
    // 비어있지 않은 슬라이드가 모두 동일한 기본 형식이면 일괄 변경 편의 제공
    workingSlides.forEach((s) => {
      if (s.displayType !== 'image') s.displayType = newLayout;
    });
    renderSlidesEditor();
  });

  document.getElementById('btnSaveEditor').addEventListener('click', () => {
    showEditorNotice('');
    const title = inputTitle.value.trim();
    if (!title) {
      showEditorNotice('⚠️ 제목을 먼저 입력해 주세요.');
      inputTitle.focus();
      return;
    }
    const cleanedSlides = workingSlides
      .map((s, i) => {
        const out = {
          name: (s.name || (i + 1) + '절').trim(),
          displayType: s.displayType || 'text',
          lyricsNew: (s.lyricsNew || '').trim()
        };
        if (s.lyricsOld && s.lyricsOld.trim()) out.lyricsOld = s.lyricsOld.trim();
        if (s.reference && s.reference.trim()) out.reference = s.reference.trim();
        if (s.subtitle && s.subtitle.trim()) out.subtitle = s.subtitle.trim();
        if (s.footnote && s.footnote.trim()) out.footnote = s.footnote.trim();
        if (s.slideImage) out.slideImage = s.slideImage;
        if (s.imageKey) out.imageKey = s.imageKey;
        if (s.imageTheme) out.imageTheme = s.imageTheme;
        if (s.bgImage) out.bgImage = s.bgImage;
        if (s.useSlideBg) out.useSlideBg = true;
        return out;
      })
      .filter((s) => s.displayType === 'image' ? Boolean(s.slideImage) : Boolean(s.lyricsNew || s.subtitle));

    if (cleanedSlides.length === 0) {
      showEditorNotice('⚠️ 최소 1개 이상의 절에 자막 가사(또는 이미지)를 입력해 주세요.');
      const firstTa = slidesContainer.querySelector('textarea');
      if (firstTa) firstTa.focus();
      return;
    }

    const savedItem = {
      id: editingItemId || uid('custom'),
      title,
      category: selectCategory.value || '찬양',
      layoutType: selectLayout.value || 'text',
      sections: cleanedSlides
    };
    if (editingSourceTitle) {
      savedItem.sourceTitle = editingSourceTitle;
    }
    if (editingHymnVersion === 'old' || editingHymnVersion === 'new') {
      savedItem.hymnVersion = editingHymnVersion;
    }

    const saveToLib = chkSaveToCustomLib.checked;
    dialog.close();
    if (typeof onSaveCallback === 'function') {
      onSaveCallback(savedItem, saveToLib);
    }
  });

  function openForNew(presetType, onSave) {
    editingItemId = null;
    editingHymnVersion = null;
    editingSourceTitle = '';
    onSaveCallback = onSave;
    showEditorNotice('');
    titleEl.textContent = '✨ 새 자막 / 예배 순서 만들기';
    bulkTextarea.value = '';
    chkSaveToCustomLib.checked = true;

    if (presetType === 'scripture') {
      inputTitle.value = '';
      inputTitle.placeholder = '예: 요한복음 3장 16-18절';
      selectCategory.value = '말씀/성경';
      selectLayout.value = 'scripture';
      bulkDetails.open = true;
      workingSlides = [makeEmptySlide('scripture', 1)];
    } else if (presetType === 'responsive') {
      inputTitle.value = '교독문 ';
      selectCategory.value = '말씀/성경';
      selectLayout.value = 'responsive';
      bulkDetails.open = false;
      workingSlides = [makeEmptySlide('responsive', 1), makeEmptySlide('responsive', 2)];
    } else if (presetType === 'title') {
      inputTitle.value = '주일 설교 말씀';
      selectCategory.value = '말씀/성경';
      selectLayout.value = 'title';
      bulkDetails.open = false;
      workingSlides = [{ name: '설교 제목', displayType: 'title', subtitle: '주일 말씀 선포', lyricsNew: '', footnote: '본문:   |  설교: 담임목사' }];
    } else if (presetType === 'notice') {
      inputTitle.value = '교회 소식 및 광고';
      selectCategory.value = '안내/광고';
      selectLayout.value = 'text';
      bulkDetails.open = false;
      workingSlides = [{ name: '광고 1', displayType: 'text', lyricsNew: '' }];
    } else {
      inputTitle.value = '';
      inputTitle.placeholder = '찬양 제목을 입력하세요';
      selectCategory.value = '찬양';
      selectLayout.value = 'text';
      bulkDetails.open = true;
      workingSlides = [makeEmptySlide('text', 1)];
    }

    renderSlidesEditor();
    dialog.showModal();
  }

  function openForItem(item, onSave, focusSlideIndex = -1, customHeading = '') {
    editingItemId = item.id || null;
    editingHymnVersion = item.hymnVersion || null;
    editingSourceTitle = item.sourceTitle || '';
    onSaveCallback = onSave;
    showEditorNotice('');
    titleEl.textContent = customHeading || ('✎ 편집: ' + (item.title || '자막'));
    inputTitle.value = item.title || '';
    selectCategory.value = item.category || '찬양';
    selectLayout.value = item.layoutType && ['text', 'scripture', 'responsive', 'title'].includes(item.layoutType)
      ? item.layoutType
      : (item.sections && item.sections[0] && item.sections[0].displayType && item.sections[0].displayType !== 'image'
          ? item.sections[0].displayType
          : 'text');
    bulkTextarea.value = '';
    bulkDetails.open = false;
    chkSaveToCustomLib.checked = Boolean(item.isNewFromHymn);

    workingSlides = JSON.parse(JSON.stringify(item.sections || []));
    if (workingSlides.length === 0) {
      workingSlides.push(makeEmptySlide(selectLayout.value, 1));
    }
    renderSlidesEditor(focusSlideIndex);
    dialog.showModal();
  }

  global.ChurchEditor = {
    openForNew,
    openForItem
  };
})(window);
