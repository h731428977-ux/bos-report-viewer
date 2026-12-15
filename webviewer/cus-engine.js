(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BurgeonCusEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var gbkDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('gb18030') : null;
  var utf8FatalDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: true }) : null;

  var _cached7zWasm = null;
  var _cachedSql = null;
  var _initPromise = null;

  function decodeBytes(val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'string') return val;
    if (val instanceof Uint8Array) {
      if (val.length === 0) return '';
      if (utf8FatalDecoder) {
        try {
          return utf8FatalDecoder.decode(val);
        } catch (e) {
          if (gbkDecoder) return gbkDecoder.decode(val);
        }
      }
      if (gbkDecoder) return gbkDecoder.decode(val);
    }
    return String(val);
  }

  async function fetchArrayBuffer(url) {
    var resp = await fetch(url, { credentials: 'same-origin' });
    if (!resp.ok) {
      throw new Error('加载组件失败 (' + resp.status + '): ' + url);
    }
    return resp.arrayBuffer();
  }

  /**
   * Initialize 7z-wasm and sql.js using raw ArrayBuffer loading
   * (bypasses JBoss 4.2.2 missing application/wasm MIME type completely).
   */
  async function initEngines(options) {
    if (_cached7zWasm && _cachedSql) return;
    if (_initPromise) return _initPromise;

    options = options || {};
    var baseUrl = options.baseUrl || './';
    if (!baseUrl.endsWith('/')) baseUrl += '/';

    _initPromise = (async function () {
      if (options.sevenZipWasmBinary) {
        _cached7zWasm = options.sevenZipWasmBinary instanceof Uint8Array
          ? options.sevenZipWasmBinary
          : new Uint8Array(options.sevenZipWasmBinary);
      } else {
        var ab7z = await fetchArrayBuffer(baseUrl + 'vendor/7zz.wasm');
        _cached7zWasm = new Uint8Array(ab7z);
      }

      var sqlWasmBin;
      if (options.sqlWasmBinary) {
        sqlWasmBin = options.sqlWasmBinary instanceof Uint8Array
          ? options.sqlWasmBinary
          : new Uint8Array(options.sqlWasmBinary);
      } else {
        var abSql = await fetchArrayBuffer(baseUrl + 'vendor/sql-wasm.wasm');
        sqlWasmBin = new Uint8Array(abSql);
      }

      var initSqlFn = options.initSqlJs || (typeof self !== 'undefined' && self.initSqlJs) || (typeof window !== 'undefined' && window.initSqlJs);
      if (!initSqlFn) {
        throw new Error('未找到 sql.js (initSqlJs)');
      }
      _cachedSql = await initSqlFn({ wasmBinary: sqlWasmBin });
    })();

    try {
      await _initPromise;
    } catch (err) {
      _initPromise = null;
      throw err;
    }
  }

  function is7zBuffer(u8) {
    return u8.length >= 6 &&
      u8[0] === 0x37 && u8[1] === 0x7A && u8[2] === 0xBC &&
      u8[3] === 0xAF && u8[4] === 0x27 && u8[5] === 0x1C;
  }

  function isSqliteBuffer(u8) {
    if (u8.length < 16) return false;
    var sig = 'SQLite format 3\0';
    for (var i = 0; i < 16; i++) {
      if (u8[i] !== sig.charCodeAt(i)) return false;
    }
    return true;
  }

  /**
   * Decompress .cus (7z archive) to raw SQLite Uint8Array in memory.
   */
  async function extractSdbFromCus(buffer, options) {
    options = options || {};
    var u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);

    if (isSqliteBuffer(u8)) {
      return u8;
    }
    if (!is7zBuffer(u8)) {
      // Check if server returned an HTML login page or error text instead of binary
      var preview = decodeBytes(u8.subarray(0, Math.min(300, u8.length)));
      if (preview.indexOf('<html') !== -1 || preview.indexOf('<HTML') !== -1 || preview.indexOf('login') !== -1) {
        throw new Error('获取到的不是 .cus 文件（可能是登录已过期或无下载权限），请刷新伯俊页面重新登录后重试');
      }
      throw new Error('文件格式不支持：不是有效的伯俊 .cus (7z) 或 .sdb (SQLite) 文件');
    }

    var SevenZipFn = options.SevenZip || (typeof self !== 'undefined' && self.SevenZip) || (typeof window !== 'undefined' && window.SevenZip);
    if (!SevenZipFn) {
      throw new Error('未找到 7z 解压引擎 (SevenZip)');
    }
    if (!_cached7zWasm) {
      await initEngines(options);
    }

    var wasmBytes = _cached7zWasm;
    var logs = [];
    var sevenZip = await SevenZipFn({
      instantiateWasm: function (imports, successCallback) {
        WebAssembly.instantiate(wasmBytes, imports).then(function (result) {
          successCallback(result.instance, result.module);
        }).catch(function (err) {
          throw err;
        });
        return {};
      },
      print: function (t) { logs.push(t); },
      printErr: function (t) { logs.push(t); }
    });

    try {
      sevenZip.FS.writeFile('/in.cus', u8);
      sevenZip.callMain(['e', '/in.cus', '-o/out', '-y']);
      var entries = sevenZip.FS.readdir('/out').filter(function (f) {
        return f !== '.' && f !== '..';
      });
      if (entries.length === 0) {
        throw new Error('7z 解压后未找到数据文件：' + logs.slice(-5).join(' | '));
      }
      var target = entries.find(function (f) { return f.toLowerCase().endsWith('.sdb'); }) || entries[0];
      var sdb = sevenZip.FS.readFile('/out/' + target);
      if (!isSqliteBuffer(sdb)) {
        throw new Error('解压后的文件不是有效的 SQLite 数据库：' + target);
      }
      // Return an independent copy so 7z WASM memory can be GC'd
      return new Uint8Array(sdb);
    } finally {
      try { sevenZip.FS.unlink('/in.cus'); } catch (e) {}
    }
  }

  /**
   * Safe arithmetic formula evaluator (no eval / no Function).
   * Supports +, -, *, /, parentheses, unary +/-, numeric constants, and variable lookup.
   */
  function evaluateFormula(expr, valueMap) {
    if (!expr) return null;
    var s = String(expr).trim();
    if (s.startsWith('=')) s = s.slice(1).trim();
    if (!s) return null;

    var pos = 0;
    var len = s.length;

    function skipWs() {
      while (pos < len && /\s/.test(s[pos])) pos++;
    }

    function parseExpr() {
      var left = parseTerm();
      while (true) {
        skipWs();
        if (pos < len && (s[pos] === '+' || s[pos] === '-')) {
          var op = s[pos++];
          var right = parseTerm();
          if (left === null || right === null) return null;
          left = op === '+' ? left + right : left - right;
        } else {
          break;
        }
      }
      return left;
    }

    function parseTerm() {
      var left = parseFactor();
      while (true) {
        skipWs();
        if (pos < len && (s[pos] === '*' || s[pos] === '/')) {
          var op = s[pos++];
          var right = parseFactor();
          if (left === null || right === null) return null;
          if (op === '*') {
            left = left * right;
          } else {
            if (right === 0) return null;
            left = left / right;
          }
        } else {
          break;
        }
      }
      return left;
    }

    function parseFactor() {
      skipWs();
      if (pos >= len) return null;
      if (s[pos] === '+') {
        pos++;
        return parseFactor();
      }
      if (s[pos] === '-') {
        pos++;
        var v = parseFactor();
        return v === null ? null : -v;
      }
      if (s[pos] === '(') {
        pos++;
        var inner = parseExpr();
        skipWs();
        if (pos < len && s[pos] === ')') pos++;
        return inner;
      }
      // Number literal
      var numMatch = s.slice(pos).match(/^\d+(?:\.\d+)?/);
      if (numMatch) {
        pos += numMatch[0].length;
        return parseFloat(numMatch[0]);
      }
      // Identifier (valuename)
      var idMatch = s.slice(pos).match(/^[A-Za-z_][A-Za-z0-9_]*/);
      if (idMatch) {
        pos += idMatch[0].length;
        var key = idMatch[0].toUpperCase();
        var val = valueMap[key];
        return (val === undefined || val === null || isNaN(val)) ? null : Number(val);
      }
      return null;
    }

    var res = parseExpr();
    if (res === null || !isFinite(res)) return null;
    return res;
  }

  function extractFormulaRefs(expr) {
    if (!expr) return [];
    var s = String(expr).trim();
    if (s.startsWith('=')) s = s.slice(1);
    var matches = s.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    var seen = {};
    var out = [];
    for (var i = 0; i < matches.length; i++) {
      var k = matches[i].toUpperCase();
      if (!seen[k]) {
        seen[k] = true;
        out.push(k);
      }
    }
    return out;
  }

  /**
   * Format numeric fact value according to Burgeon valueformat (e.g. '#0', '#0.00', '0.00%').
   */
  function formatFactValue(val, valueformat) {
    if (val === null || val === undefined || val === '' || isNaN(val)) return '';
    var num = Number(val);
    if (!isFinite(num)) return '';

    var fmt = (valueformat || '').trim();
    var isPercent = fmt.indexOf('%') !== -1;
    if (isPercent) {
      num = num * 100;
    }

    var decimals = 2;
    if (fmt) {
      var dotIdx = fmt.indexOf('.');
      if (dotIdx === -1) {
        decimals = 0;
      } else {
        var frac = fmt.slice(dotIdx + 1).replace(/[^0#]/g, '');
        decimals = frac.length;
      }
    } else {
      // Auto: show integer without trailing .00 if exact integer
      decimals = Math.abs(num - Math.round(num)) < 1e-9 ? 0 : 2;
    }

    var fixed = num.toLocaleString('zh-CN', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    });
    return isPercent ? fixed + '%' : fixed;
  }

  // Apparel size order for shoe/apparel natural sorting
  var SIZE_RANK = {
    'XXS': 1, 'XS': 2, 'S': 3, 'M': 4, 'L': 5,
    'XL': 6, 'XXL': 7, '2XL': 7, 'XXXL': 8, '3XL': 8,
    'XXXXL': 9, '4XL': 9, '5XL': 10, '6XL': 11, '均码': 99, 'F': 99
  };

  function compareDimensionValues(a, b) {
    var sa = a === null || a === undefined ? '' : String(a).trim();
    var sb = b === null || b === undefined ? '' : String(b).trim();
    if (sa === sb) return 0;
    if (sa === '') return 1;
    if (sb === '') return -1;

    var na = Number(sa);
    var nb = Number(sb);
    var isNumA = !isNaN(na);
    var isNumB = !isNaN(nb);

    var ra = SIZE_RANK[sa.toUpperCase()];
    var rb = SIZE_RANK[sb.toUpperCase()];
    var grpA = isNumA ? 0 : (ra !== undefined ? 1 : 2);
    var grpB = isNumB ? 0 : (rb !== undefined ? 1 : 2);
    if (grpA !== grpB) return grpA - grpB;

    if (grpA === 0) return na - nb;
    if (grpA === 1) return ra - rb;
    return sa.localeCompare(sb, 'zh-CN', { numeric: true, sensitivity: 'base' });
  }

  function safeQuoteIdent(ident) {
    if (!/^[A-Za-z0-9_]+$/.test(ident)) {
      throw new Error('非法列名: ' + ident);
    }
    return '"' + ident + '"';
  }

  function mapSqlAgg(fnName, colIdent) {
    var fn = (fnName || 'SUM').toUpperCase().trim();
    var q = safeQuoteIdent(colIdent);
    if (fn === 'AVG') return 'AVG(CAST(' + q + ' AS REAL))';
    if (fn === 'COUNT') return 'COUNT(' + q + ')';
    if (fn === 'MIN') return 'MIN(CAST(' + q + ' AS REAL))';
    if (fn === 'MAX') return 'MAX(CAST(' + q + ' AS REAL))';
    return 'SUM(CAST(' + q + ' AS REAL))';
  }

  /**
   * Open a .cus / .sdb ArrayBuffer and return a structured Report handle.
   */
  async function openCusBuffer(arrayBuffer, fileName, options) {
    var t0 = Date.now();
    await initEngines(options);
    var sdbBytes = await extractSdbFromCus(arrayBuffer, options);
    var tExtract = Date.now();

    var db = new _cachedSql.Database(sdbBytes);
    var tOpen = Date.now();

    // 1. Read ad_cxtab_data column schema
    var colInfoRes = db.exec('PRAGMA table_info(ad_cxtab_data)');
    var allDataCols = colInfoRes.length ? colInfoRes[0].values.map(function (r) { return String(r[1]); }) : [];
    var bCols = allDataCols.filter(function (c) { return /^B\d+$/i.test(c); });
    var sCols = allDataCols.filter(function (c) { return /^S\d+$/i.test(c); });

    // 2. Read report metadata (ad_cxtab)
    var meta = {
      piid: '',
      name: fileName || '伯俊报表',
      filter: '',
      owner: '',
      creationdate: '',
      rowcnt: 0
    };
    try {
      var mRes = db.exec('SELECT piid, CAST(name AS BLOB), CAST(filter AS BLOB), CAST(owner AS BLOB), CAST(creationdate AS BLOB), rowcnt FROM ad_cxtab LIMIT 1');
      if (mRes.length && mRes[0].values.length) {
        var r = mRes[0].values[0];
        meta.piid = r[0] == null ? '' : String(r[0]);
        meta.name = decodeBytes(r[1]) || meta.name;
        meta.filter = decodeBytes(r[2]);
        meta.owner = decodeBytes(r[3]);
        meta.creationdate = decodeBytes(r[4]);
        meta.rowcnt = Number(r[5] || 0);
      }
    } catch (e) {}

    // Actual row count
    var actualRowCount = 0;
    try {
      var cRes = db.exec('SELECT COUNT(*) FROM ad_cxtab_data');
      actualRowCount = cRes.length ? Number(cRes[0].values[0][0]) : 0;
    } catch (e) {}

    // 3. Read dimensions (ad_cxtab_dimension) mapped to B0..Bn
    // Burgeon CubeViewer orders physical B0..Bn columns as: V (by orderno) -> H (by orderno) -> P (by orderno)!
    var dims = [];
    var labelCounts = {};
    try {
      var dRes = db.exec("SELECT id, CAST(description AS BLOB), position_, hidehtml, orderno, isactive FROM ad_cxtab_dimension ORDER BY CASE UPPER(COALESCE(position_, 'P')) WHEN 'V' THEN 1 WHEN 'H' THEN 2 WHEN 'P' THEN 3 ELSE 4 END, orderno, id");
      var dRows = dRes.length ? dRes[0].values : [];
      for (var i = 0; i < dRows.length; i++) {
        var dr = dRows[i];
        var colName = bCols[i] || ('B' + i);
        if (allDataCols.indexOf(colName) === -1) continue;
        var rawLabel = decodeBytes(dr[1]).trim() || colName;
        labelCounts[rawLabel] = (labelCounts[rawLabel] || 0) + 1;
        var displayLabel = labelCounts[rawLabel] > 1 ? rawLabel + ' (' + labelCounts[rawLabel] + ')' : rawLabel;
        var pos = String(dr[2] || 'P').trim().toUpperCase();
        if (pos !== 'H' && pos !== 'V' && pos !== 'P') pos = 'P';
        var isActive = dr[5] === null || dr[5] === undefined || String(dr[5]).toUpperCase() === 'Y' || dr[5] === 1;
        dims.push({
          id: dr[0],
          col: colName,
          rawLabel: rawLabel,
          label: displayLabel,
          position: pos,
          hidehtml: dr[3],
          orderno: Number(dr[4] || i * 10),
          isactive: isActive
        });
      }
    } catch (e) {}

    // Fallback if ad_cxtab_dimension missing
    if (dims.length === 0 && bCols.length > 0) {
      bCols.forEach(function (c, idx) {
        dims.push({ id: idx, col: c, rawLabel: c, label: c, position: 'V', hidehtml: null, orderno: idx * 10, isactive: true });
      });
    }

    // 4. Read facts (ad_cxtab_fact): physical facts map sequentially to S0..Sm; userfact formulas are virtual
    var facts = [];
    var factByValueName = {};
    var physIdx = 0;
    var factLabelCounts = {};
    try {
      var fRes = db.exec('SELECT id, CAST(description AS BLOB), function_, CAST(userfact AS BLOB), CAST(valuename AS BLOB), CAST(valueformat AS BLOB), sgrade, orderno, isactive FROM ad_cxtab_fact ORDER BY orderno, id');
      var fRows = fRes.length ? fRes[0].values : [];
      for (var j = 0; j < fRows.length; j++) {
        var fr = fRows[j];
        var rawDesc = decodeBytes(fr[1]).trim() || ('指标' + (j + 1));
        var fnName = String(fr[2] || 'SUM').trim().toUpperCase();
        var userfact = decodeBytes(fr[3]).trim();
        var valuename = decodeBytes(fr[4]).trim().toUpperCase();
        var valueformat = decodeBytes(fr[5]).trim();
        var fActive = fr[8] === null || fr[8] === undefined || String(fr[8]).toUpperCase() === 'Y' || fr[8] === 1;

        var isFormula = userfact.length > 0;
        var sCol = null;
        if (!isFormula) {
          if (physIdx < sCols.length) {
            sCol = sCols[physIdx];
          }
          physIdx++;
        }

        factLabelCounts[rawDesc] = (factLabelCounts[rawDesc] || 0) + 1;
        var fLabel = factLabelCounts[rawDesc] > 1 ? rawDesc + ' (' + factLabelCounts[rawDesc] + ')' : rawDesc;

        var factObj = {
          key: 'F' + j,
          id: fr[0],
          col: sCol,
          rawLabel: rawDesc,
          label: fLabel,
          fn: fnName,
          userfact: userfact,
          isFormula: isFormula,
          formulaRefs: isFormula ? extractFormulaRefs(userfact) : [],
          valuename: valuename,
          valueformat: valueformat,
          orderno: Number(fr[7] || j * 10),
          isactive: fActive
        };
        facts.push(factObj);
        if (valuename && !factByValueName[valuename]) {
          factByValueName[valuename] = factObj;
        }
      }
    } catch (e) {}

    if (facts.length === 0 && sCols.length > 0) {
      sCols.forEach(function (c, idx) {
        facts.push({
          key: 'F' + idx, id: idx, col: c, rawLabel: c, label: c,
          fn: 'SUM', userfact: '', isFormula: false, formulaRefs: [],
          valuename: '', valueformat: '#0.00', orderno: idx * 10, isactive: true
        });
      });
    }

    // 5. Read params (ad_cxtab_param)
    var params = [];
    try {
      var pRes = db.exec('SELECT CAST(name AS BLOB), CAST(description AS BLOB), CAST(value AS BLOB) FROM ad_cxtab_param');
      if (pRes.length) {
        params = pRes[0].values.map(function (pr) {
          return {
            name: decodeBytes(pr[0]),
            description: decodeBytes(pr[1]),
            value: decodeBytes(pr[2])
          };
        });
      }
    } catch (e) {}

    // Build default smart layout (preserve V/H, avoid overloading too many initial V dims on huge tables)
    var defaultRowCols = dims.filter(function (d) { return d.isactive && d.position === 'V'; }).map(function (d) { return d.col; });
    var defaultColCols = dims.filter(function (d) { return d.isactive && d.position === 'H'; }).map(function (d) { return d.col; });
    if (defaultRowCols.length === 0 && dims.length > 0) {
      defaultRowCols = dims.slice(0, Math.min(4, dims.length)).map(function (d) { return d.col; });
    }
    // Deduplicate default active facts when duplicate rawLabels exist? Keep all active facts so nothing is hidden!
    var defaultFactKeys = facts.filter(function (f) { return f.isactive; }).map(function (f) { return f.key; });
    if (defaultFactKeys.length === 0 && facts.length > 0) {
      defaultFactKeys = [facts[0].key];
    }

    var dimMap = {};
    dims.forEach(function (d) { dimMap[d.col] = d; });
    var factMap = {};
    facts.forEach(function (f) { factMap[f.key] = f; });

    var tEnd = Date.now();

    return {
      fileName: fileName || '',
      compressedBytes: arrayBuffer.byteLength,
      uncompressedBytes: sdbBytes.byteLength,
      meta: meta,
      actualRowCount: actualRowCount,
      dims: dims,
      dimMap: dimMap,
      facts: facts,
      factMap: factMap,
      factByValueName: factByValueName,
      params: params,
      defaultLayout: {
        rowCols: defaultRowCols,
        colCols: defaultColCols,
        factKeys: defaultFactKeys
      },
      timings: {
        extractMs: tExtract - t0,
        openDbMs: tOpen - tExtract,
        metaMs: tEnd - tOpen,
        totalMs: tEnd - t0
      },
      _db: db,
      close: function () {
        if (this._db) {
          this._db.close();
          this._db = null;
        }
      }
    };
  }

  /**
   * Build SQL WHERE clause + bound values from filters & search keyword.
   */
  function buildWhereClause(report, filters, search, searchCols) {
    var clauses = [];
    var params = [];

    if (filters) {
      var filterKeys = Object.keys(filters);
      for (var i = 0; i < filterKeys.length; i++) {
        var col = filterKeys[i];
        var vals = filters[col];
        if (!vals || !vals.length || !report.dimMap[col]) continue;
        var qCol = safeQuoteIdent(col);
        var hasEmpty = false;
        var nonEmpty = [];
        for (var j = 0; j < vals.length; j++) {
          if (vals[j] === '' || vals[j] === null || vals[j] === undefined) {
            hasEmpty = true;
          } else {
            nonEmpty.push(vals[j]);
          }
        }
        var sub = [];
        if (nonEmpty.length > 0) {
          var placeholders = nonEmpty.map(function () { return '?'; }).join(',');
          sub.push(qCol + ' IN (' + placeholders + ')');
          for (var k = 0; k < nonEmpty.length; k++) params.push(nonEmpty[k]);
        }
        if (hasEmpty) {
          sub.push('(' + qCol + ' IS NULL OR ' + qCol + " = '')");
        }
        if (sub.length) {
          clauses.push('(' + sub.join(' OR ') + ')');
        }
      }
    }

    var kw = (search || '').trim();
    if (kw) {
      var targetCols = (searchCols && searchCols.length)
        ? searchCols.filter(function (c) { return !!report.dimMap[c]; })
        : report.dims.slice(0, 12).map(function (d) { return d.col; });
      if (targetCols.length) {
        var likeParts = targetCols.map(function (c) {
          params.push('%' + kw + '%');
          return 'CAST(' + safeQuoteIdent(c) + ' AS TEXT) LIKE ?';
        });
        clauses.push('(' + likeParts.join(' OR ') + ')');
      }
    }

    return {
      sql: clauses.length ? (' WHERE ' + clauses.join(' AND ')) : '',
      params: params
    };
  }

  /**
   * Get distinct values and row counts for a dimension (for filter UI).
   */
  function getDistinctValues(report, col, opts) {
    opts = opts || {};
    var limit = opts.limit || 500;
    var qCol = safeQuoteIdent(col);
    var where = buildWhereClause(report, opts.otherFilters || null, '', null);
    var sql = 'SELECT COALESCE(CAST(' + qCol + " AS BLOB), '') AS v, COUNT(*) AS cnt FROM ad_cxtab_data" +
      where.sql + ' GROUP BY ' + qCol + ' ORDER BY cnt DESC LIMIT ' + Number(limit);

    var stmt = report._db.prepare(sql);
    var items = [];
    try {
      stmt.bind(where.params);
      while (stmt.step()) {
        var row = stmt.get();
        items.push({ value: decodeBytes(row[0]), count: Number(row[1]) });
      }
    } finally {
      stmt.free();
    }
    items.sort(function (a, b) { return compareDimensionValues(a.value, b.value); });
    return items;
  }

  /**
   * Compute full Pivot Table directly via SQLite GROUP BY in WASM!
   */
  function runPivot(report, config) {
    var t0 = Date.now();
    config = config || {};
    var rowCols = (config.rowCols || []).filter(function (c) { return !!report.dimMap[c]; });
    var colCols = (config.colCols || []).filter(function (c) { return !!report.dimMap[c]; });
    var selectedFacts = (config.factKeys || []).map(function (k) { return report.factMap[k]; }).filter(Boolean);
    if (selectedFacts.length === 0 && report.facts.length > 0) {
      selectedFacts = [report.facts[0]];
    }
    var maxColBuckets = config.maxColBuckets || 80;

    // Determine all physical facts needed (selected physical facts + any dependencies of formula facts)
    var neededPhysMap = {};
    var neededPhysList = [];
    function addPhysFact(f) {
      if (!f || !f.col || neededPhysMap[f.key]) return;
      neededPhysMap[f.key] = neededPhysList.length;
      neededPhysList.push(f);
    }
    selectedFacts.forEach(function (f) {
      if (!f.isFormula) {
        addPhysFact(f);
      } else {
        f.formulaRefs.forEach(function (refName) {
          var dep = report.factByValueName[refName];
          if (dep) addPhysFact(dep);
        });
      }
    });

    // Helper: compute displayed fact values from a map of physical fact index -> { sum, cnt, min, max }
    function computeFactValuesFromAcc(accArr) {
      var valNameMap = {};
      var physValByKey = {};
      for (var i = 0; i < neededPhysList.length; i++) {
        var pf = neededPhysList[i];
        var acc = accArr[i];
        var v = null;
        if (acc && acc.hasVal) {
          if (pf.fn === 'AVG') v = acc.cnt > 0 ? (acc.sum / acc.cnt) : null;
          else if (pf.fn === 'COUNT') v = acc.cnt;
          else if (pf.fn === 'MIN') v = acc.min;
          else if (pf.fn === 'MAX') v = acc.max;
          else v = acc.sum;
        }
        physValByKey[pf.key] = v;
        if (pf.valuename) {
          valNameMap[pf.valuename] = v;
        }
      }
      var result = {};
      for (var j = 0; j < selectedFacts.length; j++) {
        var sf = selectedFacts[j];
        if (!sf.isFormula) {
          result[sf.key] = physValByKey[sf.key];
        } else {
          result[sf.key] = evaluateFormula(sf.userfact, valNameMap);
        }
      }
      return result;
    }

    function createEmptyAcc() {
      var arr = new Array(neededPhysList.length);
      for (var i = 0; i < neededPhysList.length; i++) {
        arr[i] = { sum: 0, cnt: 0, min: Infinity, max: -Infinity, hasVal: false };
      }
      return arr;
    }

    function mergeAcc(target, idx, sumVal, cntVal, minVal, maxVal) {
      var a = target[idx];
      if (cntVal > 0) {
        a.hasVal = true;
        a.sum += sumVal;
        a.cnt += cntVal;
        if (minVal < a.min) a.min = minVal;
        if (maxVal > a.max) a.max = maxVal;
      }
    }

    var groupCols = rowCols.concat(colCols);
    var selectParts = [];
    for (var g = 0; g < groupCols.length; g++) {
      selectParts.push('COALESCE(CAST(' + safeQuoteIdent(groupCols[g]) + " AS BLOB), '')");
    }
    // For each physical fact, fetch SUM, COUNT(non-null), MIN, MAX so totals & AVG are 100% mathematically exact!
    for (var p = 0; p < neededPhysList.length; p++) {
      var qf = safeQuoteIdent(neededPhysList[p].col);
      selectParts.push('SUM(CAST(' + qf + ' AS REAL))');
      selectParts.push('COUNT(' + qf + ')');
      selectParts.push('MIN(CAST(' + qf + ' AS REAL))');
      selectParts.push('MAX(CAST(' + qf + ' AS REAL))');
    }

    var visibleSearchCols = groupCols.length ? groupCols : report.dims.slice(0, 10).map(function (d) { return d.col; });
    var where = buildWhereClause(report, config.filters, config.search, visibleSearchCols);
    var sql = 'SELECT ' + (selectParts.length ? selectParts.join(', ') : 'COUNT(*)') +
      ' FROM ad_cxtab_data' + where.sql +
      (groupCols.length ? (' GROUP BY ' + groupCols.map(safeQuoteIdent).join(', ')) : '');

    var rowMap = new Map();
    var colBucketMap = new Map();
    var grandAccByCol = new Map();
    var grandTotalAcc = createEmptyAcc();

    var rCount = rowCols.length;
    var cCount = colCols.length;
    var SEP = '\u001F';

    var stmt = report._db.prepare(sql);
    var matchedGroups = 0;
    try {
      stmt.bind(where.params);
      while (stmt.step()) {
        matchedGroups++;
        var rec = stmt.get();
        var rKeys = new Array(rCount);
        for (var ri = 0; ri < rCount; ri++) rKeys[ri] = decodeBytes(rec[ri]);
        var cKeys = new Array(cCount);
        for (var ci = 0; ci < cCount; ci++) cKeys[ci] = decodeBytes(rec[rCount + ci]);

        var rKeyStr = rCount ? rKeys.join(SEP) : '__ALL__';
        var cKeyStr = cCount ? cKeys.join(SEP) : '__ALL__';

        if (!colBucketMap.has(cKeyStr)) {
          colBucketMap.set(cKeyStr, { key: cKeyStr, labels: cKeys });
        }

        var rowEntry = rowMap.get(rKeyStr);
        if (!rowEntry) {
          rowEntry = {
            rowKeys: rKeys,
            cellAccs: new Map(),
            rowTotalAcc: createEmptyAcc()
          };
          rowMap.set(rKeyStr, rowEntry);
        }

        var cellAcc = rowEntry.cellAccs.get(cKeyStr);
        if (!cellAcc) {
          cellAcc = createEmptyAcc();
          rowEntry.cellAccs.set(cKeyStr, cellAcc);
        }

        var colGrandAcc = grandAccByCol.get(cKeyStr);
        if (!colGrandAcc) {
          colGrandAcc = createEmptyAcc();
          grandAccByCol.set(cKeyStr, colGrandAcc);
        }

        var baseOffset = rCount + cCount;
        for (var pi = 0; pi < neededPhysList.length; pi++) {
          var sVal = Number(rec[baseOffset + pi * 4] || 0);
          var nVal = Number(rec[baseOffset + pi * 4 + 1] || 0);
          var minV = Number(rec[baseOffset + pi * 4 + 2] || 0);
          var maxV = Number(rec[baseOffset + pi * 4 + 3] || 0);
          mergeAcc(cellAcc, pi, sVal, nVal, minV, maxV);
          mergeAcc(rowEntry.rowTotalAcc, pi, sVal, nVal, minV, maxV);
          mergeAcc(colGrandAcc, pi, sVal, nVal, minV, maxV);
          mergeAcc(grandTotalAcc, pi, sVal, nVal, minV, maxV);
        }
      }
    } finally {
      stmt.free();
    }

    // Sort column buckets naturally (shoe sizes 35, 36, 37, 38, ...)
    var allColBuckets = Array.from(colBucketMap.values());
    allColBuckets.sort(function (a, b) {
      for (var i = 0; i < a.labels.length; i++) {
        var cmp = compareDimensionValues(a.labels[i], b.labels[i]);
        if (cmp !== 0) return cmp;
      }
      return 0;
    });

    var colBucketsTruncated = false;
    var totalColBucketCount = allColBuckets.length;
    var colBuckets = allColBuckets;
    if (cCount > 0 && allColBuckets.length > maxColBuckets) {
      colBuckets = allColBuckets.slice(0, maxColBuckets);
      colBucketsTruncated = true;
    }

    // Finalize rows with evaluated formulas
    var rows = [];
    rowMap.forEach(function (entry) {
      var cells = {};
      for (var i = 0; i < colBuckets.length; i++) {
        var ck = colBuckets[i].key;
        var ca = entry.cellAccs.get(ck);
        if (ca) {
          cells[ck] = computeFactValuesFromAcc(ca);
        }
      }
      rows.push({
        rowKeys: entry.rowKeys,
        cells: cells,
        rowTotals: computeFactValuesFromAcc(entry.rowTotalAcc)
      });
    });

    // Apply sorting
    var sortBy = config.sortBy || null;
    if (sortBy && sortBy.type) {
      var mult = sortBy.dir === 'desc' ? -1 : 1;
      rows.sort(function (a, b) {
        if (sortBy.type === 'row') {
          var idx = sortBy.index || 0;
          return mult * compareDimensionValues(a.rowKeys[idx], b.rowKeys[idx]);
        }
        var va, vb;
        if (sortBy.type === 'total') {
          va = a.rowTotals[sortBy.factKey];
          vb = b.rowTotals[sortBy.factKey];
        } else if (sortBy.type === 'cell') {
          va = a.cells[sortBy.colKey] ? a.cells[sortBy.colKey][sortBy.factKey] : null;
          vb = b.cells[sortBy.colKey] ? b.cells[sortBy.colKey][sortBy.factKey] : null;
        }
        var na = (va === null || va === undefined || isNaN(va)) ? -Infinity : Number(va);
        var nb = (vb === null || vb === undefined || isNaN(vb)) ? -Infinity : Number(vb);
        if (na === nb) return 0;
        return mult * (na < nb ? -1 : 1);
      });
    } else if (rCount > 0) {
      rows.sort(function (a, b) {
        for (var i = 0; i < rCount; i++) {
          var cmp = compareDimensionValues(a.rowKeys[i], b.rowKeys[i]);
          if (cmp !== 0) return cmp;
        }
        return 0;
      });
    }

    var grandByCol = {};
    for (var ci2 = 0; ci2 < colBuckets.length; ci2++) {
      var bKey = colBuckets[ci2].key;
      var ga = grandAccByCol.get(bKey);
      grandByCol[bKey] = ga ? computeFactValuesFromAcc(ga) : {};
    }

    return {
      rowCols: rowCols,
      colCols: colCols,
      facts: selectedFacts,
      colBuckets: colBuckets,
      colBucketsTruncated: colBucketsTruncated,
      totalColBucketCount: totalColBucketCount,
      rows: rows,
      grandByCol: grandByCol,
      grandTotals: computeFactValuesFromAcc(grandTotalAcc),
      matchedGroups: matchedGroups,
      elapsedMs: Date.now() - t0
    };
  }

  /**
   * Share one projection, filter and sort definition between browsing and export.
   */
  function prepareRawQuery(report, opts) {
    var cols = [];
    report.dims.forEach(function (d) {
      if (d.isactive) cols.push({ col: d.col, label: d.label, isFact: false });
    });
    report.facts.forEach(function (f) {
      if (f.isactive && !f.isFormula && f.col) {
        cols.push({ col: f.col, label: f.label, isFact: true, valueformat: f.valueformat });
      }
    });

    var where = buildWhereClause(report, opts.filters, opts.search, null);

    var cntStmt = report._db.prepare('SELECT COUNT(*) FROM ad_cxtab_data' + where.sql);
    var totalRows = 0;
    try {
      cntStmt.bind(where.params);
      if (cntStmt.step()) totalRows = Number(cntStmt.get()[0] || 0);
    } finally {
      cntStmt.free();
    }

    var orderSql = '';
    if (opts.sortCol && (report.dimMap[opts.sortCol] || report.facts.some(function (f) { return f.col === opts.sortCol; }))) {
      var dir = opts.sortDir === 'desc' ? 'DESC' : 'ASC';
      var isNumericSort = /^S\d+$/i.test(opts.sortCol);
      orderSql = ' ORDER BY ' + (isNumericSort ? ('CAST(' + safeQuoteIdent(opts.sortCol) + ' AS REAL)') : safeQuoteIdent(opts.sortCol)) + ' ' + dir;
    }

    var selectExprs = cols.map(function (c) {
      return c.isFact ? safeQuoteIdent(c.col) : ('COALESCE(CAST(' + safeQuoteIdent(c.col) + " AS BLOB), '')");
    });

    var dataSql = 'SELECT ' + selectExprs.join(', ') + ' FROM ad_cxtab_data' + where.sql + orderSql;
    return { columns: cols, totalRows: totalRows, sql: dataSql, params: where.params };
  }

  function readRawRow(stmt, cols) {
    var row = stmt.get();
    for (var i = 0; i < cols.length; i++) {
      if (!cols[i].isFact) row[i] = decodeBytes(row[i]);
    }
    return row;
  }

  function queryRawPage(report, opts) {
    opts = opts || {};
    var page = Math.max(1, Number(opts.page || 1));
    var pageSize = Math.max(10, Math.min(2000, Number(opts.pageSize || 100)));
    var offset = (page - 1) * pageSize;

    var query = prepareRawQuery(report, opts);
    var stmt = report._db.prepare(query.sql + ' LIMIT ? OFFSET ?');
    var rows = [];
    try {
      stmt.bind(query.params.concat([pageSize, offset]));
      while (stmt.step()) rows.push(readRawRow(stmt, query.columns));
    } finally {
      stmt.free();
    }
    return {
      columns: query.columns, rows: rows, totalRows: query.totalRows,
      page: page, pageSize: pageSize,
      totalPages: Math.max(1, Math.ceil(query.totalRows / pageSize))
    };
  }

  // A single cursor avoids repeated OFFSET scans and keeps tied sort keys together.
  // Excel allows 2^20 rows per sheet, including one repeated header.
  async function buildRawWorkbook(report, opts, xlsx, onProgress) {
    var query = prepareRawQuery(report, opts || {});
    var headers = query.columns.map(function (col) { return col.label; });
    if (!headers.length || headers.length > 16384) throw new Error('列数超出 Excel 支持范围');
    var capacity = 1048575;
    var wb = xlsx.utils.book_new();
    var written = 0;
    var stmt = report._db.prepare(query.sql);
    try {
      stmt.bind(query.params);
      do {
        var number = wb.SheetNames.length + 1;
        var ws = xlsx.utils.aoa_to_sheet([headers], {dense:true});
        xlsx.utils.book_append_sheet(wb, ws, '原始明细' + (number === 1 ? '' : '_' + number));
        var inSheet = 0;
        while (written < query.totalRows && inSheet < capacity) {
          var size = Math.min(2000, capacity - inSheet, query.totalRows - written);
          var batch = [];
          for (var j = 0; j < size; j++) {
            if (!stmt.step()) throw new Error('读取行数不足，已停止导出');
            var row = readRawRow(stmt, query.columns);
            for (var i = 0; i < row.length; i++) {
              if (query.columns[i].isFact && row[i] != null && row[i] !== '') {
                var value = Number(row[i]);
                if (Number.isFinite(value)) row[i] = value;
              }
            }
            batch.push(row);
          }
          xlsx.utils.sheet_add_aoa(ws, batch, {origin:inSheet + 1});
          written += batch.length;
          inSheet += batch.length;
          if (onProgress) await onProgress(written, query.totalRows);
        }
      } while (written < query.totalRows);
      if (stmt.step()) throw new Error('明细条数不一致，已停止导出');
      return {workbook:wb, totalRows:written};
    } finally {
      stmt.free();
    }
  }

  /**
   * Build AOA (array of arrays) from Pivot result for Excel (.xlsx) export.
   */
  function buildPivotExportMatrix(report, pivot) {
    var aoa = [];
    var hasColDims = pivot.colCols.length > 0;
    var multiFact = pivot.facts.length > 1;

    // Header row(s)
    if (hasColDims) {
      var h1 = pivot.rowCols.map(function (c) { return report.dimMap[c].label; });
      pivot.colBuckets.forEach(function (b) {
        var bLabel = b.labels.join(' / ') || '(空)';
        pivot.facts.forEach(function (f) {
          h1.push(multiFact ? (bLabel + ' - ' + f.label) : bLabel);
        });
      });
      pivot.facts.forEach(function (f) {
        h1.push(multiFact ? ('合计 - ' + f.label) : '合计');
      });
      aoa.push(h1);
    } else {
      var h0 = pivot.rowCols.map(function (c) { return report.dimMap[c].label; });
      pivot.facts.forEach(function (f) { h0.push(f.label); });
      aoa.push(h0);
    }

    // Data rows (keep raw numeric values for Excel formulas!)
    pivot.rows.forEach(function (row) {
      var line = row.rowKeys.slice();
      if (hasColDims) {
        pivot.colBuckets.forEach(function (b) {
          var cell = row.cells[b.key];
          pivot.facts.forEach(function (f) {
            var v = cell ? cell[f.key] : null;
            line.push(v === null || v === undefined ? '' : Number(v));
          });
        });
      }
      pivot.facts.forEach(function (f) {
        var tv = row.rowTotals[f.key];
        line.push(tv === null || tv === undefined ? '' : Number(tv));
      });
      aoa.push(line);
    });

    // Grand total row
    var totalLine = pivot.rowCols.map(function (_, idx) { return idx === 0 ? '总计' : ''; });
    if (hasColDims) {
      pivot.colBuckets.forEach(function (b) {
        var gCell = pivot.grandByCol[b.key] || {};
        pivot.facts.forEach(function (f) {
          var v = gCell[f.key];
          totalLine.push(v === null || v === undefined ? '' : Number(v));
        });
      });
    }
    pivot.facts.forEach(function (f) {
      var gv = pivot.grandTotals[f.key];
      totalLine.push(gv === null || gv === undefined ? '' : Number(gv));
    });
    aoa.push(totalLine);

    return aoa;
  }

  return {
    initEngines: initEngines,
    openCusBuffer: openCusBuffer,
    runPivot: runPivot,
    queryRawPage: queryRawPage,
    buildRawWorkbook: buildRawWorkbook,
    getDistinctValues: getDistinctValues,
    buildPivotExportMatrix: buildPivotExportMatrix,
    formatFactValue: formatFactValue,
    compareDimensionValues: compareDimensionValues,
    evaluateFormula: evaluateFormula,
    decodeBytes: decodeBytes
  };
});
