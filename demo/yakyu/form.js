// 野球フォーム道場（ブラウザのお試し版）：フォームの判定
//
// iOS版の PoseAnalyzer.swift（体の点の読み取り）と FormCheck.swift（場面ごとの判定）、
// FormGuide.swift（目安と出どころ）を、そのまま JavaScript に写したもの。
// 体の点は Apple Vision の代わりに MediaPipe Pose Landmarker から受け取る。
// ビルド不要の ES モジュール。DOM も MediaPipe も直接は使わない（ページ側で読み込む）。
//
// 座標の決まり（Swift と同じ）：
//   1コマの体の点 = { t: 秒, p: { 関節名: [x, y] } }
//   x, y は動画の幅・高さに対する割合（0〜1）で、左上が原点（y は下向きに増える）。
//   Vision は左下原点だが、Swift 側で読み取った直後に y を 1 - y にして左上原点にそろえている。
//   MediaPipe の正規化座標は最初から左上原点なので、x, y をそのまま使えば Swift と同じ数になる。

// MARK: 種類・呼び名（Models.swift）

export const KIND = {
  batting: { title: 'バッティング', keyMomentTitle: 'インパクト付近' },
  pitching: { title: 'ピッチング', keyMomentTitle: 'リリース付近' },
};
export function handTitle(kind, right) {
  return kind === 'pitching' ? (right ? '右投げ' : '左投げ') : (right ? '右打ち' : '左打ち');
}

// MARK: コマの選び方（PoseAnalyzer.swift）

/** 1秒あたりに調べるコマの数。スイングは一瞬なので多めに見る */
export const SAMPLE_RATE = 30;
/** 関節を「読めた」とみなす確からしさ（Vision の confidence > 0.2 と同じ） */
export const MIN_CONFIDENCE = 0.2;
/** 1コマで読めた関節がこれより少なければ、そのコマは使わない */
export const MIN_JOINTS = 5;

/**
 * 調べるコマの時刻（秒）。iOS版は動画のコマを順に読み、前に使ったコマから 1/30秒−0.001秒 以上
 * 空いたコマだけを使う。ブラウザでは全コマを読めないので、1/30秒おきの時刻を返す（そこへシークして読む）。
 * fps に動画の本当のコマ数を渡すと、iOS版と同じ間引き方で、元のコマの時刻にそろえる。
 */
export function samplePlan(duration, fps) {
  const out = [];
  if (!(duration > 0)) return out;
  if (fps && fps > 0) {
    let last = -Infinity;
    for (let i = 0; i / fps < duration; i++) {
      const t = i / fps;
      if (t - last >= 1 / SAMPLE_RATE - 0.001) { out.push(t); last = t; }
    }
    return out;
  }
  for (let i = 0; i / SAMPLE_RATE < duration; i++) out.push(i / SAMPLE_RATE);
  return out;
}

// MARK: MediaPipe → Vision の関節名

/** Vision の関節名 → MediaPipe Pose Landmarker の番号（33点のうち使う17点） */
export const JOINT_MAP = {
  nose: 0,
  leftEye: 2, rightEye: 5, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12,
  leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16,
  leftHip: 23, rightHip: 24,
  leftKnee: 25, rightKnee: 26,
  leftAnkle: 27, rightAnkle: 28,
};
/** MediaPipe に無い関節は、左右の真ん中から作る（Vision の neck・root と同じ考え方） */
export const SYNTH_JOINTS = { neck: ['leftShoulder', 'rightShoulder'], root: ['leftHip', 'rightHip'] };
/** iOS版が読み取る関節（この順） */
export const JOINT_NAMES = ['nose', 'leftEye', 'rightEye', 'leftEar', 'rightEar', 'neck', 'leftShoulder', 'rightShoulder',
  'leftElbow', 'rightElbow', 'leftWrist', 'rightWrist', 'root', 'leftHip', 'rightHip',
  'leftKnee', 'rightKnee', 'leftAnkle', 'rightAnkle'];

/**
 * MediaPipe の1人分の33点（{x, y, z, visibility}、x・y は0〜1・左上原点）を、iOS版と同じ形にする。
 * 戻り値：{ 関節名: [x, y] }（左上原点の割合）。読めた関節が5つ未満なら null（iOS版もそのコマを捨てる）。
 * width・height は使わない（割合のままでよい）が、呼び方をそろえるために受け取る。
 */
export function fromMediaPipe(landmarks, width, height, minConfidence = MIN_CONFIDENCE) {
  if (!landmarks || landmarks.length < 29) return null;
  const conf = (l) => (l.visibility == null ? 1 : l.visibility);
  const p = {};
  const c = {};
  for (const [name, i] of Object.entries(JOINT_MAP)) {
    const l = landmarks[i];
    if (!l || !Number.isFinite(l.x) || !Number.isFinite(l.y)) continue;
    c[name] = conf(l);
    if (c[name] > minConfidence) p[name] = [l.x, l.y];
  }
  // 首＝両肩の真ん中、腰の中心＝両腰の真ん中。確からしさは低い方
  for (const [name, [a, b]] of Object.entries(SYNTH_JOINTS)) {
    const la = landmarks[JOINT_MAP[a]], lb = landmarks[JOINT_MAP[b]];
    if (!la || !lb) continue;
    if (Math.min(conf(la), conf(lb)) > minConfidence) p[name] = [(la.x + lb.x) / 2, (la.y + lb.y) / 2];
  }
  return Object.keys(p).length >= MIN_JOINTS ? p : null;
}

function center(p) {
  const v = Object.values(p);
  if (!v.length) return { x: 0, y: 0 };
  return { x: v.reduce((s, a) => s + a[0], 0) / v.length, y: v.reduce((s, a) => s + a[1], 0) / v.length };
}
function boxArea(p) {
  const v = Object.values(p);
  if (!v.length) return 0;
  const xs = v.map((a) => a[0]), ys = v.map((a) => a[1]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

/**
 * 映っている人が何人かいる時に、追いかける1人を選ぶ（PoseAnalyzer.analyze と同じ）。
 * 0.5秒以内に前のコマがあれば、前のコマの人にいちばん近い人。なければ、いちばん大きく映っている人。
 * 使い方：const tr = createTracker(); 各コマで tr.pick(t, [joints, joints, ...]) → {t, p} か null
 */
export function createTracker() {
  let lastCenter = null, lastT = -Infinity;
  return {
    pick(t, people) {
      const dets = (people || []).filter(Boolean);
      if (!dets.length) return null;
      let best = dets[0];
      if (lastCenter && t - lastT < 0.5) {
        const d = (p) => { const c = center(p); return Math.hypot(c.x - lastCenter.x, c.y - lastCenter.y); };
        for (const p of dets) if (d(p) < d(best)) best = p;
      } else {
        for (const p of dets) if (boxArea(p) > boxArea(best)) best = p;
      }
      lastCenter = center(best);
      lastT = t;
      return { t, p: best };
    },
  };
}

/**
 * MediaPipe の結果（PoseLandmarkerResult）1コマ分から、追いかける人の点を取り出す。
 * tracker を渡すと、何人か映っていても同じ人を追う。
 */
export function frameFromResult(result, t, width, height, tracker) {
  const people = (result && result.landmarks ? result.landmarks : []).map((lm) => fromMediaPipe(lm, width, height));
  if (tracker) return tracker.pick(t, people);
  const p = people.filter(Boolean).sort((a, b) => boxArea(b) - boxArea(a))[0];
  return p ? { t, p } : null;
}

// MARK: 小さな道具（FormCheck.swift の末尾）

/** Swift の rounded()（0.5 は0から遠い方へ） */
function round(x) { return Math.sign(x) * Math.round(Math.abs(x)); }
/** 真ん中の値（偶数個なら後ろ側。Swift と同じ） */
export function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}
const pct = (r) => `${round(r * 100)}%`;
const sec = (s) => `${s.toFixed(2)}秒`;
const deg = (d) => `${round(d)}°`;
const inRange = (v, lo, hi) => v >= lo && v <= hi;
function pt(fr, name) {
  const a = fr.p[name];
  return a && a.length === 2 ? { x: a[0], y: a[1] } : null;
}
function item(id, ok, title, detail, extra = {}) {
  const c = { id, ok, title, detail };
  if (extra.phase !== undefined) c.phase = extra.phase;
  if (extra.t !== undefined) c.t = extra.t;
  if (extra.joints !== undefined) c.joints = extra.joints;
  if (extra.info !== undefined) c.info = extra.info;
  return c;
}

// MARK: 体の点を扱う道具（FormCheck.Motion）

class Motion {
  constructor(f, size, right, pitching) {
    this.f = f; this.size = size; this.right = right;
    // 前の足・後ろの足（右打ち・右投げなら前＝左）。投げる腕（右投げなら右）
    this.F = right ? 'left' : 'right'; this.B = right ? 'right' : 'left'; this.arm = right ? 'right' : 'left';
    this.fwd = 1;
    const W = size.width, H = size.height;

    const hs = [];
    for (const fr of f) {
      const top = pt(fr, 'nose') || pt(fr, 'neck');
      if (!top) continue;
      const ank = [pt(fr, 'leftAnkle'), pt(fr, 'rightAnkle')].filter(Boolean);
      if (!ank.length) continue;
      const low = Math.max(...ank.map((a) => a.y));
      hs.push((low - top.y) * H);
    }
    this.bodyH = median(hs) ?? H * 0.6;

    const wristName = this.arm + 'Wrist';
    const wrist = (fr) => {
      if (pitching) { const w = pt(fr, wristName); return w ? { x: w.x * W, y: w.y * H } : null; }
      const w = [pt(fr, 'leftWrist'), pt(fr, 'rightWrist')].filter(Boolean);
      if (!w.length) return null;
      return { x: w.reduce((s, a) => s + a.x, 0) / w.length * W, y: w.reduce((s, a) => s + a.y, 0) / w.length * H };
    };
    // 手の速さ（前後3コマの真ん中の値）
    const raw = new Array(f.length).fill(0);
    for (let i = 1; i < f.length; i++) {
      const a = wrist(f[i - 1]), b = wrist(f[i]);
      if (!a || !b) continue;
      raw[i] = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(0.001, f[i].t - f[i - 1].t);
    }
    const speed = [...raw];
    if (f.length >= 3) for (let i = 1; i < f.length - 1; i++) speed[i] = [raw[i - 1], raw[i], raw[i + 1]].sort((x, y) => x - y)[1];
    this.speed = speed;

    const order = speed.map((_, i) => i).sort((a, b) => speed[b] - speed[a]);
    let keyIdx = order.length && speed[order[0]] > 0 ? order[0] : null;
    if (!pitching && keyIdx != null) {
      // 構え（手が肩の近く）のあとの、いちばん速い瞬間
      // 両手でバットを握っている（両手首が近い）ことも条件にする。片手で指さす・バットを放す動きを拾わない
      const top = keyIdx;
      const fast = [];
      for (const i of order) { if (speed[i] >= speed[top] * 0.3) fast.push(i); else break; }
      keyIdx = fast.find((i) => this.handsTogether(f[i].t) && this.hadStance(f[i].t))
        ?? fast.find((i) => this.handsTogether(f[i].t)) ?? top;
    }
    if (pitching && keyIdx != null) {
      // 手がいちばん速いのは離した直後。その前0.5秒で、投げる手がいちばん高い所をリリースとみなす
      const k = keyIdx;
      let topY = Infinity;
      for (let i = k; i >= 0; i--) {
        if (!(f[i].t >= f[k].t - 0.5)) continue;
        const w = wrist(f[i]);
        if (w && w.y < topY) { topY = w.y; keyIdx = i; }
      }
    }
    this.keyT = keyIdx != null ? f[keyIdx].t : null;
    // 前（投手・捕手の方向）が画面の右なら +1
    if (this.keyT != null) {
      const a = this.at(this.keyT, this.F + 'Ankle'), b = this.at(this.keyT, this.B + 'Ankle');
      if (a && b && Math.abs(a.x - b.x) > 1) this.fwd = a.x > b.x ? 1 : -1;
    }
  }

  px(p) { return { x: p.x * this.size.width, y: p.y * this.size.height }; }
  frames(t0, t1) { return this.f.filter((fr) => fr.t >= t0 && fr.t <= t1); }
  /** 時刻 t の前後0.06秒の、その関節の位置（真ん中の値。画素） */
  at(t, n) {
    const ps = this.frames(t - 0.06, t + 0.06).map((fr) => pt(fr, n)).filter(Boolean).map((p) => this.px(p));
    const x = median(ps.map((p) => p.x)), y = median(ps.map((p) => p.y));
    return x == null || y == null ? null : { x, y };
  }
  /** 3つの関節の角度（b で曲がる角度。まっすぐ＝180°） */
  angle(t, a, b, c) {
    const p = this.at(t, a), q = this.at(t, b), r = this.at(t, c);
    if (!p || !q || !r) return null;
    const v1x = p.x - q.x, v1y = p.y - q.y, v2x = r.x - q.x, v2y = r.y - q.y;
    const l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (!(l > 0)) return null;
    const cs = (v1x * v2x + v1y * v2y) / l;
    return Math.acos(Math.max(-1, Math.min(1, cs))) * 180 / Math.PI;
  }
  mid(t, a, b) {
    const p = this.at(t, a), q = this.at(t, b);
    if (!p || !q) return p || q;
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  }
  hands(t) { return this.mid(t, 'leftWrist', 'rightWrist'); }
  shoulders(t) { return this.mid(t, 'leftShoulder', 'rightShoulder'); }
  hips(t) { return this.mid(t, 'leftHip', 'rightHip') || this.at(t, 'root'); }
  head(t) { return this.at(t, 'nose') || this.at(t, 'neck'); }
  /** 上体（腰→首）の傾き。前に倒れていれば＋（度） */
  lean(t) {
    const n = this.at(t, 'neck'), r = this.hips(t);
    if (!n || !r) return null;
    return Math.atan2(this.fwd * (n.x - r.x), r.y - n.y) * 180 / Math.PI;
  }

  /** その少し前から、両手首が近い（両手でバットを握っている） */
  handsTogether(t) {
    const d = [];
    for (const fr of this.frames(t - 0.2, t + 0.04)) {
      const l = pt(fr, 'leftWrist'), r = pt(fr, 'rightWrist');
      if (!l || !r) continue;
      const a = this.px(l), b = this.px(r);
      d.push(Math.hypot(a.x - b.x, a.y - b.y) / this.bodyH);
    }
    const m = median(d);
    return m != null && m < 0.2;
  }

  hadStance(t) {
    const d = [];
    for (const fr of this.frames(t - 1.0, t - 0.3)) {
      const w = [pt(fr, 'leftWrist'), pt(fr, 'rightWrist')].filter(Boolean);
      const s = [pt(fr, 'leftShoulder'), pt(fr, 'rightShoulder')].filter(Boolean);
      if (!w.length || !s.length) continue;
      d.push((s.reduce((a, p) => a + p.y, 0) / s.length - w.reduce((a, p) => a + p.y, 0) / w.length) * this.size.height / this.bodyH);
    }
    const m = median(d);
    return m != null && m > -0.12;
  }

  /** 前の足が動き出した時と止まった時（踏み込み・着地）。動いていなければ null */
  footPlant(t1, t0) {
    const fs = this.frames(t0, t1);
    if (fs.length < 4) return null;
    const v = [];
    for (let i = 1; i < fs.length; i++) {
      const a = pt(fs[i - 1], this.F + 'Ankle'), b = pt(fs[i], this.F + 'Ankle');
      if (!a || !b) continue;
      const pa = this.px(a), pb = this.px(b);
      v.push([fs[i].t, Math.hypot(pb.x - pa.x, pb.y - pa.y) / Math.max(0.001, fs[i].t - fs[i - 1].t)]);
    }
    if (v.length < 3) return null;
    const sm = v.map((_, i) => [v[Math.max(0, i - 1)][1], v[i][1], v[Math.min(v.length - 1, i + 1)][1]].sort((x, y) => x - y)[1]);
    let pk = 0;
    for (let i = 1; i < sm.length; i++) if (sm[i] > sm[pk]) pk = i;
    if (!(sm[pk] / this.bodyH > 0.4)) return null;
    let start = pk; while (start > 0 && sm[start - 1] > sm[pk] * 0.2) start--;
    let end = pk; while (end < sm.length - 1 && sm[end] > sm[pk] * 0.2) end++;
    return { lift: v[start][0], plant: v[end][0] };
  }

  /** 体が回り始めた時刻。左右2点の見かけの幅が、始め（t0）から終わり（t1）までの変化の3割を超えた時
   *  （撮る向きで幅は広がることも狭まることもあるので、変化の量で見る） */
  riseTime(a, b, t0, t1) {
    const ws = [];
    for (const fr of this.frames(t0, t1)) {
      const p = pt(fr, a), q = pt(fr, b);
      if (!p || !q) continue;
      ws.push([fr.t, Math.abs(this.px(p).x - this.px(q).x)]);
    }
    if (ws.length < 6) return null;
    const n = Math.max(1, Math.floor(ws.length / 6));
    const w0 = median(ws.slice(0, n).map((w) => w[1])), w1 = median(ws.slice(-n).map((w) => w[1]));
    if (w0 == null || w1 == null || !(Math.abs(w1 - w0) / this.bodyH > 0.04)) return null;
    const hit = ws.find((w) => (w[1] - w0) / (w1 - w0) >= 0.3);
    return hit ? hit[0] : null;
  }

  ratio(d) { return d / this.bodyH; }
}

// MARK: 判定（FormCheck.evaluate）

/**
 * フォームを判定する（目安。横から撮った動画が前提）
 * @param {{kind: 'batting'|'pitching', rightHanded: boolean, frames: {t:number, joints?:object, p?:object}[], width:number, height:number}} input
 *   frames の各コマは { t, joints } か { t, p }（どちらも { 関節名: [x, y] }、左上原点の割合）。
 *   width・height は画面に出す向きでの動画の画素数。
 * @returns 下の「戻り値の形」を参照
 */
export function analyzeForm({ kind, rightHanded = true, frames, width, height }) {
  const pitchingKind = kind === 'pitching';
  const size = { width, height };
  const f = (frames || [])
    .map((fr) => ({ t: fr.t, p: fr.p || fr.joints || {} }))
    .filter((fr) => Number.isFinite(fr.t))
    .sort((a, b) => a.t - b.t);
  const base = { kind: pitchingKind ? 'pitching' : 'batting', rightHanded, frameCount: f.length };
  const done = (checks, score, keyMoment, phases = [], bodyH = null) => finish({ ...base, score, keyMoment, phases, checks, bodyH });

  if (f.length < 5) {
    return done([item('none', null, '体が読み取れませんでした', '体の全体が映るように、横から明るい所で撮ってください')], null, null);
  }
  const m = new Motion(f, size, rightHanded, pitchingKind);
  if (!(m.bodyH > 10)) return done([], null, null, [], m.bodyH);
  const key = m.keyT;
  if (key == null) {
    return done([item('none', null, '動きが読み取れませんでした', '振る（投げる）瞬間が映るように撮ってください')], null, null, [], m.bodyH);
  }
  const { checks, phases } = pitchingKind ? pitching(m, key) : batting(m, key);
  const graded = checks.filter((c) => c.info !== true);
  const valid = graded.filter((c) => c.ok != null);
  // 読めた項目が少ないと、1つ○なだけで100点になってしまう。半分より多く（6割以上・3項目以上）読めた時だけ点数を出す
  const enough = valid.length >= Math.max(3, Math.ceil(graded.length * 0.6));
  const score = enough ? round(50 + 50 * valid.filter((c) => c.ok === true).length / valid.length) : null;
  if (!enough && graded.length) {
    checks.unshift(item('noscore', null, '点数は出していません',
      `読み取れた項目が${graded.length}項目中${valid.length}項目と少ないためです。体の全体が横から映るように撮ると、点数が出ます`,
      { info: true }));
  }
  return done(checks, score, key, [...phases].sort((a, b) => a.t - b.t), m.bodyH);
}

/** 画面で使いやすい形を足す（status・mark、撮った向き、場面ごとのまとまり） */
function finish(r) {
  for (const c of r.checks) {
    c.status = c.info === true ? 'info' : (c.ok == null ? 'unknown' : (c.ok ? 'ok' : 'ng'));
    c.mark = MARK[c.status];
  }
  const graded = r.checks.filter((c) => c.ok != null && c.info !== true);
  r.counts = { ok: graded.filter((c) => c.ok).length, ng: graded.filter((c) => !c.ok).length,
    unknown: r.checks.filter((c) => c.status === 'unknown').length };
  r.view = r.checks.find((c) => c.id === 'view') || null;
  r.sideView = r.view ? r.view.title.includes('真横') : null;
  r.groups = groupChecks(r.checks, r.phases);
  r.highlight = highlightJoints(r.checks, null);
  return r;
}

/** ○・△・－・「・」（FormDetailView.row と同じ） */
export const MARK = { ok: '○', ng: '△', unknown: '－', info: '・' };

/** 場面ごとにまとめる（FormDetailView.groups と同じ。「撮った向き」は別に出すので入れない） */
export function groupChecks(checks, phases) {
  const items = checks.filter((c) => c.id !== 'view');
  if (!phases || !phases.length) return [{ name: '見どころ', t: null, items }];
  const out = phases.map((p) => ({ name: p.name, t: p.t, items: [] }));
  const rest = [];
  for (const c of items) {
    const g = out.find((o) => o.name === c.phase);
    if (g) g.items.push(c); else rest.push(c);
  }
  if (rest.length) out.push({ name: 'そのほか', t: null, items: rest });
  return out.filter((g) => g.items.length);
}

/** 赤丸を付ける関節。選んだ項目があればその関節、なければ△の項目の関節（FormDetailView.highlight と同じ） */
export function highlightJoints(checks, selectedId) {
  if (selectedId) { const c = checks.find((x) => x.id === selectedId); if (c) return [...(c.joints || [])]; }
  const s = new Set();
  for (const c of checks) if (c.ok === false) for (const j of c.joints || []) s.add(j);
  return [...s];
}

// MARK: バッティング

function batting(m, impact) {
  const out = [];
  const fk = m.F + 'Knee', bk = m.B + 'Knee', fa = m.F + 'Ankle', ba = m.B + 'Ankle';
  const first = m.f[0].t, last = m.f[m.f.length - 1].t;

  // 場面の時刻
  let i0 = m.f.findIndex((fr) => fr.t >= impact);
  if (i0 < 0) i0 = m.f.length - 1;
  let s = i0;
  while (s > 0 && m.speed[s - 1] > m.speed[i0] * 0.3 && m.f[s - 1].t > impact - 0.6) s--;
  const swingStart = m.f[s].t;
  const loadT = (() => {
    let best = null;
    for (const fr of m.frames(swingStart - 0.8, swingStart)) {
      const h = m.hands(fr.t);
      if (!h) continue;
      const back = -m.fwd * h.x;
      if (best == null || back > best[1]) best = [fr.t, back];
    }
    return best ? best[0] : swingStart;
  })();
  const step0 = m.footPlant(impact, impact - 1.3);
  // 構え：トップより前で、前の足が地面に着いている（いちばん低い）時。足を上げている最中は選ばない
  const stanceT = (() => {
    const t0 = Math.max(first + 0.06, impact - 2.0);
    const t1 = Math.max(t0, Math.min(loadT - 0.25, (step0 ? step0.lift : Infinity) - 0.05));
    const cands = [];
    for (const fr of m.frames(t0, t1)) { const a = pt(fr, fa); if (a) cands.push([fr.t, a.y * m.size.height]); }
    if (!cands.length) return Math.max(first + 0.06, Math.min(loadT - 0.4, impact - 1.2));
    const low = Math.max(...cands.map((c) => c[1]));
    const grounded = cands.filter((c) => low - c[1] < 0.015 * m.bodyH);
    // 着いている時の中で、トップに近すぎない所（トップの0.4秒前に近い時）
    let best = null;
    for (const c of grounded) if (best == null || Math.abs(c[0] - (t1 - 0.2)) < Math.abs(best[0] - (t1 - 0.2))) best = c;
    return best ? best[0] : t0;
  })();
  const step = step0 && step0.lift >= stanceT ? step0 : null;
  // 撮った向き：真横（投手と捕手を結ぶ線が画面の左右）なら、構えた時の肩が横に開いて見える
  const ls = m.at(stanceT, 'leftShoulder'), rs = m.at(stanceT, 'rightShoulder');
  const shW = ls && rs ? m.ratio(Math.abs(ls.x - rs.x)) : null;
  const side = (shW ?? 0) >= 0.11;
  const cant = (id, title, phase, t) => item(id, null, title, 'この向きの動画では測れません（真横から撮ると出ます）', { phase, t });
  out.push(viewItem(side, true, stanceT));
  const followT = Math.min(last, impact + 0.4);
  const phases = [{ name: '構え', t: stanceT }, { name: 'トップ', t: loadT }];
  if (step) phases.push({ name: '踏み込み', t: step.plant });
  phases.push({ name: 'インパクト', t: impact }, { name: 'フォロー', t: followT });

  // 構え
  if (!side) out.push(cant('b_width', '構えの足の幅', '構え', stanceT));
  else {
    const a = m.at(stanceT, fa), b = m.at(stanceT, ba);
    if (a && b) {
      const r = m.ratio(Math.abs(a.x - b.x));
      const ok = inRange(r, 0.25, 0.65);
      out.push(item('b_width', ok, ok ? '足の幅がちょうどいい' : (r < 0.25 ? '足の幅がせまい' : '足の幅が広すぎる'),
        `構えの足の幅：体の高さの${pct(r)}（目安25〜65%）`, { phase: '構え', t: stanceT, joints: [fa, ba] }));
    }
  }
  const knees = [m.angle(stanceT, m.F + 'Hip', fk, fa), m.angle(stanceT, m.B + 'Hip', bk, ba)].filter((k) => k != null);
  if (knees.length) {
    const k = knees.reduce((a, b) => a + b, 0) / knees.length;
    const ok = inRange(k, 130, 172);
    out.push(item('b_knee', ok, ok ? '膝を軽く曲げて構えている' : (k > 172 ? '膝が伸びきっている' : '膝を曲げすぎ'),
      `構えの膝の角度：${deg(k)}（目安130〜172°。まっすぐ＝180°）`, { phase: '構え', t: stanceT, joints: [fk, bk] }));
  }
  {
    const h = m.hands(stanceT), sh = m.shoulders(stanceT);
    if (h && sh) {
      const d = m.ratio(sh.y - h.y);
      const ok = d > -0.08 && d < 0.25;
      out.push(item('hands', ok, ok ? '構えで手が肩の高さ' : (d <= -0.08 ? '構えの手が低い' : '構えの手が高すぎる'),
        `構えの手の位置：肩より${pct(Math.abs(d))}${d >= 0 ? '上' : '下'}（目安：肩の8%下〜25%上）`,
        { phase: '構え', t: stanceT, joints: ['leftWrist', 'rightWrist'] }));
    }
  }

  // トップ・踏み込み
  if (!side) out.push(cant('b_load', 'トップで手を後ろに引けているか', 'トップ', loadT));
  else {
    const h0 = m.hands(stanceT), h1 = m.hands(loadT);
    if (h0 && h1) {
      const r = m.ratio(-m.fwd * (h1.x - h0.x));
      const ok = r >= 0.03;
      out.push(item('b_load', ok, ok ? '手を後ろに引けている（トップ）' : '手の引きが小さい',
        `構えからトップまでに手を後ろへ：体の高さの${pct(Math.max(0, r))}（目安3%以上）`,
        { phase: 'トップ', t: loadT, joints: ['leftWrist', 'rightWrist'] }));
    }
  }
  const a0 = step ? m.at(step.lift - 0.05, fa) : null, a1 = step ? m.at(step.plant, fa) : null;
  if (step && a0 && a1) {
    const r = m.ratio(m.fwd * (a1.x - a0.x));
    const ok = inRange(r, 0.03, 0.35);
    if (!side) out.push(cant('b_step', '前の足の踏み込み幅', '踏み込み', step.plant));
    else {
      out.push(item('b_step', ok, ok ? '前の足をちょうどよく踏み込めている' : (r < 0.03 ? '踏み込みが小さい' : '踏み込みが大きすぎる'),
        `前の足の踏み込み：体の高さの${pct(Math.max(0, r))}（目安3〜35%）`, { phase: '踏み込み', t: step.plant, joints: [fa] }));
    }
    const gap = swingStart - step.plant;
    const okT = gap >= -0.03;
    out.push(item('b_timing', okT, okT ? '足が着いてから振り出している' : '足が着く前に振り出している',
      okT ? `足が着いて${sec(Math.max(0, gap))}後にスイング開始` : `足が着く${sec(-gap)}前にスイング開始（突っ込みやすい）`,
      { phase: '踏み込み', t: step.plant, joints: [fa, 'leftWrist', 'rightWrist'] }));
  } else if (!side) {
    out.push(cant('b_step', '前の足の踏み込み', '踏み込み', loadT));
  } else {
    out.push(item('b_step', null, 'ノーステップ（前の足をほぼ動かしていない）', 'すり足・ノーステップなら問題ありません',
      { phase: '踏み込み', t: loadT, joints: [fa], info: true }));
  }

  // インパクト
  const headPs = m.frames(stanceT, impact).map((fr) => pt(fr, 'nose') || pt(fr, 'neck')).filter(Boolean).map((p) => m.px(p));
  if (headPs.length >= 3) {
    const mx = median(headPs.map((p) => p.x)), my = median(headPs.map((p) => p.y));
    const dx = m.ratio(Math.max(...headPs.map((p) => Math.abs(p.x - mx))));
    const dy = m.ratio(Math.max(...headPs.map((p) => Math.abs(p.y - my))));
    const ok = Math.max(dx, dy) < 0.10;
    out.push(item('head', ok, ok ? '頭が動いていない' : (dx >= dy ? '頭が前後に動いている' : '頭が上下に動いている'),
      `構えからインパクトまでの頭の動き：前後${pct(dx)}・上下${pct(dy)}（目安10%未満）`,
      { phase: 'インパクト', t: impact, joints: ['nose'] }));
  }
  const sT = m.riseTime('leftShoulder', 'rightShoulder', loadT - 0.1, impact + 0.1);
  const hT = sT != null ? m.riseTime('leftHip', 'rightHip', loadT - 0.1, impact + 0.1) : null;
  if (sT != null && hT != null) {
    const gap = sT - hT;
    const ok = gap >= -0.02;
    out.push(item('turn', ok, ok ? (gap < 0.02 ? '腰と肩がほぼ同時に回っている' : '腰から先に回っている') : '肩が先に開いている',
      gap >= 0 ? `腰が肩より${sec(gap)}早く回り始めた（目安：腰が先）` : `肩が腰より${sec(-gap)}早く回り始めた（目安：腰が先）`,
      { phase: 'インパクト', t: impact, joints: ['leftShoulder', 'rightShoulder', 'leftHip', 'rightHip'] }));
  } else {
    out.push(item('turn', null, '腰と肩の回る順番', '体の回転が読み取れませんでした（真横から撮ると読み取りやすくなります）',
      { phase: 'インパクト', t: impact }));
  }
  {
    const k = m.angle(impact, m.F + 'Hip', fk, fa);
    if (k != null) {
      const ok = k >= 150;
      out.push(item('b_front', ok, ok ? '前の脚で受け止めている（壁）' : '前の膝が曲がったまま',
        `インパクトの前の膝：${deg(k)}（目安150°以上）`, { phase: 'インパクト', t: impact, joints: [fk] }));
    }
  }
  {
    const e = m.angle(impact, m.B + 'Shoulder', m.B + 'Elbow', m.B + 'Wrist');
    if (e != null && (e >= 40 || side)) {
      const ok = inRange(e, 60, 135);
      out.push(item('b_elbow', ok, ok ? '後ろの肘を体の近くで使えている' : (e > 135 ? '後ろの肘が早く伸びている' : '後ろの肘が詰まっている'),
        `インパクトの後ろの肘：${deg(e)}（目安60〜135°）`, { phase: 'インパクト', t: impact, joints: [m.B + 'Elbow'] }));
    }
  }
  {
    const l = m.lean(impact);
    if (l != null) {
      const ok = Math.abs(l) <= 30;
      out.push(item('b_axis', ok, ok ? '体の軸がまっすぐ' : (l > 0 ? '上体が前に突っ込んでいる' : '上体が後ろに倒れている'),
        `インパクトの上体の傾き：${l >= 0 ? '前' : '後ろ'}へ${deg(Math.abs(l))}（目安30°以内）`,
        { phase: 'インパクト', t: impact, joints: ['neck', 'root'] }));
    }
  }

  // フォロー
  const after = m.frames(impact, Math.min(last, impact + 0.6));
  const rises = [];
  for (const fr of after) {
    const h = m.hands(fr.t), sh = m.shoulders(fr.t);
    if (h && sh) rises.push(m.ratio(sh.y - h.y));
  }
  if (rises.length) {
    const top = Math.max(...rises);
    const ok = top > 0;
    out.push(item('b_follow', ok, ok ? '最後まで振り切れている' : '振り切れていない',
      `振り終わりの手：肩より${pct(Math.abs(top))}${top >= 0 ? '上' : '下'}（目安：肩より上）`,
      { phase: 'フォロー', t: followT, joints: ['leftWrist', 'rightWrist'] }));
  }
  if (!side) out.push(cant('b_balance', '振り終わりのバランス', 'フォロー', followT));
  else {
    const h = m.head(followT), a = m.at(followT, fa), b = m.at(followT, ba);
    if (h && a && b) {
      const lo = Math.min(a.x, b.x) - 0.08 * m.bodyH, hi = Math.max(a.x, b.x) + 0.08 * m.bodyH;
      const ok = inRange(h.x, lo, hi);
      out.push(item('b_balance', ok, ok ? '振り終わりでバランスがいい' : '振り終わりで体が流れている',
        ok ? '振り終わりの頭が両足の間にある' : '振り終わりの頭が足の外に出ている',
        { phase: 'フォロー', t: followT, joints: ['nose', fa, ba] }));
    }
  }
  return { checks: out, phases };
}

// MARK: ピッチング

function pitching(m, release) {
  const out = [];
  const fk = m.F + 'Knee', fa = m.F + 'Ankle', ba = m.B + 'Ankle', fh = m.F + 'Hip';
  const aw = m.arm + 'Wrist', ae = m.arm + 'Elbow', ash = m.arm + 'Shoulder';
  const first = m.f[0].t, last = m.f[m.f.length - 1].t;

  // 場面の時刻
  const step = m.footPlant(release + 0.05, release - 1.4);
  const landT = step ? step.plant : release - 0.15;
  const liftT = (() => {
    let best = null;
    for (const fr of m.frames(release - 1.8, landT - 0.05)) {
      const k = m.at(fr.t, fk), h = m.hips(fr.t);
      if (!k || !h) continue;
      const up = h.y - k.y;
      if (best == null || up > best[1]) best = [fr.t, up];
    }
    return best ? best[0] : Math.max(first, landT - 0.5);
  })();
  const followT = Math.min(last, release + 0.4);
  // 撮った向き：真横なら、着地の時の足の幅が大きく見える（正面・斜めだと奥行きになって短く見える）
  const la = m.at(landT, fa), lb = m.at(landT, ba);
  const strideR = la && lb ? m.ratio(Math.hypot(la.x - lb.x, la.y - lb.y)) : null;
  const side = (strideR ?? 0) >= 0.45;
  const cant = (id, title, phase, t) => item(id, null, title, 'この向きの動画では測れません（真横から撮ると出ます）', { phase, t });
  out.push(viewItem(side, false, liftT));
  const phases = [{ name: '足を上げる', t: liftT }, { name: '着地', t: landT },
    { name: 'リリース', t: release }, { name: 'フォロー', t: followT }];

  // 足を上げる
  {
    const k = m.at(liftT, fk), h = m.at(liftT, fh) || m.hips(liftT);
    if (k && h) {
      const r = m.ratio(h.y - k.y);
      const ok = r >= -0.06;
      out.push(item('p_lift', ok, ok ? '膝をしっかり上げている' : '膝の上げが小さい',
        `上げた膝の高さ：腰より${pct(Math.abs(r))}${r >= 0 ? '上' : '下'}（目安：腰の高さ近く）`,
        { phase: '足を上げる', t: liftT, joints: [fk] }));
    }
  }
  {
    const h = m.head(liftT), a = m.at(liftT, ba);
    if (h && a) {
      const r = m.ratio(Math.abs(h.x - a.x));
      const ok = r <= 0.12;
      out.push(item('p_balance', ok, ok ? '軸足の上に頭が乗っている' : '軸足から頭がずれている',
        `足を上げた時の頭と軸足のずれ：体の高さの${pct(r)}（目安12%以内）`,
        { phase: '足を上げる', t: liftT, joints: ['nose', ba] }));
    }
  }

  // 着地
  if (!side) out.push(cant('stride', '踏み出しの幅', '着地', landT));
  else if (la && lb) {
    const r = m.ratio(Math.hypot(la.x - lb.x, la.y - lb.y));
    const ok = r >= 0.65;
    out.push(item('stride', ok, ok ? 'しっかり踏み出せている' : '踏み出しが小さい',
      `着地の足の幅：体の高さの${pct(r)}（目安65%以上。真横から撮るといちばん正確）`,
      { phase: '着地', t: landT, joints: [fa, ba] }));
  }
  const landKnee = m.angle(landT, fh, fk, fa);
  if (landKnee != null) {
    const k = landKnee;
    const ok = inRange(k, 95, 160);
    out.push(item('p_landKnee', ok, ok ? '着地で前の膝がちょうどよく曲がっている' : (k > 160 ? '着地で前の膝が伸びすぎ' : '着地で前の膝が曲がりすぎ'),
      `着地した前の膝：${deg(k)}（目安95〜160°）`, { phase: '着地', t: landT, joints: [fk] }));
  }
  {
    const e = m.at(landT, ae), s = m.at(landT, ash);
    if (e && s) {
      const r = m.ratio(s.y - e.y);
      const ok = r >= -0.08;
      out.push(item('p_top', ok, ok ? '着地の時に肘が上がっている' : '着地の時に肘が下がっている',
        `着地の時の投げる肘：肩より${pct(Math.abs(r))}${r >= 0 ? '上' : '下'}（目安：肩の高さ前後）`,
        { phase: '着地', t: landT, joints: [ae, ash] }));
    }
  }
  {
    const open = m.riseTime('leftShoulder', 'rightShoulder', liftT, release + 0.05);
    if (open != null) {
      const d = open - landT;
      const ok = d >= -0.03;
      out.push(item('open', ok, ok ? '体の開きをがまんできている' : '体の開きが早い',
        ok ? `足が着いてから肩が開いた（${sec(Math.max(0, d))}後）` : `足が着く${sec(-d)}前に肩が開き始めた`,
        { phase: '着地', t: landT, joints: ['leftShoulder', 'rightShoulder'] }));
    } else {
      out.push(item('open', null, '体の開き', '肩の回転が読み取れませんでした（真横から撮ると読み取りやすくなります）',
        { phase: '着地', t: landT }));
    }
  }

  // リリース
  {
    const w = m.at(release, aw), s = m.at(release, ash);
    if (w && s) {
      const ok = w.y < s.y;
      out.push(item('arm', ok, ok ? '肩より上から腕が出ている' : '腕が下がっている',
        `リリースの手首：肩より${ok ? '上' : '下'}`, { phase: 'リリース', t: release, joints: [aw, ae] }));
      const a = Math.atan2(s.y - w.y, Math.abs(w.x - s.x)) * 180 / Math.PI;
      const style = a >= 60 ? 'オーバースロー' : (a >= 25 ? 'スリークォーター' : (a >= -10 ? 'サイドスロー' : 'アンダースロー'));
      out.push(item('p_armAngle', null, `腕の角度：${style}`,
        `肩から手首の角度：${deg(a)}（60°以上＝上から、25〜60°＝スリークォーター、それより下＝横・下から）`,
        { phase: 'リリース', t: release, joints: [aw, ash], info: true }));
    }
  }
  {
    const k1 = landKnee != null ? m.angle(release, fh, fk, fa) : null;
    if (landKnee != null && k1 != null) {
      const k0 = landKnee;
      const ok = k1 >= k0 - 8;
      out.push(item('p_brace', ok, ok ? '前の脚で体を受け止めている' : '前の膝が折れて力が逃げている',
        `前の膝：着地${deg(k0)}→リリース${deg(k1)}（目安：曲がりが増えない）`,
        { phase: 'リリース', t: release, joints: [fk] }));
    }
  }
  if (!side) out.push(cant('p_lean', 'リリースの上体の前傾', 'リリース', release));
  else {
    const l = m.lean(release);
    if (l != null) {
      const ok = l >= 12;
      out.push(item('p_lean', ok, ok ? '上体を前に倒して投げている' : '上体が立ったまま',
        `リリースの上体の前傾：${deg(Math.max(0, l))}（目安12°以上）`, { phase: 'リリース', t: release, joints: ['neck', 'root'] }));
    }
  }
  if (!side) out.push(cant('p_point', '球を離す位置（頭より前か）', 'リリース', release));
  else {
    const w = m.at(release, aw), h = m.head(release);
    if (w && h) {
      const r = m.ratio(m.fwd * (w.x - h.x));
      const ok = r >= -0.03;
      out.push(item('p_point', ok, ok ? '頭より前で球を離している' : '球を離す位置が後ろ',
        `リリースの手と頭：頭より${pct(Math.abs(r))}${r >= 0 ? '前' : '後ろ'}（目安：頭より前）`,
        { phase: 'リリース', t: release, joints: [aw, 'nose'] }));
    }
  }

  // フォロー
  const after = m.frames(release, Math.min(last, release + 0.7));
  const downs = [];
  for (const fr of after) {
    const w = m.at(fr.t, aw), h = m.hips(fr.t);
    if (w && h) downs.push(m.ratio(w.y - h.y));
  }
  if (downs.length) {
    const low = Math.max(...downs);
    const ok = low >= -0.05;
    out.push(item('p_follow', ok, ok ? '腕を最後まで振り切れている' : '腕の振りが途中で止まっている',
      `投げ終わりの手：腰より${pct(Math.abs(low))}${low >= 0 ? '下' : '上'}（目安：腰の高さまで）`,
      { phase: 'フォロー', t: followT, joints: [aw] }));
  }
  {
    const b0 = m.at(release, ba);
    if (b0) {
      const ms = after.map((fr) => m.at(fr.t, ba)).filter(Boolean).map((p) => m.ratio(Math.max(m.fwd * (p.x - b0.x), b0.y - p.y)));
      const moved = ms.length ? Math.max(...ms) : 0;
      const ok = moved >= 0.08;
      out.push(item('p_finish', ok, ok ? '後ろの足が前に出てきている' : '後ろの足が残ったまま',
        `投げ終わりに後ろ足が動いた幅：体の高さの${pct(moved)}（目安8%以上）`,
        { phase: 'フォロー', t: followT, joints: [ba] }));
    }
  }
  return { checks: out, phases };
}

/** 撮った向きの知らせ（点数には入れない） */
function viewItem(side, battingKind, t) {
  return item('view', null,
    side ? '撮った向き：真横（すべて判定できます）' : '撮った向き：斜め・正面（一部の項目は測れません）',
    side ? '投手と捕手を結ぶ線が画面の左右になっています'
      : (battingKind ? '打者の正面側（右打ちなら三塁側）から、投手と捕手を結ぶ線が画面の左右になるように撮ると、すべての項目が出ます'
        : '三塁側か一塁側から、投手と捕手を結ぶ線が画面の左右になるように撮ると、すべての項目が出ます'),
    { phase: null, t, info: true });
}

// MARK: 目安と出どころ（FormGuide.swift と FormGuideView）

export const SOURCE_LABEL = { research: '研究', coaching: 'コツ', info: '参考' };

export const GUIDE = {
  title: (kind) => `${KIND[kind].title}の目安と出どころ`,
  disclaimerHeader: 'あくまで参考です',
  disclaimer: 'この判定は、あくまで参考です。動画から体の位置を読み取るので誤差があり、目安の数字も、体格・年齢・投げ方や打ち方の個性で変わります。△が出ても、直すべきとは限りません。気になる所は、指導者と一緒に動画を見て決めてください。痛みがある時は無理をせず、医師などの専門家に相談してください。',
  howToReadHeader: '見かた',
  legend: { research: '研究の数字をもとにしている', coaching: '指導でよく言われるコツ。数字はこのアプリの仮置き' },
  howMeasured: '長さは「映像の中の体の高さ（頭〜足首）」に対する割合で測っています。身長そのものではないので、研究の「身長の◯%」とは少しずれます。角度は、まっすぐ伸びた状態を180°として測っています。',
  refsHeader: '出どころ（研究）',
  // 結果画面の注意書き（FormDetailView）
  resultNote: {
    title: '点数と○△は、あくまで参考です',
    body: '動画の読み取りには誤差があり、目安も体格や個性で変わります。△でも直すべきとは限りません。',
    link: '目安の数字と出どころを見る ›',
    tapHint: '項目を押すと、その瞬間に動画が飛び、見る関節に赤い印が付きます。動画をタップすると、体の線を出したり消したりできます。',
    scoreSuffix: '目安',
    noScore: '判定できず',
  },
  batting: {
    refsFooter: '研究はプロ・大人を測ったものです。「コツ」の項目（足の幅・手の高さ・手の引き・頭の動き・上体の傾き・振り切り・バランス）は、数字を示した研究が見つからず、このアプリの仮置きです。',
    refs: [
      { id: 'B1', text: 'Fortenbaugh D「The Biomechanics of the Baseball Swing」マイアミ大学 博士論文, 2011（2Aのプロ野手33人）',
        url: 'https://scholarlyrepository.miami.edu/oa_dissertations/540' },
      { id: 'B2', text: 'Welch CM ほか「Hitting a baseball: a biomechanical description」Journal of Orthopaedic & Sports Physical Therapy, 1995（プロ7人）',
        url: 'https://pubmed.ncbi.nlm.nih.gov/8580946/' },
      { id: 'B3', text: 'Escamilla RF, Fleisig GS ほか「A comparison of age level on baseball hitting kinematics」Journal of Applied Biomechanics, 2009（少年12人・大人12人）',
        url: 'https://pubmed.ncbi.nlm.nih.gov/19827470/' },
      { id: 'B4', text: 'Dowling B, Fleisig GS「Kinematic comparison of baseball batting off of a tee among various competition levels」Sports Biomechanics, 2016（少年〜プロ170人）',
        url: 'https://pubmed.ncbi.nlm.nih.gov/27278749/' },
    ],
    items: [
      { id: 'b_width', phase: '構え', title: '足の幅', guide: '体の高さの25〜65%', source: 'coaching',
        note: '「肩幅くらい〜少し広め」というよく言われるコツを、このアプリが数字にしたもの。' },
      { id: 'b_knee', phase: '構え', title: '膝の曲げ具合', guide: '130〜172°', source: 'research',
        note: '研究では、プロの構えで前の膝が36〜48°、後ろの膝が51〜56°曲がっていた（このアプリの測り方で約125〜145°）〔B1〕。このアプリは、伸びきっている時だけ△になるよう広めにしています。' },
      { id: 'hands', phase: '構え', title: '手の高さ', guide: '肩の8%下〜25%上', source: 'coaching',
        note: '「手は肩の高さあたり」というコツ。構え方の好みで大きく変わります。' },
      { id: 'b_load', phase: 'トップ', title: '手の引き', guide: '体の高さの3%以上', source: 'coaching',
        note: '「トップを作る（手を後ろに引く）」というコツ。量の基準は仮置き。' },
      { id: 'b_step', phase: '踏み込み', title: '踏み込み幅', guide: '体の高さの3〜35%', source: 'coaching',
        note: '大きすぎる踏み込みは頭が動きやすい、というコツ。研究では、踏み込んだあとの両足の間がプロで身長の42〜46%〔B1・B2〕ですが、このアプリは「前の足が動いた幅」を測っているので、そのままは比べられません。ノーステップ・すり足は判定せず参考として出します。' },
      { id: 'b_timing', phase: '踏み込み', title: '足が着いてから振り出す', guide: '着地より後にスイング開始', source: 'research',
        note: '研究では、プロは前の足がインパクトの約0.34秒前に着き、そのあとに体を回してバットを振っていた〔B1〕。' },
      { id: 'head', phase: 'インパクト', title: '頭の動き', guide: '前後・上下とも体の高さの10%未満', source: 'coaching',
        note: '「頭を動かさない」というコツ。10%は仮置き。' },
      { id: 'turn', phase: 'インパクト', title: '腰と肩の回る順番', guide: '腰が先（同時もよし）', source: 'research',
        note: '研究では、腰の回転がいちばん速くなるのが肩より先（腰はインパクトの約0.07秒前、肩は約0.06秒前）〔B1〕。腰→肩の順に速くなる、という報告もあります〔B2〕。' },
      { id: 'b_front', phase: 'インパクト', title: '前の膝（壁）', guide: '150°以上', source: 'research',
        note: '研究では、プロのインパクトの前の膝は15〜18°しか曲がっていない（このアプリの測り方で約162〜165°）〔B1〕。大人は少年より、振り出しで前の膝を大きく伸ばしていた〔B3〕。' },
      { id: 'b_elbow', phase: 'インパクト', title: '後ろの肘', guide: '60〜135°', source: 'research',
        note: '研究では、インパクトの後ろの肘はプロで66〜89°曲がっていた（このアプリの測り方で約91〜114°）。コースで変わり、内角ほど曲がる〔B1〕。プロは少年より肘が伸びている（78°と89°）〔B4〕。このアプリは広めの範囲にしています。' },
      { id: 'b_axis', phase: 'インパクト', title: '上体の傾き', guide: '前後30°以内', source: 'coaching',
        note: '「軸をぶらさない」というコツ。打者は少し後ろに傾くのが普通なので広めにしています。' },
      { id: 'b_follow', phase: 'フォロー', title: '振り切り', guide: '振り終わりの手が肩より上', source: 'coaching',
        note: '「最後まで振り切る」というコツ。' },
      { id: 'b_balance', phase: 'フォロー', title: '振り終わりのバランス', guide: '頭が両足の間にある', source: 'coaching',
        note: '「振ったあと立っていられる」というコツ。' },
    ],
  },
  pitching: {
    refsFooter: '研究の多くはプロや大学生を測ったものです。中高生や草野球では、数字が違っても問題ないことがあります。',
    refs: [
      { id: 'R1', text: 'Diffendaffer AZ, Fleisig GS ほか「The Clinician\'s Guide to Baseball Pitching Biomechanics」Sports Health, 2023',
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9950989/' },
      { id: 'R2', text: 'Oi T ほか「Biomechanical Differences Between Japanese and American Professional Baseball Pitchers」Orthopaedic Journal of Sports Medicine, 2019',
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6512154/' },
      { id: 'R3', text: 'Dowling B ほか「Influence of Pelvic Rotation on Lower Extremity Kinematics, Elbow Varus Torque, and Ball Velocity in Professional Baseball Pitchers」Orthopaedic Journal of Sports Medicine, 2022',
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC9720809/' },
      { id: 'R4', text: 'Boland M ほか「Measuring the Average Peak Timing of Kinematic Variables in Youth and Adolescent Baseball Pitchers」International Journal of Sports Physical Therapy, 2023',
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC10324285/' },
    ],
    items: [
      { id: 'p_lift', phase: '足を上げる', title: '膝の高さ', guide: '腰の高さ近く', source: 'coaching',
        note: '上げ方は投手の個性が大きい部分。低いから悪いとは限りません。' },
      { id: 'p_balance', phase: '足を上げる', title: '頭が軸足の上', guide: 'ずれが体の高さの12%以内', source: 'coaching',
        note: '「軸足でまっすぐ立つ」というコツ。12%は仮置き。' },
      { id: 'stride', phase: '着地', title: '踏み出しの幅', guide: '体の高さの65%以上', source: 'research',
        note: '研究では、プロの踏み出しは身長の約8割（日本のプロ86%・アメリカのプロ82%〔R2〕、77〜81%〔R3〕、中高生82%〔R4〕）。指導の目安は身長の約85%〔R1〕。このアプリは中高生や撮影の誤差を考えて、低めの65%から○にしています。' },
      { id: 'p_landKnee', phase: '着地', title: '着地の前の膝', guide: '95〜160°', source: 'research',
        note: '研究の目安は、着地で約45°曲がる（このアプリの測り方で約135°）〔R1〕。このアプリは個人差と誤差を考えて広めの範囲にしています。' },
      { id: 'p_top', phase: '着地', title: '着地の時の肘の高さ', guide: '肩の高さ前後', source: 'research',
        note: '研究の目安は、着地の時に肩が約90°上がっている（肘が肩の高さ）〔R1〕。' },
      { id: 'open', phase: '着地', title: '体の開き', guide: '足が着いてから肩が回る', source: 'research',
        note: '研究では、着地のあと「前の膝→腰→肩→肘→腕」の順に動くのがよいとされています〔R1〕。' },
      { id: 'arm', phase: 'リリース', title: '腕が肩より上', guide: 'リリースの手首が肩より上', source: 'coaching',
        note: '上から投げる人向けの見方。サイドスロー・アンダースローなら△でも問題ありません。' },
      { id: 'p_armAngle', phase: 'リリース', title: '腕の角度', guide: '（点数に入れない）', source: 'info',
        note: 'オーバー・スリークォーター・サイド・アンダーのどれかを出すだけで、よい・悪いは決めていません。' },
      { id: 'p_brace', phase: 'リリース', title: '前の膝が折れない', guide: '着地よりリリースで曲がりが増えない', source: 'research',
        note: '研究の目安は、膝の曲がりが着地の約45°からリリースの約30°へ伸びていく〔R1〕。前の膝を伸ばせる投手ほど球が速い、という報告もあります〔R3〕。' },
      { id: 'p_lean', phase: 'リリース', title: '上体の前傾', guide: '12°以上', source: 'coaching',
        note: '上体の前への傾きが小さいと球速が下がる、という研究の流れはありますが、この12°はこのアプリの仮置きです。' },
      { id: 'p_point', phase: 'リリース', title: '離す位置', guide: '頭より前', source: 'coaching',
        note: '「前で離す」というコツ。' },
      { id: 'p_follow', phase: 'フォロー', title: '腕の振り切り', guide: '投げ終わりの手が腰の高さまで', source: 'coaching',
        note: '「腕を最後まで振る」というコツ。' },
      { id: 'p_finish', phase: 'フォロー', title: '後ろ足が前に出る', guide: '体の高さの8%以上動く', source: 'coaching',
        note: '「体重を前に乗せきる」というコツ。量の基準は仮置き。' },
    ],
  },
};

/** 目安の画面用に、場面ごとにまとめる（出てくる順） */
export function guidePhases(kind) {
  const items = GUIDE[kind === 'pitching' ? 'pitching' : 'batting'].items;
  const out = [];
  for (const g of items) {
    let s = out.find((o) => o.phase === g.phase);
    if (!s) { s = { phase: g.phase, items: [] }; out.push(s); }
    s.items.push(g);
  }
  return out;
}

/** 体の線（Models.swift の Skeleton.bones と同じ） */
export const BONES = [
  ['neck', 'nose'],
  ['neck', 'leftShoulder'], ['leftShoulder', 'leftElbow'], ['leftElbow', 'leftWrist'],
  ['neck', 'rightShoulder'], ['rightShoulder', 'rightElbow'], ['rightElbow', 'rightWrist'],
  ['neck', 'root'],
  ['root', 'leftHip'], ['leftHip', 'leftKnee'], ['leftKnee', 'leftAnkle'],
  ['root', 'rightHip'], ['rightHip', 'rightKnee'], ['rightKnee', 'rightAnkle'],
];
