/* RS-SOFT3D 1 · 3D without WebGL (2026-12-29)
   Company Edge blocks WebGL, so three.js cannot draw. When (and only when) WebGL is missing, THREE.WebGLRenderer is replaced by
   this CPU renderer: same scene, same clicks, drawn with a depth buffer into an ordinary 2D canvas. No cast shadows / reflections.
   PCs with WebGL are not affected. Test on any PC: localStorage.setItem('rsSoft3d','1') and reload.
   This text is appended to lib/three.min.js by tools/add_soft3d.py; edit it here, then run that script. */
(function(){
  'use strict';
  const T = typeof THREE !== 'undefined' ? THREE : null;
  if (!T || T.__soft3d) return;
  let force = false; try { force = localStorage.getItem('rsSoft3d') === '1'; } catch (e) {}
  const hasGL = () => {
    try {
      const c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!g) return false;
      const x = g.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
      return true;
    } catch (e) { return false; }
  };
  if (!force && hasGL()) return;
  T.__soft3d = true;

  /* colour tables: sRGB byte -> linear, linear -> byte (sRGB or as is) */
  const S2L = new Float32Array(256), RAWL = new Float32Array(256), ENC = new Uint8Array(4097), RAW = new Uint8Array(4097);
  for (let i = 0; i < 256; i++){ const c = i / 255; RAWL[i] = c; S2L[i] = c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  for (let i = 0; i <= 4096; i++){ const c = i / 4096; RAW[i] = Math.round(255 * c); ENC[i] = Math.round(255 * (c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); }
  const lut = (L, v) => L[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096) | 0];

  /* textures: pixels + half-size copies for far surfaces */
  const texCache = new WeakMap();
  function texOf(t){
    const im = t.image; if (!im || !im.width) return null;
    let c = texCache.get(t); if (c && c.v === t.version && c.im === im) return c;
    const lv = []; let w = im.width, h = im.height, src = im;
    try {
      for (let k = 0; k < 12; k++){
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(src, 0, 0, w, h); lv.push({ w, h, d: g.getImageData(0, 0, w, h).data }); src = cv;
        if (w < 5 && h < 5) break;
        w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
      }
    } catch (e) { return null; }
    c = { v: t.version, im, lv }; texCache.set(t, c); return c;
  }

  /* typing comes first: no new picture until 0.7 s after the last key in a field (walk mode keys are not in a field, so they still work) */
  let typedAt = -1e9;
  const typing = e => { const t = e.target; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')) && t.type !== 'range') typedAt = performance.now(); };
  ['keydown', 'input'].forEach(k => window.addEventListener(k, typing, true));

  function SoftRenderer(p){
    p = p || {};
    const self = this, canvas = p.canvas || document.createElement('canvas');
    if (!p.canvas) canvas.style.display = 'block';
    const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('no 2D canvas');
    const buf = document.createElement('canvas'), bctx = buf.getContext('2d');
    const clearC = new T.Color(0); let clearA = p.alpha ? 0 : 1;
    let ratio = 1, cssW = canvas.width || 300, cssH = canvas.height || 150;
    let W = 0, H = 0, img = null, px = null, zb = null;
    let scale = 0.75, lastSig = 0, same = 0, fine = false, cost = 0, doneAt = 0, trail = 0;
    const none = () => {};

    /* the parts of the WebGLRenderer interface the apps touch */
    this.isWebGLRenderer = true; this.isSoftRenderer = true; this.domElement = canvas;
    this.autoClear = true; this.sortObjects = true; this.outputEncoding = T.LinearEncoding; this.toneMapping = 0; this.toneMappingExposure = 1;
    this.shadowMap = { enabled: false, autoUpdate: true, needsUpdate: false, type: 1 }; this.xr = { enabled: false, isPresenting: false };
    this.capabilities = { isWebGL2: false, precision: 'highp', maxTextureSize: 4096, getMaxAnisotropy: () => 1 };
    this.info = { render: { calls: 0, triangles: 0, frame: 0 }, memory: {} }; this.debug = {};
    this.getContext = () => ctx;
    this.getPixelRatio = () => ratio; this.setPixelRatio = r => { if (r) ratio = r; };
    this.getSize = v => v.set(cssW, cssH); this.getDrawingBufferSize = v => v.set(canvas.width, canvas.height);
    this.setSize = (w, h, st) => {
      cssW = w; cssH = h;
      const cw = Math.max(1, Math.floor(w * ratio)), ch = Math.max(1, Math.floor(h * ratio));
      if (canvas.width !== cw || canvas.height !== ch){ canvas.width = cw; canvas.height = ch; lastSig = 0; if (img) ctx.drawImage(buf, 0, 0, cw, ch); /* keep the old picture until the next one is ready */ }
      if (st !== false){ canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; }
    };
    this.setClearColor = (c, a) => { clearC.set(c); if (a !== undefined) clearA = a; }; this.getClearColor = t => t.copy(clearC);
    this.setClearAlpha = a => { clearA = a; }; this.getClearAlpha = () => clearA;
    this.clear = this.setViewport = this.setScissor = this.setScissorTest = this.compile = this.setRenderTarget = this.forceContextLoss = this.resetState = none;
    this.getRenderTarget = () => null; this.dispose = () => clearTimeout(trail);
    this.setAnimationLoop = f => { const id = this._al = {}; if (f){ const k = t => { if (this._al === id){ f(t); requestAnimationFrame(k); } }; requestAnimationFrame(k); } };

    /* ---- what to draw, and a number that changes when anything visible changes (a still picture is not drawn again and again) ---- */
    let sg = 0;
    const mix = v => { sg = Math.imul(sg ^ ((v * 8191) | 0), 16777619); sg ^= sg >>> 13; };
    const mixA = (a, n) => { for (let i = 0; i < n; i++) mix(a[i]); };
    const mixC = c => { if (c){ mix(c.r); mix(c.g); mix(c.b); } };
    const list = [], lights = [], sph = new T.Sphere(), fr = new T.Frustum(), PV = new T.Matrix4(), MM = new T.Matrix4(), IM = new T.Matrix4(), v3 = new T.Vector3();
    function collect(o, cam){
      if (!o.visible) return;
      if (o.layers.test(cam.layers)){
        if (o.isLight){ lights.push(o); mixC(o.color); mix(o.intensity); mixA(o.matrixWorld.elements, 16); mixC(o.groundColor); }
        else if ((o.isMesh || o.isLine || o.isSprite || o.isPoints) && o.material) collectMesh(o);
      }
      const ch = o.children; for (let i = 0; i < ch.length; i++) collect(ch[i], cam);
    }
    function collectMesh(o){
      const g = o.geometry;
      if (!o.isSprite && g && o.frustumCulled && !o.isInstancedMesh){
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (!fr.intersectsSphere(sph.copy(g.boundingSphere).applyMatrix4(o.matrixWorld))) return;
      }
      mix(o.id); mixA(o.matrixWorld.elements, 16);
      if (o.isInstancedMesh){ mix(o.count); mix(o.instanceMatrix.version); if (o.instanceColor) mix(o.instanceColor.version); }
      if (g){ const pa = g.attributes.position; mix(g.id); if (pa) mix(pa.version || 0); mix(g.drawRange.start); mix(Math.min(1e5, g.drawRange.count)); }
      let tr = false;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]){
        if (!m) continue;
        mix(m.id); mix(m.visible ? 1 : 2); mix(m.opacity); mixC(m.color);
        if (m.emissive){ mixC(m.emissive); mix(m.emissiveIntensity || 0); }
        if (m.map){ mix(m.map.id); mix(m.map.version); mix(m.map.offset.x); mix(m.map.offset.y); }
        if (m.transparent) tr = true;
      }
      list.push({ o, tr, r: o.renderOrder, z: v3.setFromMatrixPosition(o.matrixWorld).applyMatrix4(PV).z });
    }

    /* ---- pixels ---- */
    let EN = RAW, fogOn = 0, fogA = 0, fogB = 0, fR = 0, fG = 0, fB = 0;
    function fogAt(w){
      if (fogOn === 2) return 1 - Math.exp(-fogA * fogA * w * w);
      const f = (w - fogA) / (fogB - fogA); return f <= 0 ? 0 : f >= 1 ? 1 : f * f * (3 - 2 * f);
    }
    function put(i, r, g, b, a, add){
      const j = i << 2, da = px[j + 3] / 255;
      if (add){
        if (da < 0.004){ px[j] = r; px[j + 1] = g; px[j + 2] = b; px[j + 3] = a * 255; return; }
        px[j] += r * a; px[j + 1] += g * a; px[j + 2] += b * a; return;
      }
      const oa = a + da * (1 - a); if (oa <= 0) return;
      const k = da * (1 - a) / oa, q = a / oa;
      px[j] = r * q + px[j] * k; px[j + 1] = g * q + px[j + 1] * k; px[j + 2] = b * q + px[j + 2] * k; px[j + 3] = oa * 255;
    }
    /* settings of the material being drawn */
    let mMat = null, mTex = null, mTL = S2L, mOp = 1, mAdd = false, mBlend = false, mTest = true, mWrite = true, mFog = false, mBias = 1, mAT = 0, mFlat = false, mRX = false, mRY = false, mFlip = true;
    function material(m){
      if (!m.visible) return false;
      const t = m.map ? texOf(m.map) : null;
      mMat = m; mTex = t; mOp = m.transparent ? m.opacity : 1; mAdd = m.blending === T.AdditiveBlending; mBlend = m.transparent || mAdd;
      mTest = m.depthTest; mWrite = m.depthWrite; mFog = !!(fogOn && m.fog); mAT = m.alphaTest || 0;
      mBias = m.polygonOffset ? 1 - 0.0004 * (m.polygonOffsetFactor || 0) : 1;
      if (t){
        const x = m.map; if (x.matrixAutoUpdate) x.updateMatrix();
        mTL = x.encoding === T.sRGBEncoding ? S2L : RAWL; mFlip = x.flipY !== false;
        mRX = x.wrapS !== T.ClampToEdgeWrapping; mRY = x.wrapT !== T.ClampToEdgeWrapping;
      }
      return mOp > 0.003;
    }
    /* one corner = x, y (screen), q = 1/w, r, g, b (linear colour x light), u, v */
    const A = new Float64Array(8), B = new Float64Array(8), C = new Float64Array(8), D = new Float64Array(8);
    function tri(a, b, c){
      const x0 = a[0], y0 = a[1], x1 = b[0], y1 = b[1], x2 = c[0], y2 = c[1];
      const e1x = x1 - x0, e1y = y1 - y0, e2x = x2 - x0, e2y = y2 - y0, area = e1x * e2y - e2x * e1y;
      if (!area || area !== area) return;
      const ya = Math.min(y0, y1, y2), yb = Math.max(y0, y1, y2); if (yb < 0 || ya > H) return;
      if (Math.max(x0, x1, x2) < 0 || Math.min(x0, x1, x2) > W) return;
      const top = Math.max(0, Math.ceil(ya - 0.5)), end = Math.min(H, Math.ceil(yb - 0.5)); if (top >= end) return;
      const inv = 1 / area;
      const gx = (f0, f1, f2) => ((f1 - f0) * e2y - (f2 - f0) * e1y) * inv, gy = (f0, f1, f2) => ((f2 - f0) * e1x - (f1 - f0) * e2x) * inv;
      const q0 = a[2], qx = gx(q0, b[2], c[2]), qy = gy(q0, b[2], c[2]);
      let fogPx = false, fc = 0;
      if (mFog){
        const f1 = fogAt(1 / a[2]), f2 = fogAt(1 / b[2]), f3 = fogAt(1 / c[2]);
        fogPx = Math.max(f1, f2, f3) - Math.min(f1, f2, f3) > 0.03; fc = (f1 + f2 + f3) / 3;
      }
      const r0 = a[3], g0 = a[4], b0 = a[5], flat = mFlat && !mTex && !fogPx;
      let pr = 0, pg = 0, pb = 0;
      if (flat){
        pr = lut(EN, r0); pg = lut(EN, g0); pb = lut(EN, b0);
        if (mFog){ pr += (fR - pr) * fc; pg += (fG - pg) * fc; pb += (fB - pb) * fc; }
      }
      let rx = 0, ry = 0, hx = 0, hy = 0, bx = 0, by = 0;
      if (!mFlat){ rx = gx(r0, b[3], c[3]); ry = gy(r0, b[3], c[3]); hx = gx(g0, b[4], c[4]); hy = gy(g0, b[4], c[4]); bx = gx(b0, b[5], c[5]); by = gy(b0, b[5], c[5]); }
      let u0 = 0, ux = 0, uy = 0, v0 = 0, vx = 0, vy = 0, tw = 0, th = 0, td = null;
      if (mTex){
        const l0 = mTex.lv[0], texels = Math.abs((b[6] - a[6]) * (c[7] - a[7]) - (c[6] - a[6]) * (b[7] - a[7])) * l0.w * l0.h;
        const k = Math.max(0, Math.min(mTex.lv.length - 1, Math.floor(0.5 * Math.log2(Math.max(1, texels / Math.abs(area))) + 0.35))), L = mTex.lv[k];
        tw = L.w; th = L.h; td = L.d;
        const u1 = b[6] * b[2], u2 = c[6] * c[2], v1 = b[7] * b[2], v2 = c[7] * c[2];
        u0 = a[6] * q0; ux = gx(u0, u1, u2); uy = gy(u0, u1, u2); v0 = a[7] * q0; vx = gx(v0, v1, v2); vy = gy(v0, v1, v2);
      }
      const simple = flat && !mBlend;
      for (let y = top; y < end; y++){
        const yc = y + 0.5; let l = Infinity, r = -Infinity, x;
        /* left and right end of this row = where it crosses the three edges */
        if ((y0 <= yc) !== (y1 <= yc)){ x = x0 + (yc - y0) * (x1 - x0) / (y1 - y0); if (x < l) l = x; if (x > r) r = x; }
        if ((y1 <= yc) !== (y2 <= yc)){ x = x1 + (yc - y1) * (x2 - x1) / (y2 - y1); if (x < l) l = x; if (x > r) r = x; }
        if ((y2 <= yc) !== (y0 <= yc)){ x = x2 + (yc - y2) * (x0 - x2) / (y0 - y2); if (x < l) l = x; if (x > r) r = x; }
        const xs = Math.max(0, Math.ceil(l - 0.5)), xe = Math.min(W, Math.ceil(r - 0.5)); if (!(xs < xe)) continue;
        const dx = xs + 0.5 - x0, dy = yc - y0; let q = q0 + qx * dx + qy * dy, i = y * W + xs;
        if (simple){
          for (x = xs; x < xe; x++, i++, q += qx){
            const z = q * mBias; if (mTest && z < zb[i]) continue;
            if (mWrite) zb[i] = z;
            const j = i << 2; px[j] = pr; px[j + 1] = pg; px[j + 2] = pb; px[j + 3] = 255;
          }
          continue;
        }
        let cr = r0 + rx * dx + ry * dy, cg = g0 + hx * dx + hy * dy, cb = b0 + bx * dx + by * dy, us = u0 + ux * dx + uy * dy, vs = v0 + vx * dx + vy * dy;
        for (x = xs; x < xe; x++, i++, q += qx, cr += rx, cg += hx, cb += bx, us += ux, vs += vx){
          const z = q * mBias; if (mTest && z < zb[i]) continue;
          let al = mOp, R = pr, G = pg, Z = pb;
          if (td){
            let u = us / q, v = vs / q;
            u = mRX ? u - Math.floor(u) : u < 0 ? 0 : u > 1 ? 1 : u; v = mRY ? v - Math.floor(v) : v < 0 ? 0 : v > 1 ? 1 : v; if (mFlip) v = 1 - v;
            let tx = (u * tw) | 0, ty = (v * th) | 0; if (tx >= tw) tx = tw - 1; if (ty >= th) ty = th - 1;
            const k = (ty * tw + tx) << 2;
            if (mBlend || mAT){ al *= td[k + 3] / 255; if (al <= mAT || al < 0.004) continue; }
            R = lut(EN, cr * mTL[td[k]]); G = lut(EN, cg * mTL[td[k + 1]]); Z = lut(EN, cb * mTL[td[k + 2]]);
          } else if (!flat){ R = lut(EN, cr); G = lut(EN, cg); Z = lut(EN, cb); }
          if (mFog && !flat){ const f = fogPx ? fogAt(1 / q) : fc; R += (fR - R) * f; G += (fG - G) * f; Z += (fB - Z) * f; }
          if (mWrite) zb[i] = z;
          if (mBlend) put(i, R, G, Z, al, mAdd);
          else { const j = i << 2; px[j] = R; px[j + 1] = G; px[j + 2] = Z; px[j + 3] = 255; }
        }
      }
    }

    /* ---- corners of the current mesh ---- */
    let cap = 0, cx, cy, cw, lr, lg, lb, uu, vv, sun = [], hemi = [], pts = [], amb = [0, 0, 0];
    const camP = new T.Vector3(), NEAR = 0.02;
    function grow(n){
      if (n <= cap) return; cap = n + 1024;
      cx = new Float64Array(cap); cy = new Float64Array(cap); cw = new Float64Array(cap);
      lr = new Float32Array(cap); lg = new Float32Array(cap); lb = new Float32Array(cap); uu = new Float32Array(cap); vv = new Float32Array(cap);
    }
    function load(o, i){ o[0] = cx[i]; o[1] = cy[i]; o[2] = cw[i]; o[3] = lr[i]; o[4] = lg[i]; o[5] = lb[i]; o[6] = uu[i]; o[7] = vv[i]; }
    function project(o){ const k = 1 / o[2]; o[0] = (o[0] * k * 0.5 + 0.5) * W; o[1] = (0.5 - o[1] * k * 0.5) * H; o[2] = k; }
    function cut(o, a, b){ const t = (NEAR - a[2]) / (b[2] - a[2]); for (let k = 0; k < 8; k++) o[k] = a[k] + (b[k] - a[k]) * t; o[2] = NEAR; }
    const P = [A, B, C], Q = [0, 1, 2, 3].map(() => new Float64Array(8));
    /* side: 0 front, 1 back, 2 both */
    function face(i0, i1, i2, side){
      const w0 = cw[i0], w1 = cw[i1], w2 = cw[i2]; if (w0 < NEAR && w1 < NEAR && w2 < NEAR) return;
      const X0 = cx[i0], X1 = cx[i1], X2 = cx[i2], Y0 = cy[i0], Y1 = cy[i1], Y2 = cy[i2];
      if ((X0 > w0 && X1 > w1 && X2 > w2) || (X0 < -w0 && X1 < -w1 && X2 < -w2) || (Y0 > w0 && Y1 > w1 && Y2 > w2) || (Y0 < -w0 && Y1 < -w1 && Y2 < -w2)) return;
      const det = X0 * (Y1 * w2 - Y2 * w1) - Y0 * (X1 * w2 - X2 * w1) + w0 * (X1 * Y2 - X2 * Y1);   /* facing; also right when a corner is behind the camera */
      if (side === 0 ? det <= 0 : side === 1 ? det >= 0 : det === 0) return;
      self.info.render.triangles++;
      load(A, i0); load(B, i1); load(C, i2);
      if (w0 >= NEAR && w1 >= NEAR && w2 >= NEAR){ project(A); project(B); project(C); tri(A, B, C); return; }
      let n = 0;
      for (let k = 0; k < 3; k++){ const a = P[k], b = P[(k + 1) % 3], ia = a[2] >= NEAR, ib = b[2] >= NEAR; if (ia) Q[n++].set(a); if (ia !== ib) cut(Q[n++], a, b); }
      for (let k = 0; k < n; k++) project(Q[k]);
      if (n > 2) tri(Q[0], Q[1], Q[2]); if (n > 3) tri(Q[0], Q[2], Q[3]);
    }
    const at = (a, i, k) => a.isInterleavedBufferAttribute ? a.data.array[i * a.data.stride + a.offset + k] : a.array[i * a.itemSize + k];
    const out = [0, 0, 0];
    /* light per corner is kept while the same geometry comes again with the same turn (rows of trays) */
    let near = [], ltG = null, ltS = -1, ltM = new Float64Array(9), ltR = new Float32Array(0), ltg = null, ltb = null;
    function light(X, Y, Z, wx, wy, wz){
      let r = amb[0], g = amb[1], b = amb[2];
      for (const h of hemi){ const t = 0.5 * (X * h[0] + Y * h[1] + Z * h[2]) + 0.5; r += h[6] + (h[3] - h[6]) * t; g += h[7] + (h[4] - h[7]) * t; b += h[8] + (h[5] - h[8]) * t; }
      for (const d of sun){ const t = X * d[0] + Y * d[1] + Z * d[2]; if (t > 0){ r += d[3] * t; g += d[4] * t; b += d[5] * t; } }
      for (const d of near){
        const ax = d[0] - wx, ay = d[1] - wy, az = d[2] - wz, len = Math.sqrt(ax * ax + ay * ay + az * az) || 1e-6; if (d[6] > 0 && len >= d[6]) continue;
        const t = (X * ax + Y * ay + Z * az) / len; if (t <= 0) continue;
        const s = t * (d[6] > 0 ? Math.pow(1 - len / d[6], d[7]) : 1); r += d[3] * s; g += d[4] * s; b += d[5] * s;
      }
      out[0] = r; out[1] = g; out[2] = b;
    }
    function shade(o, m, M, inst, first, last){
      const g = o.geometry, pa = g.attributes.position, na = g.attributes.normal, ua = mTex && g.attributes.uv, ca = m.vertexColors && g.attributes.color;
      const e = M.elements, q = MM.multiplyMatrices(PV, M).elements, n = pa.count; grow(n);
      const isLit = !!((m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isMeshToonMaterial) && na);
      let br = 1, bg = 1, bb = 1; if (m.color){ br = m.color.r; bg = m.color.g; bb = m.color.b; }
      if (inst >= 0 && o.instanceColor){ const a = o.instanceColor.array; br *= a[inst * 3]; bg *= a[inst * 3 + 1]; bb *= a[inst * 3 + 2]; }
      let er = 0, eg = 0, eb = 0;
      if (isLit){
        const k = 1 - 0.55 * (m.metalness || 0); br *= k; bg *= k; bb *= k;
        if (m.emissive){ const s = m.emissiveIntensity === undefined ? 1 : m.emissiveIntensity; er = m.emissive.r * s; eg = m.emissive.g * s; eb = m.emissive.b * s; }
      }
      const tm = ua ? m.map.matrix.elements : null, side = m.side;
      /* normals turn with the cofactors of the 3x3 part of the matrix */
      const c0 = e[5] * e[10] - e[6] * e[9], c1 = e[6] * e[8] - e[4] * e[10], c2 = e[4] * e[9] - e[5] * e[8], c3 = e[2] * e[9] - e[1] * e[10], c4 = e[0] * e[10] - e[2] * e[8],
        c5 = e[1] * e[8] - e[0] * e[9], c6 = e[1] * e[6] - e[2] * e[5], c7 = e[2] * e[4] - e[0] * e[6], c8 = e[0] * e[5] - e[1] * e[4];
      const dt = e[0] * c0 + e[1] * c1 + e[2] * c2, sN = dt < 0 ? -1 : 1;
      near = pts;
      if (pts.length && isLit){ if (!g.boundingSphere) g.computeBoundingSphere(); sph.copy(g.boundingSphere).applyMatrix4(M); near = pts.filter(d => !(d[6] > 0) || Math.hypot(d[0] - sph.center.x, d[1] - sph.center.y, d[2] - sph.center.z) < d[6] + sph.radius); }
      const need = near.length > 0 || side === 2;
      let kept = false;
      if (isLit && !need){
        kept = ltG === g && ltS === side; for (let k = 0; k < 9; k++){ const v = e[k + (k / 3 | 0)]; if (ltM[k] !== v){ kept = false; ltM[k] = v; } }
        if (ltR.length < n){ ltR = new Float32Array(n + 256); ltg = new Float32Array(n + 256); ltb = new Float32Array(n + 256); kept = false; }
        ltG = g; ltS = side;
      }
      const pd = pa.isInterleavedBufferAttribute ? null : pa.array, ps = pa.itemSize;
      let lx = NaN, ly = 0, lz = 0;
      for (let i = 0; i < n; i++){
        const j = i * ps, x = pd ? pd[j] : at(pa, i, 0), y = pd ? pd[j + 1] : at(pa, i, 1), z = pd ? pd[j + 2] : at(pa, i, 2);
        cx[i] = q[0] * x + q[4] * y + q[8] * z + q[12]; cy[i] = q[1] * x + q[5] * y + q[9] * z + q[13]; cw[i] = q[3] * x + q[7] * y + q[11] * z + q[15];
        let r = br, gg = bg, b = bb; if (ca){ r *= at(ca, i, 0); gg *= at(ca, i, 1); b *= at(ca, i, 2); }
        if (kept){ r = r * ltR[i] + er; gg = gg * ltg[i] + eg; b = b * ltb[i] + eb; }
        else if (isLit){
          const nx = at(na, i, 0), ny = at(na, i, 1), nz = at(na, i, 2);
          if (need || nx !== lx || ny !== ly || nz !== lz){
            lx = nx; ly = ny; lz = nz;
            let X = (c0 * nx + c3 * ny + c6 * nz) * sN, Y = (c1 * nx + c4 * ny + c7 * nz) * sN, Z = (c2 * nx + c5 * ny + c8 * nz) * sN;
            const k = 1 / (Math.sqrt(X * X + Y * Y + Z * Z) || 1); X *= k; Y *= k; Z *= k;
            let wx = 0, wy = 0, wz = 0;
            if (need){ wx = e[0] * x + e[4] * y + e[8] * z + e[12]; wy = e[1] * x + e[5] * y + e[9] * z + e[13]; wz = e[2] * x + e[6] * y + e[10] * z + e[14]; }
            if (side === 1 || (side === 2 && X * (camP.x - wx) + Y * (camP.y - wy) + Z * (camP.z - wz) < 0)){ X = -X; Y = -Y; Z = -Z; }
            light(X, Y, Z, wx, wy, wz);
          }
          if (!need){ ltR[i] = out[0]; ltg[i] = out[1]; ltb[i] = out[2]; }
          r = r * out[0] + er; gg = gg * out[1] + eg; b = b * out[2] + eb;
        }
        lr[i] = r; lg[i] = gg; lb[i] = b;
        if (ua){ const u = at(ua, i, 0), v = at(ua, i, 1); uu[i] = tm[0] * u + tm[3] * v + tm[6]; vv[i] = tm[1] * u + tm[4] * v + tm[7]; }
      }
      const S = side === 2 ? 2 : (side === 1) !== (dt < 0) ? 1 : 0, id = g.index && g.index.array, vary = isLit || !!ca;
      mFlat = true;
      for (let k = first; k + 2 < last; k += 3){
        const a = id ? id[k] : k, b = id ? id[k + 1] : k + 1, c = id ? id[k + 2] : k + 2;
        if (vary) mFlat = Math.abs(lr[a] - lr[b]) + Math.abs(lr[a] - lr[c]) + Math.abs(lg[a] - lg[b]) + Math.abs(lg[a] - lg[c]) + Math.abs(lb[a] - lb[b]) + Math.abs(lb[a] - lb[c]) < 0.004;
        face(a, b, c, S);
      }
    }
    function mesh(o){
      const g = o.geometry; if (!g || !g.attributes.position) return;
      const total = g.index ? g.index.count : g.attributes.position.count, d0 = g.drawRange.start, d1 = Math.min(total, d0 + g.drawRange.count);
      const parts = Array.isArray(o.material) ? g.groups.map(x => [o.material[x.materialIndex], Math.max(x.start, d0), Math.min(x.start + x.count, d1)]) : [[o.material, d0, d1]];
      if (o.isInstancedMesh && !g.boundingSphere) g.computeBoundingSphere();
      for (const [m, a, b] of parts){
        if (!m || b <= a || !material(m)) continue;
        if (!o.isInstancedMesh){ shade(o, m, o.matrixWorld, -1, a, b); continue; }
        for (let i = 0; i < o.count; i++){
          IM.fromArray(o.instanceMatrix.array, i * 16).premultiply(o.matrixWorld); sph.copy(g.boundingSphere).applyMatrix4(IM);
          if (sph.radius > 1e-5 && fr.intersectsSphere(sph)) shade(o, m, IM, i, a, b);
        }
      }
    }
    function dot(i, q, R, G, Z, bias){ if (mTest && q * bias < zb[i]) return; if (mFog){ const f = fogAt(1 / q); R += (fR - R) * f; G += (fG - G) * f; Z += (fB - Z) * f; } put(i, R, G, Z, mOp, mAdd); }
    function seg(i, j){
      load(A, i); load(B, j);
      if (A[2] < NEAR && B[2] < NEAR) return;
      if (A[2] < NEAR){ cut(D, A, B); A.set(D); } else if (B[2] < NEAR){ cut(D, B, A); B.set(D); }
      project(A); project(B);
      const dx = B[0] - A[0], dy = B[1] - A[1]; let t0 = 0, t1 = 1;
      for (const [p, q] of [[-dx, A[0]], [dx, W - 1 - A[0]], [-dy, A[1]], [dy, H - 1 - A[1]]]){
        if (p === 0){ if (q < 0) return; continue; }
        const r = q / p; if (p < 0){ if (r > t0) t0 = r; } else if (r < t1) t1 = r;
      }
      if (t0 > t1) return;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * (t1 - t0))), dash = mMat.isLineDashedMaterial ? mMat : null, thick = Math.max(1, Math.round(W / cssW));
      const R = lut(EN, A[3]), G = lut(EN, A[4]), Z = lut(EN, A[5]);
      for (let k = 0; k <= n; k++){
        const t = t0 + (t1 - t0) * k / n, q = A[2] + (B[2] - A[2]) * t;
        if (dash && ((A[6] * A[2] * (1 - t) + B[6] * B[2] * t) / q * (dash.scale || 1)) % (dash.dashSize + dash.gapSize) > dash.dashSize) continue;
        const X = (A[0] + dx * t) | 0, Y = (A[1] + dy * t) | 0;
        for (let a = 0; a < thick; a++) for (let c = 0; c < thick; c++) if (X + a < W && Y + c < H) dot((Y + c) * W + X + a, q, R, G, Z, 1.0008);
      }
    }
    function line(o){
      const g = o.geometry, m = o.material, pa = g && g.attributes.position; if (!pa || !material(m)) return;
      const n = pa.count, ca = m.vertexColors && g.attributes.color, ld = g.attributes.lineDistance, q = MM.multiplyMatrices(PV, o.matrixWorld).elements; grow(n);
      for (let i = 0; i < n; i++){
        const x = at(pa, i, 0), y = at(pa, i, 1), z = at(pa, i, 2);
        cx[i] = q[0] * x + q[4] * y + q[8] * z + q[12]; cy[i] = q[1] * x + q[5] * y + q[9] * z + q[13]; cw[i] = q[3] * x + q[7] * y + q[11] * z + q[15];
        lr[i] = m.color.r * (ca ? at(ca, i, 0) : 1); lg[i] = m.color.g * (ca ? at(ca, i, 1) : 1); lb[i] = m.color.b * (ca ? at(ca, i, 2) : 1); uu[i] = ld ? at(ld, i, 0) : 0; vv[i] = 0;
      }
      const id = g.index && g.index.array, s = g.drawRange.start, N = Math.min(g.index ? g.index.count : n, s + g.drawRange.count), I = k => id ? id[k] : k;
      for (let k = s; k + 1 < N; k += o.isLineSegments ? 2 : 1) seg(I(k), I(k + 1));
      if (o.isLineLoop && N > 2) seg(I(N - 1), I(s));
    }
    function sprite(o, cam){
      const m = o.material; if (!material(m)) return;
      grow(4); mFlat = true;
      const e = o.matrixWorld.elements, p = v3.setFromMatrixPosition(o.matrixWorld).applyMatrix4(cam.matrixWorldInverse), f = cam.projectionMatrix.elements, tm = mTex ? m.map.matrix.elements : null;
      const far = m.sizeAttenuation === false ? -p.z : 1, sx = Math.hypot(e[0], e[1], e[2]) * far, sy = Math.hypot(e[4], e[5], e[6]) * far, cs = Math.cos(m.rotation || 0), sn = Math.sin(m.rotation || 0);
      [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([a, b], i) => {
        const X = (a - o.center.x) * sx, Y = (b - o.center.y) * sy, x = p.x + X * cs - Y * sn, y = p.y + X * sn + Y * cs, z = p.z;
        cx[i] = f[0] * x + f[4] * y + f[8] * z + f[12]; cy[i] = f[1] * x + f[5] * y + f[9] * z + f[13]; cw[i] = f[3] * x + f[7] * y + f[11] * z + f[15];
        lr[i] = m.color.r; lg[i] = m.color.g; lb[i] = m.color.b; uu[i] = tm ? tm[0] * a + tm[3] * b + tm[6] : a; vv[i] = tm ? tm[1] * a + tm[4] * b + tm[7] : b;
      });
      face(0, 1, 2, 2); face(0, 2, 3, 2);
    }
    function points(o){
      const g = o.geometry, m = o.material, pa = g && g.attributes.position; if (!pa || !material(m)) return;
      const q = MM.multiplyMatrices(PV, o.matrixWorld).elements, ca = m.vertexColors && g.attributes.color;
      for (let i = 0; i < pa.count; i++){
        const x = at(pa, i, 0), y = at(pa, i, 1), z = at(pa, i, 2), w = q[3] * x + q[7] * y + q[11] * z + q[15]; if (w < NEAR) continue;
        const X = ((q[0] * x + q[4] * y + q[8] * z + q[12]) / w * 0.5 + 0.5) * W, Y = (0.5 - (q[1] * x + q[5] * y + q[9] * z + q[13]) / w * 0.5) * H, s = Math.max(1, m.size * (m.sizeAttenuation ? H * 0.5 / w : H / cssH));
        const R = lut(EN, m.color.r * (ca ? at(ca, i, 0) : 1)), G = lut(EN, m.color.g * (ca ? at(ca, i, 1) : 1)), Z = lut(EN, m.color.b * (ca ? at(ca, i, 2) : 1));
        for (let yy = Math.max(0, Math.round(Y - s / 2)); yy < Math.min(H, Y + s / 2); yy++) for (let xx = Math.max(0, Math.round(X - s / 2)); xx < Math.min(W, X + s / 2); xx++) dot(yy * W + xx, 1 / w, R, G, Z, 1);
      }
    }

    /* ---- one picture ---- */
    function draw(scene, cam, sc){
      const w = Math.max(2, Math.round(cssW * sc)), h = Math.max(2, Math.round(cssH * sc));
      if (w !== W || h !== H || !img){ W = w; H = h; buf.width = w; buf.height = h; img = bctx.createImageData(w, h); px = img.data; zb = new Float32Array(w * h); }
      zb.fill(0); EN = self.outputEncoding === T.sRGBEncoding ? ENC : RAW;
      const bg = scene.background && scene.background.isColor ? scene.background : null, c = bg || clearC;
      ltG = null;
      new Uint32Array(px.buffer).fill(((Math.round((bg ? 1 : clearA) * 255) << 24) | (lut(RAW, c.b) << 16) | (lut(RAW, c.g) << 8) | lut(RAW, c.r)) >>> 0);
      const f = scene.fog; fogOn = f ? (f.isFogExp2 ? 2 : 1) : 0;
      if (f){ fogA = f.isFogExp2 ? f.density : f.near; fogB = f.far; fR = lut(RAW, f.color.r); fG = lut(RAW, f.color.g); fB = lut(RAW, f.color.b); }
      sun = []; hemi = []; pts = []; amb = [0, 0, 0]; camP.setFromMatrixPosition(cam.matrixWorld);
      const p1 = new T.Vector3(), p2 = new T.Vector3();
      for (const l of lights){
        const k = l.intensity, r = l.color.r * k, g = l.color.g * k, b = l.color.b * k; p1.setFromMatrixPosition(l.matrixWorld);
        if (l.isAmbientLight){ amb[0] += r; amb[1] += g; amb[2] += b; }
        else if (l.isHemisphereLight){ p1.normalize(); hemi.push([p1.x, p1.y, p1.z, r, g, b, l.groundColor.r * k, l.groundColor.g * k, l.groundColor.b * k]); }
        else if (l.isDirectionalLight){ p1.sub(p2.setFromMatrixPosition(l.target.matrixWorld)).normalize(); sun.push([p1.x, p1.y, p1.z, r, g, b]); }
        else if ((l.isPointLight || l.isSpotLight) && k > 0.001) pts.push([p1.x, p1.y, p1.z, r, g, b, l.distance, l.decay]);
      }
      self.info.render.calls = list.length; self.info.render.triangles = 0; self.info.render.frame++;
      for (const { o } of list){ if (o.isSprite) sprite(o, cam); else if (o.isPoints) points(o); else if (o.isLine) line(o); else mesh(o); }
      bctx.putImageData(img, 0, 0);
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(buf, 0, 0, canvas.width, canvas.height); ctx.restore();
    }
    this.render = function(scene, cam){
      clearTimeout(trail);
      /* leave the browser as much time as the last picture took, so clicks and typing stay quick */
      const now = performance.now(), last = self.stats ? self.stats.ms : 0;
      const wait = Math.max(Math.min(800, last > 90 ? last * 2 : last) - (now - doneAt), self.stats ? 700 - (now - typedAt) : 0);
      if (wait > 0){ trail = setTimeout(() => self.render(scene, cam), wait + 5); return; }
      if (scene.autoUpdate !== false) scene.updateMatrixWorld();
      if (!cam.parent) cam.updateMatrixWorld();
      PV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); fr.setFromProjectionMatrix(PV);
      sg = 7; list.length = 0; lights.length = 0; mixA(PV.elements, 16); mix(cssW); mix(cssH); mixC(clearC);
      if (scene.background && scene.background.isColor) mixC(scene.background);
      if (scene.fog) mixC(scene.fog.color);
      collect(scene, cam);
      const still = sg === lastSig; same = still ? same + 1 : 0;
      if (still && (fine || same < 12)) return;
      list.sort((a, b) => a.tr !== b.tr ? (a.tr ? 1 : -1) : a.r !== b.r ? a.r - b.r : a.tr ? b.z - a.z : a.z - b.z);
      /* moving: size follows the speed of the PC; still for a moment: one sharp picture */
      const sc = still ? Math.max(scale, Math.min(2, scale * Math.sqrt(350 / Math.max(5, cost)))) : scale, t0 = performance.now();
      fine = still; draw(scene, cam, sc); lastSig = sg; doneAt = performance.now();
      const ms = doneAt - t0;
      if (!still){ cost = cost ? cost * 0.6 + ms * 0.4 : ms; if (cost > 55) scale = Math.max(0.6, scale * 0.92); else if (cost < 24) scale = Math.min(1, scale * 1.06); }
      self.stats = { ms: Math.round(ms), avg: Math.round(cost), scale: +sc.toFixed(2), tris: self.info.render.triangles };
    };
    SoftRenderer.last = this;
  }
  T.WebGLRenderer = SoftRenderer;
})();
