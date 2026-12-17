/* Resonance Store · animated lab logo (2026-12-16, same idea as HSA MRB STORAGE)
   Finds every .logo.lab and puts an SVG in it: a glowing line + comet trace the ∞ ribbon, the logo picture
   floods in with a light burst + ring, then a shine sweeps across every few seconds. Hover replays it.
   The ∞ centre-line was fitted to the logo picture (200 x 128): lemniscate cx 105, cy 63.5, a 83, y-scale 1.2
   (120 of 120 sample points land on the blue ribbon). The picture itself still comes from styles.css.
   Reduced-motion users see the finished logo. */
(function(){
  var n = 0;
  var D = (function(){
    var p = [], cx = 105, cy = 63.5, a = 83, sy = 1.2;
    for (var i = 0; i <= 160; i++){
      var t = Math.PI / 2 + i / 160 * 2 * Math.PI, d = 1 + Math.sin(t) * Math.sin(t);
      p.push((i ? 'L' : 'M') + (cx + a * Math.cos(t) / d).toFixed(1) + ' ' + (cy + sy * a * Math.sin(t) * Math.cos(t) / d).toFixed(1));
    }
    return p.join(' ') + ' Z';
  })();
  function svg(id, href){
    return '<svg class="lg-svg" viewBox="0 0 200 128" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">'
      + '<defs><linearGradient id="lgS' + id + '" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
      + '<mask id="lgM' + id + '" style="mask-type:alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="128"><image href="' + href + '" width="200" height="128"/></mask></defs>'
      + '<ellipse class="lg-ring" cx="105" cy="64" rx="70" ry="44"/>'
      + '<image class="lg-fill" href="' + href + '" width="200" height="128"/>'
      + '<g mask="url(#lgM' + id + ')"><rect class="lg-shine" x="-90" y="-20" width="60" height="170" fill="url(#lgS' + id + ')"/></g>'
      + '<path class="lg-line" d="' + D + '" pathLength="1"/>'
      + '<path class="lg-comet" d="' + D + '" pathLength="1"/>'
      + '</svg>';
  }
  function play(el){ el.classList.remove('lg-play'); void el.offsetWidth; el.classList.add('lg-play'); }
  function init(){
    var els = document.querySelectorAll('.logo.lab');
    for (var i = 0; i < els.length; i++){
      var el = els[i]; if (el.querySelector('.lg-svg')) continue;
      var m = /url\(["']?(.*?)["']?\)/.exec(getComputedStyle(el).backgroundImage || '');
      if (!m) continue;                                   /* no picture: leave the logo as it is */
      el.insertAdjacentHTML('afterbegin', svg(++n, m[1])); el.classList.add('lg-anim');
      (function(e){ setTimeout(function(){ play(e); }, 60); var last = 0; e.addEventListener('mouseenter', function(){ var t = Date.now(); if (t - last > 2600){ last = t; play(e); } }); })(el);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
