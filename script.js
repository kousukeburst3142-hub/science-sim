// script.js（全文：加熱アニメ対応＋人数スムーズ化＋座るときジャンプ＋右グラフ連動）

// =====================
// 物理（学習用近似）
// =====================
function saturationVaporPressure_hPa(Tc) {
  // Tetens式
  return 6.1078 * Math.pow(10, (7.5 * Tc) / (Tc + 237.3));
}
function vaporDensity_gm3(e_hPa, Tc) {
  // ρ = 216.7 * e(hPa) / T(K)
  const Tk = Tc + 273.15;
  return 216.7 * e_hPa / Tk;
}
function saturationRho_gm3(Tc) {
  const es = saturationVaporPressure_hPa(Tc);
  return vaporDensity_gm3(es, Tc);
}
function dewPointFromRho(rho) {
  // ρs(Td)=ρ を満たすTdを二分探索
  let lo = -50, hi = 60;
  if (rho <= saturationRho_gm3(lo)) return lo;
  if (rho >= saturationRho_gm3(hi)) return hi;

  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const r = saturationRho_gm3(mid);
    if (r < rho) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
function fmt(n, d = 2) { return Number.isFinite(n) ? n.toFixed(d) : "—"; }
function rand(a, b) { return a + Math.random() * (b - a); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

// =====================
// DOM
// =====================
const rhoPreset = document.getElementById("rhoPreset");
const applyRho = document.getElementById("applyRho");

const tLabel = document.getElementById("tLabel");
const rhosEl = document.getElementById("rhos");
const rhoEl = document.getElementById("rho");
const rhEl = document.getElementById("rh");
const dewEl = document.getElementById("dew");
const condEl = document.getElementById("cond");
const statusEl = document.getElementById("status");

const targetTemp = document.getElementById("targetTemp");
const coolToDew = document.getElementById("coolToDew");
const coolToTarget = document.getElementById("coolToTarget");
const stopAnim = document.getElementById("stopAnim");

const unitInput = document.getElementById("unit");

const fxFog = document.getElementById("fxFog");
const fxCloud = document.getElementById("fxCloud");
const fxPanic = document.getElementById("fxPanic");

// Quiz
const newQuizBtn = document.getElementById("newQuiz");
const quizLockState = document.getElementById("quizLockState");
const quizText = document.getElementById("quizText");
const quizAnswer = document.getElementById("quizAnswer");
const quizUnit = document.getElementById("quizUnit");
const checkQuizBtn = document.getElementById("checkQuiz");
const quizResult = document.getElementById("quizResult");

// Canvases
const sceneCanvas = document.getElementById("scene");
const sceneCtx = sceneCanvas.getContext("2d");

const graphCanvas = document.getElementById("graph");
const graphCtx = graphCanvas.getContext("2d");

// =====================
// 状態
// =====================
const state = {
  T: 20.0,
  rho: 10.0,

  anim: null,
  time: 0,
  lastTs: performance.now(),

  // キャラ管理
  sitChars: [],
  standChars: [],
  lastCountsKey: "",

  // 雲
  cloudPuffs: [],

  // quiz
  quiz: null,

  // ★ スムーズ化用（表示人数）
  displaySit: 0,
  displayStand: 0,

  // ★ ジャンプ演出（座るとき）
  lastSitShown: 0,
  sitJumpStart: new Map() // key: idx -> startTime
};

function setStatus(text) { statusEl.textContent = text; }

// =====================
// 操作
// =====================
document.querySelectorAll("[data-temp]").forEach(btn => {
  btn.addEventListener("click", () => {
    const v = btn.getAttribute("data-temp");
    const delta = parseFloat(v.replace("+", ""));
    setTemperature(state.T + delta);
  });
});

applyRho?.addEventListener("click", () => {
  const v = parseFloat(rhoPreset.value);
  state.rho = Math.max(0, v);
  setStatus("水蒸気量を変更しました");
  renderNow();
});

coolToDew?.addEventListener("click", () => {
  const Td = dewPointFromRho(state.rho);
  animateToTemperature(Td, "露点まで移動中…（上下OK）");
});

coolToTarget?.addEventListener("click", () => {
  const tt = parseFloat(targetTemp.value);
  if (!Number.isFinite(tt)) return;
  animateToTemperature(tt, "指定温度へ移動中…（上下OK）");
});

stopAnim?.addEventListener("click", () => {
  stopAnimation();
  setStatus("停止しました");
});

// =====================
// 温度アニメ（★上下どちらも対応）
// =====================
function setTemperature(T) {
  stopAnimation();
  state.T = clamp(T, -20, 45);
  renderNow();
}

function stopAnimation() {
  if (state.anim) {
    cancelAnimationFrame(state.anim.raf);
    state.anim = null;
  }
}

function animateToTemperature(target, statusText) {
  stopAnimation();

  const start = state.T;
  const end = clamp(target, -20, 45);

  // ほぼ同じなら即反映
  if (Math.abs(end - start) < 0.001) {
    state.T = end;
    renderNow();
    setStatus("到達");
    return;
  }

  setStatus(statusText);

  const speed = 1.2; // ℃/秒（好みで調整）
  const dir = Math.sign(end - start);
  const t0 = performance.now();

  const tick = (now) => {
    const dt = (now - t0) / 1000;
    const next = start + dir * speed * dt;

    const done = (dir > 0 && next >= end) || (dir < 0 && next <= end);
    state.T = done ? end : next;

    renderNow(false);

    if (done) {
      state.anim = null;
      const condensed = getCondensed_gm3();
      if (condensed > 0) setStatus(`到達。析出：${fmt(condensed, 2)} g/m³`);
      else setStatus("到達。析出なし");
      return;
    }

    state.anim = { raf: requestAnimationFrame(tick) };
  };

  state.anim = { raf: requestAnimationFrame(tick) };
}

// =====================
// 量の計算
// =====================
function getRhos_gm3() { return saturationRho_gm3(state.T); }
function getVapor_gm3() { return Math.min(state.rho, getRhos_gm3()); }
function getCondensed_gm3() { return Math.max(0, state.rho - getRhos_gm3()); }
function getRH_percent() {
  const rhos = getRhos_gm3();
  if (rhos <= 0) return 0;
  return clamp((getVapor_gm3() / rhos) * 100, 0, 100);
}

function getCounts() {
  const unit = Math.max(0.5, parseFloat(unitInput.value) || 1);
  const rhos = getRhos_gm3();
  const vapor = getVapor_gm3();
  const condensed = getCondensed_gm3();

  const chairs = Math.max(0, Math.floor(rhos / unit));
  const targetSit = Math.max(0, Math.floor(vapor / unit));
  const targetStand = Math.max(0, Math.floor(condensed / unit));

  // ★表示人数をスムーズに近づける
  const alpha = 0.18; // 0.1〜0.25くらいが気持ちいい
  state.displaySit += (targetSit - state.displaySit) * alpha;
  state.displayStand += (targetStand - state.displayStand) * alpha;

  const sit = Math.round(state.displaySit);
  const stand = Math.round(state.displayStand);

  return { unit, rhos, vapor, condensed, chairs, sit, stand, targetSit, targetStand };
}

// =====================
// 図形ヘルパ
// =====================
function drawRoundedRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawChair(ctx, x, y, scale = 1) {
  const w = 46 * scale;
  ctx.save();
  ctx.globalAlpha = 0.95;

  ctx.fillStyle = "rgba(255,255,255,0.15)";
  drawRoundedRect(ctx, x, y, w, 20 * scale, 10 * scale);
  ctx.fill();

  ctx.fillStyle = "rgba(255,255,255,0.18)";
  drawRoundedRect(ctx, x, y + 18 * scale, w, 16 * scale, 10 * scale);
  ctx.fill();

  ctx.fillStyle = "rgba(255,255,255,0.12)";
  drawRoundedRect(ctx, x + 6 * scale, y + 34 * scale, 8 * scale, 18 * scale, 4 * scale);
  drawRoundedRect(ctx, x + w - 14 * scale, y + 34 * scale, 8 * scale, 18 * scale, 4 * scale);
  ctx.fill();

  ctx.restore();
}

function drawDroplet(ctx, x, y, opts) {
  const sitting = opts.sitting;
  const panic = opts.panic;
  const ex = opts.ex;
  const jump = opts.jump || 0; // 0..1

  ctx.save();
  ctx.globalAlpha = 0.97;

  const wig = panic ? (Math.sin(state.time * 10 + opts.seed) * 2.0) : 0;
  const dx = wig * (sitting ? 0.7 : 1.2);
  const dy = panic ? (Math.cos(state.time * 12 + opts.seed) * 1.2) : 0;

  // ★ジャンプ：上に跳ねて着地する感じ
  const jumpY = -16 * jump; // 好みで 12〜20
  const X = x + dx;
  const Y = y + dy + jumpY;

  // body
  ctx.fillStyle = "rgba(120,180,255,0.92)";
  ctx.beginPath();
  ctx.moveTo(X, Y - 14);
  ctx.quadraticCurveTo(X + 14, Y - 2, X, Y + 16);
  ctx.quadraticCurveTo(X - 14, Y - 2, X, Y - 14);
  ctx.closePath();
  ctx.fill();

  // face
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.beginPath(); ctx.arc(X - 5, Y + 1, 2.1, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(X + 5, Y + 1, 2.1, 0, Math.PI * 2); ctx.fill();

  ctx.strokeStyle = "rgba(0,0,0,0.35)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  if (sitting) ctx.arc(X, Y + 6, 5, 0.1 * Math.PI, 0.9 * Math.PI);
  else ctx.arc(X, Y + 7, 5, 1.15 * Math.PI, 1.85 * Math.PI);
  ctx.stroke();

  // arms
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(X - 12, Y + 4); ctx.lineTo(X - 18, Y + 1);
  ctx.moveTo(X + 12, Y + 4); ctx.lineTo(X + 18, Y + 1);
  ctx.stroke();

  // legs
  ctx.beginPath();
  if (sitting) {
    ctx.moveTo(X - 6, Y + 18); ctx.lineTo(X - 10, Y + 22);
    ctx.moveTo(X + 6, Y + 18); ctx.lineTo(X + 10, Y + 22);
  } else {
    ctx.moveTo(X - 5, Y + 18); ctx.lineTo(X - 5, Y + 26);
    ctx.moveTo(X + 5, Y + 18); ctx.lineTo(X + 5, Y + 26);
  }
  ctx.stroke();

  // exclamation
  if (ex) {
    ctx.fillStyle = "rgba(255,211,107,0.95)";
    ctx.font = "900 18px system-ui";
    ctx.fillText("!", X - 3, Y - 18);
  }

  ctx.restore();
}

// =====================
// ② 雲＆窓くもり
// =====================
function ensureCloud() {
  const desired = 18;
  while (state.cloudPuffs.length < desired) {
    state.cloudPuffs.push({
      x: rand(100, 760),
      y: rand(70, 160),
      r: rand(18, 42),
      vx: rand(6, 18),
      seed: Math.random() * 1000
    });
  }
}

function drawClouds(ctx, intensity) {
  if (!fxCloud?.checked) return;
  if (intensity <= 0.01) return;

  ensureCloud();

  ctx.save();
  ctx.globalAlpha = 0.55 * intensity;
  ctx.fillStyle = "rgba(255,255,255,0.22)";

  for (const p of state.cloudPuffs) {
    const drift = Math.sin(state.time * 0.6 + p.seed) * 6;
    const x = p.x + drift;
    const y = p.y + Math.cos(state.time * 0.5 + p.seed) * 3;

    ctx.beginPath(); ctx.arc(x, y, p.r, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + p.r * 0.8, y + 6, p.r * 0.75, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x - p.r * 0.7, y + 8, p.r * 0.65, 0, Math.PI * 2); ctx.fill();

    p.x += p.vx * 0.016 * (0.3 + intensity);
    if (p.x - p.r > 820) p.x = 80 - p.r;
  }

  ctx.restore();
}

function drawWindowFog(ctx, rh, condensed) {
  if (!fxFog?.checked) return;

  const W = sceneCanvas.width;
  const wx = W - 260, wy = 64, ww = 230, wh = 260;

  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.08)";
  drawRoundedRect(ctx, wx - 8, wy - 8, ww + 16, wh + 16, 16);
  ctx.fill();

  ctx.fillStyle = "rgba(0,0,0,0.20)";
  drawRoundedRect(ctx, wx, wy, ww, wh, 14);
  ctx.fill();

  let fog = clamp((rh - 60) / 40, 0, 1);
  fog = Math.pow(fog, 1.2);
  fog = clamp(fog + clamp(condensed / 6, 0, 0.45), 0, 1);

  ctx.globalAlpha = 0.75 * fog;
  ctx.fillStyle = "rgba(255,255,255,0.22)";
  drawRoundedRect(ctx, wx + 10, wy + 10, ww - 20, wh - 20, 12);
  ctx.fill();

  ctx.globalAlpha = 0.25 * fog;
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  const sweep = Math.sin(state.time * 0.7) * 10;

  ctx.beginPath();
  ctx.moveTo(wx + 40, wy + 70 + sweep);
  ctx.lineTo(wx + ww - 50, wy + 90 - sweep);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(wx + 55, wy + 150 - sweep);
  ctx.lineTo(wx + ww - 70, wy + 170 + sweep);
  ctx.stroke();

  ctx.restore();
}

// =====================
// ③ キャラ管理（立ち水滴：うろうろ）
// =====================
function rebuildCharacters(counts, layout) {
  const key = `${counts.chairs}|${counts.sit}|${counts.stand}|${layout.cols}|${layout.maxShowChairs}`;
  if (state.lastCountsKey === key) return;
  state.lastCountsKey = key;

  state.sitChars = [];
  state.standChars = [];

  const sitShow = Math.min(counts.sit, layout.maxShowChairs);
  for (let i = 0; i < sitShow; i++) {
    state.sitChars.push({ seed: Math.random() * 1000, idx: i });
  }

  const standShow = Math.min(counts.stand, layout.maxStandShow);
  for (let i = 0; i < standShow; i++) {
    state.standChars.push({
      seed: Math.random() * 1000,
      x: rand(40, sceneCanvas.width - 300),
      y: rand(sceneCanvas.height - 110, sceneCanvas.height - 70),
      vx: rand(-30, 30),
      vy: rand(-10, 10)
    });
  }
}

function updateStanding(counts, layout) {
  const condensed = counts.condensed;
  const panicLevel = fxPanic?.checked ? clamp((counts.vapor / Math.max(counts.rhos, 1)), 0, 1) : 0;
  const dewNear = Math.abs(state.T - dewPointFromRho(state.rho)) < 0.35;
  const highRH = getRH_percent() > 95;
  const wantSeat = fxPanic?.checked && (highRH || dewNear || condensed > 0.01);

  const chairAttractX = layout.areaX + layout.areaW * 0.35;
  const chairAttractY = layout.areaY + 120;

  for (const d of state.standChars) {
    const jitter = wantSeat ? 55 : 20;
    d.vx += rand(-jitter, jitter) * 0.016;
    d.vy += rand(-jitter * 0.4, jitter * 0.4) * 0.016;

    if (wantSeat) {
      const ax = (chairAttractX - d.x) * 0.0025;
      const ay = (chairAttractY - d.y) * 0.0015;
      d.vx += ax * (0.6 + panicLevel);
      d.vy += ay * (0.6 + panicLevel);
    }

    const vmax = wantSeat ? 85 : 45;
    d.vx = clamp(d.vx, -vmax, vmax);
    d.vy = clamp(d.vy, -vmax, vmax);

    d.x += d.vx * 0.016;
    d.y += d.vy * 0.016;

    d.x = clamp(d.x, 26, sceneCanvas.width - 290);
    d.y = clamp(d.y, sceneCanvas.height - 200, sceneCanvas.height - 70);

    d.vx *= wantSeat ? 0.92 : 0.95;
    d.vy *= wantSeat ? 0.92 : 0.95;
  }
}

// =====================
// ★ ジャンプ管理（座る増加分にだけジャンプを付与）
// =====================
function updateSitJumps(sitShow) {
  const prev = state.lastSitShown;
  if (sitShow > prev) {
    // 増えた分だけジャンプ開始
    for (let i = prev; i < sitShow; i++) {
      state.sitJumpStart.set(i, state.time);
    }
  }
  // 減ったら範囲外のジャンプ情報は掃除
  if (sitShow < prev) {
    for (const idx of state.sitJumpStart.keys()) {
      if (idx >= sitShow) state.sitJumpStart.delete(idx);
    }
  }
  state.lastSitShown = sitShow;
}

function getJumpValueForIndex(idx) {
  const start = state.sitJumpStart.get(idx);
  if (start == null) return 0;

  const dur = 0.45; // 秒
  const t = (state.time - start) / dur;
  if (t >= 1) {
    state.sitJumpStart.delete(idx);
    return 0;
  }
  // 0→1→0 のジャンプ（sin波）
  return Math.sin(Math.PI * t); // 0..1..0
}

// =====================
// シーン描画（中央）
// =====================
function renderScene(counts) {
  const W = sceneCanvas.width;
  const H = sceneCanvas.height;
  const ctx = sceneCtx;
  ctx.clearRect(0, 0, W, H);

  // grid
  ctx.save();
  ctx.globalAlpha = 0.20;
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  ctx.restore();

  // window effects
  const rh = getRH_percent();
  drawWindowFog(ctx, rh, counts.condensed);

  // chair area
  const areaX = 14;
  const areaY = 72;
  const areaW = W - 28;
  const chairW = 54;
  const chairH = 64;
  const gap = 10;
  const cols = Math.max(1, Math.floor(areaW / (chairW + gap)));
  const maxShowChairs = Math.min(counts.chairs, 60);
  const maxStandShow = 90;

  const layout = { areaX, areaY, areaW, chairW, chairH, gap, cols, maxShowChairs, maxStandShow };
  rebuildCharacters(counts, layout);
  updateStanding(counts, layout);

  // clouds
  const dew = dewPointFromRho(state.rho);
  const dewNear = clamp(1 - Math.abs(state.T - dew) / 2.0, 0, 1);
  const condBoost = clamp(counts.condensed / 6, 0, 1);
  const cloudIntensity = clamp(0.55 * dewNear + 0.65 * condBoost + 0.25 * clamp((rh - 85) / 15, 0, 1), 0, 1);
  drawClouds(ctx, cloudIntensity);

  // info
  ctx.fillStyle = "rgba(233,236,255,0.92)";
  ctx.font = "16px system-ui";
  ctx.fillText(`椅子: ${counts.chairs} / 座る: ${counts.sit} / 座れない: ${counts.stand}`, 14, 28);

  // chairs
  for (let i = 0; i < maxShowChairs; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = areaX + c * (chairW + gap);
    const y = areaY + r * (chairH + 18);
    drawChair(ctx, x, y, 1);
  }

  // panic
  const panicOn = fxPanic?.checked;
  const near = Math.abs(state.T - dew) < 0.6;
  const highRH = rh > 92;
  const ex = panicOn && (near || counts.condensed > 0.01) && rh > 95;

  // ★ジャンプ開始判定
  const sitShow = Math.min(counts.sit, maxShowChairs);
  updateSitJumps(sitShow);

  // seated droplets
  for (let i = 0; i < sitShow; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const baseX = areaX + c * (chairW + gap);
    const baseY = areaY + r * (chairH + 18);

    const jump = getJumpValueForIndex(i);

    drawDroplet(ctx, baseX + chairW / 2, baseY + 32, {
      sitting: true,
      panic: panicOn && (highRH || near),
      ex: ex && (i % 6 === 0),
      jump,
      seed: state.sitChars[i]?.seed ?? i
    });
  }

  // standing droplets
  const standShow = Math.min(counts.stand, maxStandShow);
  for (let i = 0; i < standShow; i++) {
    const d = state.standChars[i];
    if (!d) continue;
    const ex2 = panicOn && (counts.condensed > 0.01 || near) && (i % 5 === 0);
    drawDroplet(ctx, d.x, d.y, {
      sitting: false,
      panic: panicOn && (highRH || near || counts.condensed > 0.01),
      ex: ex2,
      jump: 0,
      seed: d.seed
    });
  }
}

// =====================
// 右：グラフ描画
// =====================
function renderGraph() {
  const ctx = graphCtx;
  const W = graphCanvas.width;
  const H = graphCanvas.height;
  ctx.clearRect(0, 0, W, H);

  // range
  const TMIN = -20, TMAX = 45;
  const yMax = saturationRho_gm3(45) * 1.08;

  // padding
  const padL = 56, padR = 14, padT = 18, padB = 42;
  const x0 = padL, x1 = W - padR;
  const y0 = H - padB, y1 = padT;

  const xFromT = (T) => x0 + ((T - TMIN) / (TMAX - TMIN)) * (x1 - x0);
  const yFromR = (r) => y0 - (r / yMax) * (y0 - y1);

  // grid + labels
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 1;
  ctx.fillStyle = "rgba(233,236,255,0.9)";
  ctx.font = "12px system-ui";

  const stepY = 5;
  const maxLabel = Math.ceil(yMax / stepY) * stepY;
  for (let v = 0; v <= maxLabel; v += stepY) {
    const y = yFromR(v);
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    ctx.fillText(String(v), 10, y + 4);
  }

  for (let t = -20; t <= 45; t += 10) {
    const x = xFromT(t);
    ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
    ctx.fillText(String(t), x - 8, y0 + 20);
  }

  ctx.fillText("水蒸気量 (g/m³)", 10, 14);
  ctx.fillText("温度 (℃)", (x0 + x1) / 2 - 22, H - 10);

  // saturation curve
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(120,180,255,0.95)";
  ctx.beginPath();
  let first = true;
  for (let T = TMIN; T <= TMAX; T += 0.5) {
    const r = saturationRho_gm3(T);
    const x = xFromT(T);
    const y = yFromR(r);
    if (first) { ctx.moveTo(x, y); first = false; }
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // current bar
  const T = state.T;
  const rho = state.rho;
  const rhos = saturationRho_gm3(T);
  const vapor = Math.min(rho, rhos);
  const condensed = Math.max(0, rho - rhos);

  const x = xFromT(T);
  const barW = 18;

  const yVaporTop = yFromR(vapor);
  const yRhoTop = yFromR(rho);
  const yBase = yFromR(0);

  // vapor part
  ctx.fillStyle = "rgba(120,180,255,0.85)";
  ctx.fillRect(x - barW / 2, yVaporTop, barW, yBase - yVaporTop);

  // condensed part (color change)
  if (condensed > 0) {
    ctx.fillStyle = "rgba(255,211,107,0.90)";
    ctx.fillRect(x - barW / 2, yRhoTop, barW, yVaporTop - yRhoTop);
  } else {
    const nearDew = Math.abs(rho - rhos) < 0.15;
    if (nearDew) {
      ctx.fillStyle = "rgba(255,211,107,0.25)";
      ctx.fillRect(x - barW / 2 - 2, yVaporTop - 2, barW + 4, (yBase - yVaporTop) + 4);
    }
  }

  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(x - barW / 2, yRhoTop, barW, yBase - yRhoTop);

  // dew point marker
  const Td = dewPointFromRho(rho);
  const xD = xFromT(Td);
  const yD = yFromR(saturationRho_gm3(Td));

  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.beginPath(); ctx.arc(xD, yD, 5.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(233,236,255,0.95)";
  ctx.fillText(`Td=${Td.toFixed(1)}℃`, xD + 8, yD - 10);

  // current point on curve at T
  const yC = yFromR(rhos);
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.beginPath(); ctx.arc(x, yC, 4.5, 0, Math.PI * 2); ctx.fill();

  // caption
  ctx.fillStyle = "rgba(233,236,255,0.92)";
  ctx.font = "900 12px system-ui";
  const label = condensed > 0
    ? `露点下：析出 ${fmt(condensed, 1)}`
    : (Math.abs(rho - rhos) < 0.15 ? "露点付近（色変化）" : "露点より上");
  ctx.fillText(label, x0, y1 + 16);
}

// =====================
// ④ ワークモード
// =====================
function makeQuiz() {
  const lock = quizLockState?.checked;
  const baseT = lock ? state.T : rand(-5, 35);
  const baseRho = lock ? state.rho : pick([4, 6, 8, 10, 12, 14, 16, 18, 20, 24]);
  const type = pick(["dew", "condense", "rh"]);
  const target = rand(-5, Math.min(25, baseT));
  const q = { type, baseT, baseRho, target };

  if (type === "dew") {
    q.answer = dewPointFromRho(baseRho);
    q.unit = "C"; q.tol = 0.3;
    q.text = `【露点】ρ=${baseRho} g/m³ のとき、露点Td（℃）は？`;
  }
  if (type === "condense") {
    const rhosTarget = saturationRho_gm3(target);
    q.answer = Math.max(0, baseRho - rhosTarget);
    q.unit = "gm3"; q.tol = 0.3;
    q.text = `【析出量】ρ=${baseRho} g/m³。${baseT.toFixed(1)}℃→${target.toFixed(1)}℃で析出は何 g/m³？`;
  }
  if (type === "rh") {
    const rhos = saturationRho_gm3(baseT);
    const vapor = Math.min(baseRho, rhos);
    q.answer = rhos > 0 ? (vapor / rhos) * 100 : 0;
    q.unit = "%"; q.tol = 1.0;
    q.text = `【相対湿度】ρ=${baseRho} g/m³、T=${baseT.toFixed(1)}℃のRH（%）は？`;
  }

  state.quiz = q;
  if (quizText) quizText.textContent = q.text;
  if (quizResult) quizResult.innerHTML = "";
  if (quizAnswer) quizAnswer.value = "";
  if (quizUnit) quizUnit.value = q.unit;
}

function checkQuiz() {
  const q = state.quiz;
  if (!q) {
    if (quizResult) quizResult.innerHTML = `<span class="warn">先に「問題作成」を押してください。</span>`;
    return;
  }
  const user = parseFloat(quizAnswer?.value);
  if (!Number.isFinite(user)) {
    if (quizResult) quizResult.innerHTML = `<span class="warn">数値を入力してください。</span>`;
    return;
  }
  if (quizUnit?.value !== q.unit) {
    if (quizResult) quizResult.innerHTML = `<span class="warn">単位が違うかも：この問題は「${q.unit}」です。</span>`;
    return;
  }

  const diff = Math.abs(user - q.answer);
  const ok = diff <= q.tol;
  const ansTxt = `${fmt(q.answer, (q.unit === "%" ? 1 : 1))} ${q.unit}`;

  if (quizResult) {
    quizResult.innerHTML = ok
      ? `<span class="ok">正解！</span>（正解：${ansTxt} / 誤差 ${fmt(diff, 2)}）`
      : `<span class="bad">不正解</span>（正解：${ansTxt} / 誤差 ${fmt(diff, 2)}）`;
  }
}

newQuizBtn?.addEventListener("click", makeQuiz);
checkQuizBtn?.addEventListener("click", checkQuiz);
quizAnswer?.addEventListener("keydown", (e) => { if (e.key === "Enter") checkQuiz(); });

// =====================
// 数値更新（中央＆右グラフ両方）
// =====================
function renderNow(autoStatus = true) {
  const counts = getCounts();
  const Td = dewPointFromRho(state.rho);
  const RH = getRH_percent();

  if (tLabel) tLabel.textContent = state.T.toFixed(1);
  if (rhosEl) rhosEl.textContent = fmt(counts.rhos, 2);
  if (rhoEl) rhoEl.textContent = fmt(state.rho, 2);
  if (rhEl) rhEl.textContent = fmt(RH, 1);
  if (dewEl) dewEl.textContent = fmt(Td, 1);
  if (condEl) condEl.textContent = fmt(counts.condensed, 2);

  if (autoStatus && !state.anim) {
    if (counts.condensed > 0.0001) setStatus("析出中（露点より下）");
    else if (Math.abs(state.T - Td) < 0.15) setStatus("露点付近（RH≈100%）");
    else setStatus("待機中（露点より上）");
  }

  renderScene(counts);
  renderGraph();
}

// =====================
// ループ（演出更新用）
// =====================
function loop(ts) {
  const dt = (ts - state.lastTs) / 1000;
  state.lastTs = ts;
  state.time += Math.min(0.05, Math.max(0, dt));

  // アニメ中でもジャンプや雲、うろうろを動かすため毎フレーム描画
  renderNow(false);

  requestAnimationFrame(loop);
}

// 初期表示
renderNow();
requestAnimationFrame(loop);
