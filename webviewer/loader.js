(function(){
if (window.__bjWebServer || document.getElementById('bj-btn-online-view')) return;
window.__bjWebServer = true;
var nativeFetch = window.fetch.bind(window);
// Only the BOS command callback needs the page's JavaScript environment.
(function () {
  'use strict';
  var activeRequest;
  function stop() {
    if (!activeRequest) return;
    var old = activeRequest;
    activeRequest = null;
    clearTimeout(old.timer);
    old.restore.forEach(function (fn) { fn(); });
  }
  function finish(req, url, error) {
    if (req !== activeRequest) return;
    stop();
    window.dispatchEvent(new CustomEvent('bj-cub-result', {detail:{url:url, error:error}}));
  }
  function download(req, raw, base) {
    try { finish(req, new URL(raw, base).href); }
    catch (e) { fail(req, '报表地址无法识别'); }
  }
  function fail(req, message) { finish(req, null, message); }
  window.addEventListener('bj-cub-stop', stop);
  window.addEventListener('bj-cub-start', function (event) {
    stop();
    var req = activeRequest = {template:event.detail, restore:[], timer:setTimeout(stop,120000)};
    try {
      watchCommand(window, req);
      if (!window.pc && window.parent !== window) {
        try { watchCommand(window.parent, req); } catch (e) {}
      }
    } catch (e) { fail(req, '无法接收伯俊查询结果，请使用历史记录。'); }
  });

  // BOS binds _onExecuteCxtab before document_idle. Its saved listener calls
  // showObject synchronously inside the Controller.handle callback. Scope the
  // substitution to this one cub request, preserving native dispatch/unlock.
  function interceptResult(win, req, callback) {
    return function () {
      if (req !== activeRequest) return callback.apply(this, arguments);
      var show = win.showObject, message = win.msgbox, error, url;
      function capture(raw) {
        if (typeof raw === 'string' && !url) { url = raw; return; }
        return show.apply(this, arguments);
      }
      function notify(msg) {
        error = String(msg || '查询未返回文件');
        return message.apply(this, arguments);
      }
      try {
        if (typeof show === 'function') win.showObject = capture;
        if (typeof message === 'function') win.msgbox = notify;
        return callback.apply(this, arguments);
      } finally {
        if (win.showObject === capture) win.showObject = show;
        if (win.msgbox === notify) win.msgbox = message;
        if (url) {
          download(req, url, win.document.baseURI);
          try { win.pc.refreshCxtabHistoryFiles(null); } catch (e) {}
        } else if (error) fail(req, error);
      }
    };
  }

  // Older portals call the method directly and have no Controller.handle.
  function watchDirectCallback(win, pc, req) {
    var original = pc._onExecuteCxtab;
    if (typeof original !== 'function') return;
    function direct(event) {
      var result = event && event.getUserData && event.getUserData();
      var data = result && result.data;
      if (!data || !data.url) return original.apply(this, arguments);
      download(req, data.url, win.document.baseURI);
      try {
        var form = win.document.getElementById('list_query_form');
        if (form && win.toggleButtons) win.toggleButtons(form, false);
        if (pc.refreshCxtabHistoryFiles) pc.refreshCxtabHistoryFiles(null);
      } finally { restore(); }
    }
    function restore() {
      if (pc._onExecuteCxtab === direct) pc._onExecuteCxtab = original;
    }
    pc._onExecuteCxtab = direct;
    req.restore.push(restore);
  }

  function watchCommand(win, req) {
    var pc = win.pc;
    if (!pc) return;
    var execute = pc.executeCommandEvent;
    var controller = win.Controller;
    if (typeof execute !== 'function' || !controller || typeof controller.handle !== 'function') {
      return watchDirectCallback(win, pc, req);
    }
    function restore() {
      if (pc.executeCommandEvent === run) pc.executeCommandEvent = execute;
    }
    function run(evt) {
      if (!evt || evt.command !== 'ExecuteCxtab' || evt.filetype !== 'cub' ||
          (req.template && String(evt.cxtab) !== req.template)) return execute.apply(this, arguments);
      restore();
      var handle = controller.handle;
      function send(payload, callback) {
        if (typeof callback === 'function') {
          arguments[1] = interceptResult(win, req, callback);
        }
        return handle.apply(this, arguments);
      }
      try {
        controller.handle = send;
        return execute.apply(this, arguments);
      } finally {
        if (controller.handle === send) controller.handle = handle;
      }
    }
    pc.executeCommandEvent = run;
    req.restore.push(restore);
  }

})();

// Run the viewer and download logic in Chrome's isolated world, once per frame.
(function () {
  'use strict';

  function looksLikeBurgeon() {
    var path = (location.pathname || '').toLowerCase();
    if (path.indexOf('/ssv/') !== -1 || path.indexOf('/nds/') !== -1 || path.indexOf('/cxtab/') !== -1 || path.indexOf('/c/portal') !== -1) {
      return true;
    }
    try {
      if (window.top && window.top !== window) {
        var topPath = (window.top.location.pathname || '').toLowerCase();
        if (topPath.indexOf('/nds/') !== -1 || topPath.indexOf('/cxtab/') !== -1) return true;
      }
    } catch (e) {}
    return !!(
      document.getElementById('portal-content') ||
      document.getElementById('rpt-sbtns') ||
      document.getElementById('history_files') ||
      document.getElementById('rep_templet') ||
      document.querySelector('a[href*="CXR_" i], [onclick*="doReportOnSelection" i]')
    );
  }

  if (!looksLikeBurgeon()) return;
  if (window.__BURGEON_WEBVIEWER_LOADED__) return;
  window.__BURGEON_WEBVIEWER_LOADED__ = true;

  var HOST_ID = 'bj-webviewer-host';
  var IFRAME_ID = 'bj-webviewer-iframe';
  var BTN_ID = 'bj-btn-online-view';

  var activeViewerDoc = null;
  var iframeReady = false;
  var pendingMessages = [];
  var isFullscreen = false;
  var feedbackTimer;
  function feedback(text, error) {
    var label = document.getElementById('bj-open-status');
    if (!label) {
      label = document.createElement('div');
      label.id = 'bj-open-status';
      label.setAttribute('role', 'status');
      label.style.cssText = 'position:fixed!important;right:12px;top:12px;z-index:2147483647!important;padding:9px 14px;border-radius:5px;color:white!important;font:13px/1.6 sans-serif;max-width:440px;cursor:pointer';
      label.onclick = function () { label.remove(); };
      document.body.appendChild(label);
    }
    label.style.background = error ? '#ac2525' : '#1556ab';
    label.textContent = '在线查看 · 网页版 · ' + text;
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(function () { label.remove(); }, error ? 20000 : 4000);
  }

  function injectHostStyles(doc) {
    if (!doc || doc.getElementById('bj-webviewer-host-style')) return;
    var style = doc.createElement('style');
    style.id = 'bj-webviewer-host-style';
    style.textContent =
      '.bj-online-btn {' +
      '  display: inline-block !important; padding: 2px 10px !important; margin: 0 4px !important;' +
      '  background: #1d4ed8 !important; color: #ffffff !important; border: 1px solid #1e40af !important;' +
      '  border-radius: 3px !important; font-size: 12px !important; line-height: 20px !important;' +
      '  cursor: pointer !important; vertical-align: middle !important; text-decoration: none !important;' +
      '  font-weight: 500 !important; height: auto !important; width: auto !important;' +
      '}' +
      '.bj-online-btn:hover { background: #1e40af !important; }' +
      '.bj-history-open-btn {' +
      '  display: inline-block !important; margin-left: 8px !important; padding: 1px 7px !important;' +
      '  background: #eff6ff !important; color: #1d4ed8 !important; border: 1px solid #93c5fd !important;' +
      '  border-radius: 3px !important; font-size: 11px !important; line-height: 16px !important;' +
      '  cursor: pointer !important; text-decoration: none !important; vertical-align: middle !important;' +
      '}' +
      '.bj-history-open-btn:hover { background: #dbeafe !important; }' +
      '#' + HOST_ID + ' {' +
      '  margin: 10px 8px 16px 8px; border: 1px solid #cbd5e1; border-radius: 6px;' +
      '  background: #fff; box-shadow: 0 2px 10px rgba(15,23,42,0.08);' +
      '  overflow: hidden; position: relative; height: 640px; min-height: 360px;' +
      '  resize: vertical; clear: both; box-sizing: border-box; min-width: 0; contain: inline-size;' +
      '}' +
      '#' + HOST_ID + '.bj-fullscreen {' +
      '  position: fixed !important; top: 0 !important; left: 0 !important;' +
      '  right: 0 !important; bottom: 0 !important; width: 100% !important; max-width: none !important;' +
      '  height: 100vh !important; margin: 0 !important; border-radius: 0 !important;' +
      '  z-index: 999999 !important; resize: none !important;' +
      '}' +
      '#' + IFRAME_ID + ' { width: 100%; height: 100%; border: none; display: block; }';
    (doc.head || doc.documentElement).appendChild(style);
  }

  function getViewerIframe() {
    var doc = activeViewerDoc || document;
    var ifr = doc.getElementById(IFRAME_ID);
    if (!ifr && doc !== document) ifr = document.getElementById(IFRAME_ID);
    return ifr;
  }

  function postToViewer(msg, transferables) {
    if (msg.type === 'SET_STATUS' || msg.type === 'SET_ERROR') feedback(msg.text, msg.type === 'SET_ERROR');
    if (msg.type === 'LOAD_CUS_BUFFER') feedback('收到文件，正在解析…');
    msg.target = 'bj-webviewer';
    var ifr = getViewerIframe();
    if (ifr && ifr.contentWindow && iframeReady) {
      ifr.contentWindow.postMessage(msg, ifr.__bjOrigin, transferables || []);
    } else {
      pendingMessages.push({ msg: msg, transferables: transferables || [] });
    }
  }

  function flushPendingMessages() {
    var ifr = getViewerIframe();
    if (!ifr || !ifr.contentWindow) return;
    while (pendingMessages.length > 0) {
      var item = pendingMessages.shift();
      ifr.contentWindow.postMessage(item.msg, ifr.__bjOrigin, item.transferables);
    }
  }

  // The legacy portal can be wider than the screen. Keep horizontal scrolling
  // inside the viewer and never auto-pan the portal or its navigation.
  function positionViewer(host, reveal) {
    if (!host.isConnected || !host.getClientRects().length || host.classList.contains('bj-fullscreen')) return;
    var rect = host.getBoundingClientRect();
    var x = rect.left, y = rect.top, limit = Infinity;
    var node = host, win = host.ownerDocument.defaultView;
    while (win) {
      var doc = win.document;
      for (var p = node.parentElement; p && p !== doc.scrollingElement; p = p.parentElement) {
        var style = win.getComputedStyle(p);
        if (style.overflowX === 'visible' && (!reveal || style.overflowY === 'visible')) continue;
        var box = p.getBoundingClientRect();
        if (style.overflowX !== 'visible') limit = Math.min(limit, box.left + p.clientLeft + p.clientWidth - x);
        if (reveal && style.overflowY !== 'visible' && p.scrollHeight > p.clientHeight)
          y -= revealVertically(p, y - box.top - p.clientTop, rect.height, p.clientHeight);
      }
      var root = doc.scrollingElement || doc.documentElement;
      var viewport = doc.compatMode === 'BackCompat' ? doc.body : doc.documentElement;
      limit = Math.min(limit, viewport.clientWidth - x);
      if (reveal) y -= revealVertically(root, y, rect.height, viewport.clientHeight);
      try {
        node = win.frameElement;
        if (!node) break;
        var frame = node.getBoundingClientRect();
        x += frame.left + node.clientLeft;
        y += frame.top + node.clientTop;
        win = win.parent;
      } catch (e) { break; }
    }
    host.style.maxWidth = Math.max(0, Math.floor(limit - 8)) + 'px';
  }

  function revealVertically(container, top, height, available) {
    var before = container.scrollTop;
    var delta = top < 0 ? top : Math.min(top, Math.max(0, top + height - available));
    if (delta) container.scrollTop = before + Math.ceil(delta);
    return container.scrollTop - before;
  }

  function watchViewer(host) {
    var observer = new ResizeObserver(function () {
      if (!host.isConnected) return observer.disconnect();
      positionViewer(host, false);
    });
    observer.observe(host.parentElement);
    for (var w = host.ownerDocument.defaultView; w;) {
      observer.observe(w.document.documentElement);
      if (!w.frameElement) break;
      w = w.parent;
    }
    positionViewer(host, true);
  }

  function ensureViewerHost(targetDoc, anchorEl) {
    var doc = targetDoc || document;
    activeViewerDoc = doc;
    iframeReady = !!(doc.getElementById(IFRAME_ID) || {}).__bjReady;
    injectHostStyles(doc);

    var host = doc.getElementById(HOST_ID);
    if (host && doc.body && doc.body.contains(host)) {
      host.style.display = 'block';
      positionViewer(host, true);
      return host;
    }

    var url = location.origin + '/html/nds/cxtab/webviewer/viewer.html';
    iframeReady = false;
    host = doc.createElement('div');
    host.id = HOST_ID;
    // Leave room for the portal header and history. Nested reports can have
    // a taller viewport than the outer browser window.
    var available = doc.defaultView.innerHeight;
    try { available = Math.min(available, doc.defaultView.top.innerHeight); } catch (e) {}
    if (available < 840) host.style.height = Math.max(360, available - 200) + 'px';

    var ifr = doc.createElement('iframe');
    ifr.id = IFRAME_ID;
    ifr.src = url;
    ifr.__bjOrigin = location.origin;
    host.appendChild(ifr);
    setTimeout(function () {
      if (ifr.isConnected && !ifr.__bjReady && host.style.display !== 'none')
        feedback('查看器未启动，请检查服务器静态资源。', true);
    }, 6000);

    var hist = doc.getElementById('history_files');
    var portalContent = doc.getElementById('portal-content');
    if (hist && hist.parentNode) {
      if (hist.nextSibling) hist.parentNode.insertBefore(host, hist.nextSibling);
      else hist.parentNode.appendChild(host);
    } else if (anchorEl) {
      var tableAncestor = anchorEl.closest ? anchorEl.closest('table') : null;
      var mountAfter = tableAncestor || anchorEl.parentNode;
      if (mountAfter && mountAfter.parentNode && mountAfter.parentNode.tagName !== 'TABLE') {
        if (mountAfter.nextSibling) mountAfter.parentNode.insertBefore(host, mountAfter.nextSibling);
        else mountAfter.parentNode.appendChild(host);
      } else if (portalContent) {
        portalContent.appendChild(host);
      } else {
        doc.body.appendChild(host);
      }
    } else if (portalContent) {
      portalContent.appendChild(host);
    } else {
      doc.body.appendChild(host);
    }

    watchViewer(host);
    return host;
  }

  function getCurrentReportTitle(doc) {
    var sel = (doc || document).getElementById('rep_templet');
    if (sel && sel.options && sel.selectedIndex >= 0) {
      return (sel.options[sel.selectedIndex].text || '').replace(/^\s+|\s+$/g, '');
    }
    return '';
  }

  // Keep one active request. A late callback must never replace a newer report.
  var activeRequest = null;
  function cancelRequest() {
    if (!activeRequest) return;
    var old = activeRequest;
    activeRequest = null;
    clearTimeout(old.timer);
    old.controller.abort();
    old.restore.forEach(function (fn) { fn(); });
    pendingMessages.length = 0;
  }

  function beginRequest(doc, anchor) {
    cancelRequest();
    if (!ensureViewerHost(doc, anchor)) return null;
    var req = activeRequest = {
      doc: doc, title: getCurrentReportTitle(doc), restore: [],
      controller: new AbortController(), downloading: false
    };
    req.timer = setTimeout(function () {
      fail(req, '未收到本次报表文件。请查看历史列表，点击对应文件旁的「在线打开」。');
    }, 120000);
    return req;
  }

  function fail(req, message) {
    if (req !== activeRequest) return;
    cancelRequest();
    postToViewer({ type: 'SET_ERROR', text: message });
  }

  function localUrl(raw, base) {
    var url = new URL(raw.replace(/&amp;/gi, '&'), base);
    if (url.origin !== window.location.origin || !/^https?:$/.test(url.protocol)) {
      throw new Error('报表链接与当前伯俊站点不同，请通过原链接下载后用「打开本地 .cus」。');
    }
    return url.href;
  }

  function reportName(text) {
    var m = String(text || '').match(/CXR_[\w-]+\.cus\b/i);
    return m && m[0];
  }

  function fileUrl(name, base) {
    return localUrl('/servlets/binserv/GetWFile?cd=attachment&filename=' + encodeURIComponent(name), base);
  }

  // Use a real link when present. A bare file name in onclick is an argument,
  // not a relative URL next to index.jsp. Never execute the page's script text.
  function linkInText(text, base) {
    var quoted = /['"]([^'"\r\n]*(?:GetWFile\b|\.cus\b)[^'"\r\n]*)['"]/gi;
    var match, fallback;
    while ((match = quoted.exec(text))) {
      var value = match[1].replace(/^\s+|\s+$/g, '');
      if (/^(?:javascript:|data:|<)/i.test(value) || /[<>]/.test(value)) continue;
      if (/GetWFile\b/i.test(value) && !/[\s()]/.test(value)) return localUrl(value, base);
      if (/\.cus\b/i.test(value) && /[/?]/.test(value)) fallback = value;
    }
    if (fallback) return localUrl(fallback, base);
    var name = reportName(text);
    return name ? fileUrl(name, base) : null;
  }

  async function download(req, rawUrl, base) {
    if (req !== activeRequest || req.downloading) return;
    req.downloading = true;
    clearTimeout(req.timer);
    req.timer = setTimeout(function () { fail(req, '下载报表超时，请在历史列表中重试。'); }, 60000);
    try {
      var url = localUrl(rawUrl, base);
      for (var step = 0; step < 3; step++) {
        var name = reportName(url) || 'report.cus';
        postToViewer({ type: 'SET_STATUS', text: '正在读取 ' + name + ' …' });
        var response = await nativeFetch(url, {
          credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: req.controller.signal
        });
        if (!response.ok) throw new Error('获取报表失败 (HTTP ' + response.status + ')，请检查登录状态和报表权限。');
        var buffer = await response.arrayBuffer();
        if (req !== activeRequest) return;
        var bytes = new Uint8Array(buffer);
        if ((bytes[0] === 0x37 && bytes[1] === 0x7a) || (bytes[0] === 0x53 && bytes[1] === 0x51)) {
          cancelRequest();
          postToViewer({ type: 'LOAD_CUS_BUFFER', buffer: buffer, fileName: name, title: req.title }, [buffer]);
          return;
        }
        var html = new TextDecoder().decode(bytes);
        if (/type\s*=\s*["']?password|登录|no permission|没有权限/i.test(html)) {
          throw new Error('返回了登录页或权限提示，请确认伯俊登录状态及报表权限。');
        }
        var next = linkInText(html, response.url || url);
        if (!next || next === url) break;
        url = next;
      }
      throw new Error('返回内容中没有可读取的报表文件，请从历史记录「在线打开」或「打开本地 .cus」。');
    } catch (e) {
      fail(req, e.message || String(e));
    }
  }

  window.addEventListener('bj-cub-result', function (ev) {
    var req = activeRequest;
    if (!req || !req.before || req.downloading || !ev.detail) return;
    if (ev.detail.url) download(req, ev.detail.url, document.baseURI);
    else fail(req, ev.detail.error || '未收到报表地址');
  });

  function startQuery(win, doc, cubeBtn) {
    if (activeRequest && activeRequest.doc === doc && !activeRequest.downloading) {
      feedback('正在等待查询返回，可关闭查看器后重试。');
      return;
    }
    var req = beginRequest(doc, cubeBtn);
    if (!req) return;
    var sel = doc.getElementById('rep_templet');
    req.template = sel && sel.value;
    req.before = historyEntries(doc).map(function (item) { return item.name; });
    postToViewer({ type: 'SET_STATUS', text: '正在按当前条件向伯俊服务器查询报表…' });
    try {
      req.restore.push(function () { win.dispatchEvent(new CustomEvent('bj-cub-stop')); });
      win.dispatchEvent(new CustomEvent('bj-cub-start', {detail:req.template}));
      if (activeRequest !== req) return;
      cubeBtn.click();
    } catch (e) {
      fail(req, '触发查询失败：' + (e.message || e));
    }
  }

  function findCubeButtonInDoc(doc) {
    if (!doc || !doc.body) return null;
    // 1. Direct match by onclick calling doReportOnSelection(...,'cub')
    var allClickable = doc.querySelectorAll('input, button, a, span, div, td, li');
    for (var i = 0; i < allClickable.length; i++) {
      var el = allClickable[i];
      if (el.id === BTN_ID) continue;
      var oc = el.getAttribute('onclick') || '';
      var href = el.getAttribute('href') || '';
      if (/doReportOnSelection\([^)]*['"]cub['"]/i.test(oc) || /doReportOnSelection\([^)]*['"]cub['"]/i.test(href)) {
        return el;
      }
    }
    // 2. Match by exact button label "多维数据表" on leaf/near-leaf interactive elements
    for (var j = 0; j < allClickable.length; j++) {
      var el2 = allClickable[j];
      if (el2.id === BTN_ID) continue;
      if (el2.children && el2.children.length > 2) continue;
      var txt = (el2.value || el2.textContent || '').replace(/\s+/g, '');
      if (txt === '多维数据表') {
        var clickableAncestor = el2.closest ? el2.closest('a, button, input, [onclick]') : null;
        return clickableAncestor || el2;
      }
    }
    return null;
  }

  function injectReportButtonInDoc(win, doc) {
    if (!doc || !doc.body || doc.getElementById(BTN_ID)) return;
    var cubeBtn = findCubeButtonInDoc(doc);
    if (!cubeBtn) return;

    injectHostStyles(doc);

    var onlineBtn = doc.createElement('a');
    onlineBtn.href = 'javascript:void(0)';
    onlineBtn.id = BTN_ID;
    onlineBtn.textContent = '在线查看';
    onlineBtn.className = 'bj-online-btn';
    onlineBtn.title = '在当前页面直接在线多维透视，无需下载 .cus 或安装控件';

    onlineBtn.textContent = '在线查看 · 网页版';

    // If cubeBtn is inside a <td> or <li> that only wraps this button, still insert right after cubeBtn cleanly
    if (cubeBtn.parentNode) {
      var pTag = (cubeBtn.parentNode.tagName || '').toUpperCase();
      if (pTag === 'LI' && cubeBtn.parentNode.parentNode) {
        var li = doc.createElement('li');
        li.style.display = 'inline-block';
        li.appendChild(onlineBtn);
        if (cubeBtn.parentNode.nextSibling) cubeBtn.parentNode.parentNode.insertBefore(li, cubeBtn.parentNode.nextSibling);
        else cubeBtn.parentNode.parentNode.appendChild(li);
      } else {
        if (cubeBtn.nextSibling) cubeBtn.parentNode.insertBefore(onlineBtn, cubeBtn.nextSibling);
        else cubeBtn.parentNode.appendChild(onlineBtn);
      }
    }
  }

  function historyEntries(doc) {
    var root = doc.getElementById('history_files') || doc.body;
    if (root === doc.body && !doc.getElementById(BTN_ID) && !doc.querySelector('a[href*=".cus" i], [onclick*=".cus" i]')) return [];
    var candidates = root.querySelectorAll(root === doc.body
      ? 'a, [onclick], font, span, td, li, div, b, strong, u, label'
      : '*');
    var items = [], seen = [];
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.id === BTN_ID || el.id === 'bj-open-status' || el.classList.contains('bj-history-open-btn')) continue;
      // Skip table/container text that would combine several report rows.
      var directText = '';
      for (var node = el.firstChild; node; node = node.nextSibling) {
        if (node.nodeType === 3) directText += node.nodeValue;
      }
      var link = el.closest('a, [onclick]') || el;
      if (/^(TR|TBODY|TABLE)$/.test(link.tagName)) link = el.closest('td') || el;
      var href = link.getAttribute('href') || '';
      var code = href + ' ' + (link.getAttribute('onclick') || '');
      var name = reportName(directText) || reportName(code);
      if (!name && !/\.cus\b/i.test(code)) continue;
      if (seen.indexOf(link) >= 0) continue;
      var url;
      try {
        if (/^(?!\s*(?:javascript:|#)).+/i.test(href) && (name || /GetWFile|\.cus\b|\.jsp\?/i.test(href))) {
          url = localUrl(href, doc.baseURI);
        } else {
          url = linkInText(code, doc.baseURI) || (name && fileUrl(name, doc.baseURI));
        }
      } catch (e) { continue; }
      if (!url) continue;
      seen.push(link);
      items.push({ el: link, name: name || url, url: url });
    }
    return items;
  }

  function injectHistoryOpenButtonsInDoc(win, doc) {
    var items = historyEntries(doc);
    items.forEach(function (item) {
      var link = item.el;
      var btn = link.nextElementSibling;
      if (!btn || !btn.classList.contains('bj-history-open-btn')) btn = link.querySelector(':scope > .bj-history-open-btn');
      if (!btn || !btn.isConnected) {
        injectHostStyles(doc);
        btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'bj-history-open-btn';
        btn.textContent = '在线打开';
        btn.title = '在本页打开这份历史报表';
        if (/^(TD|LI|DIV)$/.test(link.tagName)) link.appendChild(btn);
        else link.parentNode.insertBefore(btn, link.nextSibling);
      }
      btn.dataset.url = item.url;
      link.title = '点击在线预览，Ctrl + 点击保留原下载';
    });

    // Some portals update only the history DOM. Never pick an existing report,
    // a different template, or one of several newly appearing files.
    var req = activeRequest;
    if (!req || req.doc !== doc || req.downloading || !req.before || !req.template) return;
    var sel = doc.getElementById('rep_templet');
    if (!sel || sel.value !== req.template) return;
    var fresh = items.filter(function (item) {
      return req.before.indexOf(item.name) < 0 && item.name.split('_')[1] === req.template;
    });
    if (fresh.length === 1 && req.before.length) download(req, fresh[0].url, doc.baseURI);
    if (fresh.length === 1 && !req.before.length) fail(req, '请确认历史文件名，点击对应的「在线打开」。');
    if (fresh.length > 1) fail(req, '同时出现多份报表，请在历史记录中选择本次文件「在线打开」。');
  }

  // Capture clicks before the portal's inline download handler. Resolve the live
  // link again because BOS replaces history rows and may clone the toolbar.
  window.addEventListener('click', function (ev) {
    if (ev.button !== 0 || ev.ctrlKey || ev.shiftKey || ev.metaKey || ev.altKey) return;
    var el = ev.target;
    if (!el || !el.closest) return;
    var query = el.closest('#' + BTN_ID);
    var btn = el.closest('.bj-history-open-btn');
    var item;
    if (!query && !btn) {
      if (!el.closest('#history_files, a, [onclick]')) return;
      item = historyEntries(document).find(function (x) {
        return x.el === el || x.el.contains(el);
      });
      if (!item) return;
    }
    ev.preventDefault();
    ev.stopImmediatePropagation();
    feedback('已接收点击…');
    try {
      if (query) {
        var cube = findCubeButtonInDoc(document);
        if (!cube || cube.disabled) throw new Error('多维数据表按钮暂不可用');
        startQuery(window, document, cube);
      } else {
        var req = beginRequest(document, btn || item.el);
        if (req) download(req, btn ? btn.dataset.url : item.url, document.baseURI);
      }
    } catch (err) {
      cancelRequest();
      feedback('启动失败，' + err.message, true);
    }
  }, true);
  window.addEventListener('message', handleMessage);
  new MutationObserver(scheduleScan).observe(document.documentElement, {childList:true, subtree:true});

  function handleMessage(ev) {
    var msg = ev.data;
    if (!msg || msg.source !== 'bj-webviewer') return;
    var viewer = getViewerIframe();
    if (!viewer || ev.source !== viewer.contentWindow || ev.origin !== viewer.__bjOrigin) return;
    if (msg.type === 'VIEWER_READY') {
      viewer.__bjReady = true;
      iframeReady = true;
      flushPendingMessages();
    } else if (msg.type === 'TOGGLE_FULLSCREEN') {
      var doc = activeViewerDoc || document;
      var host = doc.getElementById(HOST_ID);
      if (!host) return;
      isFullscreen = !isFullscreen;
      host.classList.toggle('bj-fullscreen', isFullscreen);
      if (!isFullscreen) positionViewer(host, true);
      postToViewer({ type: 'SET_FULLSCREEN_STATE', fullscreen: isFullscreen });
    } else if (msg.type === 'CLOSE_VIEWER') {
      cancelRequest();
      var doc2 = activeViewerDoc || document;
      var host2 = doc2.getElementById(HOST_ID);
      if (host2) {
        isFullscreen = false;
        host2.classList.remove('bj-fullscreen');
        host2.style.display = 'none';
      }
    }
  }


  var scanTimer = null;
  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(function () {
      scanTimer = null;
      injectReportButtonInDoc(window, document);
      injectHistoryOpenButtonsInDoc(window, document);
    }, 150);
  }

  console.log('[BurgeonWebViewer] 1.1.0 已激活');
  scheduleScan();
  setInterval(scheduleScan, 1500);
})();

})();
