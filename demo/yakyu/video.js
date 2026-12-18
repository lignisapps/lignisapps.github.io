// 動画を頭から1コマずつ読み、明るさの画像にして渡す。
// ブラウザの <video> をゆっくり再生し、表示される1コマごとに requestVideoFrameCallback で受け取る。
// 計算が追いつかずコマが飛んだ時は、もっとゆっくりにしてやり直す。

/** 明るさ（0〜255）にする */
function toLuma(rgba, n) {
  const out = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return out;
}

export function loadVideo(src) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
    // Safari は、ページに置いていない動画のコマを出さないことがあるので、見えない所に置く
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
    document.body.appendChild(v);
    v._cleanup = () => { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); };
    v.onloadedmetadata = () => resolve(v);
    v.onerror = () => reject(new Error('この動画は開けませんでした'));
    v.src = src;
    v.load();
  });
}

/**
 * pipes: [{ maxShort（短い辺をこれ以下に縮める）, onFrame(gray, w, h, step, t) }]
 * slow：スロー動画の倍率（再生の時刻をこの数で割ると、実際の時刻になる）
 * 返り値：{ width, height, fps（実際の1秒あたりのコマ数）, frames, skipped }
 */
export async function scanVideo(src, { pipes, slow = 1, fileFps = 0, from = 0, to = Infinity, onProgress = () => {}, signal, startRate = 0.25, forceSeek = false } = {}) {
  // まずは1コマずつ飛ばして読む（コマが飛ばず、結果がいつも同じ）。端末によって1コマに時間がかかりすぎる時は、ゆっくり再生して読む
  try { return await scanBySeek(src, { pipes, slow, fileFps, from, to, onProgress, signal, giveUp: !forceSeek }); }
  catch (e) { if (e.message !== 'SLOW_SEEK') throw e; for (const p of pipes) p.reset && p.reset(); }
  // ブラウザが受け付けるいちばん遅い再生（Chrome は 0.0625 倍まで）
  const MIN = 0.0625;
  let rate = Math.max(MIN, startRate);
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await scanOnce(src, { pipes, slow, fileFps, from, to, onProgress, signal, rate });
    // コマが1つでも飛ぶと、前後のコマの比べ方がずれる。飛んだら、もっとゆっくりにして最初から
    if (r.skipped === 0) return r;
    for (const p of pipes) p.reset && p.reset();
    if (rate <= MIN) break;
    rate = Math.max(MIN, rate / 2);
  }
  // いちばん遅くしても飛ぶ時は、時間がかかっても1コマずつ読む
  return scanBySeek(src, { pipes, slow, fileFps, from, to, onProgress, signal, giveUp: false });
}

async function scanBySeek(src, { pipes, slow, fileFps, from, to, onProgress, signal, giveUp }) {
  const v = await loadVideo(src);
  const W = v.videoWidth, H = v.videoHeight, short = Math.min(W, H);
  const sizes = pipes.map(p => {
    const step = Math.max(1, Math.ceil(short / p.maxShort));
    const w = Math.floor(W / step), h = Math.floor(H / step);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    return { step, w, h, ctx: c.getContext('2d', { willReadFrequently: true }) };
  });
  const fps = fileFps > 0 ? fileFps : 30;
  const end = Math.min(to, v.duration || to);
  const n = Math.max(1, Math.floor((end - from) * fps));
  let frames = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    if (giveUp && i === 24 && (performance.now() - t0) / 24 > 120) { v._cleanup(); throw new Error('SLOW_SEEK'); }
    if (signal?.aborted) { v._cleanup(); throw new DOMException('止めました', 'AbortError'); }
    const mt = from + i / fps;
    await new Promise(r => { v.onseeked = r; v.currentTime = mt + 0.3 / fps; });
    for (let k = 0; k < pipes.length; k++) {
      const s = sizes[k];
      s.ctx.drawImage(v, 0, 0, s.w, s.h);
      pipes[k].onFrame(toLuma(s.ctx.getImageData(0, 0, s.w, s.h).data, s.w * s.h), s.w, s.h, s.step, mt / slow);
    }
    frames++;
    if (i % 4 === 0) onProgress((i + 1) / n);
  }
  v._cleanup();
  return { width: W, height: H, fps: fps * slow, fileFps: fps, frames, skipped: 0, rate: 0 };
}

async function scanOnce(src, { pipes, slow, fileFps, from, to, onProgress, signal, rate }) {
  const v = await loadVideo(src);
  const W = v.videoWidth, H = v.videoHeight;
  if (!W || !H) throw new Error('動画の大きさが読めませんでした');
  const short = Math.min(W, H);
  const sizes = pipes.map(p => {
    const step = Math.max(1, Math.ceil(short / p.maxShort));
    const w = Math.floor(W / step), h = Math.floor(H / step);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    return { step, w, h, ctx: c.getContext('2d', { willReadFrequently: true }) };
  });
  const duration = v.duration;
  if (from > 0) await new Promise(r => { v.onseeked = r; v.currentTime = from; });
  const span = Math.max(0.01, Math.min(to, duration || to) - from);
  let frames = 0, skipped = 0, lastPresented = null, lastMT = null, mt0 = null, firstMT = null, dts = [];
  const hasRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  if (!hasRVFC) throw new Error('このブラウザでは、動画を1コマずつ読めません（新しいSafariかChromeでお試しください）');
  await new Promise((resolve, reject) => {
    let done = false;
    const finish = () => { if (!done) { done = true; v.pause(); resolve(); } };
    if (signal) signal.addEventListener('abort', () => { done = true; v.pause(); reject(new DOMException('止めました', 'AbortError')); });
    v.onended = () => setTimeout(finish, 50);
    // 別のアプリに切り替えると再生が止まるので、戻ってきたら続ける
    const onVis = () => { if (!done && document.visibilityState === 'visible' && v.paused) v.play().catch(() => {}); };
    document.addEventListener('visibilitychange', onVis);
    const off = () => document.removeEventListener('visibilitychange', onVis);
    const _res = resolve; resolve = (x) => { off(); _res(x); };
    v.onerror = () => { done = true; reject(new Error('動画の読み込みに失敗しました')); };
    const onFrame = (now, meta) => {
      if (done) return;
      if (meta.mediaTime > to) { finish(); return; }
      if (lastPresented != null && meta.presentedFrames - lastPresented > 1) skipped += meta.presentedFrames - lastPresented - 1;
      lastPresented = meta.presentedFrames;
      const mt = meta.mediaTime;
      if (lastMT != null && mt > lastMT) dts.push(mt - lastMT);
      lastMT = mt;
      // ブラウザの時刻は1ミリ秒単位に丸められることがある。コマの並び（1/fileFps 秒ごと）に合わせ直す
      if (mt0 == null) mt0 = mt;
      const t = (fileFps > 0 ? mt0 + Math.round((mt - mt0) * fileFps) / fileFps : mt) / slow;
      for (let i = 0; i < pipes.length; i++) {
        const s = sizes[i];
        s.ctx.drawImage(v, 0, 0, s.w, s.h);
        const img = s.ctx.getImageData(0, 0, s.w, s.h).data;
        pipes[i].onFrame(toLuma(img, s.w * s.h), s.w, s.h, s.step, t);
      }
      frames++;
      onProgress(Math.max(0, Math.min(1, (mt - from) / span)));
      v.requestVideoFrameCallback(onFrame);
    };
    v.requestVideoFrameCallback(onFrame);
    v.playbackRate = rate;
    v.play().catch(reject);
  });
  v._cleanup();
  // 1コマの間隔は、平均で見る（丸めで1つずつはぶれる）
  const md = fileFps > 0 ? 1 / fileFps : (dts.length ? dts.reduce((s, v) => s + v, 0) / dts.length : 1 / 30);
  return { width: W, height: H, fps: slow / md, fileFps: 1 / md, frames, skipped, rate };
}

/** 動画の真ん中あたりの1コマを画像にする（ゾーンの枠を合わせる時の下絵） */
export async function grabStill(src, at = 0.5) {
  const v = await loadVideo(src);
  await new Promise(r => { v.onseeked = r; v.currentTime = Math.max(0, (v.duration || 0) * at); });
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const url = c.toDataURL('image/jpeg', 0.8);
  const out = { url, width: v.videoWidth, height: v.videoHeight, duration: v.duration };
  v._cleanup();
  return out;
}

/** 動画の1コマの間隔を測る（ゆっくり再生して、続けて表示されたコマの時刻の差） */
export async function probeFps(src) {
  const v = await loadVideo(src);
  const dts = [];
  await new Promise((resolve, reject) => {
    let last = null, n = 0;
    const tmo = setTimeout(() => { v.pause(); resolve(); }, 4000);
    const cb = (now, meta) => {
      if (last != null && meta.mediaTime > last) dts.push(meta.mediaTime - last);
      last = meta.mediaTime;
      if (++n >= 12) { clearTimeout(tmo); v.pause(); resolve(); return; }
      v.requestVideoFrameCallback(cb);
    };
    v.requestVideoFrameCallback(cb);
    v.playbackRate = 0.1;
    v.play().catch(e => { clearTimeout(tmo); reject(e); });
  });
  v._cleanup();
  if (!dts.length) return 30;
  // 丸めで1つずつはぶれるので、平均の間隔で見る。よくある値（24・25・30・60・120・240）に近ければ寄せる
  // 飛んだコマの間隔（2コマ分以上）は除く
  const mn = Math.min(...dts), use = dts.filter(d => d <= mn * 1.6 + 0.0011);
  const f = use.length / use.reduce((s, v) => s + v, 0);
  for (const c of [24, 25, 30, 50, 60, 100, 120, 240]) if (Math.abs(f - c) / c < 0.04) return c * (c >= 60 ? 0.9983 : 1);
  return f;
}
