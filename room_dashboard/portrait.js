// Photo avatar: animates a real portrait by warping a triangle mesh built from
// MediaPipe face points (see prepare_portrait.py). avatar.js computes the mouth
// shape for each moment of speech and calls photoAvatar.draw(params) each frame.
// If portrait.json is missing (or the URL has ?avatar=cartoon) the cartoon stays.

(() => {
  const api = { ready: false, draw() {} };
  window.photoAvatar = api;
  if (new URLSearchParams(location.search).get("avatar") === "cartoon") return;

  // MediaPipe face-mesh indices
  const OUT_UP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291];
  const OUT_LO = [146, 91, 181, 84, 17, 314, 405, 321, 375];
  const IN_UP = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308];
  const IN_LO = [95, 88, 178, 87, 14, 317, 402, 318, 324];
  const INNER = [...IN_UP, ...[...IN_LO].reverse()];
  const LIDS = [ // [upper lid, lower lid] pairs; crease points follow part way
    [246, 7], [161, 163], [160, 144], [159, 145], [158, 153], [157, 154], [173, 155],
    [466, 249], [388, 390], [387, 373], [386, 374], [385, 380], [384, 381], [398, 382],
  ];
  const CREASE = [[56, 159], [28, 159], [27, 159], [29, 159], [30, 159], [286, 386], [258, 386], [257, 386], [259, 386], [260, 386]];

  Promise.all([
    fetch("portrait.json", { cache: "no-store" }).then(r => (r.ok ? r.json() : Promise.reject())),
    new Promise((ok, fail) => { const im = new Image(); im.onload = () => ok(im); im.onerror = fail; im.src = "portrait.jpg"; }),
  ]).then(([mesh, img]) => setup(mesh, img)).catch(() => { /* no photo: keep the cartoon */ });

  function setup(mesh, img) {
    const P = mesh.points, N = P.length, nFace = mesh.faceCount;
    const pt = i => P[i];
    const dist = (a, b) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1]);
    const M = [(P[13][0] + P[14][0]) / 2, (P[13][1] + P[14][1]) / 2];
    const W0 = dist(61, 291) / 2, H = dist(10, 152), FW = dist(234, 454), gap = Math.max(1, dist(13, 14));

    // Per-point weights, computed once.
    const jaw = new Float32Array(N), cornerL = new Float32Array(N), cornerR = new Float32Array(N),
          pucker = new Float32Array(N), inner = new Float32Array(N);
    const set = (arr, idx, v) => idx.forEach(i => (arr[i] = v));
    for (let i = 0; i < nFace; i++) {
      const [x, y] = P[i];
      const t = Math.min(1, Math.max(0, (y - (M[1] - 0.2 * gap)) / (0.05 * H)));
      const fx = Math.max(0, 1 - ((x - M[0]) / (0.62 * FW)) ** 2);
      jaw[i] = t * t * (3 - 2 * t) * fx;
      const g = (a, s) => Math.exp(-((x - P[a][0]) ** 2 + (y - P[a][1]) ** 2) / (2 * s * s));
      cornerL[i] = g(61, 0.55 * W0);
      cornerR[i] = g(291, 0.55 * W0);
      pucker[i] = Math.exp(-((x - M[0]) ** 2 + (y - M[1]) ** 2) / (2 * (1.1 * W0) ** 2));
      inner[i] = Math.max(0, 1 - ((x - M[0]) / (W0 * 1.05)) ** 2);
    }
    set(jaw, [...OUT_LO, ...IN_LO], 1);
    set(jaw, [...OUT_UP, ...IN_UP], 0);
    set(jaw, [61, 291, 78, 308], 0.35);
    const isUpIn = new Set(IN_UP), isLoIn = new Set(IN_LO), isUpOut = new Set(OUT_UP), isLoOut = new Set(OUT_LO);

    // Teeth regions from the photo (rest pose): upper and lower halves of the opening.
    const photoHasTeeth = gap > 0.12 * W0;     // smiling photo shows teeth; closed mouth doesn't
    const split = M[1] + gap * 0.1;
    const upperTeeth = [...IN_UP.map(pt), [P[308][0], split], [P[78][0], split]];
    const lowerTeeth = [[P[78][0], split], ...IN_LO.map(pt), [P[308][0], split]];

    // Canvas over the cartoon.
    const host = document.querySelector(".portrait");
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Talking portrait");
    canvas.style.cssText = "width:100%;height:100%;display:block";
    host.appendChild(canvas);
    document.getElementById("avatar").style.display = "none";
    const ctx = canvas.getContext("2d");

    const D = new Float32Array(N * 2);        // displacement per point (source pixels)
    const dst = (i) => [P[i][0] + D[2 * i], P[i][1] + D[2 * i + 1]];
    let lastKey = "";

    function resize() {
      const r = host.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      lastKey = "";
    }
    new ResizeObserver(resize).observe(host);
    resize();

    function path(points) {
      ctx.beginPath();
      points.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    }

    function warpTriangle(a, b, c, k) {
      const s = [P[a], P[b], P[c]], d = [dst(a), dst(b), dst(c)];
      const [x0, y0] = s[0], [x1, y1] = s[1], [x2, y2] = s[2];
      const den = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(den) < 1e-6) return;
      const [u0, v0] = d[0], [u1, v1] = d[1], [u2, v2] = d[2];
      const A = ((u1 - u0) * (y2 - y0) - (u2 - u0) * (y1 - y0)) / den;
      const C = ((u2 - u0) * (x1 - x0) - (u1 - u0) * (x2 - x0)) / den;
      const B = ((v1 - v0) * (y2 - y0) - (v2 - v0) * (y1 - y0)) / den;
      const Dd = ((v2 - v0) * (x1 - x0) - (v1 - v0) * (x2 - x0)) / den;
      const E = u0 - A * x0 - C * y0, F = v0 - B * x0 - Dd * y0;
      // grow the clip slightly so neighbouring triangles leave no hairline seams
      const cx = (u0 + u1 + u2) / 3, cy = (v0 + v1 + v2) / 3, grow = 0.7 / k;
      const g = ([x, y]) => { const l = Math.hypot(x - cx, y - cy) || 1; return [x + (x - cx) / l * grow, y + (y - cy) / l * grow]; };
      ctx.save();
      path(d.map(g));
      ctx.clip();
      ctx.transform(A, B, C, Dd, E, F);
      ctx.drawImage(img, 0, 0);
      ctx.restore();
    }

    api.draw = (p) => {
      // ---- displacement for this frame ----
      const open = Math.max(0, p.open) / 15;
      const drop = open * 0.05 * H;                        // jaw drop
      const widen = (p.w - 19) / 19;                       // + wider (ee), - narrower (oo)
      const close = p.close || 0, bite = p.bite || 0;
      for (let i = 0; i < nFace; i++) {
        const [x] = P[i];
        let dx = widen * W0 * 0.42 * (cornerR[i] - cornerL[i]) - p.round * 0.2 * (x - M[0]) * pucker[i];
        let dy = drop * jaw[i];
        if (isUpOut.has(i) || isUpIn.has(i)) dy -= drop * 0.1;
        if (isUpIn.has(i)) dy += close * gap * 0.45 * inner[i];
        if (isLoIn.has(i)) dy -= (close * 0.55 + bite * 0.75) * gap * inner[i];
        if (isUpOut.has(i)) dy += close * gap * 0.25 * inner[i];
        if (isLoOut.has(i)) dy -= (close * 0.4 + bite * 0.5) * gap * inner[i];
        dy -= (close * 0.2 + bite * 0.2) * gap * jaw[i] * (isLoIn.has(i) || isLoOut.has(i) ? 0 : 1);
        D[2 * i] = dx; D[2 * i + 1] = dy;
      }
      for (const [u, l] of LIDS) D[2 * u + 1] += p.blink * (P[l][1] - P[u][1]) * 0.95;
      for (const [c, u] of CREASE) D[2 * c + 1] += p.blink * Math.abs(P[u][1] - P[c][1]) * 0.35;

      const key = [p.open, p.w, p.round, close, bite, p.blink, p.tilt, p.nod].map(v => (+v).toFixed(2)).join();
      if (key === lastKey) return;
      lastKey = key;

      // ---- draw: photo, then only the triangles that moved ----
      const [x0, y0, cw, ch] = mesh.crop;
      const zoom = 1.04, k = (canvas.width / cw) * zoom;
      const ox = -x0 * k - (canvas.width * (zoom - 1)) / 2 + (p.tilt || 0) * 0.5 * (canvas.width / 200);
      const oy = -y0 * k - (canvas.height * (zoom - 1)) / 2 + (p.nod || 0) * 0.6 * (canvas.width / 200);
      ctx.setTransform(k, 0, 0, k, ox, oy);
      ctx.drawImage(img, 0, 0);
      const moved = i => Math.abs(D[2 * i]) + Math.abs(D[2 * i + 1]) > 0.04;
      for (const [a, b, c] of mesh.triangles) if (moved(a) || moved(b) || moved(c)) warpTriangle(a, b, c, k);

      // ---- mouth opening: dark cavity, teeth riding with each jaw ----
      if (drop > 0.25) {
        const cav = INNER.map(dst);
        ctx.save();
        path(cav); ctx.clip();
        // soft, dark-red mouth interior: darkest in the middle, warmer toward the lips
        const grd = ctx.createRadialGradient(M[0], M[1] + drop * 0.5, 0, M[0], M[1] + drop * 0.5, W0 * 1.1);
        grd.addColorStop(0, "#240a0c");
        grd.addColorStop(0.7, "#4a1a1d");
        grd.addColorStop(1, "#6e2c2e");
        ctx.fillStyle = grd;
        ctx.globalAlpha = Math.min(1, drop / 1.5);
        ctx.fillRect(M[0] - 3 * W0, M[1] - 2 * gap, 6 * W0, 4 * gap + 2 * drop);
        ctx.globalAlpha = 1;
        const upShift = -drop * 0.1, loShift = drop;
        if (photoHasTeeth) {
          // reuse the teeth visible in the photo, each row riding with its jaw
          ctx.save(); path(upperTeeth.map(([x, y]) => [x, y + upShift])); ctx.clip();
          ctx.drawImage(img, 0, upShift); ctx.restore();
          ctx.save(); path(lowerTeeth.map(([x, y]) => [x, y + loShift])); ctx.clip();
          ctx.drawImage(img, 0, loShift); ctx.restore();
        } else {
          // closed-mouth photo: draw simple teeth rows inside the opening
          const top = Math.min(...IN_UP.map(i => dst(i)[1])), bot = Math.max(...IN_LO.map(i => dst(i)[1]));
          const span = Math.max(0, bot - top);
          ctx.fillStyle = "#f3eee6";
          if (p.tt > 0.05) ctx.fillRect(M[0] - 2 * W0, top - 1, 4 * W0, span * 0.28 * p.tt + 1);
          ctx.fillStyle = "#e6dfd4";
          if (p.tb > 0.05) ctx.fillRect(M[0] - 2 * W0, bot - span * 0.2 * p.tb, 4 * W0, span * 0.2 * p.tb + 1);
        }
        ctx.restore();
      }
    };
    api.ready = true;
  }
})();
