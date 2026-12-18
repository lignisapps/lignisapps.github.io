// フォームのチェック：動画を1/30秒ごとに読み、MediaPipe で体の点を取って、form.js で判定する
import { analyzeForm, samplePlan, frameFromResult, createTracker } from './form.js';
import { probeFps } from './video.js';

const TV = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
let landmarker = null;
// VIDEO モードは、動画が変わっても時刻（ミリ秒）が増え続ける必要がある
let lastTs = 0;

async function getLandmarker(status) {
  if (landmarker) return landmarker;
  status('体を読む仕組みを読み込んでいます…（初回だけ少しかかります）', 0);
  const { PoseLandmarker, FilesetResolver } = await import(`${TV}/vision_bundle.mjs`);
  const vision = await FilesetResolver.forVisionTasks(`${TV}/wasm`);
  const make = (delegate) => PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'VIDEO', numPoses: 2,
  });
  try { landmarker = await make('GPU'); } catch (e) { landmarker = await make('CPU'); }
  return landmarker;
}

function seek(video, t) {
  return new Promise((res) => {
    const done = () => { video.removeEventListener('seeked', done); res(); };
    video.addEventListener('seeked', done);
    video.currentTime = t;
  });
}

/** video：読み込み済みの <video>。status(文, 0〜1) で進み具合を知らせる */
export async function checkForm(video, { kind, rightHanded, status, signal, src }) {
  const lm = await getLandmarker(status);
  const W = video.videoWidth, H = video.videoHeight;
  // iPhoneアプリと同じく、動画の本当のコマの時刻で読む（1/30秒ごとに読むと、25コマの動画では同じコマが重なる）
  let fps = 0; try { fps = await probeFps(src || video.currentSrc); } catch {}
  const times = samplePlan(Math.min(video.duration, 15), fps > 0 ? fps : undefined);
  const half = fps > 0 ? 0.3 / fps : 0;
  const tracker = createTracker();
  const frames = [];
  video.pause();
  const base = lastTs + 1000;
  for (let i = 0; i < times.length; i++) {
    if (signal?.aborted) throw new DOMException('止めました', 'AbortError');
    await seek(video, times[i] + half); // コマの境目ちょうどだと、前のコマが出ることがある
    const ts = Math.max(lastTs + 1, base + Math.round(times[i] * 1000)); lastTs = ts;
    const res = lm.detectForVideo(video, ts);
    const fr = frameFromResult(res, times[i], W, H, tracker);
    if (fr) frames.push({ t: fr.t, joints: fr.p });
    if (i % 3 === 0) status('体の動きを読み取っています…', (i + 1) / times.length);
  }
  const r = analyzeForm({ kind, rightHanded, frames, width: W, height: H });
  return { result: r, frames, width: W, height: H };
}
