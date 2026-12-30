const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const icon = n => `<svg class="i" viewBox="${ICONS[n][0]}" aria-hidden="true"><path d="${ICONS[n][1]}"/></svg>`;
const L = (en, ja) => S.lang === 'ja' ? ja : en;

/* ---------- data ---------- */
let songs = [], groups = [], years = [], byId = {}, G = {}, auto = {};
const gName = slug => G[slug].name;
const norm = s => s.normalize('NFKC').toLowerCase().replace(/[\s!?・,、。.'’"~〜～\-_/()\[\]【】☆★♡♥♪]/g, '');

// Why a song is left out by default: [kind, year it first came out when it is an older song].
const KINDS = {
  inst: ['Instrumental or karaoke', 'インスト・カラオケ'], remix: ['Remix', 'リミックス'], ver: ['Another version', '別バージョン'],
  old: ['Out before this year', '初出が前の年'], same: ['Same title', '同じ曲'], ost: ['Soundtrack', 'サントラ'], tv: ['TV size', 'TVサイズ'],
  mv: ['Music video', 'MV'], me: ['Left out by you', '自分で外した曲'],
};
function markAuto() {
  auto = {};
  const seen = {}, base = t => norm(t.replace(/[(（\[][^)）\]]*ver[^)）\]]*[)）\]]/i, ''));
  const songTitles = new Set(songs.filter(s => s.type !== 'music_video').map(s => s.g + '|' + norm(s.t)));
  for (const s of songs) {   // oldest first
    const n = (s.rel + ' ' + s.t).toLowerCase(), k = s.g + '|' + norm(s.t), b = s.g + '|' + base(s.t);
    // An MV stays in when it is the only entry for that song.
    if (s.type === 'music_video' && songTitles.has(k)) auto[s.id] = ['mv'];
    else if (/instrumental|\binst\b|off ?vocal|karaoke|カラオケ|からおけ/.test(n)) auto[s.id] = ['inst'];
    else if (/remix|リミックス/.test(n)) auto[s.id] = ['remix'];
    else if (/tv ?size|tvサイズ/.test(n)) auto[s.id] = ['tv'];
    else if (/soundtrack|サウンドトラック|サントラ/.test(n)) auto[s.id] = ['ost'];
    else if (seen[k]) auto[s.id] = seen[k].d.slice(0, 4) < s.d.slice(0, 4) ? ['old', seen[k].d.slice(0, 4)] : ['same'];
    else if (b !== k && seen[b]) auto[s.id] = ['ver', seen[b].d.slice(0, 4)];
    else seen[k] = s;
  }
}
const kindOf = id => S.over[id] === 'out' ? 'me' : auto[id][0];

/* ---------- state ---------- */
const fresh = () => ({lang:'ja', view:'rank', year:String(new Date().getFullYear()), group:null, over:{}, vsOn:{}, by:{}, order:[],
  share:{src:'vs', n:10, size:'post', theme:'dark', title:null, name:'', pages:'ten'}});
let S = fresh();

const ERR = {
  bad_link: ['Paste a TuneCore or Apple Music artist link.', 'TuneCoreかApple Musicのアーティストページのリンクを貼ってください。'],
  not_found: ['No artist at that link.', 'そのリンクのアーティストが見つかりません。'],
  already_page: ['That page is already in use.', 'そのページはもう使われています。'],
  no_songs: ['No songs found for that artist.', 'そのアーティストの曲が見つかりません。'],
  already: ['That group is already here.', 'そのグループはもう追加されています。'],
  unreachable: ['Could not get the songs. Try again in a minute.', '曲を取得できませんでした。少し待ってからもう一度お試しください。'],
  offline: ['Cannot reach キョクセン. Is it still running?', 'キョクセンにつながりません。起動しているか確認してください。'],
};
const errText = e => L(...(ERR[e.message] || ['Something went wrong. Try again.', 'うまくいきませんでした。もう一度お試しください。']));
async function api(method, path, body, more = {}) {
  let r;
  try { r = await fetch('/api' + path, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body && JSON.stringify(body), ...more}); }
  catch { throw new Error('offline'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'failed');
  return j;
}

// Rankings are saved on every change, a moment after it.
let saved = '', saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => flush().catch(e => { toast(L('Not saved. ', '保存できていません。') + errText(e)); saveTimer = setTimeout(save, 5000); }), 300); };
async function flush(more) {
  clearTimeout(saveTimer);
  const now = JSON.stringify(S);
  if (now === saved) return;
  await api('PUT', '/state', {state: S}, more);
  saved = now;
}
addEventListener('pagehide', () => { if (ready) flush({keepalive: true}).catch(() => {}); });

let ready = false;
async function reload() {
  const d = await api('GET', '/data');
  ({songs, groups} = d);
  byId = Object.fromEntries(songs.map(s => [s.id, s]));
  G = Object.fromEntries(groups.map(g => [g.slug, g]));
  if (d.state) S = {...fresh(), ...d.state};
  years = [...new Set([String(new Date().getFullYear()), ...songs.map(s => s.d.slice(0, 4))])].sort().reverse();
  if (S.year !== 'all' && !years.includes(S.year)) S.year = years[0];
  if (!G[S.group]) S.group = groups[0]?.slug;
  markAuto();
  sortGroups();
  saved = d.state ? JSON.stringify(S) : '';
  ready = true;
}
function Y() { return S.by[S.year] ??= {rank:{}, vs:{off:[], n:10, answers:[]}}; }
const isOut = id => S.over[id] ? S.over[id] === 'out' : !!auto[id];
const inYear = slug => songs.filter(s => s.g === slug && (S.year === 'all' || s.d.startsWith(S.year)));
// Every ranked song can sit out of VS. Versions added back start that way.
const inVS = id => S.vsOn[id] ?? !auto[id];
const rankOf = slug => (Y().rank[slug] || []).filter(id => byId[id] && !isOut(id));
/* ---------- VS: merge the group rankings, asking only what is not already known ---------- */
// A group's songs for VS: its ranking without the group-only ones, down to the chosen place.
const vsSongs = g => rankOf(g).filter(inVS).slice(0, Y().vs.per || undefined);
// Lanes follow the order groups were added, so sorting the list by hand never brings up new matchups.
function runVS() {
  const v = Y().vs, lanes = Object.keys(G).filter(g => !v.off.includes(g)).map(vsSongs).filter(l => l.length);
  const lane = {}, pos = {}, wins = {};
  lanes.forEach((l, i) => l.forEach((id, p) => { lane[id] = i; pos[id] = p; }));
  const beats = (a, b, seen = new Set()) => {
    if (lane[a] === lane[b]) return pos[a] < pos[b];
    if (seen.has(a)) return false;
    seen.add(a);
    const l = lanes[lane[a]];
    for (let p = pos[a]; p < l.length; p++)
      for (const x of wins[l[p]] || []) if (x === b || beats(x, b, seen)) return true;
    return false;
  };
  for (const [w, l] of v.answers)
    if (w in lane && l in lane && !beats(l, w)) (wins[w] ??= []).push(l);
  const total = lanes.reduce((n, l) => n + l.length, 0), size = Math.min(v.n || total, total);
  const at = lanes.map(() => 0), placed = [];
  let ask = null;
  const best = (lo, hi) => {
    if (hi - lo === 1) return lanes[lo][at[lo]];
    const m = (lo + hi) >> 1, a = best(lo, m); if (ask) return;
    const b = best(m, hi); if (ask) return;
    if (!a || !b) return a || b;
    if (beats(a, b)) return a;
    if (beats(b, a)) return b;
    ask = [a, b];
  };
  while (placed.length < size) {
    const w = best(0, lanes.length);
    if (ask) break;
    placed.push(w); at[lane[w]]++;
  }
  // Picks about songs that are out of VS right now stay saved but do nothing, so undo skips them.
  const last = v.answers.findLastIndex(([w, l]) => w in lane && l in lane);
  return {placed, ask, size, total, last, lanes: lanes.length};
}

/* ---------- pieces ---------- */
const pic = (src, letter = '') => src
  ? `<img src="/media/${src}" alt="" width="480" height="480" draggable="false">` : `<span class="ph" aria-hidden="true">${esc(letter.slice(0, 1))}</span>`;
const jacket = s => pic(s.j, s.t);
const gi = (slug, c = '') => `<span class="gi ${c}" style="--gc:${G[slug].color}">${G[slug].img ? `<img src="/media/${G[slug].img}" alt="" width="60" height="60" draggable="false">` : ''}</span>`;
const gn = (slug, c = 's') => `<span class="gn">${gi(slug, c)}${esc(gName(slug))}</span>`;
const h1 = t => `<h1>${t}</h1>`;
const act = (a, id, ic, label, cls = '', dis = false) =>
  `<button class="ic ${cls}" data-a="${a}" data-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}" ${dis ? 'disabled' : ''}>${icon(ic)}</button>`;
const playBtn = s => !s.p ? '' : act('play', s.id, playing === s.id ? 'pause' : 'play',
  playing === s.id ? L('Pause ' + s.t, s.t + 'を停止') : L('Preview ' + s.t, s.t + 'を試聴'), playing === s.id ? 'on' : '');
const date = s => s.d.replaceAll('-', '/');
const row = (s, i, sub, acts = '', attrs = '') => `<li class="row ${i === 0 ? 'first' : ''}" ${attrs}>
  ${i == null ? '' : `<span class="n">${i + 1}</span>`}${jacket(s)}
  <div class="t"><b>${esc(s.t)}</b><span class="small muted">${sub}</span></div><div class="acts">${acts}</div></li>`;
const yearName = () => S.year === 'all' ? L('all years', '全期間') : L(S.year, S.year + '年');
const seg = (a, vals, cur, label) => `<span class="seg" role="group" aria-label="${label}">${vals.map(([v, t]) => `<button data-a="${a}" data-id="${v}" aria-pressed="${String(cur) === String(v)}">${t}</button>`).join('')}</span>`;

/* ---------- views ---------- */
function vRank() {
  const g = G[S.group], all = inYear(g.slug), rk = rankOf(g.slug);
  const pool = all.filter(s => !isOut(s.id) && !rk.includes(s.id)), out = all.filter(s => isOut(s.id));
  const side = `<section class="groups card" aria-label="${L('Groups', 'グループ')}"><ul>${groups.map(x => {
    const can = inYear(x.slug).filter(s => !isOut(s.id)).length, r = rankOf(x.slug).length;
    return `<li draggable="true" data-drag="${esc(x.slug)}" data-list="groups" title="${L('Drag to reorder (or Alt + ↑ ↓)', 'ドラッグで並べ替え（Alt + ↑ ↓でも可）')}"><button data-a="group" data-id="${esc(x.slug)}" ${x.slug === g.slug ? 'aria-current="true"' : ''}>${gi(x.slug)}
      <span><b>${esc(x.name)}</b><span class="small muted">${can ? L(`${r} of ${can} ranked`, `${can}曲中 ${r}曲`) : L('No songs', '曲なし')}</span></span></button></li>`;
  }).join('')}</ul><button class="btn" data-a="addgroup">${icon('plus')}${L('Add a group', 'グループを追加')}</button>
    <button class="btn" data-a="update">${icon('rotate')}${L('Update songs', '曲を更新')}</button></section>`;
  if (!all.length) return `<div class="rank">${side}<div class="card blank" style="grid-column:auto/span 2"><h2>${L(`${esc(g.name)} has no ${S.year} songs`, `${esc(g.name)}の${S.year}年の曲はありません`)}</h2>
    <p>${g.scanned ? L('Last updated ' + g.scanned + '.', '最終更新は' + g.scanned.replaceAll('-', '/') + 'です。') : L('Press Update songs to get them.', '「曲を更新」を押すと取得します。')}</p><button class="btn" data-a="allyears">${L('Show all years', '全期間を表示')}</button></div></div>`;
  const kinds = Object.keys(KINDS).map(k => [k, out.filter(s => kindOf(s.id) === k)]).filter(x => x[1].length);
  return `<div class="rank">${side}
  <section class="card pane"><div class="head"><h1>${gi(g.slug)}<span style="margin-left:2px">${esc(g.name)}</span>${act('editgroup', g.slug, 'pen', L('Edit ' + g.name, g.name + 'を編集'))}</h1>${rk.length ? `<button class="btn sm" data-a="clear">${L('Clear', '順位を消す')}</button>` : ''}</div>
  ${rk.length ? `<ol>${rk.map((id, i) => { const s = byId[id], on = inVS(id); return row(s, i, date(s) + (on ? '' : L(' ・ Group only', ' ・ グループ内のみ')),
      `<button class="vsb" data-a="vsb" data-id="${id}" aria-pressed="${on}" aria-label="${esc(L(`Use ${s.t} in VS`, `${s.t}をVSに出す`))}" title="${on ? L('In VS. Press to keep it in this group only', 'VSに出ます。押すとグループ内だけに') : L('Not in VS. Press to add it', 'VSに出ません。押すと出ます')}">VS</button>`
      + playBtn(s) + act('up', id, 'arrow-up', L(`Move ${s.t} up`, s.t + 'を上へ'), '', !i) + act('down', id, 'arrow-down', L(`Move ${s.t} down`, s.t + 'を下へ'), '', i === rk.length - 1) + act('unrank', id, 'xmark', L(`Unrank ${s.t}`, s.t + 'を順位から外す')),
      `draggable="true" data-drag="${id}"`); }).join('')}</ol>`
    : `<div class="blank dash"><h2>${L('Start with your number 1', 'まず1位の曲から')}</h2><p>${L('Press songs in the order you like them: 1, 2, 3. You can move them later.', '好きな順に曲を押すと、1位、2位と並びます。あとで入れ替えできます。')}</p></div>`}
  </section>
  <section class="card pane"><div class="head"><h2>${pool.length ? L(`Not ranked yet: ${pool.length}`, `まだ順位なし：${pool.length}曲`) : L('All songs ranked', '全曲に順位がつきました')}</h2></div>
  <ul class="pool">${pool.map(s => `<li class="tile"><button class="add" data-a="add" data-id="${s.id}" aria-label="${esc(L(`Make ${s.t} number ${rk.length + 1}`, `${s.t}を${rk.length + 1}位にする`))}"><span class="art">${jacket(s)}<span>${L('No. ' + (rk.length + 1), rk.length + 1 + '位')}</span></span>${esc(s.t)}</button>
    <div class="acts">${playBtn(s)}${act('out', s.id, 'ban', L('Leave out ' + s.t, s.t + 'を外す'))}</div></li>`).join('')}</ul>
  ${out.length ? `<details ${open.out ? 'open' : ''} data-d="out"><summary>${L(`Left out: ${out.length}`, `外した曲：${out.length}曲`)}</summary>
    <p class="small muted">${L('Added songs join this group\'s ranking only. Press VS on the song to use it there too.', '追加した曲は、まずグループ内の順位だけに入ります。曲の「VS」を押すとVSにも出ます。')}</p>
    ${kinds.map(([k, l]) => `<div class="kind"><span>${L(...KINDS[k])}：${l.length}</span>${l.length > 1 ? `<button class="btn sm" data-a="inall" data-id="${k}">${L('Add all', 'すべて追加')}</button>` : ''}</div>
      <ul>${l.map(s => row(s, null, date(s) + (auto[s.id]?.[1] && kindOf(s.id) !== 'me' ? L(` ・ first out ${auto[s.id][1]}`, ` ・ 初出${auto[s.id][1]}年`) : ''),
        playBtn(s) + `<button class="btn sm" data-a="in" data-id="${s.id}" aria-label="${esc(L('Add ' + s.t, s.t + 'を追加'))}">${L('Add', '追加')}</button>`)).join('')}</ul>`).join('')}</details>` : ''}
  </section></div>`;
}

function vVS() {
  const v = Y().vs, r = runVS();
  const set = `<section class="card set"><h2>${L('Who takes part', 'VSに出るグループ')}</h2><div class="chips">${groups.map(g => {
    const n = vsSongs(g.slug).length;
    return `<button class="chip" data-a="vsgroup" data-id="${esc(g.slug)}" aria-pressed="${!!n && !v.off.includes(g.slug)}" ${n ? '' : 'disabled'}>${gi(g.slug)}${esc(g.name)} ${n}</button>`;
  }).join('')}</div><div class="under"><b class="small">${L('Songs per group', '各グループの上位')}</b>${seg('vsper', [1, 3, 5, 10, 0].map(n => [n, n || L('All', '全部')]), v.per || 0, L('Songs per group', '各グループの上位'))}<span class="muted small">${L(`${r.total} songs in VS`, `VSに出るのは${r.total}曲`)}</span></div>
    <div class="under"><b class="small">${L('Decide up to', '何位まで決める？')}</b>${seg('vsn', [5, 10, 20, 30, 40, 60].map(n => [n, n]), v.n, L('Length', '何位まで'))}</div></section>`;
  const undo = `<button class="btn" data-a="undo" ${r.last < 0 ? 'disabled' : ''}>${icon('rotate-left')}${L('Undo', '1つ戻す')}</button>`;
  if (r.lanes < 2) return `${h1(L(`${yearName()} VS`, yearName() + 'のVS'))}<div class="card blank" style="margin-top:14px"><h2>${L('Rank songs in two groups or more first', '先に2組以上の順位をつけてください')}</h2>
    <p>${L('VS uses each group\'s ranking.', 'VSは、各グループの順位を使って進めます。')}</p><button class="btn main" data-a="view" data-id="rank">${L('Rank songs', '順位をつける')}</button></div>${set}`;
  const list = r.placed.map((id, i) => row(byId[id], i, gn(byId[id].g), r.ask ? '' : playBtn(byId[id]))).join('');
  if (!r.ask) return `${h1(L(`${yearName()} top ${r.size}`, `${yearName()}の推し曲トップ${r.size}`))}
    <div class="done" style="margin-bottom:14px"><button class="btn main" data-a="toshare">${icon('image')}${L('Save as an image', '画像で保存')}</button>${undo}<button class="btn" data-a="restart">${L('Start over', '最初からやり直す')}</button></div>
    <div class="card" style="padding:8px 16px;max-width:820px"><ol>${list}</ol></div>${set}`;
  const sideOf = (id, c) => { const s = byId[id]; return `<div class="side ${c}" style="--gc:${G[s.g].color}"><button class="pick" data-a="pick" data-id="${id}">${jacket(s)}
      <span class="gn">${gi(s.g, 's')}${esc(gName(s.g))} ${L('no. ' + (rankOf(s.g).indexOf(id) + 1), rankOf(s.g).indexOf(id) + 1 + '位')}</span><span class="tt">${esc(s.t)}</span><span class="go">${L('This one', 'こっち')}</span></button>
      ${s.p ? `<button class="play" data-a="play" data-id="${id}" aria-label="${esc(L('Preview ' + s.t, s.t + 'を試聴'))}">${icon(playing === id ? 'pause' : 'play')}${playing === id ? L('Pause', '停止') : L('Preview', '試聴')}</button>` : `<span class="play small">${L('No preview', '試聴なし')}</span>`}</div>`; };
  const at = r.placed.length + 1;
  return `${h1(L(`Which do you like more? Deciding no. ${at}`, `どっちが好き？（${at}位を決めています）`))}
  <div class="vs"><div><div class="arena card">${sideOf(r.ask[0], 'l')}${sideOf(r.ask[1], 'r')}<div class="mark" aria-hidden="true">VS</div></div>
    <div class="under">${undo}${v.answers.length ? `<button class="btn" data-a="restart">${L('Start over', '最初からやり直す')}</button>` : ''}<span class="muted small">${L('The left and right arrow keys work too.', 'キーボードの左右キーでも選べます。')}</span></div>${set}</div>
    <section class="card sofar" tabindex="0" aria-label="${L('Decided so far', 'ここまでの順位')}"><h2>${L(`Decided: ${at - 1} of ${r.size}`, `ここまでの順位：${at - 1} / ${r.size}`)}</h2><div class="bar"><i style="width:${(at - 1) / r.size * 100}%"></i></div>
      ${list ? `<ol>${list}</ol>` : `<p class="muted small">${L('Your number 1 shows up here first.', '1位が決まると、ここに並びます。')}</p>`}</section></div>`;
}

function shareData() {
  const o = S.share, vs = runVS().placed, srcs = [];
  if (vs.length) srcs.push(['vs', L('All groups (VS result)', '全グループ（VSの結果）'), vs]);
  for (const g of groups) { const r = rankOf(g.slug); if (r.length) srcs.push([g.slug, g.name, r]); }
  const src = srcs.find(x => x[0] === o.src) || srcs[0];
  if (!src) return null;
  const list = src[2].slice(0, o.n).map(id => byId[id]), vsList = src[0] === 'vs';
  const dflt = `${vsList ? '' : src[1] + ' '}推し曲トップ${list.length}`;
  return {srcs, src, list, vs: vsList, title: o.title || dflt, dflt, total: src[2].length};
}
// Ten songs an image (15 past 40 songs), or everything on one. X takes four images a post, so 60 songs still fit.
const perPage = d => d.list.length > 40 ? 15 : 10;
const paged = d => S.share.pages !== 'one' && d.list.length > 10;
const pageCount = d => paged(d) ? Math.ceil(d.list.length / perPage(d)) : 1;
const weight = t => [...t].reduce((n, c) => { const p = c.codePointAt(0); return n + (p <= 4351 || (p >= 8192 && p <= 8205) || (p >= 8208 && p <= 8223) ? 1 : 2); }, 0);
function postText(d) {
  let out = (S.year === 'all' ? '' : S.year + '年 ') + d.title + '\n';
  for (const [i, s] of d.list.entries()) {
    const line = `\n${i + 1}. ${s.t}${d.vs ? ' / ' + gName(s.g) : ''}`;
    if (weight(out + line) > 280) break;
    out += line;
  }
  return out;
}
function vShare() {
  const d = shareData(), o = S.share, h = h1(L('Save as an image', '画像で保存'));
  if (!d) return `${h}<div class="card blank" style="margin-top:14px"><h2>${L('No ranking for ' + yearName() + ' yet', yearName() + 'の順位がまだありません')}</h2><p>${L('Rank one group and you can save it as an image here.', '1組でも順位をつけると、ここで画像にできます。')}</p><button class="btn main" data-a="view" data-id="rank">${L('Rank songs', '順位をつける')}</button></div>`;
  const f = (label, html) => `<div class="field"><span class="lb">${label}</span>${html}</div>`;
  return `${h}<div class="share"><div class="card prev"><div class="${paged(d) ? 'pages' : ''}">${Array.from({length: pageCount(d)}, (_, p) => `<canvas ${p ? '' : 'id="card"'} role="img" aria-label="${esc(d.title + ': ' + d.list.map((s, i) => `${i + 1} ${s.t}`).slice(paged(d) ? p * perPage(d) : 0, paged(d) ? (p + 1) * perPage(d) : 60).join(', '))}"></canvas>`).join('')}</div><p class="cap" id="cap"></p></div>
  <div class="card pane">
    <div class="field"><label for="src">${L('Ranking', '順位')}</label><select id="src" data-c="src">${d.srcs.map(x => `<option value="${esc(x[0])}" ${x === d.src ? 'selected' : ''}>${esc(x[1])}</option>`).join('')}</select></div>
    ${f(L('Songs', '何位まで'), seg('sn', [3, 5, 10, 20, 30, 40, 60].map(n => [n, n]), o.n, L('Songs', '何位まで')) + (d.total < o.n ? `<p class="small muted" style="margin-top:4px">${L(`Only ${d.total} ranked so far.`, `順位がついているのは${d.total}曲です。`)}</p>` : ''))}
    ${d.list.length > 10 ? f(L('Images', '枚数'), seg('pages', [['ten', L(`${perPage(d)} songs each (${Math.ceil(d.list.length / perPage(d))})`, `${perPage(d)}曲ずつ（${Math.ceil(d.list.length / perPage(d))}枚）`)], ['one', L('All on one', '1枚にまとめる')]], paged(d) ? 'ten' : 'one', L('Images', '枚数'))) : ''}
    ${f(L('Shape', 'サイズ'), seg('size', [['post', L('Post', '投稿用')], ['story', L('Story', 'ストーリー用')]], o.size, L('Shape', 'サイズ')))}
    ${f(L('Theme', 'テーマ'), seg('theme', [['dark', L('Dark', 'ダーク')], ['light', L('Light', 'ライト')]], o.theme, L('Theme', 'テーマ')))}
    <div class="field"><label for="title">${L('Title', 'タイトル')}</label><input type="text" id="title" data-i="title" maxlength="40" value="${esc(o.title || '')}" placeholder="${esc(d.dflt)}"></div>
    <div class="field"><label for="name">${L('Name (optional)', '名前（任意）')}</label><input type="text" id="name" data-i="name" maxlength="30" value="${esc(o.name)}" placeholder="@yourname"></div>
    <div class="field"><button class="btn main" data-a="png">${icon('download')}${L('Save', '保存')}</button></div>
    <div class="field"><label for="post">${L('Post text', '投稿文')}</label><textarea id="post" rows="8" data-i="post">${esc(postText(d))}</textarea>
      <div class="under" style="margin-top:6px"><button class="btn" data-a="copy">${icon('copy')}${L('Copy', 'コピー')}</button><span id="cnt" class="cnt small muted"></span></div></div>
  </div></div>`;
}

/* ---------- share image: the preview is the exported file. ---------- */
const imgCache = {};
const load = src => !src ? null : imgCache[src] ??= new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = '/media/' + src; });
const lum = h => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return c[0] * .2126 + c[1] * .7152 + c[2] * .0722; };
// The group's colour, moved toward the ink until the name reads at 4.5:1 on the box.
const mix = (a, t, k) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(t.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('');
function legible(h, box, dark) {
  for (let k = 0; k <= 1; k += .1) { const c = mix(h, dark ? '#ffffff' : '#000000', k), a = lum(c), b = lum(box); if ((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5) return c; }
  return dark ? '#ffffff' : '#000000';
}
let drawNo = 0;
async function draw() {
  const d = shareData(); if (!$('#card') || !d) return;
  const no = ++drawNo, dark = S.share.theme === 'dark', story = S.share.size === 'story';
  const ims = await Promise.all(d.list.map(s => load(s.j)));
  const icons = Object.fromEntries(await Promise.all(groups.map(async g => [g.slug, await load(g.img)])));
  // A canvas does not wait for web fonts by itself. Offline, the system font is used.
  const words = d.title + S.share.name + '全期間年位〜ほか組…0123456789' + d.list.map(s => s.t + gName(s.g)).join('');
  await Promise.race([Promise.all([700, 800].map(w => document.fonts.load(`${w} 20px "M PLUS Rounded 1c"`, words))).catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  if (no !== drawNo) return;
  const cvs = [...document.querySelectorAll('.prev canvas')], many = cvs.length > 1;
  cvs.forEach((cv, p) => paint(cv, p));
  $('#cap').textContent = `${cvs[0].width} × ${cvs[0].height}px` + (many ? L(`, ${cvs.length} images`, `、${cvs.length}枚`) : '');

  function paint(cv, page) {
  const per = perPage(d), n = many ? per : d.list.length;   // the first image; the others are plain lists
  const C = dark ? {bg:'#15122b', box:'#1e1940', line:'#2f2958', ink:'#f4f1ff', sub:'#a9a3c9', accent:'#7ce8c8', on:'#15122b', tab:'#2f2958', ti:'#f4f1ff'}
                 : {bg:'#f3f0fc', box:'#ffffff', line:'#ddd7f0', ink:'#1e1940', sub:'#6a6390', accent:'#0c7a63', on:'#ffffff', tab:'#1e1940', ti:'#ffffff'};
  const W = 1080, M = 48, IW = W - 2 * M, GAP = 16, x = cv.getContext('2d');
  const F = '"M PLUS Rounded 1c","Hiragino Sans","Noto Sans JP","Noto Sans CJK JP","Yu Gothic",sans-serif';
  const font = (w, s) => x.font = `${w} ${s}px ${F}`;
  const clip = (t, w) => { if (x.measureText(t).width <= w) return t; const c = [...t]; while (c.length && x.measureText(c.join('') + '…').width > w) c.pop(); return c.join('') + '…'; };
  const text = (t, px, py, w, s, col, o = {}) => { let z = s; for (font(o.w || 800, z); z > (o.min || s * .72) && x.measureText(t).width > w; font(o.w || 800, --z)); x.textAlign = o.a || 'left'; x.fillStyle = col; t = clip(t, w); x.fillText(t, px, py); return x.measureText(t).width; };
  // Titles break between words (the browser cuts katakana words too short, so those stay whole up to a ー), and get a little smaller before a word is split or one letter is left alone.
  const wrap = (t, w) => {
    const wide = q => x.measureText(q.trimEnd()).width > w, out = ['']; let split = false;
    const words = []; for (const {segment: q} of new Intl.Segmenter('ja', {granularity: 'word'}).segment(t)) { const p = words.at(-1); if (p && (/^[、。！？!?,.」』）)\]…ー〜~♡☆\sぁぃぅぇぉっゃゅょァィゥェォッャュョ]/.test(q) || /[（(「『\[]$/.test(p) || /[ァ-ヺ]$/.test(p) && /^[ァ-ヺ]/.test(q) || /[ァ-ヺー]$/.test(p) && /^[シジ]ョ/.test(q))) words[words.length - 1] += q; else words.push(q); }
    for (const q of words) { if (wide(q)) split = true; for (const p of wide(q) ? q : [q]) { if (out.at(-1) && wide(out.at(-1) + p)) out.push(''); out[out.length - 1] += p; } }
    return {l: out.map(q => q.trim()), split};
  };
  const fit = (t, w, s, max, min) => {
    let first; s = Math.floor(s);
    for (let z = s; z >= min; z--) { font(800, z); const {l, split} = wrap(t, w); if (l.length > max) continue; first ??= [l, z]; if (!split && (l.length === 1 || [...l.at(-1)].length > 2)) { if (z >= s * .66) return [l, z]; break; } }
    if (first) return first;
    font(800, min); const {l} = wrap(t, w); return [[...l.slice(0, max - 1), clip(l.slice(max - 1).join(''), w)], min];
  };
  const rr = (px, py, w, h, r) => { x.beginPath(); x.roundRect(px, py, w, h, r); };
  const box = (px, py, w, h, r = 20, edge = C.line, fill = C.box) => { rr(px, py, w, h, r); x.fillStyle = fill; x.fill(); x.lineWidth = 2; x.strokeStyle = edge; x.stroke(); };
  const art = (i, px, py, z, r) => { x.save(); rr(px, py, z, z, r); x.clip(); const im = ims[i]; if (im) { const k = Math.min(im.width, im.height); x.drawImage(im, (im.width - k) / 2, (im.height - k) / 2, k, k, px, py, z, z); } else { x.fillStyle = C.line; x.fillRect(px, py, z, z); text(d.list[i].t[0], px + z / 2, py + z / 2, z, z / 2, C.sub, {a:'center'}); } x.restore(); };
  const badge = (slug, cx, cy, r) => { const g = G[slug]; x.beginPath(); x.arc(cx, cy, r + Math.max(2, r * .16), 0, 7); x.fillStyle = g.color; x.fill(); x.save(); x.beginPath(); x.arc(cx, cy, r, 0, 7); x.clip(); x.fillStyle = '#fff'; x.fill(); if (icons[slug]) x.drawImage(icons[slug], cx - r, cy - r, 2 * r, 2 * r); x.restore(); };
  const tint = s => d.vs ? mix(C.box, G[s.g].color, dark ? .18 : .1) : C.box, rim = s => mix(C.line, G[s.g].color, .6);
  const who = (s, px, cy, w, z, on = C.box) => { badge(s.g, px + z * .6, cy, z * .5); text(gName(s.g), px + z * 1.55, cy, w - z * 1.55, z, legible(G[s.g].color, on, dark), {w:700}); };

  const num = (k, px, py, r) => { rr(px, py, r * 2, r * 2, r * .5); x.fillStyle = k === 1 ? C.accent : C.tab; x.fill(); text(String(k), px + r, py + r + 1, r * 1.7, r * 1.3, k === 1 ? C.on : C.ti, {a:'center'}); };
  const sub = (s, px, cy, w, z, on) => d.vs ? who(s, px, cy, w, z, on) : text(date(s), px, cy, w, z * .9, C.sub, {w:700});
  // Title and group beside a jacket, as big as the height allows.
  const block = (s, px, cy, w, h, most, on) => {
    const [l, z] = fit(s.t, w, Math.min(most, (h - 20) / 3.3), 2, 20), g = Math.max(17, Math.min(most, (h - 20) / 3.3) * .74), lh = z * 1.22, y1 = cy - (l.length * lh + g * 1.35) / 2 + lh / 2;
    l.forEach((t, i) => text(t, px, y1 + i * lh, w, z, C.ink)); sub(s, px, y1 + l.length * lh - lh / 2 + g * .85, w, g, on);
  };

  // How much room everything takes, then the canvas height.
  const big = n <= 10, m = Math.max(0, n - 3), headH = 176, foot = 52, min = headH + GAP * 2 + foot;
  const top = story ? 90 : 0, low = story ? 130 : 0;
  let H = story ? 1920 : 1350, P = big ? 520 : 400, cols = m > 5 ? 2 : 1;
  const roomFor = () => H - top - low - min - P - (m ? GAP + 20 : 0);
  if (m && roomFor() / Math.ceil(m / cols) < 70) { cols = 3; P = story ? 400 : 296; }
  const rows = Math.ceil(m / cols), cap = story ? 160 : 118;
  if (!story) H = big ? Math.min(1350, min + P + (m ? GAP + 20 + rows * cap : 0)) : Math.max(H, min + P + GAP + 20 + rows * 54);   // a long list gets a taller image, not tiny rows
  const rh = m ? Math.min(cap, roomFor() / rows) : 0;
  P += Math.max(0, Math.min(200, roomFor() - rows * rh));
  cv.width = W; cv.height = H; cv.className = story ? 'tall' : '';
  x.textBaseline = 'middle'; x.fillStyle = C.bg; x.fillRect(0, 0, W, H);

  // Header
  const name = S.share.name.trim(), rw = name ? 300 : 0;
  let hx = M;
  if (!d.vs) { badge(d.src[0], M + 50, top + 84, 46); hx = M + 124; }
  text((S.year === 'all' ? '全期間' : `${S.year}年`) + (many ? `　${page * per + 1}〜${Math.min(page * per + per, d.list.length)}位` : ''), hx, top + 48, 600, 30, C.accent);
  text(d.title, hx, top + 110, W - hx - M - rw, 58, C.ink, {min:28});
  if (name) text(name, W - M, top + 112, rw - 20, 32, C.sub, {a:'right', w:700});
  let y = top + headH + GAP + 4;

  // The images after the first
  if (page) {
    const part = d.list.slice(page * per, page * per + per), nr = per > 10 ? 8 : 5, nc = part.length > nr ? 2 : 1, y0 = top + headH + GAP + 4;
    const cw = (IW - (nc - 1) * GAP) / nc, ch = (H - low - foot - y0 - (nr - 1) * GAP) / nr;
    part.forEach((s, k) => {
      const i = page * per + k, px = M + Math.floor(k / nr) * (cw + GAP), py = y0 + k % nr * (ch + GAP), z = Math.min(ch - 24, cw * .36), tx = px + 12 + z + 16;
      box(px, py, cw, ch, 20, rim(s), tint(s)); art(i, px + 12, py + (ch - z) / 2, z, 12); num(i + 1, px + 18, py + (ch - z) / 2 + 6, 24);
      block(s, tx, py + ch / 2, px + cw - 14 - tx, ch, 38, tint(s));
    });
    return;
  }

  // Songs per group
  const by = Object.entries(d.list.reduce((o, s) => (o[s.g] = (o[s.g] || 0) + 1, o), {})).sort((a, b) => b[1] - a[1]);
  // 1, 2, 3
  const W1 = n === 1 ? IW : big ? 540 : 520, RX = M + W1 + GAP, RW = IW - W1 - GAP, s1 = d.list[0];
  box(M, y, W1, P, 24, rim(s1), tint(s1));
  if (P >= 380) {   // jacket on top, title across the card
    const z = Math.min(W1 - 40, P - 162), px = M + (W1 - z) / 2, mid = y + 16 + z + (P - 16 - z) / 2;
    let [l, fs] = fit(s1.t, W1 - 40, 50, 1, 35); if (l[0] !== s1.t.trim()) [l, fs] = fit(s1.t, W1 - 40, 38, 2, 24);
    const g = 34, lh = fs * 1.2, y1 = mid - (l.length * lh + g * 1.3) / 2 + lh / 2, gy = y1 + l.length * lh - lh / 2 + g * .8;
    art(0, px, y + 16, z, 16); num(1, px + 12, y + 28, 38);
    l.forEach((t, i) => text(t, M + W1 / 2, y1 + i * lh, W1 - 40, fs, C.ink, {a:'center'}));
    if (d.vs) { font(700, g); const tw = Math.min(W1 - 60, x.measureText(gName(s1.g)).width + g * 1.55); who(s1, M + (W1 - tw) / 2, gy, tw + 4, g, tint(s1)); } else text(date(s1), M + W1 / 2, gy, W1, 28, C.sub, {a:'center', w:700});
  } else {
    const z = P - 60, tx = M + 16 + z + 18;
    art(0, M + 16, y + (P - z) / 2, z, 16); num(1, M + 26, y + (P - z) / 2 + 10, 32);
    block(s1, tx, y + P / 2, M + W1 - 14 - tx, P, 46, tint(s1));
  }
  const split = big && d.vs && by.length > 1 && n > 3, two = Math.min(2, n - 1), dh = split ? 190 : 0;
  const bh = two ? (P - (two - 1) * GAP - (split ? dh + GAP : 0)) / two : 0;
  for (let i = 1; i <= two; i++) {
    const by0 = y + (i - 1) * (bh + GAP), z = Math.min(bh - 24, RW * .36), s = d.list[i], tx = RX + 12 + z + 16;
    box(RX, by0, RW, bh, 20, rim(s), tint(s)); art(i, RX + 12, by0 + (bh - z) / 2, z, 12); num(i + 1, RX + 18, by0 + (bh - z) / 2 + 6, 22);
    block(s, tx, by0 + bh / 2, RX + RW - 12 - tx, bh, 38, tint(s));
  }
  if (split) {   // songs per group, as one bar
    const dy = y + P - dh, bw = RW - 36; let bx = RX + 18; box(RX, dy, RW, dh); x.save(); rr(bx, dy + 20, bw, 30, 10); x.clip();
    by.forEach(([g, k], i) => { const w = bw * k / d.list.length; x.fillStyle = G[g].color; x.fillRect(bx, dy + 20, w - (i < by.length - 1 ? 4 : 0), 30); bx += w; }); x.restore();
    const show = by.slice(0, by.length > 6 ? 5 : 6), col = bw / 2;
    show.forEach(([g, k], i) => { const px = RX + 18 + (i % 2) * col, py = dy + 80 + (i >> 1) * 36, w = col - (i % 2 ? 0 : 14); badge(g, px + 13, py, 11); text(gName(g), px + 34, py, w - 60, 18, C.ink, {w:700, min:11}); text(String(k), px + w, py, 26, 20, C.ink, {a:'right'}); });
    if (by.length > 6) text(`ほか${by.length - 5}組`, RX + 18 + col + 34, dy + 152, col - 40, 18, C.sub, {w:700});
  }
  y += P + GAP;

  // 4 and below
  if (m) {
    box(M, y, IW, rows * rh + 20);
    const cw = (IW - 24) / cols;
    for (let i = 3; i < n; i++) {
      const c = Math.floor((i - 3) / rows), k = (i - 3) % rows, px = M + 12 + c * cw, cy = y + 10 + k * rh + rh / 2, s = d.list[i];
      const nw = cols === 3 ? 44 : 64, z = rh - (rh > 70 ? 16 : 8), tx = px + nw + z + 12, tw = cw - nw - z - 20;
      if (k) { x.fillStyle = C.line; x.fillRect(px + 6, cy - rh / 2, cw - 12, 1.5); }
      text(String(i + 1), px + nw / 2, cy + 1, nw - 8, Math.min(34, rh * .46), C.ink, {a:'center'});
      art(i, px + nw, cy - z / 2, z, z * .16);
      if (rh >= 90) block(s, tx, cy, tw, rh, 36, C.box);
      else { text(s.t, tx, cy - rh * .2, tw, rh * .43, C.ink, {min: rh * .26}); sub(s, tx, cy + rh * .25, tw, rh * .33, C.box); }
    }
  }
  }
}
function count() { const t = $('#post'), c = $('#cnt'); if (!t) return; const n = weight(t.value); c.textContent = L(`X: ${n} of 280`, `X：${n} / 280`) + (n > 280 ? L(', too long', '（長すぎます）') : ''); c.classList.toggle('bad', n > 280); }

/* ---------- render ---------- */
const open = {};
let playing = null, drag = null, busy = false;
const audio = new Audio();
audio.onended = () => { playing = null; render(); };
audio.onerror = () => { if (playing) { playing = null; toast(L('That preview did not load. Check your connection.', '試聴を読み込めませんでした。接続を確認してください。')); render(); } };
const stop = () => { playing = null; audio.pause(); };
let tt; function toast(m) { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('#toast').textContent = '', 3500); }

async function savePng() {
  await draw();
  const cvs = [...document.querySelectorAll('.prev canvas')];
  for (const [i, cv] of cvs.entries()) {
    const l = document.createElement('a'); l.href = URL.createObjectURL(await new Promise(r => cv.toBlob(r)));
    l.download = `kyokusen-${S.year}${cvs.length > 1 ? '-' + (i + 1) : ''}.png`; l.click();
    setTimeout(() => URL.revokeObjectURL(l.href), 5000);
    if (i < cvs.length - 1) await new Promise(r => setTimeout(r, 300));   // browsers drop downloads fired together
  }
  toast(cvs.length > 1 ? L(`${cvs.length} images saved`, `画像を${cvs.length}枚保存しました`) : L('Image saved', '画像を保存しました'));
}
function render() {
  const f = document.activeElement, fk = f?.dataset?.a ? `[data-a="${f.dataset.a}"][data-id="${CSS.escape(f.dataset.id || '')}"]` : f?.dataset?.c ? `[data-c="${f.dataset.c}"][value="${CSS.escape(f.value)}"],#${f.id || 'none'}` : null;
  document.documentElement.lang = S.lang;
  const listTop = $('.groups ul')?.scrollTop;
  $('#top').innerHTML = `<div class="brand">キョクセン</div><nav aria-label="${L('Main', 'メニュー')}">${[['rank', 'list-ol', L('Rank', '順位')], ['vs', 'music', 'VS'], ['share', 'image', L('Image', '画像')]].map(([v, i, t]) => `<button data-a="view" data-id="${v}" ${S.view === v ? 'aria-current="page"' : ''}>${icon(i)}${t}</button>`).join('')}</nav>
    <div class="right"><label class="small" for="year">${L('Released', '発売年')}</label><select id="year" data-c="year">${[...years, 'all'].map(y => `<option value="${y}" ${y === S.year ? 'selected' : ''}>${y === 'all' ? L('All years', '全期間') : L(y, y + '年')}</option>`).join('')}</select>
    <button class="lang" data-a="lang" lang="${S.lang === 'ja' ? 'en' : 'ja'}">${S.lang === 'ja' ? 'EN' : '日本語'}</button></div>`;
  $('#app').innerHTML = !groups.length ? `<div class="card blank boot"><h2>${L('No groups yet', 'グループがまだありません')}</h2><p>${L('Add a group to get its songs.', 'グループを追加すると、曲が並びます。')}</p><button class="btn main" data-a="addgroup">${L('Add a group', 'グループを追加')}</button></div>`
    : !songs.length ? `<div class="card blank boot"><h2>${L('No songs yet', '曲がまだありません')}</h2><p>${L(`Get the songs of your ${groups.length} groups. It takes about a minute.`, `${groups.length}組の曲を取得します。1分ほどかかります。`)}</p><button class="btn main" data-a="update">${L('Get songs', '曲を取得')}</button></div>`
    : {rank: vRank, vs: vVS, share: vShare}[S.view]();
  const cur = $('.groups [aria-current]'); if (cur) { const u = cur.closest('ul'); u.scrollLeft = cur.offsetLeft - u.offsetLeft - 40; if (listTop) u.scrollTop = listTop; }
  if ($('#card')) { draw(); count(); }
  if (fk) document.querySelector(fk)?.focus({preventScroll: true});
  save();
}

/* ---------- actions ---------- */
const setRank = (g, l) => { Y().rank[g] = l; };
const move = (id, to) => { const l = rankOf(S.group), i = l.indexOf(id); l.splice(i, 1); l.splice(to, 0, id); setRank(S.group, l); };
// The group list keeps its own order; groups that are not in it yet go last.
const sortGroups = () => { const at = g => { const i = (S.order || []).indexOf(g.slug); return i < 0 ? 1e6 : i; }; groups.sort((a, b) => at(a) - at(b)); };
const moveGroup = (slug, to) => { const l = groups.map(g => g.slug); l.splice(l.indexOf(slug), 1); l.splice(to, 0, slug); S.order = l; sortGroups(); };
const A = {
  view: v => { S.view = v; stop(); scrollTo(0, 0); },
  lang: () => S.lang = S.lang === 'ja' ? 'en' : 'ja',
  group: g => { S.group = g; stop(); },
  allyears: () => S.year = 'all',
  add: id => setRank(S.group, [...rankOf(S.group), id]),
  unrank: id => setRank(S.group, rankOf(S.group).filter(x => x !== id)),
  up: id => move(id, rankOf(S.group).indexOf(id) - 1),
  down: id => move(id, rankOf(S.group).indexOf(id) + 1),
  clear: () => { if (confirm(L('Clear this group\'s ranking?', 'このグループの順位を消しますか？'))) setRank(S.group, []); },
  out: id => { S.over[id] = 'out'; for (const y of Object.values(S.by)) for (const g in y.rank) y.rank[g] = y.rank[g].filter(x => x !== id); toast(L('Left out', '外しました')); },
  in: id => { S.over[id] = 'in'; toast(L('Added to the unranked songs', '「まだ順位なし」に追加しました')); },
  inall: k => inYear(S.group).filter(s => isOut(s.id) && kindOf(s.id) === k).forEach(s => S.over[s.id] = 'in'),
  vsb: id => S.vsOn[id] = !inVS(id),
  vsgroup: g => { const o = Y().vs; o.off = o.off.includes(g) ? o.off.filter(x => x !== g) : [...o.off, g]; },
  theme: t => S.share.theme = t,
  play: id => { if (playing === id) return stop(); playing = id; audio.src = byId[id].p; audio.play().catch(() => {}); },
  vsn: n => Y().vs.n = +n,
  vsper: n => Y().vs.per = +n,
  undo: () => { const i = runVS().last; if (i >= 0) Y().vs.answers.splice(i, 1); },
  restart: () => { if (confirm(L('Start VS over? Your picks are cleared.', 'VSを最初からやり直しますか？選んだ結果は消えます。'))) Y().vs.answers = []; },
  toshare: () => { S.share.src = 'vs'; S.share.n = [3, 5, 10, 20, 30, 40, 60].find(n => n >= runVS().size) || 60; A.view('share'); },
  sn: n => S.share.n = +n,
  pages: v => S.share.pages = v,
  size: v => S.share.size = v,
};
function pick(id) {
  const {ask} = runVS(); if (busy || !ask || !ask.includes(id)) return;
  busy = true; stop();
  document.querySelectorAll('.side').forEach((el, i) => el.classList.toggle('lost', ask[i] !== id));
  setTimeout(() => { Y().vs.answers.push([id, ask.find(x => x !== id)]); busy = false; document.activeElement?.blur(); render(); }, matchMedia('(prefers-reduced-motion:reduce)').matches ? 0 : 180);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const a = b.dataset.a;
  if (a === 'pick') return pick(b.dataset.id);
  if (a === 'addgroup') return addGroup();
  if (a === 'editgroup') return editGroup(b.dataset.id);
  if (a === 'update') return updateSongs();
  if (a === 'png') return savePng();
  if (a === 'copy') { const t = $('#post'); return navigator.clipboard.writeText(t.value).catch(() => { t.select(); document.execCommand('copy'); }).then(() => toast(L('Text copied', 'コピーしました'))); }
  if (A[a]) { A[a](b.dataset.id); render(); }
});
document.addEventListener('change', e => {
  const c = e.target.dataset.c; if (!c) return; const v = e.target.value;
  if (c === 'year') { S.year = v; stop(); }
  if (c === 'src') S.share.src = v;
  render();
});
document.addEventListener('input', e => {
  const i = e.target.dataset.i; if (!i) return;
  if (i !== 'post') { S.share[i] = e.target.value; $('#post').value = postText(shareData()); draw(); save(); }
  count();
});
document.addEventListener('keydown', e => {
  const g = e.altKey && e.target.closest?.('[data-a=group]'), step = {ArrowUp: -1, ArrowDown: 1}[e.key];
  if (g && step) {
    e.preventDefault();
    const to = groups.findIndex(x => x.slug === g.dataset.id) + step;
    if (to >= 0 && to < groups.length) { moveGroup(g.dataset.id, to); render(); document.activeElement.scrollIntoView({block: 'nearest'}); }
    return;
  }
  if (S.view !== 'vs' || e.target.matches('input,select,textarea') || $('#dlg').open || e.ctrlKey || e.metaKey || e.altKey) return;
  const i = {ArrowLeft: 0, ArrowRight: 1}[e.key], {ask} = runVS();
  if (i != null && ask) { e.preventDefault(); pick(ask[i]); }
});
// Songs in a ranking and groups in the list are dragged the same way, each within its own list.
const dropOn = e => { const r = e.target.closest?.('[data-drag]'); return drag && r && (r.dataset.list || '') === drag.list ? r : null; };
const placeOf = id => drag.list ? groups.findIndex(g => g.slug === id) : rankOf(S.group).indexOf(id);
const unmark = () => document.querySelectorAll('.over,.after').forEach(x => x.classList.remove('over', 'after'));
document.addEventListener('dragstart', e => { const r = e.target.closest?.('[data-drag]'); if (!r) return; drag = {id: r.dataset.drag, list: r.dataset.list || ''}; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', drag.id); r.classList.add('drag'); });
for (const t of ['dragenter', 'dragover']) document.addEventListener(t, e => { const r = dropOn(e); unmark(); if (r) { e.preventDefault(); r.classList.add(placeOf(r.dataset.drag) > placeOf(drag.id) ? 'after' : 'over'); } });
document.addEventListener('drop', e => { const r = dropOn(e); if (!r) return; e.preventDefault(); (drag.list ? moveGroup : move)(drag.id, placeOf(r.dataset.drag)); drag = null; render(); });
document.addEventListener('dragend', () => { drag = null; unmark(); document.querySelectorAll('.drag').forEach(x => x.classList.remove('drag')); });

function openDialog(html) {
  const d = $('#dlg'); d.innerHTML = html; d.oncancel = null; d.showModal();
  return {d, msg: (t, bad) => { $('#msg').textContent = t; $('#msg').classList.toggle('bad', !!bad); }, lock: on => { d.oncancel = on ? e => e.preventDefault() : null; d.querySelectorAll('button,input').forEach(b => b.disabled = on); }};
}
const cancelBtn = () => `<button class="btn" type="button" id="no">${L('Cancel', 'キャンセル')}</button>`;

function addGroup() {
  const {d, msg, lock} = openDialog(`<form><h2>${L('Add a group', 'グループを追加')}</h2><label for="url" class="small">${L('Artist page link (TuneCore or Apple Music)', 'アーティストページのリンク（TuneCoreかApple Music）')}</label>
    <input type="text" id="url" placeholder="https://" autocomplete="off"><p id="msg" class="small muted" role="status">${L('All of the group\'s songs are added.', 'グループの曲をまとめて追加します。')}</p>
    <div>${cancelBtn()}<button class="btn main">${L('Add', '追加')}</button></div></form>`);
  $('#no').onclick = () => d.close();
  $('#url').focus();
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const link = $('#url').value;
    lock(true); msg(L('Getting the songs…', '曲を取得しています…'));
    try {
      await flush();
      const {slug} = await api('POST', '/groups', {link});
      await reload();
      S.group = slug; S.view = 'rank'; d.close(); render(); toast(L(`Added ${gName(slug)}`, `${gName(slug)}を追加しました`));
    } catch (err) { lock(false); msg(errText(err), true); $('#url').focus(); }
  };
}

function editGroup(slug) {
  const g = G[slug], {d, msg, lock} = openDialog(`<form><h2>${L('Edit group', 'グループを編集')}</h2><label for="gname" class="small">${L('Name', '名前')}</label><input type="text" id="gname" maxlength="60" value="${esc(g.name)}">
    <label for="gcolor" class="small">${L('Colour', 'カラー')}</label><span class="swatch"><input type="color" id="gcolor" value="${esc(g.color)}"></span>
    <label for="more" class="small">${L('Songs missing? Add another artist page', '足りない曲があるとき：別のアーティストページのリンク')}</label><input type="text" id="more" placeholder="https://" autocomplete="off"><p id="msg" class="small" role="status"></p>
    <div><button class="btn danger" type="button" id="del">${L('Remove', '削除')}</button>${cancelBtn()}<button class="btn main">${L('Save', '保存')}</button></div></form>`);
  $('#no').onclick = () => d.close();
  const run = async f => { lock(true); try { await flush(); await f(); await reload(); d.close(); render(); } catch (err) { lock(false); msg(errText(err), true); } };
  $('#del').onclick = () => { if (confirm(L(`Remove ${g.name}, its songs and its ranking?`, `${g.name}の曲と順位を削除しますか？`))) { stop(); run(() => api('DELETE', '/groups/' + encodeURIComponent(slug))); } };
  d.querySelector('form').onsubmit = e => { e.preventDefault(); const name = $('#gname').value.trim(), color = $('#gcolor').value; if (!name) return msg(L('Enter a name.', '名前を入れてください。'), true); const link = $('#more').value.trim(), path = '/groups/' + encodeURIComponent(slug), before = songs.length;
    if (link) msg(L('Getting the songs…', '曲を取得しています…'));
    run(async () => { if (link) await api('POST', path + '/links', {link}); await api('PUT', path, {name, color}); }).then(() => { if (link && !d.open) toast(L(`${songs.length - before} songs added`, `${songs.length - before}曲を追加しました`)); }); };
}

// The dialog stays open on purpose: a ranking change during an update could be overwritten by it.
async function updateSongs() {
  const {d, msg} = openDialog(`<h2>${L('Updating songs', '曲を更新しています')}</h2><div class="bar" style="margin-top:14px"><i style="width:0"></i></div><p id="msg" class="small muted" role="status"></p><form><div><button class="btn" type="button" id="no">${L('Stop', '中止')}</button></div></form>`);
  let stopped = false; const failed = [], before = new Set(songs.map(s => s.id));
  d.oncancel = e => { e.preventDefault(); stopped = true; };
  $('#no').onclick = e => { stopped = true; e.target.disabled = true; };
  try {
    await flush();
    for (const [i, g] of groups.entries()) {
      if (stopped) break;
      msg(`${g.name}（${i + 1} / ${groups.length}）`);
      try { await api('POST', `/groups/${encodeURIComponent(g.slug)}/scan`); } catch (e) { if (e.message === 'offline') throw e; failed.push(g.name); }
      d.querySelector('.bar i').style.width = (i + 1) / groups.length * 100 + '%';
    }
    await reload();
  } catch (e) { d.oncancel = null; msg(errText(e), true); $('#no').disabled = false; $('#no').textContent = L('Close', '閉じる'); $('#no').onclick = () => d.close(); return; }
  const added = songs.filter(s => !before.has(s.id)).length;
  d.close(); render();
  toast(failed.length ? L('Could not update: ', '更新できませんでした：') + failed.join(L(', ', '、')) : added ? L(`${added} new songs`, `新しい曲が${added}曲あります`) : L('Up to date', '新しい曲はありません'));
}
document.addEventListener('toggle', e => { if (e.target.dataset?.d) open[e.target.dataset.d] = e.target.open; }, true);

reload().then(render).catch(e => {
  $('#app').innerHTML = `<div class="card blank boot"><h2>${L('Could not open your songs', '曲を読み込めませんでした')}</h2><p>${esc(errText(e))}</p><button class="btn main" onclick="location.reload()">${L('Try again', 'もう一度')}</button></div>`;
});
