/* TH / EN switch (2026-12-16). The app is written in Thai; in EN mode this script swaps every Thai text run on screen
   for its English from lib/i18n-en.js: text, tooltips, placeholders, pop-ups, printed pages, 3D canvas labels.
   Data stays as typed (job remarks, names); CSV exports stay as they are. Choice kept per PC in localStorage resLangV1.
   Load order in <head>: lib/i18n-en.js, then this file. */
(function(){
  const KEY = 'resLangV1';
  let lang = 'th';
  try { lang = localStorage.getItem(KEY) === 'en' ? 'en' : 'th'; } catch {}
  window.RS_LANG = lang;
  window.rsSetLang = l => { try { localStorage.setItem(KEY, l === 'en' ? 'en' : 'th'); } catch {} location.reload(); };
  document.documentElement.lang = lang;

  /* the TH/EN button (#langBtn): its label is always in the other language, so it is skipped by the translator */
  function wireBtn(){
    document.querySelectorAll('#langBtn, [data-langbtn]').forEach(b => {
      b.setAttribute('data-noi18n', '');
      b.title = lang === 'en' ? 'เปลี่ยนเป็นภาษาไทย' : 'Switch to English';
      const s = b.querySelector('span') || b; s.textContent = lang === 'en' ? 'ภาษาไทย' : 'English';
      if (!b.dataset.langWired){ b.dataset.langWired = '1'; b.addEventListener('click', () => window.rsSetLang(lang === 'en' ? 'th' : 'en')); }
    });
  }
  document.addEventListener('DOMContentLoaded', wireBtn);
  if (lang !== 'en') return;

  const D = window.RS_I18N_EN || {};
  const TH = /[฀-๿]/;
  const RUN = /[฀-๿][฀-๿0-9 ]*[฀-๿]|[฀-๿]/g;
  const missing = new Set(); window.__i18nMissing = missing;   /* Thai runs seen with no English: check in the console */
  function tRun(r){
    if (Object.prototype.hasOwnProperty.call(D, r)) return D[r];
    const parts = r.split(/( +|\d+)/);
    if (parts.length > 1) return parts.map(p => TH.test(p) ? tRun(p) : p).join('');
    missing.add(r); return r;
  }
  const word = c => !!c && /[A-Za-z0-9)\]]/.test(c);
  const PH = (window.RS_I18N_EN_PHRASES || []).slice().sort((x, y) => y[0].length - x[0].length);
  function tr(s){
    if (typeof s !== 'string' || !TH.test(s)) return s;
    for (const [k, v] of PH) if (s.includes(k)) s = s.split(k).join(v);
    return s.replace(RUN, (m, at, all) => {
      let t = tRun(m);
      if (t === m) return m;
      if (t && word(all[at - 1]) && /^[A-Za-z0-9(]/.test(t)) t = ' ' + t;
      if (t && word(all[at + m.length]) && /[A-Za-z0-9.)]$/.test(t)) t = t + ' ';
      return t;
    }).replace(/\b(Job|Position|Tray|Rack|SN|Store|row|file|page|position|job|tray) this\b/g, 'this $1');   /* Thai puts "this" after the noun */
  }
  window.rsTr = tr;

  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT']);
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-light', 'data-label', 'data-tip'];
  const skipEl = el => !el || SKIP.has(el.nodeName) || el.isContentEditable || (el.closest && el.closest('[data-noi18n]'));
  function doText(n){
    const v = n.nodeValue; if (!v || !TH.test(v) || skipEl(n.parentElement)) return;
    const t = tr(v); if (t !== v) n.nodeValue = t;
  }
  function doAttrs(el){
    for (const a of ATTRS){ const v = el.getAttribute(a); if (v && TH.test(v)){ const t = tr(v); if (t !== v) el.setAttribute(a, t); } }
    if (el.nodeName === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) && TH.test(el.value)) el.value = tr(el.value);
  }
  function doTree(root){
    if (root.nodeType === 3) return doText(root);
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1){ if (skipEl(root)) return; doAttrs(root); }
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())){ if (n.nodeType === 3) doText(n); else if (!SKIP.has(n.nodeName)) doAttrs(n); }
  }
  function watch(doc){
    doTree(doc.documentElement || doc);
    new MutationObserver(list => {
      for (const m of list){
        if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes'){ if (!skipEl(m.target)) doAttrs(m.target); }
        else m.addedNodes.forEach(doTree);
      }
    }).observe(doc.documentElement || doc, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  watch(document);
  document.addEventListener('DOMContentLoaded', () => doTree(document.documentElement));

  /* pop-ups */
  ['alert', 'confirm'].forEach(f => { const o = window[f]; window[f] = m => o.call(window, tr(String(m == null ? '' : m))); });
  { const o = window.prompt; window.prompt = (m, d) => o.call(window, tr(String(m == null ? '' : m)), d); }
  /* 3D labels and other canvas text */
  { const P = CanvasRenderingContext2D.prototype;
    ['fillText', 'strokeText'].forEach(f => { const o = P[f]; P[f] = function(t, ...a){ return o.call(this, tr(String(t)), ...a); }; });
    const m = P.measureText; P.measureText = function(t){ return m.call(this, tr(String(t))); }; }
  /* printed pages and reports opened in a new window */
  { const o = window.open;
    window.open = function(...a){
      const w = o.apply(window, a);
      try {
        if (w && w.document){
          const d = w.document, dw = d.write.bind(d), dl = d.writeln.bind(d);
          d.write = (...s) => dw(...s.map(x => tr(String(x))));
          d.writeln = (...s) => dl(...s.map(x => tr(String(x))));
          [60, 400, 1200].forEach(ms => setTimeout(() => { try { doTree(w.document.documentElement); } catch {} }, ms));
        }
      } catch {}
      return w;
    };
  }
  /* desktop notifications */
  if (window.Notification){
    const N = window.Notification;
    const W = function(t, o){ return new N(tr(String(t)), o && o.body ? Object.assign({}, o, { body: tr(String(o.body)) }) : o); };
    W.prototype = N.prototype;
    Object.defineProperty(W, 'permission', { get: () => N.permission });
    W.requestPermission = (...a) => N.requestPermission(...a);
    window.Notification = W;
  }
})();
