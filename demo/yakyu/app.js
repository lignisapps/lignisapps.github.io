// 野球フォーム道場 お試し版（ブラウザ）の画面
import { judgeVideo, analyzeAgain, makeSetup } from './judge.js';
import { PITCH_TYPES, guessType, fastballRef, isStrike } from './ball.js';
import { grabStill, probeFps } from './video.js';
import { KIND, handTitle, BONES, GUIDE, MARK, groupChecks, highlightJoints, guidePhases, SOURCE_LABEL } from './form.js';
import { checkForm } from './pose.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const R = Math.round;

// ---------- 保存（このブラウザの中だけ） ----------
const KEY = { pitches: 'yakyu.pitches', forms: 'yakyu.forms', settings: 'yakyu.settings' };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const DEFAULT_SETTINGS = { handheld: false, plate: 2.0, fov: 65, right: true, zone: { x: 0.35, y: 0.45, w: 0.30, h: 0.22 }, formKind: 'batting' };
const S = {
  tab: 'home',
  settings: { ...DEFAULT_SETTINGS, ...load(KEY.settings, {}) },
  pitches: load(KEY.pitches, []),
  forms: load(KEY.forms, []),
  strike: { step: 'list' }, // list | adjust | busy | result
  form: { step: 'list' },   // list | busy | result
};
const saveSettings = () => save(KEY.settings, S.settings);
const savePitches = () => save(KEY.pitches, S.pitches);
const saveForms = () => save(KEY.forms, S.forms);

// 見本の動画（捕手の後ろから 1秒240コマで撮った形に作った練習用の動画。カメラの画角65°・ホームベースまで2m）
const SAMPLE_ZONE = { x: 0.3493, y: 0.4608, w: 0.3014, h: 0.2355 };
const BALL_SAMPLES = [
  { id: 'straight', title: 'ストレート', src: 'samples/pitch-straight.mp4?v=2' },
  { id: 'curve', title: 'カーブ', src: 'samples/pitch-curve.mp4?v=2' },
  { id: 'slider', title: 'スライダー', src: 'samples/pitch-slider.mp4?v=2' },
];
const FORM_SAMPLES = { batting: 'samples/sample-batting.mp4', pitching: 'samples/sample-pitching.mp4' };

// ---------- 日付 ----------
const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
function streak() {
  const days = new Set([...S.pitches, ...S.forms].map((p) => dayKey(p.date)));
  let n = 0; const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
function weekCount(list) { const since = Date.now() - 7 * 86400e3; return list.filter((p) => p.date >= since).length; }
const fmtDate = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

// ---------- アイコン ----------
const ICON = {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  form: '<rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="m15.5 10.5 6-3.5v10l-6-3.5z"/>',
  strike: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.8"/>',
  records: '<path d="M3 20h18" stroke="currentColor" stroke-width="2" fill="none"/><path d="m4 16 5-5 4 3 7-7" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  bat: '<path d="M5 19 17.5 6.5a2 2 0 0 1 3 3L8 22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="5" cy="6" r="2.4"/>',
  ball: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7.5 5.5c2 4 2 9 0 13M16.5 5.5c-2 4-2 9 0 13" fill="none" stroke="currentColor" stroke-width="1.6"/>',
  chev: '<path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  back: '<path d="m15 5-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
};
const icon = (k, s = 24) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${ICON[k]}</svg>`;

// ---------- ゾーンの図（捕手の後ろから見た形） ----------
function zoneSVG(pitches, { lastId } = {}) {
  const W = 300, H = 300, z = { x: W * 0.28, y: H * 0.2, w: W * 0.44, h: H * 0.56 };
  let g = `<rect width="${W}" height="${H}" rx="16" fill="#2e5a3d"/>`;
  g += `<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" fill="none" stroke="#fff" stroke-width="2"/>`;
  for (const i of [1, 2]) {
    const x = z.x + z.w * i / 3, y = z.y + z.h * i / 3;
    g += `<path d="M${x} ${z.y}V${z.y + z.h}M${z.x} ${y}H${z.x + z.w}" stroke="#fff" stroke-opacity=".4" stroke-width=".8"/>`;
  }
  const mx = z.x + z.w / 2, back = H - 38, side = H - 27, tip = H - 12, fl = z.w * 0.06;
  g += `<ellipse cx="${mx}" cy="${H - 24}" rx="${z.w * 0.95}" ry="26" fill="#8c6b4d" fill-opacity=".55"/>`;
  const plate = `M${z.x} ${back}H${z.x + z.w}L${z.x + z.w + fl} ${side}L${mx} ${tip}L${z.x - fl} ${side}Z`;
  g += `<path d="${plate}" transform="translate(0 2.5)" fill="#000" fill-opacity=".45"/><path d="${plate}" fill="#fff" stroke="#000" stroke-opacity=".25"/>`;
  const shown = pitches.filter((p) => p.x != null && p.y != null);
  shown.forEach((p) => {
    const last = p.id === lastId || (!lastId && p === shown[shown.length - 1]);
    const cx = Math.max(6, Math.min(W - 6, z.x + p.x * z.w)), cy = Math.max(6, Math.min(H - 6, z.y + p.y * z.h));
    const fill = last ? '#fff' : (isStrike(p) ? 'rgba(255,255,255,.55)' : 'rgba(160,160,160,.75)');
    g += `<circle cx="${cx}" cy="${cy}" r="${last ? 10 : 6}" fill="${fill}" ${last ? 'stroke="#ff9500" stroke-width="3"' : ''}/>`;
  });
  return `<svg class="zone" viewBox="0 0 ${W} ${H}" role="img" aria-label="ストライクゾーンの図">${g}</svg>`;
}

// ---------- 画面 ----------
function nav(title, back) {
  return `<div class="nav">${back ? `<button class="back" data-act="${back}">${icon('back', 20)}戻る</button>` : '<span></span>'}<h2>${esc(title)}</h2><span></span></div>`;
}
function bigTitle(t) { return `<h1 class="large">${esc(t)}</h1>`; }

function viewHome() {
  const menu = (ic, title, sub, act) => `<button class="menu" data-act="${act}"><span class="mi">${icon(ic, 26)}</span><span class="grow"><b>${title}</b><small>${sub}</small></span><span class="chev">${icon('chev', 16)}</span></button>`;
  return `${bigTitle('野球フォーム道場')}<div class="list">
    <div class="streak"><div><small>連続練習</small> <b class="rnd">${streak()}日目</b></div><small>今週　フォーム${weekCount(S.forms)}本・投球${weekCount(S.pitches)}球</small></div>
    ${menu('bat', 'バッティングのフォーム', '横から撮る → 体の線でチェック', 'go-form-batting')}
    ${menu('ball', 'ピッチングのフォーム', '横から撮る → 踏み出し・腕の高さ・体の開き', 'go-form-pitching')}
    ${menu('strike', 'ストライク判定・球速', 'スロー動画から、球速・ストライク・球種を出す', 'go-strike')}
    <p class="foot">動画も記録も、この端末のブラウザの中だけに保存されます。<br>お試し版です。iPhoneアプリの判定を、ブラウザで動くように移したものです。</p>
  </div>`;
}

// ----- フォーム -----
function viewForm() {
  const f = S.form, k = S.settings.formKind;
  if (f.step === 'busy') return `${nav('読み取り中')}<div class="list">${busyCard(f)}</div>`;
  if (f.step === 'result') return viewFormResult();
  const seg = `<div class="seg">${['batting', 'pitching'].map((x) => `<button data-act="kind-${x}" class="${x === k ? 'on' : ''}">${KIND[x].title}</button>`).join('')}</div>`;
  const hand = `<div class="seg">${[true, false].map((r) => `<button data-act="hand-${r ? 'r' : 'l'}" class="${S.settings.right === r ? 'on' : ''}">${handTitle(k, r)}</button>`).join('')}</div>`;
  return `${bigTitle('撮る')}<div class="list">
    <div class="sec">${seg}${hand}</div>
    <div class="sec group pad">
      <label class="btn primary">${icon('form', 20)} 撮る<input type="file" accept="video/*" capture="environment" data-file="form" hidden></label>
      <label class="btn">動画を選ぶ<input type="file" accept="video/*" data-file="form" hidden></label>
      <button class="btn ghost" data-act="form-sample">見本の動画で試す</button>
    </div>
    <div class="secf">横から、頭から足まで全身が入るように撮ってください。${k === 'pitching' ? '投げ始めから投げ終わりまで' : '構えから振り終わりまで'}が入る、15秒以内の動画を使います。</div>
    ${formHistory()}
  </div>`;
}
function formHistory() {
  const list = S.forms.slice(-5).reverse();
  if (!list.length) return '';
  return `<div class="sec"><div class="sech">最近のフォーム</div><div class="group">${list.map((f) => `<div class="row"><span class="grow">${KIND[f.kind].title}・${handTitle(f.kind, f.right)}</span><span class="val">${f.score != null ? f.score + '点' : '判定できず'}　${fmtDate(f.date)}</span></div>`).join('')}</div></div>`;
}
function viewFormResult() {
  const f = S.form, r = f.result, k = r.kind;
  const groups = groupChecks(r.checks, r.phases);
  const sel = f.selected;
  const rows = groups.map((g) => `<div class="sec"><div class="sech"><span>${esc(g.name)}</span>${g.t != null ? `<span>${g.t.toFixed(2)}秒</span>` : ''}</div><div class="group">${g.items.map((c) => `
      <button class="row check ${c.status} ${sel === c.id ? 'sel' : ''}" data-act="check-${c.id}"><span class="mark">${MARK[c.status] ?? c.mark}</span><span class="grow"><b>${esc(c.title)}</b><small>${esc(c.detail)}</small></span></button>`).join('')}</div></div>`).join('');
  const view = r.view ? `<div class="secf">${esc(r.view.title)}${r.view.detail ? '：' + esc(r.view.detail) : ''}</div>` : '';
  return `${nav(KIND[k].title + 'のフォーム', 'form-back')}<div class="list">
    <div class="player"><video id="fv" playsinline muted controls preload="auto" src="${esc(f.src)}"></video><canvas id="fc"></canvas></div>
    <div class="score"><b class="rnd">${r.score != null ? r.score : '－'}</b><span>${r.score != null ? '点（' + GUIDE.resultNote.scoreSuffix + '）' : GUIDE.resultNote.noScore}</span><small>○${r.counts.ok}　△${r.counts.ng}　－${r.counts.unknown}</small></div>
    ${view}
    <div class="note"><b>${esc(GUIDE.resultNote.title)}</b><br>${esc(GUIDE.resultNote.body)}<br><button class="link" data-act="guide">${esc(GUIDE.resultNote.link)}</button></div>
    <div class="secf">項目を押すと、その瞬間に動画が飛び、見る関節に赤い印が付きます。</div>
    ${rows}
  </div>`;
}
function viewGuide() {
  const k = S.form.result?.kind || S.settings.formKind, G = GUIDE[k];
  const phases = guidePhases(k).map((p) => `<div class="sec"><div class="sech">${esc(p.phase)}</div><div class="group">${p.items.map((g) => `<div class="row col"><b>${esc(g.title)}　<span class="val">${esc(g.guide)}</span> <span class="tag ${g.source}">${SOURCE_LABEL[g.source] || ''}</span></b><small>${esc(g.note)}</small></div>`).join('')}</div></div>`).join('');
  const refs = (G.refs || []).map((r) => `<li>${r.id}：${esc(r.text)} <a href="${esc(r.url)}" target="_blank" rel="noopener">リンク</a></li>`).join('');
  return `${nav(GUIDE.title(k), 'guide-close')}<div class="list">
    <div class="note"><b>${esc(GUIDE.disclaimerHeader)}</b><br>${esc(GUIDE.disclaimer)}</div>
    <div class="secf">${esc(GUIDE.howMeasured)}</div>${phases}
    <div class="sec"><div class="sech">${esc(GUIDE.refsHeader)}</div><ol class="refs">${refs}</ol><div class="secf">${esc(G.refsFooter || '')}</div></div>
  </div>`;
}

// ----- ストライク -----
function viewStrike() {
  const st = S.strike;
  if (st.step === 'adjust') return viewAdjust();
  if (st.step === 'busy') return `${nav('判定中')}<div class="list">${busyCard(st)}</div>`;
  if (st.step === 'result') return viewStrikeResult();
  const today = S.pitches.filter((p) => dayKey(p.date) === dayKey(Date.now()));
  const located = today.filter((p) => p.x != null);
  const strikes = located.filter(isStrike).length;
  const speeds = today.map((p) => p.speed).filter((v) => v != null);
  const s = S.settings;
  return `${bigTitle('ストライク')}<div class="list">
    <div class="sec">${zoneSVG(today)}
      <div class="stats"><span>今日 <b>${today.length}</b>球</span><span>ストライク <b>${strikes}</b>/${located.length}</span>${speeds.length ? `<span>平均 <b>${R(speeds.reduce((a, b) => a + b, 0) / speeds.length)}</b>km/h・最速 <b>${R(Math.max(...speeds))}</b></span>` : ''}</div></div>
    <div class="sec group pad">
      <label class="btn primary">${icon('form', 20)} スロー動画を選ぶ<input type="file" accept="video/*" data-file="strike" hidden></label>
      <div class="samples"><span>見本で試す</span>${BALL_SAMPLES.map((b) => `<button class="pill" data-act="ball-sample-${b.id}">${b.title}</button>`).join('')}</div>
    </div>
    <div class="secf">捕手の後ろ（ホームベースの後ろ）から、投手に向けて<b>スロー（1秒120〜240コマ）</b>で撮った動画を使います。1本に1球。投げる所の前後2秒くらいに切ってあると早く終わります。</div>
    <div class="sec"><div class="sech">撮った時のこと</div><div class="group">
      <div class="row"><span class="grow">撮り方</span><div class="seg sm">${[false, true].map((h) => `<button data-act="hh-${h ? 1 : 0}" class="${s.handheld === h ? 'on' : ''}">${h ? '手持ち' : '三脚・置き'}</button>`).join('')}</div></div>
      <div class="row col"><span>スマホからホームベースまで</span>${wheel('plate', 0.5, 6, 0.5, (v) => v.toFixed(1) + ' m')}</div>
      <div class="row"><span class="grow">投げる手</span><div class="seg sm">${[true, false].map((r) => `<button data-act="thr-${r ? 'r' : 'l'}" class="${s.right === r ? 'on' : ''}">${r ? '右' : '左'}</button>`).join('')}</div></div>
      <div class="row col"><span>カメラの画角（横の広さ）</span>${wheel('fov', 40, 120, 5, (v) => v + '°')}</div>
    </div><div class="secf">画角は、ふつうのカメラ（1倍）でおよそ65°です。0.5倍（超広角）なら約105°にしてください。</div></div>
  </div>`;
}

function viewAdjust() {
  const a = S.strike.adjust, z = a.zone;
  const pct = (v) => (v * 100).toFixed(2) + '%';
  const slowOpts = [['auto', a.fileFps >= 90 ? `自動（1秒${R(a.fileFps)}コマ）` : '自動'], ['1', '等倍'], ['4', '4倍スロー'], ['8', '8倍スロー']];
  return `${nav('ゾーンを合わせる', 'strike-back')}<div class="list">
    <div class="secf top">白い枠を、動画の中のストライクゾーン（ホームベースの上・打者の膝〜胸）に合わせてください。枠を動かす時は中を、大きさを変える時は右下の丸をドラッグします。</div>
    <div class="still" id="still" style="aspect-ratio:${a.width}/${a.height}"><img src="${a.still}" alt="動画の1コマ" draggable="false">
      <div class="zbox" id="zbox" style="left:${pct(z.x)};top:${pct(z.y)};width:${pct(z.w)};height:${pct(z.h)}"><i></i><i></i><i></i><i></i><span class="grip" id="grip"></span></div></div>
    <div class="sec group">
      <div class="row col"><span>見る所　<b class="mono">${a.from.toFixed(1)}〜${a.to.toFixed(1)}秒</b>（全部で${a.duration.toFixed(1)}秒）</span>
        <input type="range" id="rFrom" min="0" max="${a.duration}" step="0.1" value="${a.from}"><input type="range" id="rTo" min="0" max="${a.duration}" step="0.1" value="${a.to}"></div>
      <div class="row"><span class="grow">スローの倍率</span><select id="slowSel">${slowOpts.map(([v, t]) => `<option value="${v}" ${a.slow === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
    </div>
    <div class="secf">${a.fileFps >= 90 ? 'この動画は、そのままスローで撮られた形で保存されています。' : `この動画は1秒${R(a.fileFps)}コマです。スローで撮った動画が、引き伸ばして保存されている時は、撮った時の倍率（例：240コマ→30コマなら8倍）を選んでください。`}判定には${a.estimate}秒ほどかかります。</div>
    <button class="btn primary wide" data-act="judge">この枠で判定する</button>
  </div>`;
}

function busyCard(st) {
  return `<div class="busy"><div class="spin"></div><b>${esc(st.msg || '読み込んでいます…')}</b><div class="bar"><i style="width:${R((st.progress || 0) * 100)}%"></i></div><small>${R((st.progress || 0) * 100)}%</small><button class="btn ghost" data-act="cancel">止める</button></div>`;
}

function viewStrikeResult() {
  const st = S.strike, j = st.judge, r = j.result, p = st.pitch;
  const type = p?.type ? PITCH_TYPES[p.type] : null;
  const sb = p && p.x != null ? (isStrike(p) ? '<span class="badge s">ストライク</span>' : '<span class="badge b">ボール</span>') : '';
  const notes = [];
  if (r.speed == null) notes.push(['球速', r.speedNote || r.note]);
  if (p?.x == null && r.zoneNote) notes.push(['ストライク', r.zoneNote]);
  if (!type && r.typeNote) notes.push(['球種', r.typeNote]);
  const brk = (v, pos, neg) => v == null ? '－' : `${v >= 0 ? pos : neg} ${Math.abs(R(v))}cm`;
  const slowRow = st.sample ? '' : `<div class="sec"><div class="sech">球速がおかしい時は、スローの倍率を直す</div><div class="seg">${[1, 2, 4, 8].map((k) => `<button data-act="reslow-${k}" class="${j.slow === k ? 'on' : ''}">${k === 1 ? '等倍' : k + '倍'}</button>`).join('')}</div></div>`;
  return `${nav('判定の結果', 'strike-back')}<div class="list">
    <div class="speed"><b class="rnd">${r.speed != null ? R(r.speed) : '－'}</b><span>km/h</span>${sb}</div>
    ${type ? `<div class="type"><i style="background:${type.color}"></i>${type.title}<small>（目安）</small></div>` : ''}
    <div class="sec">${zoneSVG(p && p.x != null ? [p] : [], { lastId: p?.id })}</div>
    <div class="sec group">
      <div class="row"><span class="grow">横の変化（投手のグラブ側が＋）</span><span class="val">${brk(p?.breakH, 'グラブ側', '腕の側')}</span></div>
      <div class="row"><span class="grow">縦の変化（重力だけの球より）</span><span class="val">${brk(p?.breakV, '浮く', '沈む')}</span></div>
    </div>
    ${notes.length ? `<div class="note">${notes.map(([k, v]) => `<b>${k}が出せませんでした</b>：${esc(v)}`).join('<br>')}</div>` : ''}
    ${slowRow}
    <div class="secf">${st.sample ? '見本の動画（球速の答えは ' + st.answer + ' km/h）での判定です。' : ''}球速・位置・変化は、動画から出した推定です。${p ? '記録に残しました。' : ''}</div>
    <div class="sec group pad"><button class="btn" data-act="strike-back">ストライクに戻る</button>${p ? '<button class="btn ghost danger" data-act="del-pitch">この球を記録から消す</button>' : ''}</div>
  </div>`;
}

// ----- 記録 -----
function viewRecords() {
  const ps = S.pitches, located = ps.filter((p) => p.x != null), speeds = ps.filter((p) => p.speed != null);
  const strikes = located.filter(isStrike).length;
  const chart = speedChart(speeds.slice(-30));
  const types = {}; for (const p of ps) if (p.type) types[p.type] = (types[p.type] || 0) + 1;
  const typeRow = Object.entries(types).map(([k, n]) => `<span class="tchip"><i style="background:${PITCH_TYPES[k].color}"></i>${PITCH_TYPES[k].title} ${n}</span>`).join('');
  const list = ps.slice(-20).reverse().map((p) => `<div class="row"><span class="grow">${fmtDate(p.date)}${p.sample ? ' <span class="tag info">見本</span>' : ''}</span><span class="val">${p.speed != null ? R(p.speed) + 'km/h' : '－'}　${p.x != null ? (isStrike(p) ? 'S' : 'B') : '－'}　${p.type ? PITCH_TYPES[p.type].short : '－'}</span></div>`).join('');
  const forms = S.forms.slice(-10).reverse().map((f) => `<div class="row"><span class="grow">${fmtDate(f.date)}　${KIND[f.kind].title}</span><span class="val">${f.score != null ? f.score + '点' : '判定できず'}</span></div>`).join('');
  return `${bigTitle('記録')}<div class="list">
    <div class="tiles"><div><small>投球</small><b class="rnd">${ps.length}</b></div><div><small>ストライク率</small><b class="rnd">${located.length ? R(strikes / located.length * 100) + '%' : '－'}</b></div><div><small>最速</small><b class="rnd">${speeds.length ? R(Math.max(...speeds.map((p) => p.speed))) : '－'}</b></div></div>
    ${speeds.length ? `<div class="sec"><div class="sech">球速の移り変わり（最近の${Math.min(30, speeds.length)}球）</div><div class="group pad">${chart}</div></div>` : ''}
    ${located.length ? `<div class="sec"><div class="sech">投げた所（最近の50球）</div>${zoneSVG(located.slice(-50))}</div>` : ''}
    ${typeRow ? `<div class="sec"><div class="sech">球種</div><div class="tchips">${typeRow}</div></div>` : ''}
    ${list ? `<div class="sec"><div class="sech">投球</div><div class="group">${list}</div></div>` : ''}
    ${forms ? `<div class="sec"><div class="sech">フォーム</div><div class="group">${forms}</div></div>` : ''}
    ${!ps.length && !S.forms.length ? '<div class="empty">まだ記録がありません。<br>「撮る」か「ストライク」で試すと、ここに貯まります。</div>' : `<div class="sec group pad"><button class="btn ghost danger" data-act="clear">記録を全部消す</button></div>`}
  </div>`;
}
function speedChart(ps) {
  const W = 320, H = 150, L = 34, B = 22, T = 10;
  const vs = ps.map((p) => p.speed), lo = Math.floor((Math.min(...vs) - 5) / 10) * 10, hi = Math.ceil((Math.max(...vs) + 5) / 10) * 10;
  const x = (i) => L + (ps.length === 1 ? (W - L - 8) / 2 : i * (W - L - 8) / (ps.length - 1));
  const y = (v) => T + (hi - v) / (hi - lo) * (H - T - B);
  let g = '';
  for (let v = lo; v <= hi; v += (hi - lo > 40 ? 20 : 10)) g += `<path d="M${L} ${y(v)}H${W - 4}" stroke="var(--sep)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  g += `<path d="${ps.map((p, i) => `${i ? 'L' : 'M'}${x(i)} ${y(p.speed)}`).join('')}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/>`;
  g += ps.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.speed)}" r="4" fill="${p.type ? PITCH_TYPES[p.type].color : 'var(--accent)'}" stroke="var(--card)" stroke-width="2"><title>${fmtDate(p.date)}　${R(p.speed)}km/h${p.type ? '　' + PITCH_TYPES[p.type].title : ''}</title></circle>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="球速の移り変わり">${g}<text x="${L}" y="${H - 4}">古い</text><text x="${W - 4}" y="${H - 4}" text-anchor="end">新しい（km/h）</text></svg>`;
}

// ---------- ドラムロール（回して選ぶ） ----------
const ITEM_H = 36;
function wheel(key, min, max, step, fmt) {
  const vals = []; for (let v = min; v <= max + 1e-9; v += step) vals.push(Math.round(v * 10) / 10);
  return `<div class="wheel" data-wheel="${key}" data-vals="${vals.join(',')}" role="listbox" tabindex="0" aria-label="${key}"><div class="wheel-band"></div><div class="wheel-in">${vals.map((v) => `<div class="wheel-item" data-v="${v}">${esc(fmt(v))}</div>`).join('')}</div></div>`;
}
function bindWheels() {
  for (const el of document.querySelectorAll('[data-wheel]')) {
    const key = el.dataset.wheel, vals = el.dataset.vals.split(',').map(Number), sc = el.querySelector('.wheel-in');
    const items = [...sc.children];
    const idxOf = (v) => { let b = 0; vals.forEach((x, i) => { if (Math.abs(x - v) < Math.abs(vals[b] - v)) b = i; }); return b; };
    const mark = (i) => items.forEach((it, k) => { it.classList.toggle('on', k === i); it.setAttribute('aria-selected', k === i); });
    let i0 = idxOf(S.settings[key]); sc.scrollTop = i0 * ITEM_H; mark(i0);
    let tm = null;
    const commit = () => {
      const i = Math.max(0, Math.min(vals.length - 1, Math.round(sc.scrollTop / ITEM_H)));
      mark(i);
      if (S.settings[key] !== vals[i]) { S.settings[key] = vals[i]; saveSettings(); }
    };
    sc.addEventListener('scroll', () => { mark(Math.round(sc.scrollTop / ITEM_H)); clearTimeout(tm); tm = setTimeout(commit, 140); }, { passive: true });
    // 押した数字へ回す
    sc.addEventListener('click', (e) => { const it = e.target.closest('.wheel-item'); if (it) sc.scrollTo({ top: items.indexOf(it) * ITEM_H, behavior: 'smooth' }); });
    // パソコンのキーボード（上下の矢印）でも回せる
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const i = Math.max(0, Math.min(vals.length - 1, Math.round(sc.scrollTop / ITEM_H) + (e.key === 'ArrowDown' ? 1 : -1)));
      sc.scrollTo({ top: i * ITEM_H, behavior: 'smooth' });
    });
  }
}

// ---------- 描く ----------
function render() {
  const v = $('#view');
  const html = S.guide ? viewGuide() : { home: viewHome, form: viewForm, strike: viewStrike, records: viewRecords }[S.tab]();
  v.innerHTML = html;
  for (const b of document.querySelectorAll('.tabbar button')) b.classList.toggle('on', b.dataset.tab === S.tab);
  if (!S.guide && S.tab === 'strike' && S.strike.step === 'adjust') bindAdjust();
  bindWheels();
  if (!S.guide && S.tab === 'form' && S.form.step === 'result') bindPlayer();
}
function go(tab) { S.tab = tab; S.guide = false; render(); $('#view').scrollTop = 0; }
function setBusy(obj, msg, progress) { obj.msg = msg; obj.progress = progress; const c = $('.busy'); if (c) { c.querySelector('b').textContent = msg; c.querySelector('.bar i').style.width = R(progress * 100) + '%'; c.querySelector('small').textContent = R(progress * 100) + '%'; } }

// ---------- ストライク：動き ----------
async function startStrikeFile(src, name) {
  S.strike = { step: 'busy', msg: '動画を読み込んでいます…', progress: 0 }; render();
  try {
    const [still, fileFps] = await Promise.all([grabStill(src, 0.5), probeFps(src)]);
    const dur = still.duration || 0;
    S.strike = { step: 'adjust', src, name, adjust: { still: still.url, width: still.width, height: still.height, duration: Math.round(dur * 10) / 10, from: 0, to: Math.round(dur * 10) / 10, zone: { ...S.settings.zone }, fileFps, slow: 'auto', estimate: 0 } };
    updateEstimate(); render();
  } catch (e) { failStrike(e); }
}
function updateEstimate() {
  const a = S.strike.adjust; const frames = (a.to - a.from) * a.fileFps;
  a.estimate = Math.max(3, R(frames / Math.max(6, a.fileFps * 0.1) * 1.3));
}
function bindAdjust() {
  const a = S.strike.adjust, box = $('#zbox'), still = $('#still');
  let drag = null;
  const onDown = (ev) => {
    ev.preventDefault();
    const r = still.getBoundingClientRect();
    drag = { mode: ev.target.id === 'grip' ? 'size' : 'move', sx: ev.clientX, sy: ev.clientY, z: { ...a.zone }, W: r.width, H: r.height };
    box.setPointerCapture(ev.pointerId);
  };
  const onMove = (ev) => {
    if (!drag) return;
    const dx = (ev.clientX - drag.sx) / drag.W, dy = (ev.clientY - drag.sy) / drag.H, z = { ...drag.z };
    if (drag.mode === 'move') { z.x = Math.max(0, Math.min(1 - z.w, z.x + dx)); z.y = Math.max(0, Math.min(1 - z.h, z.y + dy)); }
    else { z.w = Math.max(0.04, Math.min(1 - z.x, z.w + dx)); z.h = Math.max(0.04, Math.min(1 - z.y, z.h + dy)); }
    a.zone = z;
    Object.assign(box.style, { left: z.x * 100 + '%', top: z.y * 100 + '%', width: z.w * 100 + '%', height: z.h * 100 + '%' });
  };
  const onUp = () => { if (drag) { drag = null; S.settings.zone = { ...a.zone }; saveSettings(); } };
  box.addEventListener('pointerdown', onDown); box.addEventListener('pointermove', onMove);
  box.addEventListener('pointerup', onUp); box.addEventListener('pointercancel', onUp);
  const rf = $('#rFrom'), rt = $('#rTo');
  const onRange = async (ev) => {
    a.from = Math.min(+rf.value, +rt.value - 0.2 < 0 ? 0 : +rf.value); a.to = Math.max(+rt.value, a.from + 0.2);
    updateEstimate();
    const lab = rf.parentElement.querySelector('b'); lab.textContent = `${a.from.toFixed(1)}〜${a.to.toFixed(1)}秒`;
    if (ev.type === 'change' && ev.target === rf) { try { const s = await grabStill(S.strike.src, a.duration ? (a.from + Math.min(0.5, (a.to - a.from) / 2)) / a.duration : 0.5); a.still = s.url; still.querySelector('img').src = s.url; } catch {} }
  };
  for (const el of [rf, rt]) { el.addEventListener('input', onRange); el.addEventListener('change', onRange); }
  $('#slowSel').addEventListener('change', (e) => { a.slow = e.target.value; });
}
let abort = null;
async function runJudge({ src, zone, slow, from, to, sample }) {
  const s = S.settings;
  abort = new AbortController();
  const prev = S.strike;
  S.strike = { step: 'busy', msg: 'ボールを探しています…', progress: 0, src, sample: sample?.id, answer: sample?.answer }; render();
  try {
    const j = await judgeVideo(src, {
      handheld: sample ? sample.handheld : s.handheld, slow, from, to, signal: abort.signal,
      setup: sample ? { zone: SAMPLE_ZONE, plateDistance: 2, fovDegrees: 65 } : { zone, plateDistance: s.plate, fovDegrees: s.fov },
      onProgress: (p) => setBusy(S.strike, 'ボールを探しています…', p),
    });
    finishJudge(j, sample);
  } catch (e) { if (e.name === 'AbortError') { S.strike = prev.step === 'adjust' ? prev : { step: 'list' }; render(); } else failStrike(e); }
}
function pitchFrom(j, base) {
  const r = j.result, right = S.settings.right;
  if (r.speed == null && r.zoneX == null) return null;
  const glove = r.breakH != null ? (right ? r.breakH : -r.breakH) : null;
  const t = guessType(r.speed, glove, r.breakV, fastballRef(S.pitches.filter((p) => p.id !== base?.id)));
  return { id: base?.id || crypto.randomUUID?.() || String(Math.random()), date: base?.date || Date.now(), x: r.zoneX, y: r.zoneY, speed: r.speed, type: t, autoType: t, breakH: glove, breakV: r.breakV };
}
function finishJudge(j, sample) {
  const p = pitchFrom(j);
  if (p) { if (sample) p.sample = true; S.pitches.push(p); savePitches(); }
  S.strike = { step: 'result', judge: j, pitch: p, sample: sample?.id, answer: sample?.answer, src: S.strike.src };
  render(); $('#view').scrollTop = 0;
}
function failStrike(e) { console.error(e); S.strike = { step: 'list' }; render(); alert(e.message || 'うまく読めませんでした'); }

// ---------- フォーム：動き ----------
async function startForm(src, isSample) {
  const s = S.settings;
  abort = new AbortController();
  S.form = { step: 'busy', msg: '動画を読み込んでいます…', progress: 0 }; render();
  try {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.src = src;
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
    document.body.appendChild(v);
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('この動画は開けませんでした')); });
    const out = await checkForm(v, { src, kind: s.formKind, rightHanded: s.right, signal: abort.signal, status: (m, p) => setBusy(S.form, m, p) });
    v.remove();
    S.forms.push({ date: Date.now(), kind: s.formKind, right: s.right, score: out.result.score, sample: !!isSample }); saveForms();
    S.form = { step: 'result', src, result: out.result, frames: out.frames, width: out.width, height: out.height, selected: null };
    render(); $('#view').scrollTop = 0;
  } catch (e) {
    S.form = { step: 'list' }; render();
    if (e.name !== 'AbortError') { console.error(e); alert((e.message || 'うまく読めませんでした') + '\n（体を読む仕組みの読み込みには、ネットにつながっている必要があります）'); }
  }
}
function bindPlayer() {
  const f = S.form, v = $('#fv'), c = $('#fc');
  const draw = () => {
    const box = v.getBoundingClientRect(); if (!box.width) return;
    const dpr = devicePixelRatio || 1; c.width = box.width * dpr; c.height = box.height * dpr;
    const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, box.width, box.height);
    const sc = Math.min(box.width / f.width, box.height / f.height), ox = (box.width - f.width * sc) / 2, oy = (box.height - f.height * sc) / 2;
    const P = ([x, y]) => [ox + x * f.width * sc, oy + y * f.height * sc];
    let best = null, bd = 1e9; for (const fr of f.frames) { const d = Math.abs(fr.t - v.currentTime); if (d < bd) { bd = d; best = fr; } }
    if (!best || bd > 0.1) return;
    const J = best.joints;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,255,200,.9)'; ctx.lineCap = 'round';
    for (const [a, b] of BONES) if (J[a] && J[b]) { const [x1, y1] = P(J[a]), [x2, y2] = P(J[b]); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    const hi = new Set(highlightJoints(f.result.checks, f.selected));
    for (const [k, p] of Object.entries(J)) { const [x, y] = P(p); ctx.beginPath(); ctx.arc(x, y, hi.has(k) ? 8 : 3.5, 0, 7); ctx.fillStyle = hi.has(k) ? 'rgba(255,59,48,.9)' : '#fff'; ctx.fill(); }
  };
  const loop = () => { draw(); if (!v.paused) requestAnimationFrame(loop); };
  v.addEventListener('play', loop); v.addEventListener('seeked', draw); v.addEventListener('loadeddata', () => { if (f.result.keyMoment != null) v.currentTime = Math.max(0, f.result.keyMoment); draw(); });
  addEventListener('resize', draw);
}

// ---------- 押した時 ----------
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-act],[data-tab]'); if (!t) return;
  if (t.dataset.tab) { if (S.tab === t.dataset.tab && !S.guide) { if (t.dataset.tab === 'strike' && S.strike.step !== 'busy') S.strike = { step: 'list' }; if (t.dataset.tab === 'form' && S.form.step !== 'busy') S.form = { step: 'list' }; } go(t.dataset.tab); return; }
  const a = t.dataset.act, s = S.settings;
  if (a === 'go-form-batting' || a === 'go-form-pitching') { s.formKind = a.endsWith('batting') ? 'batting' : 'pitching'; saveSettings(); if (S.form.step !== 'busy') S.form = { step: 'list' }; go('form'); }
  else if (a === 'go-strike') go('strike');
  else if (a.startsWith('kind-')) { s.formKind = a.slice(5); saveSettings(); render(); }
  else if (a === 'hand-r' || a === 'thr-r') { s.right = true; saveSettings(); render(); }
  else if (a === 'hand-l' || a === 'thr-l') { s.right = false; saveSettings(); render(); }
  else if (a === 'form-sample') startForm(FORM_SAMPLES[s.formKind], true);
  else if (a === 'form-back') { S.form = { step: 'list' }; render(); }
  else if (a.startsWith('check-')) {
    const id = a.slice(6), c = S.form.result.checks.find((x) => x.id === id);
    S.form.selected = S.form.selected === id ? null : id;
    for (const el of document.querySelectorAll('.check')) el.classList.toggle('sel', el.dataset.act === 'check-' + S.form.selected);
    const v = $('#fv'); if (c?.t != null && v) { v.pause(); v.currentTime = c.t; } else v?.dispatchEvent(new Event('seeked'));
    $('.player')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  else if (a === 'guide') { S.guide = true; render(); $('#view').scrollTop = 0; }
  else if (a === 'guide-close') { S.guide = false; render(); }
  else if (a === 'hh-0' || a === 'hh-1') { s.handheld = a === 'hh-1'; saveSettings(); render(); }
  else if (a.startsWith('ball-sample-')) {
    const b = BALL_SAMPLES.find((x) => x.id === a.slice(12));
    runJudge({ src: b.src, sample: { ...b, handheld: false, answer: { straight: 128, curve: 100, slider: 112 }[b.id] }, slow: 1 });
  }
  else if (a === 'judge') {
    const ad = S.strike.adjust;
    const slow = ad.slow === 'auto' ? 1 : +ad.slow;
    runJudge({ src: S.strike.src, zone: ad.zone, slow, from: ad.from, to: ad.to >= ad.duration - 0.05 ? Infinity : ad.to });
  }
  else if (a === 'strike-back') { S.strike = { step: 'list' }; render(); }
  else if (a.startsWith('reslow-')) {
    const st = S.strike, j = analyzeAgain(st.judge, +a.slice(7));
    const old = st.pitch, p = pitchFrom(j, old);
    S.pitches = S.pitches.filter((x) => x.id !== old?.id); if (p) S.pitches.push(p); savePitches();
    st.judge = j; st.pitch = p; render();
  }
  else if (a === 'del-pitch') { S.pitches = S.pitches.filter((x) => x.id !== S.strike.pitch?.id); savePitches(); S.strike = { step: 'list' }; render(); }
  else if (a === 'cancel') abort?.abort();
  else if (a === 'clear') { if (confirm('このブラウザに残っている記録（投球・フォーム）を全部消します。元に戻せません。よろしいですか？')) { S.pitches = []; S.forms = []; savePitches(); saveForms(); render(); } }
});
document.addEventListener('change', (ev) => {
  const inp = ev.target.closest('input[data-file]'); if (!inp || !inp.files[0]) return;
  const file = inp.files[0], url = URL.createObjectURL(file);
  inp.value = '';
  if (inp.dataset.file === 'form') startForm(url, false); else startStrikeFile(url, file.name);
});

render();
