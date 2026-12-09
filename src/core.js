/* Kart sim core: track geometry, racing line, speed profile, vehicle dynamics, AI.
   Physics frame: X right, Y "up the map" (Y = -z in three.js), angles CCW. */
(function (root) {
  const G = 9.81;
  const KARTS = {
    // Race karts: simple grip model (grip = lateral g). Turn in faster than the corner allows (k.vPlan, set by the game)
    // and the fronts wash out: washGrip of the grip until you're down to the corner's speed, then they bite and the rear
    // steps out (biteKick). Turning itself costs almost no speed (usScrub/washDrag in g): the brakes have to do it.
    adult: { name: 'Adult', mass: 245, Iz: 52, L: 1.05, power: 14900, fMax: 1250, vMax: 15.65, regen: 300,
      brakeMax: 4400, vRev: 5.5, revForce: 1700, grip: 2.1, gripHi: 3.3, gripV0: 6, yawResp: 11.5, latGrip: 20, steerMax: 0.48, steerFade: 1000, cda: 0.62, crr: 0.018,
      washOver: 1.12, washGrip: 0.2, washDrag: 0.05, biteKick: 0.9, usScrub: 0.03, powerSlide: 0.2, slideScrub: 1.2, slideAngle: 0.3 },
    drift: { name: 'Drift', mass: 240, Iz: 50, L: 1.05, power: 12500, fMax: 1150, vMax: 13.4, regen: 200,
      brakeMax: 2050, vRev: 5, revForce: 1600, grip: 1.35, yawResp: 9, latGrip: 13, steerMax: 0.7, steerFade: 1000, cda: 0.62, crr: 0.016, drift: true, muF: 1.5, muR: 1.4 },
    junior: { name: 'Junior', mass: 190, Iz: 40, L: 1.0, power: 4500, fMax: 720, vMax: 8.94, regen: 200,
      brakeMax: 3200, vRev: 4, revForce: 1300, grip: 2.1, gripHi: 2.6, gripV0: 4, yawResp: 11.5, latGrip: 20, steerMax: 0.48, steerFade: 1000, cda: 0.5, crr: 0.018,
      washOver: 1.12, washGrip: 0.2, washDrag: 0.05, biteKick: 0.9, usScrub: 0.03, powerSlide: 0.2, slideScrub: 1.2, slideAngle: 0.3 },
  };
  const wrap = (i, n) => ((i % n) + n) % n;
  // Tyre grip falls off with speed: lots of bite at hairpin speeds, much less near top speed (kp.grip -> kp.gripHi).
  function gripAt(kp, v) { if (kp.gripHi == null) return kp.grip; const v0 = kp.gripV0 || 5, t = Math.min(1, Math.max(0, (Math.abs(v) - v0) / (kp.vMax - v0))); return kp.grip + (kp.gripHi - kp.grip) * Math.pow(t, kp.gripPow || 1); }
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  function curvature3(ax, ay, bx, by, cx, cy) {
    const d1x = bx - ax, d1y = by - ay, d2x = cx - bx, d2y = cy - by;
    const cr = d1x * d2y - d1y * d2x;
    return (2 * cr) / (Math.hypot(d1x, d1y) * Math.hypot(d2x, d2y) * Math.hypot(cx - ax, cy - ay) + 1e-9);
  }
  function buildTrack(T, field) {
    const N = T.x.length, F = () => new Float64Array(N);
    const tr = { N, x: F(), y: F(), tx: F(), ty: F(), nx: F(), ny: F(), wl: F(), wr: F(), k: F(),
      s: new Float64Array(N + 1), ledL: new Uint8Array(N), ledR: new Uint8Array(N) };
    for (let i = 0; i < N; i++) {
      tr.x[i] = T.x[i]; tr.y[i] = -T.z[i]; tr.wl[i] = T.wl[i]; tr.wr[i] = T.wr[i];
      tr.ledL[i] = T.bl.charCodeAt(i) === 49 ? 1 : 0; tr.ledR[i] = T.br.charCodeAt(i) === 49 ? 1 : 0;
    }
    for (let i = 0; i < N; i++) {
      const a = wrap(i - 1, N), b = wrap(i + 1, N);
      let dx = tr.x[b] - tr.x[a], dy = tr.y[b] - tr.y[a]; const l = Math.hypot(dx, dy); dx /= l; dy /= l;
      tr.tx[i] = dx; tr.ty[i] = dy; tr.nx[i] = -dy; tr.ny[i] = dx;
      tr.k[i] = curvature3(tr.x[a], tr.y[a], tr.x[i], tr.y[i], tr.x[b], tr.y[b]);
    }
    for (let i = 0; i < N; i++) { // inner edge never folds over in hairpins
      let km = 0;
      for (let j = -3; j <= 3; j++) { const kk = tr.k[wrap(i + j, N)]; if (Math.abs(kk) > Math.abs(km)) km = kk; }
      const lim = 0.82 / Math.max(Math.abs(km), 1e-4);
      if (km > 0) tr.wl[i] = Math.min(tr.wl[i], lim); else tr.wr[i] = Math.min(tr.wr[i], lim);
      tr.wl[i] = Math.max(tr.wl[i], 1.5); tr.wr[i] = Math.max(tr.wr[i], 1.5);
    }
    for (let i = 0; i < N; i++) { const b = wrap(i + 1, N); tr.s[i + 1] = tr.s[i] + Math.hypot(tr.x[b] - tr.x[i], tr.y[b] - tr.y[i]); }
    if (field) { tr.field = field;
      // re-centre the traced centreline between the real walls, then rebuild its frame
      const frame = () => { for (let i = 0; i < N; i++) { const a = wrap(i - 1, N), b = wrap(i + 1, N); let dx = tr.x[b] - tr.x[a], dy = tr.y[b] - tr.y[a]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        tr.tx[i] = dx; tr.ty[i] = dy; tr.nx[i] = -dy; tr.ny[i] = dx; tr.k[i] = curvature3(tr.x[a], tr.y[a], tr.x[i], tr.y[i], tr.x[b], tr.y[b]); } };
      const march = (i, side) => { let d = 0; while (d < 12 && sdf(field, tr.x[i] + tr.nx[i] * d * side, tr.y[i] + tr.ny[i] * d * side) > 0.05) d += 0.1; return d; };
      for (let it = 0; it < 40; it++) {
        frame();
        const sh = new Float64Array(N);
        for (let i = 0; i < N; i++) { const l = march(i, 1), r = march(i, -1); sh[i] = clamp((l - r) * 0.35, -0.6, 0.6); }
        for (let i = 0; i < N; i++) { tr.x[i] += tr.nx[i] * sh[i]; tr.y[i] += tr.ny[i] * sh[i]; }
        for (let p = 0; p < 2; p++) for (let i = 0; i < N; i++) { const a = wrap(i - 1, N), b = wrap(i + 1, N);
          const px = tr.x[i] * 0.5 + (tr.x[a] + tr.x[b]) * 0.25, py = tr.y[i] * 0.5 + (tr.y[a] + tr.y[b]) * 0.25;
          if (sdf(field, px, py) > 0.8) { tr.x[i] = px; tr.y[i] = py; } }
        const cum = [0]; for (let i = 0; i < N; i++) { const b2 = wrap(i + 1, N); cum.push(cum[i] + Math.hypot(tr.x[b2] - tr.x[i], tr.y[b2] - tr.y[i])); }
        const X = Float64Array.from(tr.x), Y = Float64Array.from(tr.y), Lt = cum[N]; let j = 0;
        for (let i = 0; i < N; i++) { const t = (i * Lt) / N; while (cum[j + 1] < t) j++; const f = (t - cum[j]) / (cum[j + 1] - cum[j] || 1), b2 = wrap(j + 1, N);
          tr.x[i] = X[j] + (X[b2] - X[j]) * f; tr.y[i] = Y[j] + (Y[b2] - Y[j]) * f; }
      }
      frame();
      for (let i = 0; i < N; i++) { const b = wrap(i + 1, N); tr.s[i + 1] = tr.s[i] + Math.hypot(tr.x[b] - tr.x[i], tr.y[b] - tr.y[i]); }
      for (let i = 0; i < N; i++) for (const side of [1, -1]) { let d = 0; while (d < 14 && sdf(field, tr.x[i] + tr.nx[i] * d * side, tr.y[i] + tr.ny[i] * d * side) > 0.05) d += 0.1; if (side > 0) tr.wl[i] = d; else tr.wr[i] = d; }
      for (let i = 0; i < N; i++) { let km = 0; for (let j = -2; j <= 2; j++) { const kk = tr.k[wrap(i + j, N)]; if (Math.abs(kk) > Math.abs(km)) km = kk; } const lim = 0.95 / Math.max(Math.abs(km), 1e-4); if (km > 0) tr.wl[i] = Math.min(tr.wl[i], lim); else tr.wr[i] = Math.min(tr.wr[i], lim); tr.wl[i] = Math.max(tr.wl[i], 1.2); tr.wr[i] = Math.max(tr.wr[i], 1.2); } }
    tr.length = tr.s[N];
    return tr;
  }
  function project(tr, px, py, hint, back = 6, fwd = 10) {
    const N = tr.N; let best = 1e18, bi = hint, bt = 0;
    for (let j = -back; j <= fwd; j++) {
      const i = wrap(hint + j, N), b = wrap(i + 1, N);
      const ax = tr.x[i], ay = tr.y[i], dx = tr.x[b] - ax, dy = tr.y[b] - ay;
      const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
      const qx = ax + dx * t - px, qy = ay + dy * t - py, d = qx * qx + qy * qy;
      if (d < best) { best = d; bi = i; bt = t; }
    }
    const b = wrap(bi + 1, N);
    let nx = tr.nx[bi] * (1 - bt) + tr.nx[b] * bt, ny = tr.ny[bi] * (1 - bt) + tr.ny[b] * bt;
    const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
    const cx = tr.x[bi] + (tr.x[b] - tr.x[bi]) * bt, cy = tr.y[bi] + (tr.y[b] - tr.y[bi]) * bt;
    return { i: bi, t: bt, lat: (px - cx) * nx + (py - cy) * ny, nx, ny,
      wl: tr.wl[bi] * (1 - bt) + tr.wl[b] * bt, wr: tr.wr[bi] * (1 - bt) + tr.wr[b] * bt,
      s: tr.s[bi] + (tr.s[bi + 1] - tr.s[bi]) * bt };
  }
  function racingLine(tr, margin = 0.9, iters = 2500) {
    const N = tr.N, o = new Float64Array(N), X = new Float64Array(N), Y = new Float64Array(N);
    const upd = (i) => { X[i] = tr.x[i] + tr.nx[i] * o[i]; Y[i] = tr.y[i] + tr.ny[i] * o[i]; };
    for (let i = 0; i < N; i++) upd(i);
    for (let it = 0; it < iters; it++) for (let i = 0; i < N; i++) {
      const a2 = wrap(i - 2, N), a = wrap(i - 1, N), b = wrap(i + 1, N), b2 = wrap(i + 2, N);
      const mx = (-X[a2] + 4 * X[a] + 4 * X[b] - X[b2]) / 6, my = (-Y[a2] + 4 * Y[a] + 4 * Y[b] - Y[b2]) / 6;
      const d = (mx - X[i]) * tr.nx[i] + (my - Y[i]) * tr.ny[i];
      o[i] = clamp(o[i] + 0.5 * d, -(tr.wr[i] - margin), tr.wl[i] - margin); upd(i);
    }
    return { o, x: X, y: Y };
  }
  function driveForce(kp, v, thr, over = 0) {
    if (thr <= 0) return 0;
    let f = thr * Math.min(kp.fMax, kp.power / Math.max(v, 0.5));
    const vm = kp.vMax + over; if (v > vm - 0.4) f *= clamp((vm - v) / 0.4, 0, 1); // speed governor (a draft lets you creep a little over it)
    return f;
  }
  function speedProfile(px, py, kp, muScale = 0.95) {
    const N = px.length, ds = new Float64Array(N), k = new Float64Array(N), v = new Float64Array(N), ks = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const a = wrap(i - 1, N), b = wrap(i + 1, N);
      ds[i] = Math.hypot(px[b] - px[i], py[b] - py[i]); k[i] = curvature3(px[a], py[a], px[i], py[i], px[b], py[b]);
    }
    for (let i = 0; i < N; i++) ks[i] = (k[wrap(i - 1, N)] + 2 * k[i] + k[wrap(i + 1, N)]) / 4;
    const m = kp.mass, muAt = (vv) => gripAt(kp, vv) * muScale;
    for (let i = 0; i < N; i++) { const kk = Math.max(Math.abs(ks[i]), 1e-5); let vv = kp.vMax; for (let it = 0; it < 6; it++) vv = Math.min(kp.vMax, Math.sqrt((muAt(vv) * G) / kk)); v[i] = vv; }
    const ell = (vv, i) => Math.sqrt(Math.max(0, 1 - Math.min(1, (vv * vv * Math.abs(ks[i])) / (muAt(vv) * G)) ** 2));
    const res = (vv) => (0.6 * kp.cda * vv * vv + kp.crr * m * G) / m;
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < N; i++) {
        const b = wrap(i + 1, N), vv = v[i];
        const a = driveForce(kp, vv, 1) / m * Math.max(0.6, ell(vv, i)) - res(vv);
        const vn = Math.sqrt(Math.max(0.1, vv * vv + 2 * a * ds[i])); if (vn < v[b]) v[b] = vn;
      }
      for (let j = N - 1; j >= 0; j--) {
        const i = wrap(j + 1, N), vv = v[i];
        const brk = (kp.brakeMax / m) * Math.max(0.6, ell(vv, i)) * 0.85;
        const vn = Math.sqrt(vv * vv + 2 * (brk + res(vv)) * ds[j]); if (vn < v[j]) v[j] = vn;
      }
    }
    let t = 0; const time = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) { const b = wrap(i + 1, N); t += ds[i] / ((v[i] + v[b]) / 2); time[i + 1] = t; }
    return { v, ds, k: ks, lap: t, time };
  }
  function makeKart(kp) {
    return { kp, x: 0, y: 0, psi: 0, vx: 0, vy: 0, r: 0, ax: 0, ay: 0, delta: 0, throttle: 0, brake: 0, steer: 0,
      slipF: 0, slipR: 0, locked: false, under: false, reversing: false, revT: 0, wallT: 0, hint: 0, lat: 0, s: 0, hit: 0, bump: 0, wheelRot: 0,
      slide: 0, draft: 0, bumpG: 1, bumpH: 0, scrape: 0 };
  }
  function sdf(f, x, y) {
    let gx = (x - f.x0) / f.res - 0.5, gz = (-y - f.z0) / f.res - 0.5;
    gx = clamp(gx, 0, f.w - 1.001); gz = clamp(gz, 0, f.h - 1.001);
    const ix = gx | 0, iz = gz | 0, fx = gx - ix, fz = gz - iz, w = f.w, D = f.d, o = iz * w + ix;
    return ((D[o] * (1 - fx) + D[o + 1] * fx) * (1 - fz) + (D[o + w] * (1 - fx) + D[o + w + 1] * fx) * fz - 128) / 100;
  }
  // Bumpy braking zones: a patch of uneven concrete. Returns surface height (m) and a grip/brake factor (<1 on the crests).
  function bumpAt(zones, x, y) {
    let wgt = 0;
    for (const z of zones) { const d = Math.hypot(x - z.x, y - z.y); if (d < z.r) wgt = Math.max(wgt, Math.min(1, (z.r - d) / 4)); }
    if (wgt <= 0) return { g: 1, h: 0 };
    const h = 0.6 * Math.sin(x * 2.1 + y * 0.9) * Math.sin(y * 2.7 - x * 0.6) + 0.4 * Math.sin(x * 4.7 + y * 3.9 + 1.3);
    const q = Math.sin(x * 1.7 - y * 2.3 + 0.4) * Math.sin(x * 0.8 + y * 3.1);
    return { g: 1 - wgt * 0.34 * Math.max(0, q) - wgt * 0.08, h: wgt * 0.018 * h };
  }
  // Grip-first kart model: the tyres hold whatever line you ask for up to the grip limit, past it the front washes wide.
  // The rear can still let go: karts brake on the rear axle only, so heavy braking while turning hard (or a bump
  // mid-corner) overloads the rear tyres and the kart starts to rotate. Lift and countersteer to catch it, or it spins.
  // Drift kart above walking pace: a two-axle tyre model. Each axle makes grip from its slip angle (peaking, then easing
  // off as it slides), throttle uses up rear grip (power oversteer), and the grippy fronts pull the nose back when you
  // counter-steer, so a drift can be balanced on the throttle and held. Lifting gives the rear its grip back.
  function stepDrift(k, dt) {
    const n = Math.max(1, Math.ceil(dt * 720)), h = dt / n;
    for (let i = 0; i < n; i++) driftSub(k, h);
  }
  const tyre = (al, mu, Fz, ap, Cc) => mu * Fz * Math.sin(Cc * Math.atan((Math.tan(Math.PI / (2 * Cc)) / ap) * al));
  // race-kart tyre: grip builds steadily with slip angle and flattens out (no peak to fall off, so no snap); `fall` lets the
  // front ease off a little when it is asked for far more angle than it can use
  const tyreS = (al, mu, Fz, as, fall, xp = 2.5, w = 4) => { const x = Math.abs(al) / as; let f = Math.tanh(x); if (fall && x > xp) f *= Math.max(1 - fall, 1 - fall * (x - xp) / w); return Math.sign(al) * mu * Fz * f; };
  function driftSub(k, dt) {
    const kp = k.kp, m = kp.mass, L = kp.L, a = L * 0.48, b = L - a, hcg = kp.hcg || 0.28, Iz = kp.Iz;
    const v = k.vx, av = Math.abs(v);
    // counter-steering points the front wheels along the way you're travelling (what good hands do), never past it,
    // so holding opposite lock holds or gently straightens a drift instead of whipping it round the other way
    const beta0 = Math.atan2(k.vy, v), betaF = Math.atan2(k.vy + L * 0.48 * k.r, v);
    let dCmd = k.steer * kp.steerMax / (1 + av / kp.steerFade);
    // counter-steering = steering against the kart's rotation (in a slow, tight turn the kart's body angle, rotation and steering
    // all point the same way, and that is just turning, not a slide)
    const geomTurn = kp.rearCatch && k.steer * k.r > 0 && k.r * beta0 > 0, sliding = Math.abs(beta0) > 0.06 && !geomTurn;
    if (sliding && k.steer * beta0 > 0) dCmd = Math.sign(k.steer) * Math.min(Math.abs(dCmd), Math.max(0.03, Math.abs(betaF) * 0.8));
    else if (Math.abs(k.steer) < 0.15 && Math.abs(beta0) > 0.06 && (!kp.rearCatch || sliding)) dCmd = betaF * 0.8; // hands off: caster lets the wheels follow the slide
    else if (kp.rearCatch) { // steering into the turn: no more lock than the front tyres can use at this speed (drivers feel where it stops biting)
      const gsc = kp.gripHi != null ? gripAt(kp, v) / kp.grip : 1, dUse = (Math.atan(L * Math.min(kp.muF, kp.muR) * gsc * G / Math.max(v * v, 1)) + 0.02) * (1 + (kp.overdrive || 0) * (k.odm || 0)); // at speed you can ask for more lock than the fronts can use, and they wash out
      dCmd = clamp(dCmd, -dUse, dUse); }
    k.delta += clamp(dCmd - k.delta, -4.2 * dt, 4.2 * dt);
    const thr = k.throttle, brk = k.brake, bg = k.bumpG == null ? 1 : k.bumpG, dr = k.draft || 0;
    let Fx = 0, Fb = 0; k.reversing = false; k.revT = 0;
    if (thr > 0.05) Fx += driveForce(kp, v, thr, k.vLim ? Math.min(dr * 0.6, k.vLim - kp.vMax) : dr * 0.6);
    if (k.vLim && v > k.vLim + 0.3) Fx -= kp.brakeMax * 0.35;
    if (brk > 0.05) Fb = brk * kp.brakeMax * bg;
    if (thr < 0.05 && brk < 0.05) Fx -= kp.regen;
    const axF = k.axF || 0, Fzf = Math.max(200, m * G * b / L - m * axF * hcg / L), Fzr = Math.max(200, m * G * a / L + m * axF * hcg / L);
    const gs = kp.gripHi != null ? gripAt(kp, v) / kp.grip : 1; // grip falls off with speed
    // tyres grip a little less per kilo the more load they carry, which tames how much braking/lifting swings the balance
    const ls = kp.loadSens || 0, Ff0 = m * G * b / L, Fr0 = m * G * a / L;
    const muF = kp.muF * gs * (0.8 + 0.2 * bg) * Math.pow(Fzf / Ff0, -ls), muR = kp.muR * gs * (0.75 + 0.25 * bg) * Math.pow(Fzr / Fr0, -ls), capR = muR * Fzr;
    const bF = kp.brakeFront || 0, FbF = Math.min(Fb * bF, muF * Fzf * 0.9);   // share of braking on the front wheels
    const Fxr = clamp(Fx - Fb * (1 - bF), -capR * (kp.rearCatch ? 0.6 : 0.98), capR * 0.95); // race karts: braking stops just short of locking the rear
    const af = k.delta - Math.atan2(k.vy + a * k.r, v), ar = -Math.atan2(k.vy - b * k.r, v);
    const wt = k.wallT > 0 ? Math.min(1, k.wallT / 0.25) : 0;
    const tF = kp.tyreF || [0.11, 1.2], tR = kp.tyreR || [0.085, 1.4]; // [peak slip angle, falloff shape]
    if (kp.overdrive) { const tgt = k.wash ? 1 : clamp((av - (kp.odV0 || 11)) / (kp.vMax - (kp.odV0 || 11)), 0, 1); k.wm = k.wash ? 1 : Math.max(0, (k.wm || 0) - dt / (kp.odFade || 1)); k.odm = Math.max(tgt, k.wm); }
    if (kp.overdrive) { const xf = Math.abs(af) / tF[0]; if (xf > (tF[2] || 2.5) && av > (kp.odV0 || 11)) k.wash = true; else if (xf < 1 || av < (kp.odV0 || 11) * (kp.washEnd || 0.85)) k.wash = false; }
    const fallF = kp.vs0 != null ? tF[1] * clamp((av * Math.abs(Math.sin(af)) - kp.vs0) / (kp.vs1 || 2), 0, 1) : tF[1]; // rubber loses more grip the faster it slides
    let Fyf = (kp.smoothTyres ? tyreS(af, muF, Fzf, tF[0], fallF, tF[2] || 2.5, tF[3] || 4) : tyre(af, muF, Fzf, tF[0], tF[1])) * Math.sqrt(Math.max(0.2, 1 - (FbF / (muF * Fzf)) ** 2)) * (1 - 0.45 * wt);
    // braking/driving uses up rear grip, but a tyre sliding sideways still resists it (more the further it slides)
    let Fyr = (kp.smoothTyres ? tyreS(ar, muR, Fzr, tR[0], tR[1] || 0, tR[2] || 2.5, tR[3] || 4) : tyre(ar, muR, Fzr, tR[0], tR[1])) * Math.max(Math.sqrt(Math.max(0.04, 1 - (Fxr / capR) ** 2)), kp.rearCatch ? Math.min(1, Math.abs(ar) * 2) : 0) * (1 - 0.45 * wt);
    // done right (counter-steering), a big angle doesn't snap round: past ~38 degrees the rear finds grip again
    const beta = Math.atan2(k.vy, v);
    if (Math.abs(beta) > 0.66 && k.delta * beta > 0.02) Fyr *= 1 + 2.2 * Math.min(0.5, Math.abs(beta) - 0.66);
    // race karts: the rear slides a little and settles (the solid axle and the driver's hands catch it) instead of letting go
    if (kp.rearCatch && Math.abs(beta) > 0.08 && k.r * beta < 0 && (!kp.catchNeedsCS || k.steer * beta > -0.08)) Fyr *= 1 + kp.rearCatch * Math.min(0.6, Math.abs(beta) - 0.08); // only with opposite lock (or hands off): keep steering into the slide and it goes round
    const scrubF = kp.scrub && kp.smoothTyres ? kp.scrub * muF * Fzf * clamp((Math.abs(af) / tF[0] - (tF[2] || 2.5)) / (tF[3] || 4), 0, 1) : 0;
    const cd = Math.cos(k.delta), sd = Math.sin(k.delta), drag = 0.6 * kp.cda * (1 - 0.45 * dr) * v * av + kp.crr * m * G + scrubF * Math.sign(v);
    const FX = Fxr - FbF - Fyf * sd - drag, FY = Fyr + Fyf * cd, MZ = a * Fyf * cd - b * Fyr;
    k.vx += (FX / m + k.vy * k.r) * dt; k.vy += (FY / m - k.vx * k.r) * dt; k.r = clamp(k.r + (MZ / Iz) * dt, -7, 7);
    k.axF = axF + (FX / m - axF) * Math.min(1, dt * (kp.pitchRate || 8)); k.ax = FX / m; k.ay = FY / m;
    if (k.wallT > 0) k.wallT -= dt;
    const c = Math.cos(k.psi), s = Math.sin(k.psi);
    k.x += (c * k.vx - s * k.vy) * dt; k.y += (s * k.vx + c * k.vy) * dt; k.psi += k.r * dt;
    k.slide = clamp((Math.abs(ar) - (kp.rearCatch ? 0.16 : 0.09)) / 0.3, 0, 1); // race karts carry a few degrees of rear slip at the limit; that isn't a slide
    k.under = Math.abs(af) > 0.18 && av > 3;
    k.slipR = Math.atan2(Math.abs(k.vy), Math.max(av, 1)); k.slipF = k.under ? 0.3 : 0; k.locked = Fb > 0.5 * kp.brakeMax && k.slide > 0.35;
    k.wheelRot += (k.vx / 0.13) * dt;
  }
  function stepKart(k, dt) {
    // above walking pace: the two-axle tyre model for drivers (and drift karts); AI race karts keep the simpler grip model,
    // which their steering is built for, with the same speed-dependent grip so their pace matches
    if (k.kp.muF && k.vx > 3 && !k.hold && (!k.ai || k.kp.drift)) return stepDrift(k, dt);
    const kp = k.kp, m = kp.mass, L = kp.L;
    const v = k.vx, av = Math.abs(v);
    const lock = kp.steerMax / (1 + av / kp.steerFade);
    k.delta += clamp(k.steer * lock - k.delta, -4.2 * dt, 4.2 * dt); // ~1.3x the original 3.2 rad/s rack
    const thr = k.throttle, brk = k.brake, bg = k.bumpG == null ? 1 : k.bumpG, dr = k.draft || 0;
    let F = 0;
    if (thr > 0.05) { if (v > -0.3) F += driveForce(kp, Math.max(v, 0), thr, k.vLim ? Math.min(dr * 0.6, k.vLim - kp.vMax) : dr * 0.6); else F += kp.brakeMax * thr; }
    if (k.vLim && v > k.vLim + 0.3) F -= kp.brakeMax * 0.35; // pit limiter pulls you down to the limit
    k.reversing = false;
    if (brk > 0.05) {
      if (v > 0.35) { F -= brk * kp.brakeMax * bg; k.revT = 0; }
      else {
        k.revT = (k.revT || 0) + dt;
        if (k.hold) F -= kp.brakeMax * Math.max(-1, Math.min(1, v * 4)); // parked: hold still, never reverse
        else if (k.revT > 0.12 && thr < 0.05) { k.reversing = true; if (v > -kp.vRev) F -= brk * kp.revForce; }
        else if (v > 0) { k.vx = 0; }
      }
    } else k.revT = 0;
    if (thr < 0.05 && brk < 0.05 && av > 0.5) F -= Math.sign(v) * kp.regen; // lift-off regen
    F -= 0.6 * kp.cda * (1 - 0.45 * dr) * v * av + (av > 0.05 ? kp.crr * m * G * Math.sign(v) : 0);
    const ax = F / m;
    const gmax = gripAt(kp, v) * G * (0.8 + 0.2 * bg);
    const fc = Math.sqrt(Math.max(0.6, 1 - (ax / gmax) ** 2));
    const rWant = (k.vx * Math.tan(k.delta)) / L;
    const rMax0 = (gmax * fc) / Math.max(av, 0.5);
    const over = Math.abs(rWant) / Math.max(rMax0, 1e-6) - 1;
    // Turn in faster than the corner allows and the fronts wash out: the wheels turn but the heavy kart keeps going
    // straight. They stay washed out until you're down to the corner's speed (brake, or let friction do it), then they
    // bite and the light rear steps out. Let go of the steering and there's nothing left to wash out.
    // (only on the way in: the first half second of a turn, so accelerating out of a corner never washes out)
    k.turnT = Math.abs(k.steer) < 0.2 ? 0 : (k.turnT || 0) + dt;
    if (kp.washOver && k.vPlan != null && !k.hold && v > 0) {
      if (!k.wash) { if (k.turnT > 0 && k.turnT < 0.5 && (k.ax || 0) < 1 && Math.abs(k.steer) > 0.3 && over > 0.15 && av > 7 && av > k.vPlan * kp.washOver + 0.3) { k.wash = true; k.vBite = k.vPlan; } }
      else {
        k.vBite = Math.min(k.vBite, k.vPlan);
        if (Math.abs(k.steer) < 0.15 || av < 4) k.wash = false;
        else if (av <= k.vBite * (1 + (kp.washOver - 1) * 0.5) + 0.2) { k.wash = false; if (over > 0) k.slide = Math.max(k.slide, kp.biteKick * Math.min(1, over)); }
      }
    } else k.wash = false;
    // Well over the limit (not washed out): the overdriven fronts give up a little grip and the kart runs wide.
    const rMax = rMax0 * (k.wash ? kp.washGrip : over > 0.3 ? 1 - 0.12 * Math.min(1, (over - 0.3) * 2) : 1);
    const rT = clamp(rWant, -rMax, rMax);
    k.under = (over > 0.02 || !!k.wash) && av > 3;
    // sliding fronts drag a little speed off, but nowhere near what the brakes do (the corner must not slow you for free)
    const usG = k.wash ? (kp.washDrag ?? 0.05) : over > 0 ? (kp.usScrub ?? 0.15) * Math.min(1, over * 1.5) : 0;
    if (usG && av > 2) k.vx -= Math.sign(v) * G * usG * dt;
    // rear breakaway
    const brkF = v > 0.35 ? brk : 0;
    const rearCap = gmax * (kp.drift ? (0.74 - 0.18 * thr) : 1) * (1 - 0.5 * brkF) * (0.72 + 0.28 * bg);
    const demand = Math.abs(k.vx * k.r);
    const counter = k.r * k.delta < 0 && Math.abs(k.delta) > 0.04 ? Math.min(1, Math.abs(k.delta) / 0.25) : 0;
    // driver's kart on the exit: plenty of throttle near the grip limit lets the rear step out a little and rotate the kart
    if (kp.powerSlide && k.vPlan != null && thr > 0.5 && av > 4 && av < kp.vMax * 0.9 && demand > 0.75 * gmax) k.slide = Math.max(k.slide, kp.powerSlide * thr * Math.min(1, (demand / gmax - 0.75) * 5));
    if (av > 5 && demand > rearCap * 1.06) k.slide += (demand / rearCap - 1.06) * 6 * dt;
    else k.slide -= (kp.drift ? (thr < 0.05 ? 1.1 : 0.35) : (thr < 0.05 && brkF < 0.1 ? 1.5 : 0.9)) * dt;
    k.slide -= counter * (kp.drift ? 0.9 : 1.6) * dt;
    k.slide = clamp(k.slide, 0, kp.drift ? 1 : 1.6);
    const sl = Math.min(1, k.slide);
    const wt = k.wallT > 0 ? Math.min(1, k.wallT / 0.25) : 0;
    k.r += (rT - k.r) * Math.min(1, kp.yawResp * (1 - 0.88 * sl) * (1 - 0.55 * wt) * dt);
    if (sl > 0.02 && av > 1) k.r += Math.sign(k.r) * sl * sl * (kp.drift ? 7 : 12) * Math.min(1, av / 8) * (1 - (kp.drift ? 0.95 : 0.7) * counter) * dt;
    if (kp.drift && av > 2) { const beta = Math.atan2(k.vy, Math.max(Math.abs(k.vx), 0.5)); const ex = Math.abs(beta) - 0.5; if (ex > 0 && k.r * beta < 0) k.r -= Math.sign(k.r) * ex * 9 * dt; } // past ~30 deg the hard rear bites back: drifts hold an angle instead of spinning
    k.r = clamp(k.r, -7, 7);
    const lg = kp.latGrip * (1 - 0.45 * wt) * (1 - 0.85 * sl);
    // race karts: a sliding rear swings the back out, so the kart points into the corner more than it's travelling
    // (the tyres pull the sideways speed towards that slide angle instead of towards zero; the angle itself costs no speed,
    // only slideScrub does)
    const vyT = !kp.drift && kp.slideAngle && sl > 0.02 && av > 3 ? -Math.sign(k.r) * Math.abs(k.vx) * Math.tan(kp.slideAngle * sl) : 0;
    let nvx = k.vx + (ax + (k.vy - vyT) * k.r) * dt;
    let nvy = vyT + (k.vy - k.vx * k.r * dt + k.vx * rT * dt - vyT) * Math.exp(-lg * dt);
    if (sl > 0.05) { const sp = Math.hypot(nvx, nvy); if (sp > 0.1) { const f = Math.max(0, 1 - sl * (kp.drift ? 0.9 : (kp.slideScrub ?? 2.5)) * dt / Math.max(sp, 1)); nvx *= f; nvy *= f; } }
    if (k.wallT > 0) k.wallT -= dt;
    if (Math.abs(nvx) < 0.03 && thr < 0.05 && !k.reversing) nvx = 0;
    k.vx = nvx; k.vy = nvy; k.ax = ax; k.ay = nvx * k.r;
    const c = Math.cos(k.psi), s = Math.sin(k.psi);
    k.x += (c * nvx - s * nvy) * dt; k.y += (s * nvx + c * nvy) * dt; k.psi += k.r * dt;
    k.slipR = Math.atan2(Math.abs(nvy), Math.max(av, 1)); k.slipF = k.under ? 0.3 : 0; k.locked = sl > 0.35 && brkF > 0.5;
    k.wheelRot += (nvx / 0.13) * dt;
  }
  const CORNERS = [[0.96,0],[-0.935,0],[0.96,0.25],[0.96,-0.25],[0.93,0.45],[0.93,-0.45],[0.85,0.53],[0.85,-0.53],[0.72,0.56],[0.72,-0.56],[0.6,0.65],[0.6,-0.65],[0.47,0.66],[0.47,-0.66],[0.34,0.65],[0.34,-0.65],[0.2,0.68],[0.2,-0.68],[0,0.68],[0,-0.68],[-0.2,0.68],[-0.2,-0.68],[-0.43,0.68],[-0.43,-0.68],[-0.47,0.7],[-0.47,-0.7],[-0.58,0.705],[-0.58,-0.705],[-0.69,0.7],[-0.69,-0.7],[-0.75,0.664],[-0.75,-0.664],[-0.85,0.64],[-0.85,-0.64],[-0.9,0.55],[-0.9,-0.55],[-0.93,0.35],[-0.93,-0.35],[-0.935,0.15],[-0.935,-0.15]]; // outline of the kart model as driven: nose, front tyres, pods, rear tyres, rear bumper
  // Barrier contact: proper rigid-body impulses at each touching corner (restitution ~0.2, plastic-on-plastic friction ~0.25),
  // including the yaw the hit puts into the kart. No heading snaps: a nose-first hit turns the kart away from the wall
  // because the push lands ahead of the centre of mass; a rear clip kicks the tail. For a moment after a hit the tyres
  // are sliding, so that rotation is allowed to play out before grip takes over again.
  function collideWalls(k, tr, dt = 1 / 240) {
    const p = project(tr, k.x, k.y, k.hint); k.hint = p.i; k.lat = p.lat; k.s = p.s;
    const f = tr.cfield || tr.field, kp = k.kp, hits = [];
    let cnX = 0, cnY = 0, front = false;
    { const c = Math.cos(k.psi), s = Math.sin(k.psi);
      for (const [bx, by] of CORNERS) {
        const wx = k.x + c * bx - s * by, wy = k.y + s * bx + c * by, d = sdf(f, wx, wy);
        if (d >= 0.03) continue;
        let nX = sdf(f, wx + 0.1, wy) - sdf(f, wx - 0.1, wy), nY = sdf(f, wx, wy + 0.1) - sdf(f, wx, wy - 0.1);
        const nl = Math.hypot(nX, nY); if (nl < 1e-6) continue; nX /= nl; nY /= nl;
        const pen = 0.03 - d; k.x += nX * pen; k.y += nY * pen;
        hits.push({ bx, by, nX, nY, d }); cnX += nX; cnY += nY; if (bx > 0.5) front = true;
      } }
    let impact = 0;
    if (hits.length) {
      hits.sort((a, b) => a.d - b.d);
      for (const h of hits) {
        const c = Math.cos(k.psi), s = Math.sin(k.psi), rx = c * h.bx - s * h.by, ry = s * h.bx + c * h.by, { nX, nY } = h;
        const WX = c * k.vx - s * k.vy, WY = s * k.vx + c * k.vy;
        const vpx = WX - k.r * ry, vpy = WY + k.r * rx, vn = vpx * nX + vpy * nY;
        if (vn >= 0) continue;
        impact = Math.max(impact, -vn);
        const IZ = kp.Iz * 6; // compliant bumper: the hit is spread out, so the tyres soak up much of the yaw
        const rxn = rx * nY - ry * nX, j = (-(1 + 0.15) * vn) / (1 / kp.mass + (rxn * rxn) / IZ);
        const tX = -nY, tY = nX, vt = vpx * tX + vpy * tY, rxt = rx * tY - ry * tX;
        const wf = kp.wallFric || 0.4, jt = clamp(-vt / (1 / kp.mass + (rxt * rxt) / IZ), -wf * j, wf * j);
        const nVx = WX + (j * nX + jt * tX) / kp.mass, nVy = WY + (j * nY + jt * tY) / kp.mass;
        k.r += clamp((rxn * j + rxt * jt) / IZ, -1.2, 1.2);
        k.vx = c * nVx + s * nVy; k.vy = -s * nVx + c * nVy;
      }
      if (impact > 0.3) k.wallT = Math.max(k.wallT || 0, Math.min(0.22, 0.06 + impact * 0.03));
      // a real hit (not a brush) crumples the bumper and costs speed: the barrier is never a free brake
      if (impact > 1.5) { const f = 1 - Math.min(0.6, (kp.wallHit || 0.1) * (impact - 1.5)); k.vx *= f; k.vy *= f; }
      // Pinned nose-first at low speed: let steering (or the wall's slope) pivot the nose off so you can always drive away.
      const cl = Math.hypot(cnX, cnY);
      if (front && cl > 1e-6 && Math.abs(k.vx) < 2.5) {
        const nx = cnX / cl, ny = cnY / cl, c2 = Math.cos(k.psi), s2 = Math.sin(k.psi), into = c2 * nx + s2 * ny;
        if (into < -0.3) {
          let side = c2 * -ny + s2 * nx; if (Math.abs(side) < 0.35) side = tr.tx[k.hint] * -ny + tr.ty[k.hint] * nx;
          const tA = Math.atan2(side > 0 ? nx : -nx, side > 0 ? -ny : ny);
          let dA = tA - k.psi; dA = Math.atan2(Math.sin(dA), Math.cos(dA));
          const turn = Math.abs(k.steer) > 0.3 ? k.steer * 2.0 * dt : clamp(dA, -1.5 * dt, 1.5 * dt);
          const WX = c2 * k.vx - s2 * k.vy, WY = s2 * k.vx + c2 * k.vy; k.psi += turn;
          const c3 = Math.cos(k.psi), s3 = Math.sin(k.psi); k.vx = c3 * WX + s3 * WY; k.vy = -s3 * WX + c3 * WY;
        }
      }
      k.scrape = 1; if (Math.abs(k.vx) > 1) k.vx *= 1 - (kp.wallScrape || 2) * dt; // rubbing the barrier always costs a little
    } else k.scrape = 0;
    // Centre ever ends up past the wall line: put it back on the track.
    const dc = sdf(f, k.x, k.y);
    if (dc < 0.5) { let gX = sdf(f, k.x + 0.15, k.y) - sdf(f, k.x - 0.15, k.y), gY = sdf(f, k.x, k.y + 0.15) - sdf(f, k.x, k.y - 0.15); const gl = Math.hypot(gX, gY);
      if (gl > 1e-6) { k.x += (gX / gl) * (0.5 - dc) * 0.5; k.y += (gY / gl) * (0.5 - dc) * 0.5; } }
    k.hit = impact; return impact;
  }
  // Kart-to-kart: big plastic bumpers. Contact shoves and scrubs speed but only nudges the heading;
  // a hard side hit can unsettle the rear a little.
  function collideKarts(karts) {
    // each kart is a box the size of its bodywork (1.86 m x 1.28 m), tested with separating axes
    const HL = 0.93, HW = 0.64;
    for (let a = 0; a < karts.length; a++) for (let b = a + 1; b < karts.length; b++) {
      const A = karts[a], Bk = karts[b];
      const ddx = Bk.x - A.x, ddy = Bk.y - A.y;
      if (ddx * ddx + ddy * ddy > 5.2) continue;
      const ca = Math.cos(A.psi), sa = Math.sin(A.psi), cb = Math.cos(Bk.psi), sb = Math.sin(Bk.psi);
      let pen = 1e9, dx = 0, dy = 0;
      for (const [ux, uy] of [[ca, sa], [-sa, ca], [cb, sb], [-sb, cb]]) {
        const rA = HL * Math.abs(ca * ux + sa * uy) + HW * Math.abs(-sa * ux + ca * uy);
        const rB = HL * Math.abs(cb * ux + sb * uy) + HW * Math.abs(-sb * ux + cb * uy);
        const d = ddx * ux + ddy * uy, o = rA + rB - Math.abs(d);
        if (o <= 0) { pen = -1; break; }
        if (o < pen) { pen = o; const sg = d < 0 ? -1 : 1; dx = ux * sg; dy = uy * sg; }
      }
      if (pen < 0) continue;
      // contact point: corners of either box that sit inside the other one
      let px = 0, py = 0, np = 0;
      for (const [P, c1, s1, Q, c2, s2] of [[A, ca, sa, Bk, cb, sb], [Bk, cb, sb, A, ca, sa]])
        for (const [lx, ly] of [[HL, HW], [HL, -HW], [-HL, HW], [-HL, -HW]]) {
          const wx = P.x + c1 * lx - s1 * ly, wy = P.y + s1 * lx + c1 * ly, qx = wx - Q.x, qy = wy - Q.y;
          if (Math.abs(qx * c2 + qy * s2) <= HL + 0.02 && Math.abs(-qx * s2 + qy * c2) <= HW + 0.02) { px += wx; py += wy; np++; }
        }
      if (np) { px /= np; py /= np; } else { px = (A.x + Bk.x) / 2; py = (A.y + Bk.y) / 2; }
      const oa = (px - A.x) * ca + (py - A.y) * sa, ob = (px - Bk.x) * cb + (py - Bk.y) * sb;
      A.x -= (dx * pen) / 2; A.y -= (dy * pen) / 2; Bk.x += (dx * pen) / 2; Bk.y += (dy * pen) / 2;
      const VAx = ca * A.vx - sa * A.vy, VAy = sa * A.vx + ca * A.vy, VBx = cb * Bk.vx - sb * Bk.vy, VBy = sb * Bk.vx + cb * Bk.vy;
      const rel = (VBx - VAx) * dx + (VBy - VAy) * dy; if (rel >= 0) continue;
      const ma = A.kp.mass, mb = Bk.kp.mass, inv = 1 / ma + 1 / mb, j = (-1.12 * rel) / inv;
      const tX = -dy, tY = dx, relt = (VBx - VAx) * tX + (VBy - VAy) * tY, jt = clamp(-relt / inv, -0.3 * j, 0.3 * j);
      const nAx = VAx - (j * dx + jt * tX) / ma, nAy = VAy - (j * dy + jt * tY) / ma, nBx = VBx + (j * dx + jt * tX) / mb, nBy = VBy + (j * dy + jt * tY) / mb;
      A.vx = ca * nAx + sa * nAy; A.vy = -sa * nAx + ca * nAy; Bk.vx = cb * nBx + sb * nBy; Bk.vy = -sb * nBx + cb * nBy;
      A.r -= (oa * (-sa * dx + ca * dy) * j * 0.08) / A.kp.Iz; Bk.r += (ob * (-sb * dx + cb * dy) * j * 0.08) / Bk.kp.Iz;
      const side = Math.abs(-sa * dx + ca * dy);
      const hard = Math.max(0, -rel - 1.5) * 0.05; A.slide = Math.min(1.2, (A.slide || 0) + Math.min(0.3, hard * side)); Bk.slide = Math.min(1.2, (Bk.slide || 0) + Math.min(0.3, hard * Math.abs(-sb * dx + cb * dy)));
      A.wallT = Bk.wallT = 0.1;
      A.bump = Math.max(A.bump, -rel); Bk.bump = Math.max(Bk.bump, -rel);
    }
  }
  // Slipstream: sitting 1-9 m behind another kart, roughly in line, cuts drag and lets the governor creep over.
  function slipstream(karts, dt) {
    for (const a of karts) {
      let best = 0; const c = Math.cos(a.psi), s = Math.sin(a.psi);
      for (const b of karts) {
        if (b === a || b.vx < 6) continue;
        const dx = b.x - a.x, dy = b.y - a.y, fwd = c * dx + s * dy, lat = -s * dx + c * dy;
        if (fwd > 1.2 && fwd < 9 && Math.abs(lat) < 1.2) best = Math.max(best, (1 - (fwd - 1.2) / 7.8) * (1 - Math.abs(lat) / 1.2) * 1.4);
      }
      a.draft += (Math.min(1, best) - a.draft) * Math.min(1, 6 * dt);
    }
  }
  // Free elastic-band racing line: minimise curvature while staying `margin` metres off every wall.
  function racingLine2(tr, margin = 0.95, iters = 6000) {
    const f = tr.field, N = tr.N, X = Float64Array.from(tr.x), Y = Float64Array.from(tr.y);
    const push = (i) => { for (let r = 0; r < 4; r++) { const d = sdf(f, X[i], Y[i]); if (d >= margin) return;
      const gx = sdf(f, X[i] + 0.1, Y[i]) - sdf(f, X[i] - 0.1, Y[i]), gy = sdf(f, X[i], Y[i] + 0.1) - sdf(f, X[i], Y[i] - 0.1), l = Math.hypot(gx, gy);
      if (l < 1e-6) return; X[i] += (gx / l) * (margin - d); Y[i] += (gy / l) * (margin - d); } };
    const resample = () => { const cum = [0]; for (let i = 0; i < N; i++) { const b = wrap(i + 1, N); cum.push(cum[i] + Math.hypot(X[b] - X[i], Y[b] - Y[i])); }
      const X0 = Float64Array.from(X), Y0 = Float64Array.from(Y), Lt = cum[N]; let j = 0;
      for (let i = 0; i < N; i++) { const t = (i * Lt) / N; while (cum[j + 1] < t) j++; const u = (t - cum[j]) / (cum[j + 1] - cum[j] || 1), b = wrap(j + 1, N); X[i] = X0[j] + (X0[b] - X0[j]) * u; Y[i] = Y0[j] + (Y0[b] - Y0[j]) * u; } };
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < N; i++) {
        const a2 = wrap(i - 2, N), a = wrap(i - 1, N), b = wrap(i + 1, N), b2 = wrap(i + 2, N);
        const tx = X[b] - X[a], ty = Y[b] - Y[a], l = Math.hypot(tx, ty) || 1, nx = -ty / l, ny = tx / l;
        const mx = (-X[a2] + 4 * X[a] + 4 * X[b] - X[b2]) / 6, my = (-Y[a2] + 4 * Y[a] + 4 * Y[b] - Y[b2]) / 6;
        const d = clamp(((mx - X[i]) * nx + (my - Y[i]) * ny) * 0.5, -0.12, 0.12);
        X[i] += nx * d; Y[i] += ny * d; push(i);
      }
      if (it % 50 === 49) resample();
    }
    resample();
    return lineFrom(X, Y);
  }
  function lineFrom(X, Y) {
    const N = X.length;
    const L = { N, x: X, y: Y, nx: new Float64Array(N), ny: new Float64Array(N), wl: new Float64Array(N), wr: new Float64Array(N), s: new Float64Array(N + 1) };
    for (let i = 0; i < N; i++) { const a = wrap(i - 1, N), b = wrap(i + 1, N); const tx = X[b] - X[a], ty = Y[b] - Y[a], l = Math.hypot(tx, ty) || 1; L.nx[i] = -ty / l; L.ny[i] = tx / l;
      L.s[i + 1] = L.s[i] + Math.hypot(X[b] - X[i], Y[b] - Y[i]); }
    L.k = new Float64Array(N); for (let i = 0; i < N; i++) { const a = wrap(i - 2, N), b = wrap(i + 2, N); L.k[i] = curvature3(X[a], Y[a], X[i], Y[i], X[b], Y[b]); }
    L.length = L.s[N];
    return L;
  }
  // Minimum-lap-time line: start from the smooth line, then keep nudging stretches of it sideways (smooth bumps of
  // random width) and keep any nudge that the speed profile says makes the lap quicker. Stays >= margin off the walls.
  function racingLineFast(tr, kp, opts = {}) {
    const margin = opts.margin || 0.95, iters = opts.iters || 5000, f = tr.field;
    const base = racingLine2(tr, margin), N = base.N, X = Float64Array.from(base.x), Y = Float64Array.from(base.y), nx = base.nx, ny = base.ny;
    let seed = opts.seed || 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let best = speedProfile(X, Y, kp).lap; const sx = new Float64Array(80), sy = new Float64Array(80);
    for (let it = 0; it < iters; it++) {
      const i0 = Math.floor(rnd() * N), w = 2 + Math.floor(rnd() * (it < iters / 2 ? 14 : 7)), amp = (rnd() * 2 - 1) * (it < iters / 2 ? 0.5 : 0.18), span = Math.min(39, 2 * w);
      let ok = true, n = 0;
      for (let j = -span; j <= span; j++) { const q = wrap(i0 + j, N), b = amp * Math.exp(-(j * j) / (w * w)); sx[n] = X[q]; sy[n] = Y[q]; n++;
        X[q] += nx[q] * b; Y[q] += ny[q] * b; if (f && sdf(f, X[q], Y[q]) < margin) ok = false; }
      const t = ok ? speedProfile(X, Y, kp).lap : 1e9;
      if (t < best) best = t; else { n = 0; for (let j = -span; j <= span; j++) { const q = wrap(i0 + j, N); X[q] = sx[n]; Y[q] = sy[n]; n++; } }
    }
    const L = lineFrom(X, Y); L.lapEst = best; L.lapBase = speedProfile(base.x, base.y, kp).lap; return L;
  }
  // AI driver. Personality: pace (target speed vs the ideal profile), cons (consistency: line accuracy,
  // braking-point scatter, mistakes), aggr (how readily it attacks and defends).
  function makeAI(level, rnd = Math.random) {
    const d = clamp(level, 0, 1), j = (a) => (rnd() * 2 - 1) * a;
    return { pace: clamp(0.86 + 0.14 * d + j(0.018), 0.8, 1.01), cons: clamp(0.5 + 0.46 * d + j(0.1), 0.3, 0.99), aggr: clamp(0.25 + 0.5 * d + j(0.25), 0.05, 1),
      li: null, offset: 0, offTarget: 0, wander: 0, wTgt: 0, wT: 0, errMul: 1, errT: 0, passSide: 0, passT: 0, sNoise: 0, rnd };
  }
  function signedGap(a, b, L) { let ds = b.s - a.s; if (ds < -L / 2) ds += L; if (ds > L / 2) ds -= L; return ds; }
  function driveAI(k, ai, tr, line, prof, others, dt) {
    if (ai.pace == null) Object.assign(ai, makeAI(ai.skill != null ? (ai.skill - 0.9) / 0.1 : 0.7));
    if (ai.path) return followPath(k, ai);
    const N = line.N, spd = Math.hypot(k.vx, k.vy), L = tr.length, rnd = ai.rnd || Math.random;
    const p = project(line, k.x, k.y, ai.li == null ? nearest(line, k.x, k.y) : ai.li, 6, 10); ai.li = p.i;
    const myLat = p.lat;
    // Inconsistency: braking-point / corner-speed scatter and a wandering line, re-rolled every few seconds.
    ai.errT -= dt; if (ai.errT <= 0) { ai.errT = 2 + rnd() * 3; const e = (1 - ai.cons); ai.errMul = 1 + (rnd() - 0.4) * e * 0.16; if (rnd() < e * 0.18) ai.errMul += 0.06 + rnd() * 0.06; }
    ai.wT -= dt; if (ai.wT <= 0) { ai.wT = 1 + rnd() * 2; ai.wTgt = (rnd() * 2 - 1) * (1 - ai.cons) * 1.1; }
    ai.wander += clamp(ai.wTgt - ai.wander, -0.5 * dt, 0.5 * dt);
    // Traffic: nearest kart ahead and behind.
    let ahead = null, gapA = 1e9, behind = null, gapB = 1e9;
    for (const o of others) { if (o === k) continue; const ds = signedGap(k, o, L);
      if (ds > 0 && ds < 14 && ds < gapA) { gapA = ds; ahead = o; }
      if (ds < 0 && ds > -6 && -ds < gapB) { gapB = -ds; behind = o; } }
    let aLat = 0, aSpd = 0, alongside = false, yieldTo = null, squeezed = false;
    if (ahead) { aLat = project(line, ahead.x, ahead.y, p.i, 2, 18).lat; aSpd = Math.hypot(ahead.vx, ahead.vy); }
    // curvature sign a little ahead tells which side is the inside of the next corner
    let ksum = 0; for (let q = 4; q < 22; q += 3) ksum += line.k ? line.k[wrap(p.i + q, N)] : 0;
    const inside = Math.sign(ksum) || 1;
    const roomAt = (off) => { const j2 = wrap(p.i + 3, N); return tr.field ? sdf(tr.field, line.x[j2] + line.nx[j2] * off, line.y[j2] + line.ny[j2] * off) : 2; };
    // Racing room: a kart overlapping us lengthwise (nose to tail, |ds| < 2.4 m) owns its lane. Keep 1.6 m between centres,
    // never steer toward it, and if our lane runs out against the wall, lift and tuck in behind instead of leaning on it.
    const roll = ai.formation && ai.roll; // rolling start: the game assigns lanes, so only the speed part of this applies
    for (const o of others) { if (o === k || (roll && ai.roll.lead)) continue; const ds = signedGap(k, o, L); if (Math.abs(ds) > 2.4) continue;
      const ol = project(line, o.x, o.y, p.i, 4, 4).lat, dl = myLat - ol; if (Math.abs(dl) > 2.3) continue;
      let sd = Math.sign(dl); if (Math.abs(dl) < 0.35) sd = roomAt(ol + 1.6) >= roomAt(ol - 1.6) ? 1 : -1;
      const want = ol + sd * 1.65; if (roll) { if (ds > 0.1 && Math.abs(dl) < 1.4) yieldTo = o; continue; } alongside = true;
      ai.offTarget = sd > 0 ? Math.max(ai.offTarget, want) : Math.min(ai.offTarget, want);
      if (sd > 0 ? ai.offset < want : ai.offset > want) ai.offset += clamp(want - ai.offset, -2.2 * dt, 2.2 * dt); // move away now, not at the usual slew
      if (roomAt(want) < 0.8 || (ds > -0.6 && sd !== inside && ksum !== 0 && Math.abs(ksum) > 0.04)) { if ((ds > 0.1 || (roomAt(want) < 0.8 && ds > -0.8)) && (!yieldTo || ds > signedGap(k, yieldTo, L))) yieldTo = o; }
      if (roomAt(want) < 0.8) squeezed = true; }
    const myTarget = Math.min(prof.v[p.i], prof.v[wrap(p.i + 6, N)]) * ai.pace;
    ai.passT -= dt;
    if (!alongside && !ai.formation) {
      if (ahead && gapA < 9 && (myTarget > aSpd * 0.98 || k.vx > aSpd + 0.3) && rnd() < 0.5 + ai.aggr) {
        if (ai.passT <= 0 || !ai.passSide) {
          // pick the side with room, leaning toward the inside of the next corner
          let bestS = 0, bestScore = -1e9;
          for (const sd of [-1, 1]) { const off = aLat + sd * 1.9, j2 = wrap(p.i + Math.round(gapA) + 2, N);
            const room = tr.field ? sdf(tr.field, line.x[j2] + line.nx[j2] * off, line.y[j2] + line.ny[j2] * off) : 1;
            const score = room + (sd === inside ? 0.6 * ai.aggr : 0); if (score > bestScore) { bestScore = score; bestS = sd; } }
          ai.passSide = bestScore > 0.7 ? bestS : 0; ai.passT = 1.5;
        }
        if (ai.passSide) ai.offTarget = aLat + ai.passSide * 1.9;
      } else if (behind && gapB > 2.6 && gapB < 4 && ai.aggr > 0.55) {
        const bl = project(line, behind.x, behind.y, p.i, 6, 4).lat;
        ai.offTarget = Math.abs(bl) > 0.5 && Math.sign(bl) === inside ? inside * 0.7 : ai.offTarget * Math.pow(0.5, dt); // cover the inside once
      } else { ai.passSide = 0; ai.offTarget *= Math.pow(0.45, dt); }
    }
    if (!roll && behind && gapB < 4.5) { const bl = project(line, behind.x, behind.y, p.i, 6, 4).lat; // a kart tucked in behind: don't chop across its nose
      if (Math.abs(bl - myLat) < 2.3 && Math.abs(bl - myLat) > 0.6 && (ai.offTarget - myLat) * (bl - myLat) > 0) ai.offTarget = myLat; }
    const wantOff = alongside ? ai.offTarget : ai.offTarget + ai.wander;
    ai.offset += clamp(wantOff - ai.offset, -1.4 * dt, 1.4 * dt);
    // Pure pursuit to a point on the (offset) racing line; shrink the offset if it would put the target near a wall.
    const Ld = 2.0 + 0.2 * spd; let j = p.i, acc = (1 - p.t) * (line.s[p.i + 1] - line.s[p.i]);
    while (acc < Ld) { j = wrap(j + 1, N); acc += line.s[j + 1] - line.s[j]; }
    let off = ai.offset, gx = line.x[j] + line.nx[j] * off, gy = line.y[j] + line.ny[j] * off;
    for (let t = 0; t < 4 && !alongside && tr.field && sdf(tr.field, gx, gy) < 0.85; t++) { off *= 0.6; gx = line.x[j] + line.nx[j] * off; gy = line.y[j] + line.ny[j] * off; }
    if (!alongside && tr.field && sdf(tr.field, gx, gy) < 0.85) { gx = line.x[j]; gy = line.y[j]; ai.offset *= 0.5; }
    else if (alongside && tr.field) { for (let t = 0; t < 6 && sdf(tr.field, gx, gy) < 0.65; t++) { off *= 0.8; gx = line.x[j] + line.nx[j] * off; gy = line.y[j] + line.ny[j] * off; } }
    gx -= k.x; gy -= k.y; const c = Math.cos(k.psi), s = Math.sin(k.psi);
    const lx = c * gx + s * gy, ly = -s * gx + c * gy, alpha = Math.atan2(ly, lx);
    ai.sNoise += ((rnd() * 2 - 1) * (1 - ai.cons) * 0.12 - ai.sNoise) * Math.min(1, 3 * dt);
    let st = Math.atan2(2 * k.kp.L * Math.sin(alpha), Math.hypot(lx, ly)) / (k.kp.steerMax / (1 + spd / k.kp.steerFade)) + ai.sNoise;
    if ((k.slide || 0) > 0.25) st = k.kp.rearCatch ? clamp(Math.atan2(k.vy, Math.max(Math.abs(k.vx), 1)) / k.kp.steerMax, -1, 1) // point the wheels where the kart is going
      : clamp(-Math.sign(k.r) * 0.6 * k.slide, -1, 1); // catch a slide with opposite lock
    k.steer = clamp(st, -1, 1);
    // Speed: an off-line target corner costs a little speed; mistakes = overspeed into the braking zone.
    const look = wrap(p.i + Math.round(1 + spd * 0.12), N);
    let vt = Math.min(prof.v[p.i], prof.v[look]) * ai.pace * (1 - 0.025 * Math.min(1.5, Math.abs(ai.offset)));
    if (vt < k.vx) vt *= ai.errMul;
    if (ahead && Math.abs(aLat - ai.offset) < 1.45 && Math.abs(aLat - myLat) < 1.6) { // in line with the kart ahead: keep a gap that closes smoothly
      const gap = gapA - 2.4, close = k.vx - aSpd;
      vt = Math.min(vt, aSpd + clamp(gap * 1.3, -3, 7) - (close > 0 && gap < close * 0.7 ? close * 0.6 : 0));
      if (aSpd < 1.5) vt = Math.max(vt, 1.3); } // kart ahead stopped/stuck: creep on and nudge past rather than queue
    if (yieldTo) vt = Math.min(vt, Math.max(2.5, Math.hypot(yieldTo.vx, yieldTo.vy) - (squeezed ? 1.4 : 0.7)));
    if (ai.formation && ai.roll) { vt = Math.min(prof.v[p.i] * 0.8, ai.roll.v); if (!ai.roll.lead && ahead && gapA < 2.6 && Math.abs(aLat - myLat) < 1.3) vt = Math.min(vt, aSpd * 0.85); if (yieldTo && !ai.roll.lead) vt = Math.min(vt, Math.hypot(yieldTo.vx, yieldTo.vy) - 0.5); ai.offTarget = ai.roll.off; ai.wander = 0; }
    else if (ai.formation) { vt = Math.min(vt, prof.v[p.i] * 0.72); if (ahead && gapA < 9) vt = Math.min(vt, aSpd + clamp((gapA - 4.5) * 0.9, -2.5, 2)); ai.offTarget = 0; } // single file at a steady pace, keeping a ~4.5 m gap
    // Proper mistakes, more often for less consistent drivers: braking too late and running wide, missing an apex,
    // a snap of oversteer on the exit, or locking the brakes.
    if (!ai.formation) { ai.mT = (ai.mT || 0) - dt; if (ai.mT <= 0) { ai.mT = 1; if (!ai.mis && spd > 6 && rnd() < (1 - ai.cons) * 0.05 + 0.004) { const r = rnd();
        ai.mis = r < 0.35 ? { type: 'late', t: 2.2 } : r < 0.65 ? { type: 'wide', t: 1.8 } : r < 0.85 ? { type: 'snap', t: 0.6 } : { type: 'lock', t: 0.5 }; } } }
    if (ai.mis) { ai.mis.t -= dt; if (ai.mis.t <= 0) ai.mis = null; }
    if (ai.mis && ai.mis.type === 'late' && vt < k.vx) vt *= 1.15;
    if (ai.mis && ai.mis.type === 'wide') ai.offset += clamp(-inside * 1.3 - ai.offset, -1.2 * dt, 1.2 * dt);
    if (ai.mis && ai.mis.type === 'snap' && !ai.mis.done && spd > 6) { ai.mis.done = true; k.slide = Math.max(k.slide || 0, 0.55); if (Math.abs(k.r) < 0.2) k.r += inside * 0.3; }
    const err = vt - k.vx;
    if (ai.mis && ai.mis.type === 'lock' && spd > 7) { k.throttle = 0; k.brake = 1; return; }
    if ((k.slide || 0) > 0.3) { k.throttle = k.kp.rearCatch ? 0.35 : 0; k.brake = 0; return; } // race karts: a little throttle keeps weight on the rear
    if (err > 0) { k.throttle = clamp(0.35 + err * 0.9, 0, 1); k.brake = 0; }
    else if (err > -0.5) { k.throttle = 0; k.brake = 0; }
    else { k.throttle = 0; k.brake = clamp(-err * 0.35, 0, 0.9); }
  }
  // Pure pursuit along a polyline {x:[],y:[]} at a capped speed; optionally stop at the end (pit box, grid slot).
  function followPath(k, ai) {
    const P = ai.path, n = P.x.length, spd = Math.hypot(k.vx, k.vy);
    while (ai.pi < n - 1 && Math.hypot(P.x[ai.pi] - k.x, P.y[ai.pi] - k.y) < 1.2 + 0.15 * spd) ai.pi++;
    const tx = P.x[ai.pi], ty = P.y[ai.pi], ex = P.x[n - 1] - k.x, ey = P.y[n - 1] - k.y, dEnd = Math.hypot(ex, ey);
    const c = Math.cos(k.psi), s = Math.sin(k.psi), gx = tx - k.x, gy = ty - k.y, lx = c * gx + s * gy, ly = -s * gx + c * gy;
    const alpha = Math.atan2(ly, lx);
    k.steer = clamp(Math.atan2(2 * k.kp.L * Math.sin(alpha), Math.max(0.6, Math.hypot(lx, ly))) / k.kp.steerMax, -1, 1);
    let vt = ai.pathV || 6; if (ai.pathStop) vt = Math.min(vt, Math.sqrt(2 * 2.2 * Math.max(0, dEnd - 0.15)));
    if (ai.pathStop && (dEnd < 0.35 || (ai.pi >= n - 1 && lx < 0))) { k.throttle = 0; k.brake = 1; ai.parked = true; return; }
    if (!ai.pathStop && ai.pi >= n - 1 && dEnd < 2) { ai.path = null; ai.li = null; ai.relocate = true; return; }
    const err = vt - k.vx;
    if (err > 0) { k.throttle = clamp(0.3 + err * 0.8, 0, 1); k.brake = 0; } else if (err > -0.4) { k.throttle = 0; k.brake = 0; } else { k.throttle = 0; k.brake = clamp(-err * 0.4, 0, 0.9); }
  }
  function nearest(L, x, y) { let b = 0, bd = 1e18; for (let i = 0; i < L.N; i++) { const d = (L.x[i] - x) ** 2 + (L.y[i] - y) ** 2; if (d < bd) { bd = d; b = i; } } return b; }
  root.KartCore = { gripAt, racingLineFast, lineFrom, nearest, followPath, makeAI, bumpAt, slipstream, KARTS, sdf, buildTrack, project, racingLine, racingLine2, speedProfile, makeKart, stepKart, collideWalls, collideKarts, driveAI, wrap, clamp, G };
})(typeof window !== 'undefined' ? window : globalThis);
