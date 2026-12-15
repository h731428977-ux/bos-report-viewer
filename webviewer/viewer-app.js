(function () {
  'use strict';

  var Engine = window.BurgeonCusEngine;
  var isEmbedded = window.parent && window.parent !== window;

  var state = {
    report: null,
    mode: 'pivot', // 'pivot' | 'raw'
    rowCols: [],
    colCols: [],
    factKeys: [],
    filters: {},
    search: '',
    pivotSort: null,
    rawSort: { col: null, dir: 'asc' },
    page: 1,
    pageSize: 200,
    lastPivot: null,
    designerCollapsed: false,
    isFullscreen: false
  };

  // DOM refs
  var elTitle = document.getElementById('reportTitle');
  var elMetaRows = document.getElementById('metaRows');
  var elMetaTime = document.getElementById('metaTime');
  var elMetaPerf = document.getElementById('metaPerf');
  var elTabPivot = document.getElementById('tabPivot');
  var elTabRaw = document.getElementById('tabRaw');
  var elSearch = document.getElementById('searchInput');
  var elBtnToggleDesigner = document.getElementById('btnToggleDesigner');
  var elBtnResetLayout = document.getElementById('btnResetLayout');
  var elBtnExportPivot = document.getElementById('btnExportPivot');
  var elBtnExportRaw = document.getElementById('btnExportRaw');
  var elBtnOpenLocal = document.getElementById('btnOpenLocal');
  var elFileInput = document.getElementById('fileInput');
  var elBtnFullscreen = document.getElementById('btnFullscreen');
  var elBtnClose = document.getElementById('btnClose');
  var elDesignerPanel = document.getElementById('designerPanel');
  var elRowZone = document.getElementById('rowZone');
  var elColZone = document.getElementById('colZone');
  var elFactZone = document.getElementById('factZone');
  var elPoolZone = document.getElementById('poolZone');
  var elActiveFilters = document.getElementById('activeFiltersBar');
  var elWarnBanner = document.getElementById('warnBanner');
  var elHead = document.getElementById('tableHead');
  var elBody = document.getElementById('tableBody');
  var elFoot = document.getElementById('tableFoot');
  var elOverlay = document.getElementById('overlay');
  var elLoadingBox = document.getElementById('loadingBox');
  var elLoadingText = document.getElementById('loadingText');
  var elErrorBox = document.getElementById('errorBox');
  var elErrorText = document.getElementById('errorText');
  var elDropzone = document.getElementById('dropzone');
  var elStatusLeft = document.getElementById('statusLeft');
  var elPageInfo = document.getElementById('pageInfo');
  var elBtnPrev = document.getElementById('btnPrevPage');
  var elBtnNext = document.getElementById('btnNextPage');
  var elPageSize = document.getElementById('pageSizeSelect');

  // Filter Modal refs
  var elFilterBackdrop = document.getElementById('filterBackdrop');
  var elFilterTitle = document.getElementById('filterModalTitle');
  var elFilterSearch = document.getElementById('filterSearch');
  var elFilterList = document.getElementById('filterList');
  var filterModalState = { col: null, allItems: [], selectedSet: new Set() };

  if (isEmbedded) {
    elBtnFullscreen.style.display = 'inline-flex';
    elBtnClose.style.display = 'inline-flex';
  }

  function showLoading(msg) {
    elOverlay.classList.remove('hidden');
    elLoadingBox.style.display = 'block';
    elErrorBox.style.display = 'none';
    elDropzone.style.display = 'none';
    elLoadingText.textContent = msg || '正在处理...';
    elStatusLeft.textContent = msg || '正在处理...';
  }

  function showError(msg) {
    elOverlay.classList.remove('hidden');
    elLoadingBox.style.display = 'none';
    elErrorBox.style.display = 'block';
    elDropzone.style.display = 'none';
    elErrorText.textContent = msg || '未知错误';
    elStatusLeft.textContent = '加载失败';
  }

  function hideOverlay() {
    elOverlay.classList.add('hidden');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function loadCusBuffer(arrayBuffer, fileName, titleOverride) {
    cancelExport();
    showLoading('正在解压并解析 ' + (fileName || '报表文件') + ' ...');
    // Allow browser to paint spinner before synchronous WASM work
    await new Promise(function (r) { setTimeout(r, 30); });

    try {
      if (state.report) {
        state.report.close();
        state.report = null;
      }
      var report = await Engine.openCusBuffer(arrayBuffer, fileName, { baseUrl: './' });
      state.report = report;
      state.rowCols = report.defaultLayout.rowCols.slice();
      state.colCols = report.defaultLayout.colCols.slice();
      state.factKeys = report.defaultLayout.factKeys.slice();
      state.filters = {};
      state.search = '';
      elSearch.value = '';
      state.pivotSort = null;
      state.rawSort = { col: null, dir: 'asc' };
      state.page = 1;
      state.mode = 'pivot';
      updateModeTabs();

      elTitle.textContent = titleOverride || report.meta.name || fileName || '伯俊报表';
      elTitle.title = (report.meta.name || '') + (fileName ? ' (' + fileName + ')' : '');
      elMetaRows.textContent = report.actualRowCount.toLocaleString('zh-CN') + ' 条原始记录';
      elMetaRows.style.display = 'inline-flex';

      if (report.meta.creationdate) {
        elMetaTime.textContent = report.meta.creationdate;
        elMetaTime.style.display = 'inline-flex';
      } else {
        elMetaTime.style.display = 'none';
      }

      elMetaPerf.textContent = '解析 ' + report.timings.totalMs + 'ms (' +
        (report.compressedBytes / 1024).toFixed(1) + 'KB → ' +
        (report.uncompressedBytes / 1024 / 1024).toFixed(2) + 'MB)';
      elMetaPerf.style.display = 'inline-flex';

      hideOverlay();
      renderDesigner();
      renderActiveFilters();
      renderTable();
    } catch (err) {
      console.error('[BurgeonWebViewer]', err);
      showError(err && err.message ? err.message : String(err));
    }
  }

  function updateModeTabs() {
    elTabPivot.classList.toggle('active', state.mode === 'pivot');
    elTabRaw.classList.toggle('active', state.mode === 'raw');
    elBtnExportPivot.style.display = state.mode === 'pivot' ? 'inline-flex' : 'none';
  }

  // ---- Designer Rendering & Drag-and-Drop ----
  var dragPayload = null;

  function makeChip(dim, zoneType, idx) {
    var span = document.createElement('span');
    span.className = 'chip ' + (zoneType === 'row' ? 'chip-row' : zoneType === 'col' ? 'chip-col' : 'chip-pool');
    if (state.filters[dim.col] && state.filters[dim.col].length) {
      span.classList.add('filtered');
    }
    span.draggable = true;
    span.dataset.col = dim.col;
    span.dataset.zone = zoneType;
    span.dataset.idx = String(idx);

    var txt = document.createElement('span');
    txt.textContent = dim.label;
    span.appendChild(txt);

    // Filter icon button
    var btnF = document.createElement('button');
    btnF.type = 'button';
    btnF.className = 'chip-act';
    btnF.title = '筛选 ' + dim.label;
    btnF.textContent = (state.filters[dim.col] && state.filters[dim.col].length) ? '⧩*' : '⧩';
    btnF.addEventListener('click', function (ev) {
      ev.stopPropagation();
      openFilterModal(dim.col);
    });
    span.appendChild(btnF);

    if (zoneType === 'row' || zoneType === 'col') {
      var btnSwap = document.createElement('button');
      btnSwap.type = 'button';
      btnSwap.className = 'chip-act';
      btnSwap.title = zoneType === 'row' ? '移到列维度 (横向)' : '移到行维度 (纵向)';
      btnSwap.textContent = '⇄';
      btnSwap.addEventListener('click', function (ev) {
        ev.stopPropagation();
        moveDim(dim.col, zoneType === 'row' ? 'col' : 'row');
      });
      span.appendChild(btnSwap);

      var btnRm = document.createElement('button');
      btnRm.type = 'button';
      btnRm.className = 'chip-act';
      btnRm.title = '移出透视区';
      btnRm.textContent = '×';
      btnRm.addEventListener('click', function (ev) {
        ev.stopPropagation();
        moveDim(dim.col, 'pool');
      });
      span.appendChild(btnRm);
    } else {
      var btnAddR = document.createElement('button');
      btnAddR.type = 'button';
      btnAddR.className = 'chip-act';
      btnAddR.title = '加入行维度';
      btnAddR.textContent = '+行';
      btnAddR.addEventListener('click', function (ev) {
        ev.stopPropagation();
        moveDim(dim.col, 'row');
      });
      span.appendChild(btnAddR);

      var btnAddC = document.createElement('button');
      btnAddC.type = 'button';
      btnAddC.className = 'chip-act';
      btnAddC.title = '加入列维度';
      btnAddC.textContent = '+列';
      btnAddC.addEventListener('click', function (ev) {
        ev.stopPropagation();
        moveDim(dim.col, 'col');
      });
      span.appendChild(btnAddC);
    }

    span.addEventListener('dragstart', function (ev) {
      dragPayload = { col: dim.col, fromZone: zoneType };
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', dim.col);
    });

    span.addEventListener('dragover', function (ev) {
      if (zoneType === 'row' || zoneType === 'col') {
        ev.preventDefault();
      }
    });

    span.addEventListener('drop', function (ev) {
      if (!dragPayload || (zoneType !== 'row' && zoneType !== 'col')) return;
      ev.preventDefault();
      ev.stopPropagation();
      moveDim(dragPayload.col, zoneType, idx);
      dragPayload = null;
    });

    return span;
  }

  function setupDropZone(zoneEl, targetZone) {
    zoneEl.addEventListener('dragover', function (ev) {
      ev.preventDefault();
      zoneEl.classList.add('drag-over');
    });
    zoneEl.addEventListener('dragleave', function () {
      zoneEl.classList.remove('drag-over');
    });
    zoneEl.addEventListener('drop', function (ev) {
      ev.preventDefault();
      zoneEl.classList.remove('drag-over');
      if (!dragPayload) return;
      moveDim(dragPayload.col, targetZone);
      dragPayload = null;
    });
  }
  setupDropZone(elRowZone, 'row');
  setupDropZone(elColZone, 'col');
  setupDropZone(elPoolZone, 'pool');

  function moveDim(col, targetZone, insertIndex) {
    state.rowCols = state.rowCols.filter(function (c) { return c !== col; });
    state.colCols = state.colCols.filter(function (c) { return c !== col; });
    if (targetZone === 'row') {
      if (typeof insertIndex === 'number') state.rowCols.splice(insertIndex, 0, col);
      else state.rowCols.push(col);
    } else if (targetZone === 'col') {
      if (typeof insertIndex === 'number') state.colCols.splice(insertIndex, 0, col);
      else state.colCols.push(col);
    }
    state.page = 1;
    state.pivotSort = null;
    renderDesigner();
    renderTable();
  }

  function renderDesigner() {
    if (!state.report) return;
    elRowZone.innerHTML = '';
    elColZone.innerHTML = '';
    elFactZone.innerHTML = '';
    elPoolZone.innerHTML = '';

    var used = {};
    state.rowCols.forEach(function (c, i) {
      used[c] = true;
      var d = state.report.dimMap[c];
      if (d) elRowZone.appendChild(makeChip(d, 'row', i));
    });
    if (state.rowCols.length === 0) {
      elRowZone.innerHTML = '<span style="color:#94a3b8;font-size:11px;">拖拽或点击下方「+行」添加行维度</span>';
    }

    state.colCols.forEach(function (c, i) {
      used[c] = true;
      var d = state.report.dimMap[c];
      if (d) elColZone.appendChild(makeChip(d, 'col', i));
    });
    if (state.colCols.length === 0) {
      elColZone.innerHTML = '<span style="color:#94a3b8;font-size:11px;">拖拽或点击「+列」添加横向维度（如条码.尺寸）</span>';
    }

    state.report.facts.forEach(function (f) {
      var checked = state.factKeys.indexOf(f.key) !== -1;
      var lbl = document.createElement('label');
      lbl.className = 'fact-check' + (checked ? ' checked' : '');
      lbl.title = f.isFormula ? ('公式: ' + f.userfact) : (f.fn + '(' + f.col + ')');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = checked;
      cb.addEventListener('change', function () {
        if (cb.checked) {
          if (state.factKeys.indexOf(f.key) === -1) state.factKeys.push(f.key);
        } else {
          if (state.factKeys.length <= 1) {
            cb.checked = true;
            return;
          }
          state.factKeys = state.factKeys.filter(function (k) { return k !== f.key; });
        }
        state.page = 1;
        renderDesigner();
        renderTable();
      });
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(f.label));
      elFactZone.appendChild(lbl);
    });

    var poolCount = 0;
    state.report.dims.forEach(function (d, i) {
      if (!used[d.col]) {
        poolCount++;
        elPoolZone.appendChild(makeChip(d, 'pool', i));
      }
    });
    if (poolCount === 0) {
      elPoolZone.innerHTML = '<span style="color:#94a3b8;font-size:11px;">所有维度均已放入透视表</span>';
    }
  }

  function renderActiveFilters() {
    if (!state.report) {
      elActiveFilters.classList.add('hidden');
      return;
    }
    var keys = Object.keys(state.filters).filter(function (k) {
      return state.filters[k] && state.filters[k].length > 0;
    });
    if (keys.length === 0) {
      elActiveFilters.classList.add('hidden');
      return;
    }
    elActiveFilters.classList.remove('hidden');
    elActiveFilters.innerHTML = '<strong>已生效筛选：</strong>';
    keys.forEach(function (col) {
      var dim = state.report.dimMap[col];
      var vals = state.filters[col];
      var tag = document.createElement('span');
      tag.className = 'chip chip-pool filtered';
      var preview = vals.slice(0, 3).map(function (v) { return v === '' ? '(空)' : v; }).join('、');
      if (vals.length > 3) preview += ' 等' + vals.length + '项';
      tag.textContent = (dim ? dim.label : col) + ': ' + preview + ' ';
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'chip-act';
      rm.textContent = '×';
      rm.addEventListener('click', function () {
        delete state.filters[col];
        state.page = 1;
        renderDesigner();
        renderActiveFilters();
        renderTable();
      });
      tag.appendChild(rm);
      elActiveFilters.appendChild(tag);
    });
    var clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn';
    clearBtn.style.height = '20px';
    clearBtn.textContent = '清除全部筛选';
    clearBtn.addEventListener('click', function () {
      state.filters = {};
      state.page = 1;
      renderDesigner();
      renderActiveFilters();
      renderTable();
    });
    elActiveFilters.appendChild(clearBtn);
  }

  // ---- Filter Modal ----
  function openFilterModal(col) {
    if (!state.report) return;
    var dim = state.report.dimMap[col];
    var otherFilters = {};
    Object.keys(state.filters).forEach(function (k) {
      if (k !== col) otherFilters[k] = state.filters[k];
    });
    var items = Engine.getDistinctValues(state.report, col, { otherFilters: otherFilters, limit: 500 });
    filterModalState.col = col;
    filterModalState.allItems = items;
    filterModalState.selectedSet = new Set(state.filters[col] || []);
    elFilterTitle.textContent = '筛选：' + (dim ? dim.label : col) + ' (' + items.length + '项)';
    elFilterSearch.value = '';
    renderFilterList();
    elFilterBackdrop.classList.remove('hidden');
    elFilterSearch.focus();
  }

  function renderFilterList() {
    var kw = elFilterSearch.value.trim().toLowerCase();
    elFilterList.innerHTML = '';
    var frag = document.createDocumentFragment();
    var shown = 0;
    filterModalState.allItems.forEach(function (item) {
      var display = item.value === '' ? '(空)' : item.value;
      if (kw && display.toLowerCase().indexOf(kw) === -1) return;
      shown++;
      var row = document.createElement('div');
      row.className = 'filter-item';
      var lbl = document.createElement('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = filterModalState.selectedSet.has(item.value);
      cb.addEventListener('change', function () {
        if (cb.checked) filterModalState.selectedSet.add(item.value);
        else filterModalState.selectedSet.delete(item.value);
      });
      var spVal = document.createElement('span');
      spVal.className = 'val';
      spVal.textContent = display;
      spVal.title = display;
      lbl.appendChild(cb);
      lbl.appendChild(spVal);
      var spCnt = document.createElement('span');
      spCnt.className = 'cnt';
      spCnt.textContent = item.count;
      row.appendChild(lbl);
      row.appendChild(spCnt);
      frag.appendChild(row);
    });
    if (shown === 0) {
      elFilterList.innerHTML = '<div style="padding:12px;color:#94a3b8;text-align:center;">无匹配项</div>';
    } else {
      elFilterList.appendChild(frag);
    }
  }

  document.getElementById('btnFilterClose').onclick =
  document.getElementById('btnFilterCancel').onclick = function () {
    elFilterBackdrop.classList.add('hidden');
  };
  elFilterSearch.addEventListener('input', renderFilterList);
  document.getElementById('btnFilterSelectAll').onclick = function () {
    var kw = elFilterSearch.value.trim().toLowerCase();
    filterModalState.allItems.forEach(function (item) {
      var display = item.value === '' ? '(空)' : item.value;
      if (!kw || display.toLowerCase().indexOf(kw) !== -1) {
        filterModalState.selectedSet.add(item.value);
      }
    });
    renderFilterList();
  };
  document.getElementById('btnFilterClearAll').onclick = function () {
    filterModalState.selectedSet.clear();
    renderFilterList();
  };
  document.getElementById('btnFilterApply').onclick = function () {
    var arr = Array.from(filterModalState.selectedSet);
    if (arr.length > 0 && arr.length < filterModalState.allItems.length) {
      state.filters[filterModalState.col] = arr;
    } else {
      delete state.filters[filterModalState.col];
    }
    elFilterBackdrop.classList.add('hidden');
    state.page = 1;
    renderDesigner();
    renderActiveFilters();
    renderTable();
  };

  // ---- Main Table Rendering ----
  function renderTable() {
    if (!state.report) return;
    if (state.mode === 'pivot') {
      renderPivotTable();
    } else {
      renderRawTable();
    }
  }

  function applyStickyLeftOffsets(stickyCount) {
    if (!stickyCount) return;
    var headerRow = elHead.querySelector('tr');
    if (!headerRow) return;
    var ths = headerRow.querySelectorAll('th.sticky-col');
    var left = 0;
    var offsets = [];
    for (var i = 0; i < ths.length; i++) {
      offsets.push(left);
      ths[i].style.left = left + 'px';
      left += ths[i].offsetWidth;
    }
    var allRows = document.querySelectorAll('#tableBody tr, #tableFoot tr');
    for (var r = 0; r < allRows.length; r++) {
      var tds = allRows[r].querySelectorAll('td.sticky-col');
      for (var c = 0; c < tds.length && c < offsets.length; c++) {
        tds[c].style.left = offsets[c] + 'px';
      }
    }
  }

  function renderPivotTable() {
    var report = state.report;
    var pivot = Engine.runPivot(report, {
      rowCols: state.rowCols,
      colCols: state.colCols,
      factKeys: state.factKeys,
      filters: state.filters,
      search: state.search,
      sortBy: state.pivotSort,
      maxColBuckets: 80
    });
    state.lastPivot = pivot;

    if (pivot.colBucketsTruncated) {
      elWarnBanner.textContent = '提示：当前列维度共有 ' + pivot.totalColBucketCount + ' 个取值，页面仅展示前 ' +
        pivot.colBuckets.length + ' 列（可添加筛选或调整列维度缩小列数）。';
      elWarnBanner.classList.remove('hidden');
    } else {
      elWarnBanner.classList.add('hidden');
    }

    var totalRows = pivot.rows.length;
    var totalPages = Math.max(1, Math.ceil(totalRows / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    var startIdx = (state.page - 1) * state.pageSize;
    var pageRows = pivot.rows.slice(startIdx, startIdx + state.pageSize);

    var hasColDims = pivot.colCols.length > 0;
    var multiFact = pivot.facts.length > 1;
    var stickyCount = Math.min(3, pivot.rowCols.length);

    function sortArrow(type, keyOrIdx, factKey) {
      var sb = state.pivotSort;
      if (!sb || sb.type !== type) return '';
      if (type === 'row' && sb.index === keyOrIdx) return sb.dir === 'asc' ? ' ▲' : ' ▼';
      if (type === 'total' && sb.factKey === factKey) return sb.dir === 'asc' ? ' ▲' : ' ▼';
      if (type === 'cell' && sb.colKey === keyOrIdx && sb.factKey === factKey) return sb.dir === 'asc' ? ' ▲' : ' ▼';
      return '';
    }

    // Build THEAD
    var headHtml = '';
    if (hasColDims && multiFact) {
      headHtml += '<tr>';
      pivot.rowCols.forEach(function (c, idx) {
        var cls = idx < stickyCount ? 'sticky-col' : '';
        headHtml += '<th rowspan="2" class="' + cls + '" data-sort-type="row" data-sort-idx="' + idx + '">' +
          escapeHtml(report.dimMap[c].label) + sortArrow('row', idx) + '</th>';
      });
      pivot.colBuckets.forEach(function (b) {
        var lbl = b.labels.map(function (x) { return x === '' ? '(空)' : x; }).join(' / ');
        headHtml += '<th colspan="' + pivot.facts.length + '">' + escapeHtml(lbl) + '</th>';
      });
      headHtml += '<th colspan="' + pivot.facts.length + '" class="col-total">合计</th>';
      headHtml += '</tr><tr class="sub-header">';
      pivot.colBuckets.forEach(function (b) {
        pivot.facts.forEach(function (f) {
          headHtml += '<th data-sort-type="cell" data-col-key="' + escapeHtml(b.key) + '" data-fact-key="' + f.key + '">' +
            escapeHtml(f.label) + sortArrow('cell', b.key, f.key) + '</th>';
        });
      });
      pivot.facts.forEach(function (f) {
        headHtml += '<th class="col-total" data-sort-type="total" data-fact-key="' + f.key + '">' +
          escapeHtml(f.label) + sortArrow('total', null, f.key) + '</th>';
      });
      headHtml += '</tr>';
    } else if (hasColDims && !multiFact) {
      var singleFact = pivot.facts[0];
      headHtml += '<tr>';
      pivot.rowCols.forEach(function (c, idx) {
        var cls = idx < stickyCount ? 'sticky-col' : '';
        headHtml += '<th class="' + cls + '" data-sort-type="row" data-sort-idx="' + idx + '">' +
          escapeHtml(report.dimMap[c].label) + sortArrow('row', idx) + '</th>';
      });
      pivot.colBuckets.forEach(function (b) {
        var lbl = b.labels.map(function (x) { return x === '' ? '(空)' : x; }).join(' / ');
        headHtml += '<th data-sort-type="cell" data-col-key="' + escapeHtml(b.key) + '" data-fact-key="' + singleFact.key + '">' +
          escapeHtml(lbl) + sortArrow('cell', b.key, singleFact.key) + '</th>';
      });
      headHtml += '<th class="col-total" data-sort-type="total" data-fact-key="' + singleFact.key + '">合计 (' +
        escapeHtml(singleFact.label) + ')' + sortArrow('total', null, singleFact.key) + '</th>';
      headHtml += '</tr>';
    } else {
      headHtml += '<tr>';
      pivot.rowCols.forEach(function (c, idx) {
        var cls = idx < stickyCount ? 'sticky-col' : '';
        headHtml += '<th class="' + cls + '" data-sort-type="row" data-sort-idx="' + idx + '">' +
          escapeHtml(report.dimMap[c].label) + sortArrow('row', idx) + '</th>';
      });
      pivot.facts.forEach(function (f) {
        headHtml += '<th data-sort-type="total" data-fact-key="' + f.key + '">' +
          escapeHtml(f.label) + sortArrow('total', null, f.key) + '</th>';
      });
      headHtml += '</tr>';
    }
    elHead.innerHTML = headHtml;

    // Build TBODY
    if (pageRows.length === 0) {
      var totalCols = Math.max(1, pivot.rowCols.length + (hasColDims ? (pivot.colBuckets.length + 1) * pivot.facts.length : pivot.facts.length));
      elBody.innerHTML = '<tr><td colspan="' + totalCols + '" style="text-align:center;padding:28px;color:#64748b;">当前条件下无数据</td></tr>';
    } else {
      var bodyParts = [];
      for (var i = 0; i < pageRows.length; i++) {
        var r = pageRows[i];
        var tr = '<tr>';
        for (var ri = 0; ri < pivot.rowCols.length; ri++) {
          var cls2 = ri < stickyCount ? 'sticky-col' : '';
          var v = r.rowKeys[ri];
          tr += '<td class="' + cls2 + '" title="' + escapeHtml(v) + '">' + escapeHtml(v) + '</td>';
        }
        if (hasColDims) {
          for (var bi = 0; bi < pivot.colBuckets.length; bi++) {
            var bk = pivot.colBuckets[bi].key;
            var cell = r.cells[bk];
            for (var fi = 0; fi < pivot.facts.length; fi++) {
              var fact = pivot.facts[fi];
              var fv = cell ? cell[fact.key] : null;
              tr += '<td class="num">' + escapeHtml(Engine.formatFactValue(fv, fact.valueformat)) + '</td>';
            }
          }
          for (var fi2 = 0; fi2 < pivot.facts.length; fi2++) {
            var fact2 = pivot.facts[fi2];
            tr += '<td class="num col-total">' + escapeHtml(Engine.formatFactValue(r.rowTotals[fact2.key], fact2.valueformat)) + '</td>';
          }
        } else {
          for (var fi3 = 0; fi3 < pivot.facts.length; fi3++) {
            var fact3 = pivot.facts[fi3];
            tr += '<td class="num">' + escapeHtml(Engine.formatFactValue(r.rowTotals[fact3.key], fact3.valueformat)) + '</td>';
          }
        }
        tr += '</tr>';
        bodyParts.push(tr);
      }
      elBody.innerHTML = bodyParts.join('');
    }

    // Build TFOOT (Grand Totals)
    if (totalRows > 0) {
      var footHtml = '<tr>';
      if (pivot.rowCols.length > 0) {
        for (var rj = 0; rj < pivot.rowCols.length; rj++) {
          var fCls = rj < stickyCount ? 'sticky-col' : '';
          footHtml += '<td class="' + fCls + '">' + (rj === 0 ? ('总计 (' + totalRows + '行)') : '') + '</td>';
        }
      }
      if (hasColDims) {
        pivot.colBuckets.forEach(function (b) {
          var gc = pivot.grandByCol[b.key] || {};
          pivot.facts.forEach(function (f) {
            footHtml += '<td class="num">' + escapeHtml(Engine.formatFactValue(gc[f.key], f.valueformat)) + '</td>';
          });
        });
      }
      pivot.facts.forEach(function (f) {
        footHtml += '<td class="num">' + escapeHtml(Engine.formatFactValue(pivot.grandTotals[f.key], f.valueformat)) + '</td>';
      });
      footHtml += '</tr>';
      elFoot.innerHTML = footHtml;
    } else {
      elFoot.innerHTML = '';
    }

    // Bind header sort clicks
    elHead.querySelectorAll('th[data-sort-type]').forEach(function (th) {
      th.addEventListener('click', function () {
        var type = th.dataset.sortType;
        var next = { type: type, dir: 'desc' };
        if (type === 'row') {
          next.index = Number(th.dataset.sortIdx);
          next.dir = 'asc';
        } else if (type === 'total') {
          next.factKey = th.dataset.factKey;
        } else if (type === 'cell') {
          next.colKey = th.dataset.colKey;
          next.factKey = th.dataset.factKey;
        }
        var cur = state.pivotSort;
        if (cur && cur.type === next.type && cur.index === next.index && cur.colKey === next.colKey && cur.factKey === next.factKey) {
          next.dir = cur.dir === 'asc' ? 'desc' : 'asc';
        }
        state.pivotSort = next;
        state.page = 1;
        renderPivotTable();
      });
    });

    elStatusLeft.textContent = '透视结果：' + totalRows.toLocaleString('zh-CN') + ' 行' +
      (hasColDims ? (' × ' + pivot.colBuckets.length + ' 列') : '') +
      ' | 计算耗时 ' + pivot.elapsedMs + 'ms';
    updatePager(state.page, totalPages, totalRows);

    requestAnimationFrame(function () { applyStickyLeftOffsets(stickyCount); });
  }

  function renderRawTable() {
    elWarnBanner.classList.add('hidden');
    var res = Engine.queryRawPage(state.report, {
      filters: state.filters,
      search: state.search,
      sortCol: state.rawSort.col,
      sortDir: state.rawSort.dir,
      page: state.page,
      pageSize: state.pageSize
    });

    var stickyCount = Math.min(2, res.columns.length);
    var headHtml = '<tr>';
    res.columns.forEach(function (c, idx) {
      var cls = idx < stickyCount ? 'sticky-col' : '';
      var arrow = state.rawSort.col === c.col ? (state.rawSort.dir === 'asc' ? ' ▲' : ' ▼') : '';
      headHtml += '<th class="' + cls + '" data-raw-col="' + c.col + '">' + escapeHtml(c.label) + arrow + '</th>';
    });
    headHtml += '</tr>';
    elHead.innerHTML = headHtml;

    if (res.rows.length === 0) {
      elBody.innerHTML = '<tr><td colspan="' + Math.max(1, res.columns.length) + '" style="text-align:center;padding:28px;color:#64748b;">当前条件下无明细记录</td></tr>';
    } else {
      var parts = [];
      for (var i = 0; i < res.rows.length; i++) {
        var r = res.rows[i];
        var tr = '<tr>';
        for (var j = 0; j < res.columns.length; j++) {
          var colDef = res.columns[j];
          var cls2 = (j < stickyCount ? 'sticky-col ' : '') + (colDef.isFact ? 'num' : '');
          var txt = colDef.isFact ? Engine.formatFactValue(r[j], colDef.valueformat) : String(r[j] == null ? '' : r[j]);
          tr += '<td class="' + cls2 + '" title="' + escapeHtml(txt) + '">' + escapeHtml(txt) + '</td>';
        }
        tr += '</tr>';
        parts.push(tr);
      }
      elBody.innerHTML = parts.join('');
    }
    elFoot.innerHTML = '';

    elHead.querySelectorAll('th[data-raw-col]').forEach(function (th) {
      th.addEventListener('click', function () {
        var col = th.dataset.rawCol;
        if (state.rawSort.col === col) {
          state.rawSort.dir = state.rawSort.dir === 'asc' ? 'desc' : 'asc';
        } else {
          state.rawSort.col = col;
          state.rawSort.dir = 'asc';
        }
        state.page = 1;
        renderRawTable();
      });
    });

    elStatusLeft.textContent = '原始明细：共 ' + res.totalRows.toLocaleString('zh-CN') + ' 条记录';
    updatePager(res.page, res.totalPages, res.totalRows);
    requestAnimationFrame(function () { applyStickyLeftOffsets(stickyCount); });
  }

  function updatePager(page, totalPages, totalRows) {
    elPageInfo.textContent = '第 ' + page + ' / ' + totalPages + ' 页（共 ' + totalRows.toLocaleString('zh-CN') + ' 行）';
    elBtnPrev.disabled = page <= 1;
    elBtnNext.disabled = page >= totalPages;
  }

  // ---- Excel Exports ----
  function getExportDateTag() {
    var d = new Date();
    var pad = function (n) { return n < 10 ? '0' + n : String(n); };
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes());
  }

  function exportPivotExcel() {
    if (!state.report || !state.lastPivot) return;
    var aoa = Engine.buildPivotExportMatrix(state.report, state.lastPivot);
    var ws = window.XLSX.utils.aoa_to_sheet(aoa);
    var wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '透视汇总');
    var name = (state.report.meta.name || '伯俊报表').replace(/[\\/:*?"<>|]/g, '_') + '_透视_' + getExportDateTag() + '.xlsx';
    window.XLSX.writeFile(wb, name);
  }

  var activeExport = null;

  function cancelExport() {
    if (!activeExport) return;
    activeExport = null;
    elBtnExportRaw.textContent = '导出明细';
  }

  async function exportRawExcel() {
    if (activeExport) {
      cancelExport();
      elStatusLeft.textContent = '已取消明细导出';
      return;
    }
    if (!state.report) return;
    var name = (state.report.meta.name || '伯俊报表').replace(/[\\/:*?"<>|]/g, '_') + '_明细_' + getExportDateTag() + '.xlsx';
    var job = activeExport = {};
    elBtnExportRaw.textContent = '取消导出';
    try {
      var result = await Engine.buildRawWorkbook(state.report, {
        filters: state.filters, search: state.search,
        sortCol: state.rawSort.col, sortDir: state.rawSort.dir
      }, window.XLSX, async function (count, total) {
        elStatusLeft.textContent = '正在导出明细 ' + count + ' / ' + total;
        await new Promise(function (resolve) { setTimeout(resolve, 0); });
        if (activeExport !== job) throw new Error('已取消导出');
      });
      if (activeExport !== job) return;
      elStatusLeft.textContent = '正在生成 Excel 文件…';
      await new Promise(function (resolve) { setTimeout(resolve, 20); });
      if (activeExport !== job) return;
      window.XLSX.writeFile(result.workbook, name, {compression:true});
      elStatusLeft.textContent = '已生成 ' + result.totalRows + ' 条明细，共 ' +
        result.workbook.SheetNames.length + ' 张工作表';
    } catch (err) {
      if (activeExport === job) elStatusLeft.textContent = '导出失败：' + err.message;
    } finally {
      if (activeExport === job) cancelExport();
    }
  }

  // ---- Event Bindings ----
  elTabPivot.onclick = function () {
    state.mode = 'pivot';
    state.page = 1;
    updateModeTabs();
    renderTable();
  };
  elTabRaw.onclick = function () {
    state.mode = 'raw';
    state.page = 1;
    updateModeTabs();
    renderTable();
  };

  var searchTimer = null;
  elSearch.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      state.search = elSearch.value.trim();
      state.page = 1;
      renderTable();
    }, 220);
  });

  elBtnToggleDesigner.onclick = function () {
    state.designerCollapsed = !state.designerCollapsed;
    elDesignerPanel.classList.toggle('collapsed', state.designerCollapsed);
    elBtnToggleDesigner.textContent = state.designerCollapsed ? '展开维度' : '收起维度';
  };

  elBtnResetLayout.onclick = function () {
    if (!state.report) return;
    state.rowCols = state.report.defaultLayout.rowCols.slice();
    state.colCols = state.report.defaultLayout.colCols.slice();
    state.factKeys = state.report.defaultLayout.factKeys.slice();
    state.filters = {};
    state.search = '';
    elSearch.value = '';
    state.pivotSort = null;
    state.page = 1;
    renderDesigner();
    renderActiveFilters();
    renderTable();
  };

  elBtnExportPivot.onclick = exportPivotExcel;
  elBtnExportRaw.onclick = exportRawExcel;

  elBtnPrev.onclick = function () {
    if (state.page > 1) {
      state.page--;
      renderTable();
    }
  };
  elBtnNext.onclick = function () {
    state.page++;
    renderTable();
  };
  elPageSize.onchange = function () {
    state.pageSize = Number(elPageSize.value) || 200;
    state.page = 1;
    renderTable();
  };

  // Local file open + drag-and-drop
  function handleFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      loadCusBuffer(reader.result, file.name);
    };
    reader.readAsArrayBuffer(file);
  }
  elBtnOpenLocal.onclick =
  document.getElementById('btnRetryLocal').onclick =
  elDropzone.onclick = function () {
    elFileInput.value = '';
    elFileInput.click();
  };
  elFileInput.onchange = function () {
    if (elFileInput.files && elFileInput.files[0]) {
      handleFile(elFileInput.files[0]);
    }
  };
  ['dragenter', 'dragover'].forEach(function (evName) {
    document.body.addEventListener(evName, function (ev) {
      ev.preventDefault();
      elDropzone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach(function (evName) {
    document.body.addEventListener(evName, function (ev) {
      ev.preventDefault();
      elDropzone.classList.remove('drag-over');
    });
  });
  document.body.addEventListener('drop', function (ev) {
    if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files[0]) {
      handleFile(ev.dataTransfer.files[0]);
    }
  });

  // Embedded parent controls
  elBtnFullscreen.onclick = function () {
    if (isEmbedded) {
      window.parent.postMessage({ source: 'bj-webviewer', type: 'TOGGLE_FULLSCREEN' }, location.origin);
    }
  };
  elBtnClose.onclick = function () {
    cancelExport();
    if (isEmbedded) {
      window.parent.postMessage({ source: 'bj-webviewer', type: 'CLOSE_VIEWER' }, location.origin);
    }
  };

  window.addEventListener('message', function (ev) {
    if (!isEmbedded || ev.source !== window.parent || ev.origin !== location.origin) return;
    var msg = ev.data;
    if (!msg || msg.target !== 'bj-webviewer') return;
    if (msg.type === 'SET_STATUS') {
      cancelExport();
      showLoading(msg.text || '正在处理...');
    } else if (msg.type === 'SET_ERROR') {
      showError(msg.text || '加载失败');
    } else if (msg.type === 'LOAD_CUS_BUFFER') {
      loadCusBuffer(msg.buffer, msg.fileName, msg.title);
    } else if (msg.type === 'SET_FULLSCREEN_STATE') {
      state.isFullscreen = !!msg.fullscreen;
      elBtnFullscreen.textContent = state.isFullscreen ? '还原窗口' : '全屏';
    }
  });

  if (isEmbedded) {
    window.parent.postMessage({ source: 'bj-webviewer', type: 'VIEWER_READY' }, location.origin);
  }
})();
