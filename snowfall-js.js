/**
 * SnowfallJS - Drop-in interactive snowfall engine.
 *
 * Usage on a website:
 *   // Add `data-snow-surface="box" | "text" | "svg"` to elements you want snow on.
 *   // Add `data-snow-off` to containers you want excluded.
 */
const SnowfallJS = (() => {
  function init(container = document.body, userOptions = {}) {
    const config = {
      density: 10,
      maxFlakes: 1800,
      speed: 1,
      wind: 18,
      size: 0.9,
      bokeh: true,
      accumulate: true,
      accumRate: 1.2,
      maxDepth: 7,
      stick: 0.65,
      interactive: true,
      dprCap: 2,
      zIndex: 40,
      surfaces: '[data-snow-surface]',
      textSurfaces: '[data-snow-surface="text"]',
      exclude: '[data-snow-off]',
      flakeRgb: '238,244,255',
      textMinSize: 20,
      ...userOptions,
    };

    const LAYERS = [
      { name: 'bokeh', share: 0.05, r: [8, 14],    soft: 1.0,  alpha: 0.09, speed: [12, 20], sway: 10, wind: 0.3,  lands: false },
      { name: 'far',   share: 0.45, r: [0.6, 1.1], soft: 0.5,  alpha: 0.45, speed: [20, 30], sway: 5,  wind: 0.5,  lands: false },
      { name: 'mid',   share: 0.34, r: [1.2, 1.9], soft: 0.4,  alpha: 0.68, speed: [36, 52], sway: 7,  wind: 0.75, lands: true  },
      { name: 'near',  share: 0.16, r: [2.2, 3.2], soft: 0.45, alpha: 0.62, speed: [52, 74], sway: 9,  wind: 1.0,  lands: true  },
    ];

    const lerp = (a, b, t) => a + (b - a) * t;
    const rand = Math.random;

    // Alias config as options for internal helpers
    const options = config;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, options.dprCap);
    const stats = { fps: 0, frameMs: 0, flakes: 0, landed: 0 };

    // -------------------------------------------------------------------
    // 1. OVERLAY CANVASES
    // -------------------------------------------------------------------
    const makeCanvas = (extraCss = '') => {
      const c = document.createElement('canvas');
      c.style.cssText = `position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:${options.zIndex};${extraCss}`;
      container.appendChild(c);
      return c;
    };

    const flakeCanvas = makeCanvas();
    const accumCanvas = makeCanvas();
    const flakeCtx = flakeCanvas.getContext('2d');
    const accumCtx = accumCanvas.getContext('2d');

    // Helper to read element rect relative to the canvas's own layout box
    const getCanvasRect = (el) => {
      const cRect = accumCanvas.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return {
        left: r.left - cRect.left,
        top: r.top - cRect.top,
        width: r.width,
        height: r.height,
      };
    };

    // -------------------------------------------------------------------
    // 2. 2D FLUID WIND GRID
    // -------------------------------------------------------------------
    const GRID_W = 32;
    const GRID_H = 18;
    const GRID_N = GRID_W * GRID_H;
    const u = new Float32Array(GRID_N);
    const v = new Float32Array(GRID_N);
    const uPrev = new Float32Array(GRID_N);
    const vPrev = new Float32Array(GRID_N);
    let windActive = false;

    const sampleField = (field, gx, gy) => {
      const x = Math.max(0, Math.min(GRID_W - 1.001, gx));
      const y = Math.max(0, Math.min(GRID_H - 1.001, gy));
      const i0 = Math.floor(x);
      const j0 = Math.floor(y);
      const sx = x - i0;
      const sy = y - j0;
      const idx = j0 * GRID_W + i0;
      return lerp(
        lerp(field[idx], field[idx + 1], sx),
        lerp(field[idx + GRID_W], field[idx + GRID_W + 1], sx),
        sy
      );
    };

    const addWindImpulse = (pxVal, pyVal, dvx, dvy) => {
      const cx = Math.floor((pxVal / width) * GRID_W);
      const cy = Math.floor((pyVal / height) * GRID_H);
      const rad = 2;
      for (let dy = -rad; dy <= rad; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= GRID_H) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= GRID_W) continue;
          const falloff = Math.exp(-(dx * dx + dy * dy) / 1.8);
          const idx = y * GRID_W + x;
          u[idx] += (dvx / (width / GRID_W)) * falloff * 0.18;
          v[idx] += (dvy / (height / GRID_H)) * falloff * 0.18;
        }
      }
      windActive = true;
    };

    const stepFluid = (dt) => {
      if (!windActive) return;
      const damp = Math.exp(-dt / 1.4);
      let maxVel = 0;
      uPrev.set(u);
      vPrev.set(v);
      for (let y = 0; y < GRID_H; y++) {
        for (let x = 0; x < GRID_W; x++) {
          const idx = y * GRID_W + x;
          const sx = x - uPrev[idx] * dt;
          const sy = y - vPrev[idx] * dt;
          u[idx] = sampleField(uPrev, sx, sy) * damp;
          v[idx] = sampleField(vPrev, sx, sy) * damp;
          const mag = Math.abs(u[idx]) + Math.abs(v[idx]);
          if (mag > maxVel) maxVel = mag;
        }
      }
      if (maxVel < 0.01) {
        u.fill(0);
        v.fill(0);
        windActive = false;
      }
    };

    // -------------------------------------------------------------------
    // 3. PARTICLE SYSTEM
    // -------------------------------------------------------------------
    const MAX_BASE = options.maxFlakes;
    const MAX_SPRAY = 600;
    const TOTAL_CAP = MAX_BASE + MAX_SPRAY;
    const px = new Float32Array(TOTAL_CAP);
    const py = new Float32Array(TOTAL_CAP);
    const vx = new Float32Array(TOTAL_CAP);
    const vy = new Float32Array(TOTAL_CAP);
    const pr = new Float32Array(TOTAL_CAP);
    const baseSpeed = new Float32Array(TOTAL_CAP);
    const phase = new Float32Array(TOTAL_CAP);
    const swayFreq = new Float32Array(TOTAL_CAP);
    const layerIdx = new Uint8Array(TOTAL_CAP);
    let sprayCount = 0;
    let sprites = [];

    const pickLayer = () => {
      let r = rand();
      for (let i = 0; i < LAYERS.length; i++) {
        if (i === 0 && !options.bokeh) continue;
        r -= LAYERS[i].share;
        if (r <= 0) return i;
      }
      return 2;
    };

    const respawnFlake = (i, randomY = false) => {
      const l = layerIdx[i];
      const layer = LAYERS[l];
      px[i] = rand() * width;
      py[i] = randomY ? rand() * height : -10 - rand() * 40;
      vx[i] = 0;
      vy[i] = 0;
      pr[i] = lerp(layer.r[0], layer.r[1], rand()) * options.size;
      baseSpeed[i] = lerp(layer.speed[0], layer.speed[1], rand());
      phase[i] = rand() * Math.PI * 2;
      swayFreq[i] = 0.6 + rand() * 1.4;
    };

    const initParticles = () => {
      for (let i = 0; i < MAX_BASE; i++) {
        layerIdx[i] = pickLayer();
        respawnFlake(i, true);
      }
    };

    // -------------------------------------------------------------------
    // 4. SURFACE DETECTION & SNOW ACCUMULATION
    // -------------------------------------------------------------------
    let surfaces = [];
    let accumDirty = true;
    let lastDraw = 0;

    const isExcluded = (el) => Boolean(options.exclude && el.closest(options.exclude));

    const computeDrift = (pxX, seed) =>
      0.78 +
      0.22 * Math.sin(pxX * 0.055 + seed) +
      0.12 * Math.sin(pxX * 0.115 + seed * 1.7);

    const createSurfaceFromProfile = (el, rect, xs, ys, initialFill = 0) => {
      const n = xs.length;
      if (!n) return null;
      const h = new Float32Array(n);
      const hd = new Float32Array(n);
      const cap = new Float32Array(n);
      const nbL = new Int32Array(n).fill(-1);
      const nbR = new Int32Array(n).fill(-1);
      const lx = Float32Array.from(xs);
      const ly = Float32Array.from(ys);
      const seed = rand() * Math.PI * 2;

      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) : 0.5;
        const pxX = lx[i];
        const edgeTaper = Math.sqrt(Math.max(0.25, 4 * t * (1 - t)));
        const drift = computeDrift(pxX, seed);
        cap[i] = options.maxDepth * (0.62 + 0.38 * edgeTaper) * drift;
        h[i] = cap[i] * initialFill * (0.8 + 0.2 * Math.sin(pxX * 0.06 + seed));
        if (i > 0 && Math.abs(lx[i] - lx[i - 1]) <= 2 && Math.abs(ly[i] - ly[i - 1]) <= 5) {
          nbL[i] = i - 1;
          nbR[i - 1] = i;
        }
      }

      return {
        el,
        seed,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        hBox: rect.height,
        n,
        lx,
        ly,
        h,
        hd,
        cap,
        nbL,
        nbR,
      };
    };

    const scanBoxSurface = (el, initialFill) => {
      const rect = getCanvasRect(el);
      if (rect.width < 12 || rect.height < 8) return null;
      const cs = getComputedStyle(el);
      const radius = Math.min(
        parseFloat(cs.borderTopLeftRadius) || 0,
        rect.width / 2,
        rect.height / 2
      );
      const xs = [];
      const ys = [];
      const w = rect.width;
      const steps = Math.max(12, Math.round(w));
      for (let i = 0; i <= steps; i++) {
        const x = (i / steps) * w;
        let y = 0;
        if (radius > 0 && x < radius) {
          const dx = radius - x;
          y = radius - Math.sqrt(Math.max(0, radius * radius - dx * dx));
        } else if (radius > 0 && x > w - radius) {
          const dx = x - (w - radius);
          y = radius - Math.sqrt(Math.max(0, radius * radius - dx * dx));
        }
        xs.push(x);
        ys.push(y);
      }
      return createSurfaceFromProfile(el, rect, xs, ys, initialFill);
    };

    const scanTextSurface = (el, initialFill) => {
      const text = (el.textContent || '').trim();
      if (!text) return null;
      const rect = getCanvasRect(el);
      const cs = getComputedStyle(el);
      const fontSize = parseFloat(cs.fontSize) || 0;
      if (fontSize < options.textMinSize) return null;
      const w = Math.ceil(rect.width);
      const h = Math.ceil(rect.height);
      if (w < 4 || h < 4) return null;

      // Match CSS line-box baseline accurately using font metrics
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      octx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      octx.textBaseline = 'alphabetic';
      octx.textAlign = 'left';
      if (cs.letterSpacing && cs.letterSpacing !== 'normal') {
        octx.letterSpacing = cs.letterSpacing;
      }
      const metrics = octx.measureText(text);
      const ascent = metrics.fontBoundingBoxAscent || fontSize * 0.78;
      const descent = metrics.fontBoundingBoxDescent || fontSize * 0.22;
      const lineBox = ascent + descent;
      const baselineY = (h - lineBox) / 2 + ascent;
      octx.fillStyle = '#000';
      octx.fillText(text, 0, baselineY);

      const data = octx.getImageData(0, 0, w, h).data;
      const xs = [];
      const ys = [];
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          if (data[(y * w + x) * 4 + 3] > 60) {
            xs.push(x);
            ys.push(y);
            break;
          }
        }
      }

      if (!xs.length) return null;
      return createSurfaceFromProfile(el, rect, xs, ys, initialFill);
    };

    const scanSvgSurface = (el, initialFill) => {
      const svg = el.tagName.toLowerCase() === 'svg' ? el : el.querySelector('svg');
      if (!svg) return null;
      const rect = getCanvasRect(svg);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (w < 8 || h < 8) return null;

      const clone = svg.cloneNode(true);
      clone.setAttribute('width', w);
      clone.setAttribute('height', h);
      const color = getComputedStyle(svg).color || '#ffffff';
      const serialized = new XMLSerializer()
        .serializeToString(clone)
        .replace(/currentColor/g, color);

      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized);

      const surface = createSurfaceFromProfile(svg, rect, [], [], initialFill) || {
        el: svg,
        seed: rand() * Math.PI * 2,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        hBox: rect.height,
        n: 0,
        lx: new Float32Array(0),
        ly: new Float32Array(0),
        h: new Float32Array(0),
        hd: new Float32Array(0),
        cap: new Float32Array(0),
        nbL: new Int32Array(0),
        nbR: new Int32Array(0),
      };

      img.onload = () => {
        octx.clearRect(0, 0, w, h);
        octx.drawImage(img, 0, 0, w, h);
        const data = octx.getImageData(0, 0, w, h).data;
        const xs = [];
        const ys = [];
        for (let x = 0; x < w; x++) {
          for (let y = 0; y < h; y++) {
            if (data[(y * w + x) * 4 + 3] > 60) {
              xs.push(x);
              ys.push(y);
              break;
            }
          }
        }
        const built = createSurfaceFromProfile(svg, getCanvasRect(svg), xs, ys, initialFill);
        if (built) {
          Object.assign(surface, built);
          accumDirty = true;
        }
      };

      return surface;
    };

    const rebuildSurfaces = (initialFill = 0) => {
      surfaces = [];
      const nodes = container.querySelectorAll(options.surfaces);
      nodes.forEach((el) => {
        if (isExcluded(el)) return;
        const mode = el.getAttribute('data-snow-surface');
        let s = null;
        if (mode === 'svg') s = scanSvgSurface(el, initialFill);
        else if (mode === 'text') s = scanTextSurface(el, initialFill);
        else s = scanBoxSurface(el, initialFill);
        if (s) surfaces.push(s);
      });
      accumDirty = true;
    };

    const syncSurfaces = () => {
      for (const s of surfaces) {
        const rect = getCanvasRect(s.el);
        if (Math.abs(rect.left - s.x) > 0.05 || Math.abs(rect.top - s.y) > 0.05) {
          s.x = rect.left;
          s.y = rect.top;
          accumDirty = true;
        }
      }
    };

    const tryLand = (x, prevY, nextY, r) => {
      if (rand() > options.stick) return false;
      for (const s of surfaces) {
        if (!s.n) continue;
        const lx = x - s.x;
        if (lx < 0 || lx > s.w) continue;
        const idx = Math.min(s.n - 1, Math.max(0, Math.round((lx / s.w) * (s.n - 1))));
        const topY = s.y + s.ly[idx] - s.h[idx];
        if (prevY <= topY + 2 && nextY >= topY - 1) {
          const amount = Math.min(2.8, 0.55 * options.accumRate * r);
          const spread = 4; // px to each side, regrows faster & avoids dotty gaps

          for (let d = -spread; d <= spread; d++) {
            const k = idx + d;
            if (k < 0 || k >= s.n) continue;
            if (Math.abs(s.ly[k] - s.ly[idx]) > 6) continue;
            if (s.h[k] >= s.cap[k]) continue;

            const t = Math.abs(d) / (spread + 1);
            const weight = 1 - t * t; // fuller center, soft taper at edges
            s.h[k] = Math.min(s.cap[k], s.h[k] + amount * weight * 0.42);
            accumDirty = true;
          }
          return true;
        }
      }
      return false;
    };

    const relaxSnow = (dt) => {
      const rate = Math.min(0.2, dt * 3.0);
      for (const s of surfaces) {
        const { h, nbL, nbR, n } = s;
        for (let i = 0; i < n; i++) {
          const l = nbL[i];
          if (l >= 0 && h[i] - h[l] > 1.5) {
            const move = (h[i] - h[l] - 1.5) * rate;
            h[i] -= move;
            h[l] += move;
            accumDirty = true;
          }
          const r = nbR[i];
          if (r >= 0 && h[i] - h[r] > 0.9) {
            const move = (h[i] - h[r] - 0.9) * rate;
            h[i] -= move;
            h[r] += move;
            accumDirty = true;
          }
          // Drop tiny isolated specks so brushed edges stay clean
          if (h[i] > 0 && h[i] < 0.45) {
            const hl = l >= 0 ? h[l] : 0;
            const hr = r >= 0 ? h[r] : 0;
            if (hl < 0.15 && hr < 0.15) {
              h[i] = 0;
              accumDirty = true;
            }
          }
        }
      }
    };

    const brushSnow = (x0, y0, x1, y1, radius) => {
      const puffs = [];
      const moveX = x1 - x0;
      const moveY = y1 - y0;
      const dir = moveX >= 0 ? 1 : -1;
      const speed = Math.hypot(moveX, moveY);
      const pushStrength = Math.min(0.85, 0.28 + speed * 0.018);
      const steps = Math.max(1, Math.ceil(speed / 6));
      const touched = new Map();

      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const bx = lerp(x0, x1, t);
        const by = lerp(y0, y1, t);
        for (const s of surfaces) {
          if (!s.n) continue;
          if (bx < s.x - radius || bx > s.x + s.w + radius) continue;
          let minI = s.n;
          let maxI = -1;

          for (let i = 0; i < s.n; i++) {
            if (s.h[i] <= 0.05) continue;
            const sx = s.x + s.lx[i];
            const sy = s.y + s.ly[i] - s.h[i];
            const dist = Math.hypot(sx - bx, sy - by);
            if (dist <= radius) {
              const tFall = 1 - dist / radius;
              // Smoothstep falloff eliminates harsh/grainy cuts
              const falloff = tFall * tFall * (3 - 2 * tFall);
              const rawTake = s.h[i] * pushStrength * falloff + (falloff > 0.35 ? 0.55 * falloff : 0);
              const take = Math.min(s.h[i], rawTake);
              s.h[i] -= take;

              // Snap tiny residual specks straight to zero
              if (s.h[i] < 0.6) {
                s.h[i] = 0;
              }

              // Push displaced snow slightly ahead of the brush edge instead of back into the gap
              if (falloff < 0.7 && take > 0.15) {
                const targetIdx = i + dir * (4 + Math.floor(falloff * 4));
                if (
                  targetIdx >= 0 &&
                  targetIdx < s.n &&
                  Math.abs(s.ly[targetIdx] - s.ly[i]) <= 6
                ) {
                  const slideAmount = take * 0.6;
                  s.h[targetIdx] = Math.min(s.cap[targetIdx] * 1.4, s.h[targetIdx] + slideAmount);
                  if (targetIdx < minI) minI = targetIdx;
                  if (targetIdx > maxI) maxI = targetIdx;
                }
              }

              if (take > 0.25 && puffs.length < 18 && rand() < 0.38 * falloff) {
                puffs.push({ x: sx, y: sy, vol: Math.min(2.2, take * 1.4) });
              }

              if (i < minI) minI = i;
              if (i > maxI) maxI = i;
              accumDirty = true;
            }
          }

          if (maxI >= minI) {
            const prev = touched.get(s);
            if (prev) {
              prev.min = Math.min(prev.min, minI);
              prev.max = Math.max(prev.max, maxI);
            } else {
              touched.set(s, { min: minI, max: maxI });
            }
          }
        }
      }

      // Clean up isolated crumbs & gently taper cleared edges
      for (const [s, range] of touched) {
        const start = Math.max(0, range.min - 2);
        const end = Math.min(s.n - 1, range.max + 2);
        for (let i = start; i <= end; i++) {
          if (s.h[i] <= 0) continue;
          const l = s.nbL[i];
          const r = s.nbR[i];
          const hl = l >= 0 ? s.h[l] : 0;
          const hr = r >= 0 ? s.h[r] : 0;
          if (hl === 0 && hr === 0 && s.h[i] < 1.8) {
            s.h[i] = 0;
          } else {
            const blended = s.h[i] * 0.82 + (hl + hr) * 0.09;
            s.h[i] = blended < 0.55 ? 0 : blended;
          }
        }
      }

      return puffs;
    };

    function buildSprites() {
      sprites = LAYERS.map((layer) => {
        const r = Math.ceil(layer.r[1] * options.size * dpr);
        const size = Math.max(4, r * 2 + 2);
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const ctx = c.getContext('2d');
        const mid = size / 2;
        const grad = ctx.createRadialGradient(mid, mid, 0, mid, mid, r);
        grad.addColorStop(0, `rgba(${options.flakeRgb},${layer.alpha})`);
        grad.addColorStop(Math.max(0, 1 - layer.soft), `rgba(${options.flakeRgb},${layer.alpha})`);
        grad.addColorStop(1, `rgba(${options.flakeRgb},0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
        return { canvas: c, r: r / dpr };
      });
    }

    function resize() {
      // Match the actual CSS layout box of the fixed canvas 1:1
      const cRect = accumCanvas.getBoundingClientRect();
      width = cRect.width || document.documentElement.clientWidth || window.innerWidth;
      height = cRect.height || document.documentElement.clientHeight || window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, options.dprCap);
      [flakeCanvas, accumCanvas].forEach((c) => {
        c.width = Math.round(width * dpr);
        c.height = Math.round(height * dpr);
      });
      flakeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      accumCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildSprites();
      rebuildSurfaces(0.35);
    }

    function drawAccum() {
      accumCtx.clearRect(0, 0, width, height);
      let totalLanded = 0;
      let stillAnimating = false;

      for (const s of surfaces) {
        const { n, lx, ly, h, x, y } = s;
        if (!n) continue;

        let hasSnow = false;
        for (let i = 0; i < n; i++) {
          const diff = h[i] - s.hd[i];
          if (Math.abs(diff) > 0.08) {
            s.hd[i] += diff * 0.35;
            stillAnimating = true;
          } else {
            s.hd[i] = h[i];
          }
          if (h[i] === 0 && s.hd[i] < 0.35) {
            s.hd[i] = 0;
          }
          if (s.hd[i] > 0.35) {
            hasSnow = true;
            totalLanded += s.hd[i];
          }
        }
        if (!hasSnow) continue;

        const grad = accumCtx.createLinearGradient(0, y - options.maxDepth, 0, y + 6);
        grad.addColorStop(0, `rgba(${options.flakeRgb},0.98)`);
        grad.addColorStop(0.65, `rgba(${options.flakeRgb},0.9)`);
        grad.addColorStop(1, `rgba(${options.flakeRgb},0.74)`);
        accumCtx.fillStyle = grad;

        let runStart = -1;

        const flushRun = (endIdx) => {
          if (runStart < 0) return;
          // Skip tiny orphan fragments so cleared surfaces never look grainy
          if (endIdx - runStart >= 3) {
            accumCtx.beginPath();
            accumCtx.moveTo(x + lx[runStart], y + ly[runStart] + 1.5);
            accumCtx.lineTo(x + lx[runStart], y + ly[runStart] - s.hd[runStart] * 0.5);

            for (let i = runStart; i < endIdx; i++) {
              const px0 = x + lx[i];
              const py0 = y + ly[i] - s.hd[i];
              const px1 = x + lx[i + 1];
              const py1 = y + ly[i + 1] - s.hd[i + 1];
              accumCtx.quadraticCurveTo(px0, py0, (px0 + px1) * 0.5, (py0 + py1) * 0.5);
            }

            accumCtx.lineTo(x + lx[endIdx], y + ly[endIdx] - s.hd[endIdx] * 0.5);

            // Trace back along the surface contour (rounded corners, text, SVG slopes)
            for (let i = endIdx; i >= runStart; i--) {
              accumCtx.lineTo(x + lx[i], y + ly[i] + 1.5);
            }

            accumCtx.closePath();
            accumCtx.fill();
          }
          runStart = -1;
        };

        for (let i = 0; i < n; i++) {
          const gap =
            i > 0 &&
            (Math.abs(lx[i] - lx[i - 1]) > 3 || Math.abs(ly[i] - ly[i - 1]) > 8);
          if (s.hd[i] <= 0.35 || gap) {
            flushRun(i - 1);
            if (s.hd[i] <= 0.35) continue;
          }
          if (runStart < 0) runStart = i;
        }
        flushRun(n - 1);
      }

      stats.landed = Math.round(totalLanded);
      accumDirty = stillAnimating;
    }

    function spawnSpray(x, y, dvx, dvy, vol) {
      if (sprayCount >= MAX_SPRAY) return;
      const idx = MAX_BASE + sprayCount++;
      layerIdx[idx] = 2;
      px[idx] = x;
      py[idx] = y;
      vx[idx] = dvx * 0.32 + (rand() - 0.5) * 85;
      vy[idx] = dvy * 0.18 - (38 + rand() * 75) * Math.min(1.6, vol * 0.35);
      pr[idx] = (1.1 + rand() * 1.4) * options.size;
      baseSpeed[idx] = 45 + rand() * 30;
      phase[idx] = rand() * Math.PI * 2;
      swayFreq[idx] = 1.2;
    }

    function stepSimulation(dt, time) {
      const activeCount = Math.min(
        MAX_BASE,
        Math.max(40, Math.round((width * height) / 30000 * options.density))
      );
      stats.flakes = activeCount + sprayCount;

      stepFluid(dt);
      relaxSnow(dt);

      flakeCtx.clearRect(0, 0, width, height);

      // Base falling snow
      for (let i = 0; i < activeCount; i++) {
        const l = layerIdx[i];
        const layer = LAYERS[l];
        const prevY = py[i];

        const gx = (px[i] / width) * GRID_W;
        const gy = (py[i] / height) * GRID_H;
        const fx = windActive ? sampleField(u, gx, gy) * (width / GRID_W) : 0;
        const fy = windActive ? sampleField(v, gx, gy) * (height / GRID_H) : 0;

        const sway =
          Math.sin(time * swayFreq[i] + phase[i]) * layer.sway +
          Math.sin(time * swayFreq[i] * 0.43 + phase[i] * 1.7) * layer.sway * 0.35;
        const targetVx = options.wind * layer.wind + sway + fx * 0.9;
        const targetVy = baseSpeed[i] * options.speed + fy * 0.6;

        vx[i] = lerp(vx[i], targetVx, Math.min(1, dt * 4));
        vy[i] = lerp(vy[i], targetVy, Math.min(1, dt * 4));

        px[i] += vx[i] * dt;
        py[i] += vy[i] * dt;

        if (px[i] < -20) px[i] = width + 20;
        else if (px[i] > width + 20) px[i] = -20;

        if (options.accumulate && layer.lands && py[i] > 0 && py[i] < height) {
          if (tryLand(px[i], prevY, py[i], pr[i])) {
            respawnFlake(i, false);
            continue;
          }
        }

        if (py[i] > height + 20) {
          respawnFlake(i, false);
          continue;
        }

        const sp = sprites[l];
        if (sp) {
          const drawR = pr[i];
          flakeCtx.drawImage(sp.canvas, px[i] - drawR, py[i] - drawR, drawR * 2, drawR * 2);
        }
      }

      // Airborne brushed spray particles (coupled to fluid wind for silky interaction)
      for (let s = sprayCount - 1; s >= 0; s--) {
        const idx = MAX_BASE + s;
        if (windActive) {
          const gx = (px[idx] / width) * GRID_W;
          const gy = (py[idx] / height) * GRID_H;
          vx[idx] += sampleField(u, gx, gy) * (width / GRID_W) * dt * 2.5;
          vy[idx] += sampleField(v, gx, gy) * (height / GRID_H) * dt * 1.8;
        }
        vy[idx] += 155 * dt;
        vx[idx] *= Math.exp(-dt * 2.0);
        px[idx] += vx[idx] * dt;
        py[idx] += vy[idx] * dt;

        if (py[idx] > height + 20 || px[idx] < -20 || px[idx] > width + 20) {
          const last = MAX_BASE + --sprayCount;
          if (idx !== last) {
            px[idx] = px[last];
            py[idx] = py[last];
            vx[idx] = vx[last];
            vy[idx] = vy[last];
            pr[idx] = pr[last];
          }
          continue;
        }

        const sp = sprites[2];
        if (sp) {
          const drawR = pr[idx];
          flakeCtx.drawImage(sp.canvas, px[idx] - drawR, py[idx] - drawR, drawR * 2, drawR * 2);
        }
      }

      if (accumDirty) {
        drawAccum();
      }
    }

    // -------------------------------------------------------------------
    // 5. POINTER INTERACTION
    // -------------------------------------------------------------------
    let lastPointer = null;
    const onPointerMove = (e) => {
      if (!options.interactive) return;
      const now = performance.now();
      if (lastPointer) {
        const dt = Math.max(0.008, (now - lastPointer.t) / 1000);
        const dvx = (e.clientX - lastPointer.x) / dt;
        const dvy = (e.clientY - lastPointer.y) / dt;
        addWindImpulse(e.clientX, e.clientY, dvx * 0.6, dvy * 0.6);

        const puffs = brushSnow(lastPointer.x, lastPointer.y, e.clientX, e.clientY, 18);
        for (const p of puffs) {
          spawnSpray(p.x, p.y, dvx, dvy, p.vol);
        }
      }
      lastPointer = { x: e.clientX, y: e.clientY, t: now };
    };

    const onScroll = () => syncSurfaces();

    // -------------------------------------------------------------------
    // 6. MAIN LOOP & PUBLIC API
    // -------------------------------------------------------------------
    let rafId = 0;
    let fpsFrames = 0;
    let fpsTime = 0;
    let destroyed = false;

    const loop = (now) => {
      if (destroyed) return;
      if (!lastDraw) lastDraw = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastDraw) / 1000));
      lastDraw = now;
      stats.frameMs = Number((dt * 1000).toFixed(1));

      fpsFrames++;
      fpsTime += dt;
      if (fpsTime >= 0.5) {
        stats.fps = Math.round(fpsFrames / fpsTime);
        fpsFrames = 0;
        fpsTime = 0;
      }

      syncSurfaces();
      stepSimulation(dt, now / 1000);
      rafId = requestAnimationFrame(loop);
    };

    window.addEventListener('resize', resize);
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    initParticles();
    resize();
    // Rebuild text/box surfaces once web fonts finish loading
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!destroyed) rebuildSurfaces(0.35);
      });
    }
    rafId = requestAnimationFrame(loop);

    return {
      stats,
      setOptions(next) {
        Object.assign(options, next);
        buildSprites();
        if ('maxDepth' in next) {
          for (const s of surfaces) {
            for (let i = 0; i < s.n; i++) {
              const t = s.n > 1 ? i / (s.n - 1) : 0.5;
              const edgeTaper = Math.sqrt(Math.max(0.25, 4 * t * (1 - t)));
              const drift = computeDrift(s.lx[i], s.seed || 0);
              s.cap[i] = options.maxDepth * (0.62 + 0.38 * edgeTaper) * drift;
              s.h[i] = Math.min(s.h[i], s.cap[i]);
            }
          }
          accumDirty = true;
        }
      },
      fill(fraction = 0.85) {
        for (const s of surfaces) {
          for (let i = 0; i < s.n; i++) {
            s.h[i] = s.cap[i] * fraction * (0.9 + rand() * 0.1);
          }
        }
        accumDirty = true;
      },
      clear() {
        for (const s of surfaces) {
          s.h.fill(0);
          s.hd.fill(0);
        }
        accumDirty = true;
      },
      rebuild() {
        rebuildSurfaces(0.35);
      },
      fastForward(seconds = 10) {
        const steps = Math.round(seconds * 10);
        for (let i = 0; i < steps; i++) {
          stepSimulation(0.1, i * 0.1);
        }
        accumDirty = true;
      },
      destroy() {
        destroyed = true;
        cancelAnimationFrame(rafId);
        window.removeEventListener('resize', resize);
        window.removeEventListener('scroll', onScroll);
        window.removeEventListener('pointermove', onPointerMove);
        flakeCanvas.remove();
        accumCanvas.remove();
      },
      getFluidGrid() {
        return { cols: GRID_W, rows: GRID_H, active: windActive, u, v };
      },
    };
  }

  return { init };
})();

// Auto-init if the page didn't create an instance within one tick
(() => {
  const scriptEl = document.currentScript;

  const start = () => {
    if (window.snow) return;
    const script =
      scriptEl ||
      document.querySelector('script[src*="snowfall-js"], script[src*="snowfalljs"]');
    if (script && script.hasAttribute('data-no-auto-init')) return;

    const target = document.body || document.documentElement;
    if (!target) return;

    const opts = {};
    if (script) {
      if (script.dataset.density) opts.density = Number(script.dataset.density);
      if (script.dataset.speed) opts.speed = Number(script.dataset.speed);
      if (script.dataset.wind) opts.wind = Number(script.dataset.wind);
      if (script.dataset.maxDepth) opts.maxDepth = Number(script.dataset.maxDepth);
      if (script.dataset.zIndex) opts.zIndex = Number(script.dataset.zIndex);
    }

    window.snow = SnowfallJS.init(target, opts);
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => queueMicrotask(start), { once: true });
  } else {
    queueMicrotask(start);
  }
})();