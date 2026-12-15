
// BOS report viewer 1.1.1
; (function () {
  if (!/\/html\/nds\/portal\/ssv\/index\.jsp$/i.test(location.pathname) ||
      !window.ResizeObserver || window.__bjPortalBoot) return;
  window.__bjPortalBoot = true;
  function attach(doc) {
    if (!doc || !doc.documentElement || doc.__bjServerBoot ||
        /\/cxtab\/webviewer\//i.test(doc.location.pathname)) return;
    doc.__bjServerBoot = true;
    function child(node) {
      if (!node || !/^(IFRAME|FRAME)$/.test(node.tagName)) return;
      try {
        var inner = node.contentDocument;
        if (inner && inner.location.origin === location.origin &&
            /^\/html\/nds\//i.test(inner.location.pathname)) attach(inner);
      } catch (e) {}
    }
    doc.addEventListener('load', function (ev) { child(ev.target); }, true);
    var frames = doc.querySelectorAll('iframe,frame');
    for (var i=0;i<frames.length;i++) child(frames[i]);
    var s = doc.createElement('script');
    s.src = '/html/nds/cxtab/webviewer/loader.js?v=1.1.1';
    (doc.head || doc.documentElement).appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',function(){ attach(document); });
  else attach(document);
})();
