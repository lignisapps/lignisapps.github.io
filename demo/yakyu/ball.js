// 野球フォーム道場：ボールの判定（iPhoneアプリの Yakyu/BallTracker.swift・LiveBallTracker.swift をブラウザ用に移したもの）
// 動画の中で動いている小さな玉を見つけて追いかけ、球速とホームを通った位置・変化を出す。
// 計算はすべてこの端末の中だけ（通信なし）。座標は画面に出す向きの画素。

export const G = 9.8;

// ---------- 小さな道具 ----------
const hypot = Math.hypot;
function median(v) { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; }

/** 縮めた画素の位置 → 元の画素の位置（縮める時は、各まとまりの平均） */
export function unscale(v, step) { return v * step + (step > 1 ? 0.5 : 0); }

// ---------- 手ぶれ ----------
/** 画面を 4×6 の区画に分け、区画ごとに縦の列・横の行の明るさの平均の並びを作る */
export function tileProfiles(img, w, h) {
  if (img.length !== w * h || w <= 40 || h <= 40) return [];
  const gx = w >= h ? 6 : 4, gy = w >= h ? 4 : 6;
  const mx = Math.floor(w / 20), my = Math.floor(h / 20);
  const tw = Math.floor((w - 2 * mx) / gx), th = Math.floor((h - 2 * my) / gy);
  const out = [];
  for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
    const x0 = mx + i * tw, y0 = my + j * th;
    const col = new Float32Array(tw), row = new Float32Array(th);
    for (let y = 0; y < th; y++) {
      const base = (y0 + y) * w + x0; let sum = 0;
      for (let x = 0; x < tw; x++) { const v = img[base + x]; sum += v; col[x] += v; }
      row[y] = sum / tw;
    }
    for (let x = 0; x < tw; x++) col[x] /= th;
    const center = a => { let m = 0; for (const v of a) m += v; m /= a.length; let s = 0; for (let k = 0; k < a.length; k++) { a[k] -= m; s += a[k] * a[k]; } return Math.sqrt(s / a.length); };
    const sc = center(col), sr = center(row);
    // 空や壁のような、のっぺりした区画は使わない
    out.push({ col, row, ok: sc > 1.5 && sr > 1.5 });
  }
  return out;
}

/** 前の並び a から今の並び b へ、どれだけずれたか（画素。小数まで） */
export function shift1D(a, b, maxShift) {
  const n = Math.min(a.length, b.length);
  if (n <= 3 * maxShift) return 0;
  const cost = new Array(2 * maxShift + 1).fill(Infinity);
  const lo = maxShift, hi = n - maxShift;
  if (hi <= lo) return 0;
  for (let d = -maxShift; d <= maxShift; d++) {
    let c = 0, cnt = 0;
    for (let i = lo; i < hi; i++) if (a[i] !== 0 || b[i + d] !== 0) { c += Math.abs(b[i + d] - a[i]); cnt++; }
    cost[d + maxShift] = cnt > 0 ? c / cnt : Infinity;
  }
  let k = 0; for (let i = 1; i < cost.length; i++) if (cost[i] < cost[k]) k = i;
  let d = k - maxShift;
  if (k > 0 && k < cost.length - 1) {
    const l = cost[k - 1], m = cost[k], r = cost[k + 1], den = l - 2 * m + r;
    if (den > 1e-6) d += Math.max(-0.5, Math.min(0.5, 0.5 * (l - r) / den));
  }
  return d;
}

/** 区画ごとのずれの真ん中の値（区画の半分以上が使える時だけ） */
export function medianShift(a, b, maxShift) {
  if (a.length !== b.length || !a.length) return null;
  const dx = [], dy = [];
  for (let k = 0; k < a.length; k++) {
    if (!(a[k].ok && b[k].ok)) continue;
    const ms = Math.min(maxShift, Math.floor(a[k].col.length / 5), Math.floor(a[k].row.length / 5));
    if (ms < 2) continue;
    dx.push(shift1D(a[k].col, b[k].col, ms)); dy.push(shift1D(a[k].row, b[k].row, ms));
  }
  if (dx.length < 3) return null;
  return [median(dx), median(dy)];
}

/** 画像を (dx, dy) だけずらす。はみ出た所は fill で埋める */
export function shifted(img, w, h, dx, dy, fill) {
  if (dx === 0 && dy === 0) return img;
  const out = new Uint8Array(fill);
  for (let y = 0; y < h; y++) {
    const sy = y - dy; if (sy < 0 || sy >= h) continue;
    const xs = Math.max(0, dx), xe = Math.min(w, w + dx); if (xe <= xs) continue;
    out.set(img.subarray(sy * w + xs - dx, sy * w + xe - dx), y * w + xs);
  }
  return out;
}

// ---------- 玉を探す ----------
/** 3コマの差から、真ん中のコマで動いている玉くらいの塊を探す */
export function detect(a, b, c, w, h, thr = 22) {
  const n = w * h;
  if (a.length !== n || b.length !== n || c.length !== n || w <= 2 || h <= 2) return [];
  const mask = new Uint8Array(n); let on = 0;
  for (let i = 0; i < n; i++) {
    const bi = b[i];
    if (Math.abs(bi - a[i]) > thr && Math.abs(bi - c[i]) > thr) { mask[i] = 1; on++; }
  }
  // 画面の大半が動いた（手ぶれ・明るさの変化）コマは使わない
  if (on > n / 8) return [];
  let blobs = [];
  const stack = new Int32Array(n);
  const maxArea = Math.max(60, Math.floor(w / 12) ** 2);
  for (let start = 0; start < n; start++) {
    if (!mask[start]) continue;
    mask[start] = 0; let sp = 0; stack[sp++] = start;
    let area = 0, sx = 0, sy = 0, x0 = 1e9, x1 = 0, y0 = 1e9, y1 = 0;
    while (sp > 0) {
      const i = stack[--sp], x = i % w, y = (i - x) / w;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x + 1 < w && mask[i + 1]) { mask[i + 1] = 0; stack[sp++] = i + 1; }
      if (x > 0 && mask[i - 1]) { mask[i - 1] = 0; stack[sp++] = i - 1; }
      if (y + 1 < h && mask[i + w]) { mask[i + w] = 0; stack[sp++] = i + w; }
      if (y > 0 && mask[i - w]) { mask[i - w] = 0; stack[sp++] = i - w; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (area < 2 || area > maxArea) continue;
    const aspect = Math.max(bw, bh) / Math.min(bw, bh), fill = area / (bw * bh);
    if (aspect > 3.5 || fill < 0.3) continue;
    blobs.push({ x: sx / area, y: sy / area, r: Math.sqrt(area / Math.PI), area });
  }
  // 塊が多すぎるコマは、人や影が大きく動いている。小さい順に残す
  if (blobs.length > 80) blobs = blobs.sort((p, q) => p.area - q.area).slice(0, 80);
  return blobs;
}

/** 塊の真ん中のまわりで、まわりと明るさが違う一続きの所を玉として、その半径を測る */
export function refineRadius(img, w, h, b) {
  const half = Math.max(6, Math.floor(b.r * 3) + 3);
  const cx = Math.round(b.x), cy = Math.round(b.y);
  const x0 = Math.max(0, cx - half), x1 = Math.min(w - 1, cx + half), y0 = Math.max(0, cy - half), y1 = Math.min(h - 1, cy + half);
  if (x1 - x0 < 4 || y1 - y0 < 4) return -1;
  const border = [];
  for (let x = x0; x <= x1; x++) { border.push(img[y0 * w + x]); border.push(img[y1 * w + x]); }
  for (let y = y0; y <= y1; y++) { border.push(img[y * w + x0]); border.push(img[y * w + x1]); }
  border.sort((p, q) => p - q);
  const bg = border[Math.floor(border.length / 2)], thr = 30;
  let seed = -1, bestD = thr;
  for (let y = Math.max(y0, cy - 2); y <= Math.min(y1, cy + 2); y++)
    for (let x = Math.max(x0, cx - 2); x <= Math.min(x1, cx + 2); x++) {
      const d = Math.abs(img[y * w + x] - bg); if (d > bestD) { bestD = d; seed = y * w + x; }
    }
  if (seed < 0) return -1;
  const sign = img[seed] > bg ? 1 : -1;
  const seen = new Set([seed]), stack = [seed]; let area = 0;
  while (stack.length) {
    const i = stack.pop(); area++;
    const x = i % w, y = (i - x) / w;
    // 枠の端まで広がった：まわりの物とつながっている。大きさは測れない
    if (x === x0 || x === x1 || y === y0 || y === y1) return -1;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
      const j = ny * w + nx;
      if (!seen.has(j) && (img[j] - bg) * sign > thr) { seen.add(j); stack.push(j); }
    }
  }
  return Math.max(0.5, Math.sqrt(area / Math.PI));
}

/** 玉の半径を、前後のコマとの差の明るさの広がりから測る（細い向きの広がり：r = 2√分散） */
export function momentRadius(a, b, c, w, h, blob, r0) {
  const n = w * h;
  if (a.length !== n || b.length !== n || c.length !== n) return -1;
  const rr = Math.max(1.5, r0 > 0 ? r0 : blob.r);
  const half = Math.max(5, Math.round(rr * 2.5) + 3);
  const cx = Math.round(blob.x), cy = Math.round(blob.y);
  if (cx - half < 0 || cy - half < 0 || cx + half >= w || cy + half >= h) return -1;
  let up = 0, down = 0;
  const k = Math.max(1, Math.floor(rr));
  for (let y = cy - k; y <= cy + k; y++) for (let x = cx - k; x <= cx + k; x++) {
    const i = y * w + x, bi = b[i], ai = a[i], ci = c[i];
    up += Math.max(0, bi - Math.max(ai, ci)); down += Math.max(0, Math.min(ai, ci) - bi);
  }
  const bright = up >= down;
  const ex = i => { const bi = b[i], ai = a[i], ci = c[i]; return Math.max(0, bright ? bi - Math.min(ai, ci) : Math.max(ai, ci) - bi); };
  let peak = 0, peakAt = cy * w + cx;
  for (let y = cy - k; y <= cy + k; y++) for (let x = cx - k; x <= cx + k; x++) { const e = ex(y * w + x); if (e > peak) { peak = e; peakAt = y * w + x; } }
  if (peak < 12) return -1;
  const floor = Math.max(4, peak * 0.2);
  let s0 = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  const side = 2 * half + 1, seen = new Uint8Array(side * side);
  const local = (x, y) => (y - cy + half) * side + (x - cx + half);
  seen[local(peakAt % w, Math.floor(peakAt / w))] = 1;
  const stack = [peakAt];
  while (stack.length) {
    const i = stack.pop(), x = i % w, y = (i - x) / w;
    if (x === cx - half || x === cx + half || y === cy - half || y === cy + half) return -1;
    const e = ex(i) - floor, dx = x - cx, dy = y - cy;
    s0 += e; sx += e * dx; sy += e * dy; sxx += e * dx * dx; syy += e * dy * dy; sxy += e * dx * dy;
    for (const [ddx, ddy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + ddx, ny = y + ddy, li = local(nx, ny), j = ny * w + nx;
      if (!seen[li] && ex(j) > floor) { seen[li] = 1; stack.push(j); }
    }
  }
  if (s0 <= 0) return -1;
  const mx = sx / s0, my = sy / s0;
  const vxx = sxx / s0 - mx * mx, vyy = syy / s0 - my * my, vxy = sxy / s0 - mx * my;
  const lmin = (vxx + vyy) / 2 - Math.sqrt(((vxx - vyy) / 2) ** 2 + vxy * vxy);
  if (!isFinite(lmin) || lmin <= 0) return -1;
  return Math.max(0.5, 2 * Math.sqrt(lmin + 1 / 12));
}

/** コマごとの候補から、まっすぐ同じ向きに進むいちばん長い並びを選ぶ。返り値 [[コマ番号, blob], ...] */
export function link(cands, w, h, minSpeed, maxAccel, maxGap) {
  const nodes = cands.map(cs => cs.map(() => ({ len: 1, prev: null, vx: 0, vy: 0 })));
  const maxStep = w * 0.2;
  let best = null, bestLen = 0;
  for (let k = 0; k < cands.length; k++) {
    const ck = cands[k];
    for (let ci = 0; ci < ck.length; ci++) {
      const c = ck[ci];
      for (let gap = 1; gap <= maxGap && k - gap >= 0; gap++) {
        const pk = cands[k - gap];
        for (let pi = 0; pi < pk.length; pi++) {
          const p = pk[pi];
          const vx = (c.x - p.x) / gap, vy = (c.y - p.y) / gap, sp = hypot(vx, vy);
          if (sp < minSpeed || sp > maxStep) continue;
          const pn = nodes[k - gap][pi];
          if (pn.len > 1) {
            const ps = hypot(pn.vx, pn.vy);
            const cos = (vx * pn.vx + vy * pn.vy) / Math.max(1e-6, sp * ps);
            // 遅い所では向きの変化をゆるく見る（曲がる球も途中で切れないよう）
            const minCos = Math.min(sp, ps) < 6 ? 0.3 : 0.8;
            if (!(cos > minCos && sp / ps > 0.55 && sp / ps < maxAccel)) continue;
          }
          if (pn.len + 1 > nodes[k][ci].len) nodes[k][ci] = { len: pn.len + 1, prev: [k - gap, pi], vx, vy };
        }
      }
      if (nodes[k][ci].len > bestLen) { bestLen = nodes[k][ci].len; best = [k, ci]; }
    }
  }
  if (bestLen < 5 || !best) return [];
  const out = [];
  let cur = best;
  while (cur) { out.push([cur[0], cands[cur[0]][cur[1]]]); cur = nodes[cur[0]][cur[1]].prev; }
  return out.reverse();
}

// ---------- 動画を1コマずつ入れて追う ----------
/**
 * 録画した動画の判定（BallTracker.track と同じ）。1コマずつ push して、最後に finish() で Track を返す。
 * 入れる画像は、明るさ（0〜255）を step 分の1に縮めたもの。座標は画面に出す向き。
 */
export class RecordTracker {
  constructor({ mode = 'behind', handheld = false, fps = 30 }) {
    this.mode = mode; this.handheld = handheld; this.fps = fps > 0 ? fps : 30;
    this.gap = mode === 'behind' ? Math.max(1, Math.round(Math.max(this.fps, 30) / 15)) : 1;
    this.minSpeed = mode === 'behind' ? 0.12 : 0.6;
    this.frames = []; this.cands = []; this.times = []; this.offs = [];
    this.key = null; this.ox = 0; this.oy = 0; this.maxShake = 0;
  }
  /** maxWidth：録画の判定は 1100（捕手の後ろ）・960（横）。長い辺で決める */
  static maxSide(mode) { return mode === 'behind' ? 1100 * 16 / 9 : 960 * 16 / 9; }
  push(gray, w, h, step, t) {
    this.w = w; this.h = h; this.step = step;
    if (this.handheld) {
      const tiles = tileProfiles(gray, w, h);
      if (this.key) {
        const ms = Math.max(6, Math.floor(Math.min(w, h) * 0.05));
        const d = medianShift(this.key.tiles, tiles, ms);
        if (d) { this.ox = this.key.ox + d[0]; this.oy = this.key.oy + d[1]; }
        this.maxShake = Math.max(this.maxShake, hypot(this.ox, this.oy) * step);
        this.key.n++;
      }
      if (!this.key || this.key.n >= Math.max(2, Math.floor(this.fps / 20))) this.key = { tiles, ox: this.ox, oy: this.oy, n: 0 };
    }
    const fr = this.frames, gap = this.gap;
    fr.push({ t, y: gray, ox: this.ox, oy: this.oy });
    if (fr.length > 2 * gap + 1) fr.shift();
    if (fr.length === 2 * gap + 1) {
      const a = fr[0], b = fr[gap], c = fr[2 * gap];
      const ya = this.handheld ? shifted(a.y, w, h, Math.round(b.ox - a.ox), Math.round(b.oy - a.oy), b.y) : a.y;
      const yc = this.handheld ? shifted(c.y, w, h, Math.round(b.ox - c.ox), Math.round(b.oy - c.oy), b.y) : c.y;
      const blobs = detect(ya, b.y, yc, w, h);
      if (this.mode === 'behind') for (const bl of blobs) {
        const r0 = refineRadius(b.y, w, h, bl);
        bl.r = momentRadius(ya, b.y, yc, w, h, bl, r0);
      }
      if (this.handheld) for (const bl of blobs) { bl.x -= b.ox; bl.y -= b.oy; }
      this.cands.push(blobs); this.times.push(b.t); this.offs.push([b.ox, b.oy]);
    }
  }
  finish(size) {
    const chain = link(this.cands, this.w, this.h, this.minSpeed, this.mode === 'behind' ? 3.0 : 1.8, this.mode === 'behind' ? 8 : 3);
    const step = this.step;
    const points = chain.map(([k, b]) => ({ t: this.times[k], x: unscale(b.x, step), y: unscale(b.y, step), r: b.r * step }));
    const shifts = this.handheld ? chain.map(([k]) => ({ t: this.times[k], x: this.offs[k][0] * step, y: this.offs[k][1] * step })) : [];
    return { points, size, fps: this.fps, maxShake: this.maxShake, shifts };
  }
}

/**
 * 見張りの見方（LiveBallTracker と同じ）。球ではなかった並びを除いて何度も探し直す。
 * push のたびに、球を1球見つけたら Track を返す。accept(track) で球として認めるかを決める。
 */
export class WatchTracker {
  constructor({ mode = 'behind', handheld = false, fps = 120, accept = () => true }) {
    this.mode = mode; this.handheld = handheld; this.fps = fps > 0 ? fps : 30; this.accept = accept;
    this.gap = mode === 'behind' ? Math.max(1, Math.round(Math.max(this.fps, 30) / 15)) : 1;
    this.minSpeed = mode === 'behind' ? 0.12 : 0.6;
    this.maxAccel = mode === 'behind' ? 3.0 : 1.8;
    this.maxGap = mode === 'behind' ? 8 : 3;
    this.frames = []; this.cands = []; this.times = []; this.offs = [];
    this.key = null; this.ox = 0; this.oy = 0; this.lastCheck = -1; this.doneUntil = -Infinity;
  }
  static maxSide(mode) { return mode === 'behind' ? 720 * 16 / 9 : 640 * 16 / 9; }
  push(gray, w, h, step, t) {
    this.w = w; this.h = h; this.step = step;
    if (this.handheld) {
      const tiles = tileProfiles(gray, w, h);
      if (this.key) {
        const ms = Math.max(6, Math.floor(Math.min(w, h) * 0.05));
        const d = medianShift(this.key.tiles, tiles, ms);
        if (d) { this.ox = this.key.ox + d[0]; this.oy = this.key.oy + d[1]; }
        this.key.n++;
      }
      if (!this.key || this.key.n >= Math.max(2, Math.floor(this.fps / 20))) this.key = { tiles, ox: this.ox, oy: this.oy, n: 0 };
    }
    const fr = this.frames, gap = this.gap;
    fr.push({ t, y: gray, ox: this.ox, oy: this.oy });
    if (fr.length > 2 * gap + 1) fr.shift();
    if (fr.length === 2 * gap + 1) {
      const a = fr[0], b = fr[gap], c = fr[2 * gap];
      const ya = this.handheld ? shifted(a.y, w, h, Math.round(b.ox - a.ox), Math.round(b.oy - a.oy), b.y) : a.y;
      const yc = this.handheld ? shifted(c.y, w, h, Math.round(b.ox - c.ox), Math.round(b.oy - c.oy), b.y) : c.y;
      const blobs = detect(ya, b.y, yc, w, h);
      if (this.mode === 'behind') for (const bl of blobs) {
        const r0 = refineRadius(b.y, w, h, bl);
        bl.r = momentRadius(ya, b.y, yc, w, h, bl, r0);
      }
      if (this.handheld) for (const bl of blobs) { bl.x -= b.ox; bl.y -= b.oy; }
      this.cands.push(blobs); this.times.push(b.t); this.offs.push([b.ox, b.oy]);
    }
    // 古い所は捨てる（1球は長くても2秒）
    while (this.times.length && t - this.times[0] > 2.5) { this.cands.shift(); this.times.shift(); this.offs.shift(); }
    if (t - this.lastCheck < 0.1) return null;
    this.lastCheck = t;
    return this._search(t);
  }
  flush(now) { return this._search(now); }
  _search(now) {
    for (let i = 0; i < 10; i++) {
      const f = this._finished(now);
      if (f === 'rejected') continue;
      return f; // Track か null
    }
    return null;
  }
  _finished(now) {
    const start = this.times.findIndex(t => t > this.doneUntil);
    if (start < 0 || this.times.length - start < 6) return null;
    const win = this.cands.slice(start);
    const chain = link(win, this.w, this.h, this.minSpeed, this.maxAccel, this.maxGap);
    if (chain.length < 6) return null;
    const first = chain[0], last = chain[chain.length - 1];
    const tLast = this.times[start + last[0]], tFirst = this.times[start + first[0]];
    if (now - tLast < 0.15) return null;
    const reject = () => {
      const bad = chain.filter(([, b]) => b.r <= 0);
      for (const [k, b] of (bad.length === 0 || bad.length === chain.length ? chain : bad)) {
        this.cands[start + k] = this.cands[start + k].filter(o => !(o.x === b.x && o.y === b.y));
      }
      return 'rejected';
    };
    const dist = hypot(last[1].x - first[1].x, last[1].y - first[1].y), long = Math.max(this.w, this.h);
    let ok;
    if (this.mode === 'side') ok = dist >= long * 0.2;
    else {
      const rs = chain.map(([, b]) => b.r).filter(r => r > 0);
      const n3 = Math.min(3, Math.floor(rs.length / 2));
      const r0 = n3 > 0 ? rs.slice(0, n3).reduce((s, v) => s + v, 0) / n3 : 0;
      const r1 = n3 > 0 ? rs.slice(-n3).reduce((s, v) => s + v, 0) / n3 : 0;
      ok = n3 > 0 && r1 >= r0 * 1.3 && tLast - tFirst <= 1.5;
    }
    if (!ok) return reject();
    const step = this.step;
    const points = chain.map(([k, b]) => ({ t: this.times[start + k], x: unscale(b.x, step), y: unscale(b.y, step), r: b.r * step }));
    const shifts = this.handheld ? chain.map(([k]) => ({ t: this.times[start + k], x: this.offs[start + k][0] * step, y: this.offs[start + k][1] * step })) : [];
    const tr = { points, size: { width: this.w * step, height: this.h * step }, fps: this.fps, shifts };
    if (!this.accept(tr)) return reject();
    this.doneUntil = tLast + 0.8;
    return tr;
  }
}

// ---------- 球速・位置 ----------
export function fullBreak(a, kmh) { const T = 16.9 / (kmh / 3.6); return 0.5 * a * T * T * 100; }

function fit2(q) {
  const m = q.reduce((s, p) => s + p[0], 0) / q.length;
  const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  for (const [t, y] of q) { const u = t - m, b = [1, u, u * u]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i][j] += b[i] * b[j]; A[i][3] += b[i] * y; } }
  for (let c = 0; c < 3; c++) {
    let piv = c; for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) <= 1e-12) return null;
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < 3; r++) if (r !== c) { const k = A[r][c] / A[c][c]; for (let j = c; j < 4; j++) A[r][j] -= k * A[c][j]; }
  }
  const cf = [0, 1, 2].map(i => A[i][3] / A[i][i]);
  return { c: cf, res: q.map(([t, y]) => { const u = t - m; return y - (cf[0] + cf[1] * u + cf[2] * u * u); }) };
}

/** 位置 p(t) を2次式で当てはめた加速度（m/s²）。外れた点は1回だけ外して当てはめ直す */
export function accel(p) {
  if (p.length < 8 || p[p.length - 1][0] - p[0][0] < 0.1) return null;
  const first = fit2(p); if (!first) return null;
  const mad = first.res.map(Math.abs).sort((a, b) => a - b)[Math.floor(first.res.length / 2)];
  const kept = p.filter((_, i) => Math.abs(first.res[i]) <= Math.max(3 * mad, 1e-4));
  if (kept.length < 8) return null;
  const fin = fit2(kept); if (!fin) return null;
  return 2 * fin.c[2];
}

/** 玉までの距離 z(t) = a + b·t を、半径の読み r から当てはめる（r = fR / z） */
export function radiusFit(ptsIn, fR) {
  if (ptsIn.length < 4) return null;
  const t0 = ptsIn[0].t;
  const pts = ptsIn.map(p => ({ t: p.t - t0, x: p.x, y: p.y, r: p.r, orig: p.t }));
  const near = (p, aq, bq, tol) => { const q = aq + bq * p.t; return q > 0 && Math.abs(p.r - 1 / q) <= Math.max(0.8, tol * p.r); };
  let bestScore = 0, bestLine = null;
  const stride = Math.max(1, Math.floor((pts.length + 59) / 60));
  const cand = []; for (let i = 0; i < pts.length; i += stride) cand.push(pts[i]);
  for (let i = 0; i < cand.length; i++) for (let j = i + 1; j < cand.length; j++) {
    const p = cand[i], q = cand[j];
    if (q.t - p.t <= 0.01) continue;
    const bq = (1 / q.r - 1 / p.r) / (q.t - p.t), aq = 1 / p.r - bq * p.t;
    if (!(bq < 0)) continue;
    let score = 0; for (const o of pts) if (near(o, aq, bq, 0.12)) score += o.r * o.r;
    if (score > bestScore) { bestScore = score; bestLine = [aq, bq]; }
  }
  if (!bestLine) return null;
  let use = pts.filter(p => near(p, bestLine[0], bestLine[1], 0.15));
  for (let it = 0; it < 6; it++) {
    if (use.length < 4) return null;
    let sw = 0, st = 0, sq = 0;
    for (const p of use) { const w = Math.min(p.r, 60) ** 4; sw += w; st += w * p.t; sq += w / p.r; }
    if (sw <= 0) return null;
    const mt = st / sw, mq = sq / sw;
    let vtt = 0, vtq = 0;
    for (const p of use) { const w = Math.min(p.r, 60) ** 4, dt = p.t - mt; vtt += w * dt * dt; vtq += w * dt * (1 / p.r - mq); }
    if (vtt <= 1e-12 * sw) return null;
    const bq = vtq / vtt, aq = mq - bq * mt;
    if (!isFinite(aq) || !isFinite(bq)) return null;
    const kept = use.filter(p => near(p, aq, bq, 0.15));
    if (kept.length === use.length) return { a: fR * (aq - bq * t0), b: fR * bq, inliers: new Set(use.map(p => p.orig)) };
    use = kept;
  }
  return null;
}

function slope(x, y) {
  const n = x.length; if (n < 2) return null;
  const mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, sxy = 0; for (let i = 0; i < n; i++) { sxx += (x[i] - mx) ** 2; sxy += (x[i] - mx) * (y[i] - my); }
  return sxx > 0 ? sxy / sxx : null;
}

export function shiftAt(s, t) {
  if (!s || !s.length) return null;
  const first = s[0], last = s[s.length - 1];
  if (t <= first.t) return { x: first.x, y: first.y };
  if (t >= last.t) return { x: last.x, y: last.y };
  const i = s.findIndex(p => p.t >= t); if (i <= 0) return { x: last.x, y: last.y };
  const a = s[i - 1], b = s[i], u = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

export function interpolate(pts, t) {
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y };
  let i = pts.findIndex(p => p.t >= t); if (i < 0) i = pts.length - 1;
  i = Math.max(1, i);
  const a = pts[i - 1], b = pts[i], u = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/**
 * setup: { mode, fovDegrees, sideDistance, plateDistance, zone: {x, y, w, h}（画面に対する割合）, ballDiameter }
 */
export function analyze(tr, setup) {
  const res = { speed: null, zoneX: null, zoneY: null, track: tr, note: null, speedNote: null, typeNote: null, zoneNote: null,
    sizeInliers: 0, sizePoints: 0, wildBreak: false, wildZone: false, sizeSpan: 0, breakH: null, breakV: null };
  const pts = tr.points;
  if (pts.length < 5) { res.note = 'ボールを見つけられませんでした'; res.speedNote = 'ボールを見つけられませんでした'; res.typeNote = '球速が測れなかったため'; return res; }
  const long = Math.max(tr.size.width, tr.size.height);
  const half = setup.fovDegrees * Math.PI / 180 / 2;
  const ballD = setup.ballDiameter || 0.073;
  if (setup.mode === 'side') {
    const mPerPx = 2 * setup.sideDistance * Math.tan(half) / long;
    const ts = pts.map(p => p.t), bx = slope(ts, pts.map(p => p.x)), by = slope(ts, pts.map(p => p.y));
    if (bx != null && by != null) {
      const v = hypot(bx, by) * mPerPx * 3.6;
      res.speed = v >= 10 && v <= 170 ? v : null;
      if (res.speed == null) {
        if (isFinite(v) && v < 100000) { res.note = `球速が出せませんでした（${Math.round(v)}km/h と読めたため外しました）`; res.speedNote = `${Math.round(v)}km/h と読めたので、おかしいと見て外しました`; }
        else { res.note = '球速が出せませんでした'; res.speedNote = 'ボールの動きが読めませんでした'; }
      }
      if (res.speed != null) { const ay = accel(pts.map(p => [p.t, -p.y * mPerPx])); if (ay != null) res.breakV = fullBreak(ay + G, res.speed); }
    }
  } else if (setup.mode === 'behind') {
    const f = (long / 2) / Math.tan(half), R = ballD / 2;
    const sized = pts.filter(p => p.r >= 1.5);
    const rf = radiusFit(sized, f * R);
    res.sizeInliers = rf ? rf.inliers.size : 0;
    res.sizePoints = sized.length;
    if (rf && rf.inliers.size) { const ts = [...rf.inliers]; res.sizeSpan = Math.max(...ts) - Math.min(...ts); }
    const good = rf ? pts.filter(p => rf.inliers.has(p.t)) : [];
    let tPlate = null;
    if (rf && rf.b < -3) {
      const v = -rf.b * 3.6;
      res.speed = v >= 10 && v <= 170 ? v : null;
      const t = (setup.plateDistance - rf.a) / rf.b; if (isFinite(t)) tPlate = t;
    }
    if (res.speed == null) {
      res.note = '球速は出せませんでした（ボールが小さすぎるか、追えた所が短い）';
      const span = pts[pts.length - 1].t - pts[0].t;
      if (sized.length < 4) res.speedNote = 'ボールが小さく写っていて、距離が測れませんでした';
      else if (span < 0.12) res.speedNote = `ボールが写っていた時間が短すぎました（${Math.round(span * 1000)}ミリ秒）`;
      else res.speedNote = 'ボールの大きさの変わり方が読めませんでした';
    }
    if (res.speed != null && rf) {
      const cx = tr.size.width / 2, cy = tr.size.height / 2;
      const xs = good.map(p => [p.t, (p.x - cx) * (rf.a + rf.b * p.t) / f]);
      const ys = good.map(p => [p.t, -(p.y - cy) * (rf.a + rf.b * p.t) / f]);
      if (good.length >= 8) { const ax = accel(xs), ay = accel(ys); if (ax != null && ay != null) { res.breakH = fullBreak(ax, res.speed); res.breakV = fullBreak(ay + G, res.speed); } }
    }
    const base = good.length ? good : pts;
    const lastT = base[base.length - 1].t, firstT = base[0].t;
    const zLast = rf ? rf.a + rf.b * lastT : Infinity;
    if (res.speed != null && tPlate != null && tPlate < lastT + 0.1 && tPlate >= firstT && zLast > 0 && zLast < setup.plateDistance * 1.25) {
      const nearPts = pts.filter(p => p.t >= firstT && p.t <= lastT + 0.1);
      const p = interpolate(nearPts.length >= 2 ? nearPts : base, tPlate);
      const sh = shiftAt(tr.shifts, tPlate); if (sh) { p.x += sh.x; p.y += sh.y; }
      const z = setup.zone;
      res.zoneX = (p.x / tr.size.width - z.x) / z.w;
      res.zoneY = (p.y / tr.size.height - z.y) / z.h;
      res.plateAt = { x: p.x, y: p.y, t: tPlate };
    } else {
      res.zoneNote = res.speed == null ? '球速が出せず、ボールがホームを通った時が分からなかったため' : 'ボールを追えたのがホームの手前までで、通った所が分からなかったため';
    }
  }
  for (const v of [res.breakH, res.breakV]) if (v != null && (!isFinite(v) || Math.abs(v) > 130)) res.wildBreak = true;
  for (const v of [res.zoneX, res.zoneY]) if (v != null && (!isFinite(v) || Math.abs(v) >= 100)) res.wildZone = true;
  const ok = (v, lim) => v != null && isFinite(v) && Math.abs(v) < lim ? v : null;
  res.speed = ok(res.speed, 1000); res.breakH = ok(res.breakH, 1000); res.breakV = ok(res.breakV, 1000);
  if (res.wildBreak) { res.breakH = null; res.breakV = null; }
  if (ok(res.zoneX, 100) == null || ok(res.zoneY, 100) == null) { res.zoneX = null; res.zoneY = null; }
  if (res.speed == null) res.typeNote = '球速が測れなかったため';
  else if (res.breakV == null) res.typeNote = 'ボールの曲がり方が読めなかったため（追えた所が短い、またはぶれが大きい）';
  return res;
}

/** 投げた球として、あり得る結果か */
export function plausible(r, mode, handheld = false) {
  const v = r.speed; if (v == null || v < 40 || v > 180) return false;
  if (mode === 'behind') {
    if (!(r.sizeInliers >= 5 && r.sizeInliers >= r.sizePoints * 0.4)) return false;
    if (r.wildBreak || r.wildZone) return false;
    if (r.breakH == null && r.zoneX == null && r.sizeSpan < 0.1) return false;
    const lim = handheld ? 130 : 100;
    if (r.breakH != null && Math.abs(r.breakH) > lim) return false;
    if (r.breakV != null && Math.abs(r.breakV) > lim) return false;
    if (r.zoneX != null && r.zoneY != null && !(r.zoneX >= -1.5 && r.zoneX <= 2.5 && r.zoneY >= -1.5 && r.zoneY <= 2.5)) return false;
  }
  return true;
}

// ---------- 球種 ----------
export const PITCH_TYPES = {
  straight: { title: 'ストレート', short: '直', color: '#257de0' },
  curve: { title: 'カーブ', short: 'カ', color: '#f47230' },
  slider: { title: 'スライダー', short: 'ス', color: '#00b894' },
  shuuto: { title: 'シュート', short: 'シ', color: '#f2a600' },
  drop: { title: 'フォーク・チェンジ', short: 'フ', color: '#ee7fac' },
};

/** 球速と変化からの目安。glove：投手のグラブ側への横の変化（cm）。rise：重力だけの球より浮く量（cm）。ref：その人のストレートの速さ */
export function guessType(speed, glove, rise, ref) {
  if (rise == null) return null;
  const ratio = speed != null && ref != null && ref > 0 ? speed / ref : 1;
  if (rise < -10) return 'curve';
  if (glove != null && glove > 15 && rise < 25) return 'slider';
  if (glove != null && glove < -22 && ratio >= 0.87) return 'shuuto';
  if (ratio < 0.9) return 'drop';
  return 'straight';
}

/** その人のストレートの速さ（この60日の記録から） */
export function fastballRef(pitches) {
  const since = Date.now() - 60 * 86400e3;
  const recent = pitches.filter(p => p.date >= since);
  let v = recent.filter(p => p.type === 'straight' && p.speed != null).map(p => p.speed);
  if (v.length < 3) v = recent.filter(p => p.speed != null).map(p => p.speed);
  if (v.length < 3) return null;
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.floor(v.length * 0.8))];
}

export function isStrike(p) { return p.x != null && p.y != null && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1; }
