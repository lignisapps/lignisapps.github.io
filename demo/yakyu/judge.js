// 1本の動画から、球速・ストライク・変化を出す（iPhoneアプリの「1球ずつ」と同じ流れ）
// 録画の見方で追い、球速が出なければ、見張りの見方でもう一度探す（同じ読み込みで両方まとめて見る）
import { RecordTracker, WatchTracker, analyze, plausible } from './ball.js';
import { scanVideo, probeFps } from './video.js';

export function makeSetup(s = {}) {
  return { mode: 'behind', fovDegrees: 65, sideDistance: 3, plateDistance: 2, ballDiameter: 0.073, zone: { x: 0.35, y: 0.45, w: 0.30, h: 0.22 }, ...s };
}

/**
 * opts: { handheld, slow（スローの倍率）, setup, from, to, onProgress, signal }
 * 返り値の track は、slow を変えて analyzeAgain で出し直せる
 */
export async function judgeVideo(src, opts = {}) {
  const mode = 'behind';
  const slow = opts.slow || 1;
  // ネットから読む動画は、先に全部読み込んでおく（読み込みの待ちでコマが飛ばないように）
  if (!/^blob:/.test(src)) { const res = await fetch(src); if (!res.ok) throw new Error('動画を読み込めませんでした'); src = URL.createObjectURL(await res.blob()); }
  const fileFps = opts.fileFps || await probeFps(src);
  const fps = fileFps * slow;
  const setup = makeSetup(opts.setup);
  const handheld = !!opts.handheld;
  let rec, watch, watchHit, size = null;
  const make = () => {
    rec = new RecordTracker({ mode, handheld, fps });
    // 見張りは1秒に120コマまでにして見る
    const skip = fps > 130 ? Math.round(fps / 120) : 1;
    watch = new WatchTracker({ mode, handheld, fps: fps / skip,
      accept: tr => plausible(analyze({ ...tr, size: size || tr.size }, setup), mode, handheld) });
    watch.skip = skip; watch.n = 0; watchHit = null; watch.lastT = 0;
  };
  make();
  const t0 = performance.now();
  const r = await scanVideo(src, {
    slow, fileFps, startRate: Math.min(0.25, 24 / fileFps), from: opts.from || 0, to: opts.to ?? Infinity, signal: opts.signal, onProgress: opts.onProgress, forceSeek: !!opts.forceSeek,
    pipes: [
      { maxShort: 1100, reset: make, onFrame: (g, w, h, step, t) => rec.push(g, w, h, step, t) },
      { maxShort: 720, onFrame: (g, w, h, step, t) => {
          watch.lastT = t;
          if (watchHit || watch.n++ % watch.skip) return;
          const tr = watch.push(g, w, h, step, t); if (tr) watchHit = tr; } },
    ],
  });
  size = { width: r.width, height: r.height };
  let tr = rec.finish(size), res = analyze(tr, setup), via = 'record';
  if (res.speed == null) {
    const t2 = watchHit || watch.flush(watch.lastT + 1);
    if (t2) { const r2 = analyze({ ...t2, size }, setup); if (r2.speed != null) { tr = { ...t2, size }; res = r2; via = 'watch'; } }
  }
  return { result: res, track: tr, slow, setup, handheld, via, video: r, fileFps, ms: Math.round(performance.now() - t0) };
}

/** スローの倍率を直して出し直す（時刻を伸び縮みさせるだけなので、読み直さなくてよい） */
export function analyzeAgain(j, slow, setupPatch) {
  const k = j.slow / slow;
  const tr = { ...j.track, fps: j.track.fps / k, points: j.track.points.map(p => ({ ...p, t: p.t * k })), shifts: (j.track.shifts || []).map(s => ({ ...s, t: s.t * k })) };
  const setup = { ...j.setup, ...(setupPatch || {}) };
  return { ...j, track: tr, slow, setup, result: analyze(tr, setup) };
}
