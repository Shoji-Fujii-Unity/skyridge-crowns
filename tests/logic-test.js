/* 天嶺の二冠 ― ロジック検証（ブラウザ不要）
 *   node tests/logic-test.js [試行数]
 * index.html からルール本体（__RULES_START__ 〜 __RULES_END__）を抽出して検証する。
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const here = path.dirname(url.fileURLToPath(import.meta.url));
const htmlPath = path.join(here, '..', 'index.html');
const html = fs.readFileSync(htmlPath, 'utf8');
const m = html.match(/\/\*__RULES_START__\*\/([\s\S]*?)\/\*__RULES_END__\*\//);
if (!m) { console.error('RULES ブロックが見つかりません'); process.exit(1); }
const RULES = new Function(m[1] + '\nreturn RULES;')();

const R = RULES, P = R.P, E = R.E;
const GAMES = Math.max(1, parseInt(process.argv[2] || '30', 10));
const DIFFONLY = process.env.DIFFONLY || null;
let fails = 0, checks = 0;
function ok(cond, label, extra) {
  checks++;
  if (!cond) { fails++; console.log('  ✗ ' + label + (extra ? ' :: ' + extra : '')); }
}
function section(name) { console.log('\n■ ' + name); }

/* ---------- 1. マップ生成 ---------- */
section('マップ生成（全ステージ／対称性・到達性・兵科制約）');
for (const st of R.STAGES) {
  for (let s = 0; s < 12; s++) {
    const seed = st.rand ? (1000 + s * 7919) : R.seedOf(st.key + s);
    const S = R.createState({ stage: st.key, rnd: R.mulberry(seed) });
    const c = S.cols - 1;
    const probs = R.problems(S);
    ok(probs.length === 0, `${st.key}#${s} 盤面の不変条件`, JSON.stringify(probs.slice(0, 3)));
    const mp = R.mapProblems(S.tiles, S.cols, S.basePos);
    ok(mp.length === 0, `${st.key}#${s} マップ問題なし`, JSON.stringify(mp.slice(0, 3)));
    // 180度回転対称
    let sym = true, hRange = true, water = 0, vill = 0, shrine = 0, maxH = 0;
    for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) {
      const a = S.tiles[y][x], b = S.tiles[c - y][c - x];
      if (a.t !== b.t || a.h !== b.h) sym = false;
      if (a.h < 0 || a.h > R.MAX_H) hRange = false;
      maxH = Math.max(maxH, a.h);
      if (a.t === 'water') water++;
      if (a.t === 'village') vill++;
      if (a.t === 'shrine') shrine++;
    }
    ok(sym, `${st.key}#${s} 180度回転対称`);
    ok(hRange, `${st.key}#${s} 高さは 0..${R.MAX_H}`);
    ok(vill >= 2, `${st.key}#${s} 村が2つ以上`, 'vill=' + vill);
    ok(shrine >= 1, `${st.key}#${s} 望楼が1つ以上`, 'shrine=' + shrine);
    ok(water >= 0, `${st.key}#${s} 水の集計`);
    ok(S.baseHp.p === st.baseHp && S.baseHp.e === st.baseHp, `${st.key}#${s} 本営HP`);
    ok(S.cap === st.cap, `${st.key}#${s} 兵数上限`);
    ok(maxH >= 2, `${st.key}#${s} 高低差がある（max=${maxH}）`);
    // 本営の位置と所属
    const bp = S.tiles[S.basePos.p.y][S.basePos.p.x], be = S.tiles[S.basePos.e.y][S.basePos.e.x];
    ok(bp.t === 'base' && bp.owner === P, `${st.key}#${s} 自軍本営`);
    ok(be.t === 'base' && be.owner === E, `${st.key}#${s} 敵本営`);
    // 初期兵の合法性
    const ini = R.unitsOf(S, P).concat(R.unitsOf(S, E));
    ok(ini.length === 6, `${st.key}#${s} 初期兵6`, 'n=' + ini.length);
    for (const u of ini) {
      const tl = S.tiles[u.y][u.x];
      ok(tl.t !== 'water', `${st.key}#${s} 初期兵が水の上にいない`);
      ok(!(R.TYPES[u.type].noMountain && tl.t === 'mountain'), `${st.key}#${s} 騎兵が山にいない`);
    }
  }
}

/* ---------- 2. 高低差の移動 ---------- */
section('高低差の移動ルール（崖・登坂コスト）');
{
  const S = R.createState({ stage: 'canyon', rnd: R.mulberry(7) });
  // 2段差の隣接ペアを探す
  let pair = null;
  for (let y = 0; y < S.rows && !pair; y++) for (let x = 0; x < S.cols && !pair; x++) {
    const h = S.tiles[y][x].h;
    if (S.tiles[y][x].t === 'water') continue;
    for (const d of R.DIR4) {
      const nx = x + d[0], ny = y + d[1];
      if (!R.inB(S, nx, ny) || S.tiles[ny][nx].t === 'water') continue;
      if (Math.abs(S.tiles[ny][nx].h - h) >= 2) { pair = { x, y, nx, ny }; break; }
    }
  }
  ok(!!pair, '峡谷に2段差（崖）が存在する');
  if (pair) {
    const mkU = (type) => ({ id: -1, side: P, type, x: pair.x, y: pair.y, hp: 10, moved: false, acted: false });
    const cHo = R.costBetween(S, P, 'ho', pair.x, pair.y, pair.nx, pair.ny);
    const cMi = R.costBetween(S, P, 'mi', pair.x, pair.y, pair.nx, pair.ny);
    ok(!isFinite(cHo), '崖は歩兵が越えられない');
    ok(isFinite(cMi), '崖は山岳兵だけ越えられる');
    const cHoBack = R.costBetween(S, P, 'ho', pair.nx, pair.ny, pair.x, pair.y);
    ok(!isFinite(cHoBack), '崖は下りでも越えられない');
  }
  // 1段差の登坂コスト
  const flat = [];
  for (let y = 0; y < S.rows; y++) for (let x = 0; x < S.cols; x++) {
    if (S.tiles[y][x].t !== 'plain') continue;
    for (const d of R.DIR4) {
      const nx = x + d[0], ny = y + d[1];
      if (!R.inB(S, nx, ny) || S.tiles[ny][nx].t !== 'plain') continue;
      const dh = S.tiles[ny][nx].h - S.tiles[y][x].h;
      if (dh === 1) flat.push({ x, y, nx, ny });
    }
  }
  if (flat.length) {
    const p = flat[0];
    const c1 = R.costBetween(S, P, 'ho', p.x, p.y, p.nx, p.ny);
    const ck = R.costBetween(S, P, 'ki', p.x, p.y, p.nx, p.ny);
    const cm = R.costBetween(S, P, 'mi', p.x, p.y, p.nx, p.ny);
    ok(c1 === 2, '歩兵の上りは +1', 'cost=' + c1);
    ok(ck === 3, '騎兵の上りは +2', 'cost=' + ck);
    ok(cm === 1, '山岳兵は上りでも +0', 'cost=' + cm);
    const dwn = R.costBetween(S, P, 'ho', p.nx, p.ny, p.x, p.y);
    ok(dwn === 1, '下りは追加コストなし', 'cost=' + dwn);
  } else ok(true, '（1段差の隣接平地が無いステージ）');

  // 山岳兵は山を移動1で歩ける／騎兵は山に入れない
  const S2 = R.createState({ stage: 'spires', rnd: R.mulberry(11) });
  let mt = null;
  for (let y = 0; y < S2.rows && !mt; y++) for (let x = 0; x < S2.cols && !mt; x++) {
    if (S2.tiles[y][x].t !== 'mountain') continue;
    for (const d of R.DIR4) {
      const nx = x + d[0], ny = y + d[1];
      if (!R.inB(S2, nx, ny) || S2.tiles[ny][nx].t === 'water') continue;
      if (Math.abs(S2.tiles[ny][nx].h - S2.tiles[y][x].h) > 1) continue;
      mt = { x, y, nx, ny }; break;
    }
  }
  if (mt) {
    const cm = R.costBetween(S2, P, 'mi', mt.x, mt.y, mt.nx, mt.ny);
    ok(cm === 1, '山岳兵の山移動コストは1', 'cost=' + cm);
    ok(!isFinite(R.costBetween(S2, P, 'ki', mt.x, mt.y, mt.nx, mt.ny)), '騎兵は山に入れらない');
  }
}

/* ---------- 3. 射線 ---------- */
section('射線（视线）と見晴らし');
{
  const mkRow = (hs) => hs.map((h) => ({ t: h <= 0 ? 'water' : (h >= 3 ? 'mountain' : 'plain'), h, owner: null }));
  const S = { cols: 3, rows: 3, tiles: [mkRow([1, 1, 1]), mkRow([1, 4, 1]), mkRow([1, 1, 1])], basePos: { p: { x: 0, y: 0 }, e: { x: 2, y: 2 } }, baseHp: { p: 1, e: 1 }, units: [] };
  ok(R.hasLos(S, 0, 1, 2, 1) === false, '間の高い山（h4）は射線を遮る');
  const S1b = JSON.parse(JSON.stringify(S));
  S1b.tiles[1][1].h = 3;
  ok(R.hasLos(S1b, 0, 1, 2, 1) === true, '2段高いだけ（h3）は遮らない');
  const S2 = JSON.parse(JSON.stringify(S));
  S2.tiles[1][1].h = 2;
  ok(R.hasLos(S2, 0, 1, 2, 1) === true, '高さ2は射手と同等なので遮らない');
  // 見晴らし：高さ3以上にいる弓兵は射程+1
  const S3 = { cols: 4, rows: 1, tiles: [[
    { t: 'plain', h: 3, owner: null }, { t: 'plain', h: 3, owner: null },
    { t: 'plain', h: 1, owner: null }, { t: 'plain', h: 1, owner: null }]],
    basePos: { p: { x: 0, y: 0 }, e: { x: 3, y: 0 } }, baseHp: { p: 10, e: 10 }, units: [] };
  const u = { id: 1, side: P, type: 'yu', x: 0, y: 0, hp: 16 };
  ok(R.rangeOf(S3, u, 0, 0) === 3, '見晴らしで弓兵の射程+1', 'r=' + R.rangeOf(S3, u, 0, 0));
  ok(R.rangeOf(S3, u, 3, 0) === 2, '低所では射程2のまま');
}

/* ---------- 4. 戦闘計算 ---------- */
section('戦闘計算（高みボーナス・防御・下限）');
{
  const S = {
    cols: 2, rows: 2,
    tiles: [[{ t: 'plain', h: 0, owner: null }, { t: 'plain', h: 3, owner: null }],
            [{ t: 'forest', h: 1, owner: null }, { t: 'mountain', h: 3, owner: null }]],
    basePos: { p: { x: 0, y: 0 }, e: { x: 1, y: 1 } }, baseHp: { p: 40, e: 40 },
    turn: 1, units: [{ id: 1, side: P, type: 'ho', x: 0, y: 0, hp: 20 }]
  };
  const u = S.units[0], hi = { kind: 'unit', u: { id: 2, side: E, type: 'ho', x: 1, y: 1, hp: 20 } };
  const lo = { kind: 'unit', u: { id: 3, side: E, type: 'ho', x: 0, y: 1, hp: 20 } };
  const dHi = R.dmgOf(S, u, hi), dLo = R.dmgOf(S, u, lo);
  ok(dLo > dHi, '高い位置の敵には与ダメージが減る', `${dLo} vs ${dHi}`);
  const up = R.heightPct(S, { type: 'ki', x: 1, y: 1 }, 0, 0);
  ok(up > 20, '騎兵の下り突撃は高みボーナス以上', 'pct=' + up);
  ok(R.heightMul(S, { type: 'ho', x: 0, y: 0 }, 1, 1) >= 0.80 - 1e-9, '高さ倍率は 0.80 以上');
  ok(R.heightMul(S, { type: 'ki', x: 1, y: 1 }, 0, 0) <= 1.40 + 1e-9, '高さ倍率は 1.40 以下（騎兵）');
  // ダメージは必ず 1 以上
  const tank = { kind: 'unit', u: { id: 4, side: E, type: 'ya', x: 1, y: 1, hp: 34 } };
  const weak = { id: 9, side: P, type: 'yu', x: 0, y: 0, hp: 1 };
  ok(R.dmgOf(S, weak, tank) >= 1, '与ダメは最低1');
  ok(R.rollDmg(S, weak, tank, () => 0) >= 1, '目地ロールでも最低1');
  // 兵科相性
  ok(R.CNT.ya.ki > R.CNT.ya.ho, '槍兵は騎兵に強い');
  ok(R.CNT.ki.ya < 1, '騎兵は槍兵に弱い');
  ok(R.CNT.mi.ki > 1 && R.CNT.mi.ya < 1, '山岳兵は騎兵に強く槍兵に弱い');
  // 長期化で強くなる
  const S4 = { turn: 1, baseHp: { p: 40, e: 40 }, tiles: S.tiles, units: [u], basePos: S.basePos, cols: 2, rows: 2 };
  const b = { kind: 'base', side: E, x: 1, y: 1 };
  const d1 = R.dmgOf(S4, u, b);
  S4.turn = 25;
  ok(R.dmgOf(S4, u, b) > d1, '本営ダメージはターン経過で増える');
  ok(R.siegeMul({ turn: 13 }) === 2 && R.siegeMul({ turn: 12 }) === 1, '13ターン目で本営ダメ2倍');
  ok(R.rampMul({ turn: 30 }) === 1 && R.rampMul({ turn: 100 }) <= R.RAMP_MAX, '消耗増加は単調で上限付き');
}

/* ---------- 5. 採用と収入 ---------- */
section('採用・収入');
{
  const S = R.createState({ stage: 'river', rnd: R.mulberry(3) });
  const spots = R.legalSummon(S, P, 'ho');
  ok(spots.length >= 1, '徴兵場所が存在する', 'n=' + spots.length);
  S.coins.p = 0;
  const bad = R.trySummon(S, P, 'ho', spots[0].x, spots[0].y);
  ok(!bad.ok && bad.ev[0].k === 'log_nocoins', '資金不足では採用できない');
  S.coins.p = 99;
  S.cap = 1;
  const cap = R.trySummon(S, P, 'ho', spots[0].x, spots[0].y);
  ok(!cap.ok && cap.ev[0].k === 'log_cap', '兵数上限なら採用できない');
  S.cap = 8;
  const good = R.trySummon(S, P, 'mi', spots[0].x, spots[0].y);
  ok(good.ok, '資金があれば採用できる');
  ok(R.unitsOf(S, P).length === 4 && good.unit.acted, '新兵は配置ターン行動不可');
  // 収入：村と望楼で増える
  const inc0 = R.incomeOf(S, P);
  let placed = false;
  for (let y = 0; y < S.rows && !placed; y++) for (let x = 0; x < S.cols && !placed; x++) {
    if (S.tiles[y][x].t === 'village') { S.tiles[y][x].owner = P; placed = true; }
  }
  ok(R.incomeOf(S, P) === inc0 + 2, '村1つで+2収入');
  let placed2 = false;
  for (let y = 0; y < S.rows && !placed2; y++) for (let x = 0; x < S.cols && !placed2; x++) {
    if (S.tiles[y][x].t === 'shrine') { S.tiles[y][x].owner = P; placed2 = true; }
  }
  ok(R.incomeOf(S, P) === inc0 + 5, '望楼1つでさらに+3収入');
  // 占領イベント
  const S5 = R.createState({ stage: 'hill', rnd: R.mulberry(5) });
  let vv = null;
  for (let y = 0; y < S5.rows && !vv; y++) for (let x = 0; x < S5.cols && !vv; x++) {
    if (S5.tiles[y][x].t === 'village' && !S5.tiles[y][x].owner) vv = { x, y };
  }
  if (vv) {
    const uu = R.unitsOf(S5, P)[0];
    const ev = R.moveUnit(S5, uu, vv.x, vv.y);
    ok(S5.tiles[vv.y][vv.x].owner === P, '村の占領');
    ok(ev.some((e) => e.k === 'log_capture' && e.p.name === '@tg_village'), '占領ログ（翻訳キー付き）');
  }
}

/* ---------- 6. セーブ往復 ---------- */
section('セーブ往復');
{
  const S = R.createState({ stage: 'ridge', diff: 'hard', rnd: R.mulberry(9) });
  R.moveUnit(S, R.unitsOf(S, P)[0], S.basePos.p.x, S.basePos.p.y - 1);
  const blob = JSON.parse(JSON.stringify(R.serialize(S)));
  const T = R.deserialize(blob);
  ok(!!T, '復元に成功');
  ok(T.turn === S.turn && T.diff === S.diff && T.stage === S.stage, 'ターン・難易度・ステージ');
  ok(JSON.stringify(T.tiles) === JSON.stringify(S.tiles), '地形（高さ含む）が一致');
  ok(JSON.stringify(T.units) === JSON.stringify(S.units), '兵が一致');
  ok(T.baseHp.p === S.baseHp.p && T.baseMax.p === S.baseMax.p, '本営HPと上限が一致');
  ok(T.basePos.p.x === S.basePos.p.x && T.basePos.e.y === S.basePos.e.y, '本営位置が一致');
  ok(R.deserialize({ v: 1, tiles: [] }) === null, '古い/不正なデータは弾く');
  ok(R.deserialize({ v: R.VERSION, stage: 'nope', tiles: [[]], units: [], cols: 1, rows: 1, coins: {}, baseHp: {}, basePos: {} }) === null, '未知ステージは弾く');
  const badCoord = JSON.parse(JSON.stringify(R.serialize(S)));
  badCoord.units[0].x = -1;
  ok(R.deserialize(badCoord) === null, '盤外の兵座標は弾く');
  const badH = JSON.parse(JSON.stringify(R.serialize(S)));
  badH.tiles[0][0].h = 99;
  ok(R.deserialize(badH) === null, '不正な高さは弾く');
  const badCoin = JSON.parse(JSON.stringify(R.serialize(S)));
  badCoin.coins.p = -1;
  ok(R.deserialize(badCoin) === null, '負の資金は弾く');
}

/* ---------- 7. 実戦シミュレーション ---------- */
section(`実戦シミュレーション（${GAMES}試行／全ステージ・全難易度）`);
function tick(S) {
  const r = R.checkEnd(S);
  if (r && !S.over) S.over = r;
  return !!S.over;
}
function act(S, side, rnd, rush, hold) {
  let guard = 0;
  while (R.unitsOf(S, side).length < (S.cap || 8) && guard++ < 7) {
    const r = R.aiRecruit(S, side, rnd);
    if (!r) break;
    if (R.problems(S).length) throw new Error('recruit broke invariants: ' + JSON.stringify(R.problems(S)));
  }
  const order = R.aiUnitOrder(S, side), rushIds = rush ? R.aiRushIds(S, side) : {};
  for (const u of order) {
    if (S.over || !R.unitById(S, u.id)) continue;
    let plan;
    if (hold) {
      // 我慢して高みを死守する人類らしい受け身（先手の不利益を見るため）
      const tgs = R.targetsFrom(S, u, u.x, u.y);
      plan = { move: null, attack: null };
      if (tgs.length) {
        let best = null;
        for (const t of tgs) {
          const sc = R.scoreAttack(S, u, u.x, u.y, t);
          if (!best || sc > best.sc) best = { sc, t };
        }
        if (best.sc > 0) plan.attack = best.t;
      }
    } else {
      plan = R.aiPlan(S, u.id, rnd, { rush: rushIds });
    }
    if (plan.move) {
      R.moveUnit(S, u, plan.move.x, plan.move.y);
      if (R.problems(S).length) throw new Error('move broke invariants: ' + JSON.stringify(R.problems(S)));
    }
    if (plan.attack && !S.over) {
      const tgs = R.targetsFrom(S, u, u.x, u.y);
      const tgt = plan.attack.kind === 'unit'
        ? tgs.find((t) => t.kind === 'unit' && t.u.id === plan.attack.u.id)
        : tgs.find((t) => t.kind === 'base');
      if (tgt) {
        R.applyAttack(S, u, tgt, rnd);
        if (R.problems(S).length) throw new Error('attack broke invariants: ' + JSON.stringify(R.problems(S)));
      } else u.acted = true;
    } else if (!u.acted) u.acted = true;
    tick(S);
  }
}
const stats = {};
let crashed = 0;
const diffs = DIFFONLY ? [DIFFONLY] : ['easy', 'normal', 'hard'];
const modes = ['greedy', 'hold'];       // greedy＝AI同士 / hold＝我慢して高みを死守する（人類の受け身）
for (const st of R.STAGES) {
  for (const diff of diffs) {
    for (const mode of modes) {
      for (let i = 0; i < GAMES; i++) {
        const key = st.key + '/' + diff + '/' + mode;
        stats[key] = stats[key] || { p: 0, e: 0, none: 0, turns: 0, games: 0, base: 0, elim: 0 };
        const rnd = R.mulberry(7717 * (i + 1) + st.size * 31 + diff.length * 13 + st.key.length * 977);
        let S;
        try {
          S = R.createState({ stage: st.key, diff, rnd });
          let firstP = true;
          while (!S.over && S.turn <= 110) {
            R.startTurn(S, P, firstP);      // 自軍の初ターンだけは収入なし（初期資金のみ）
            firstP = false;
            act(S, P, rnd, mode === 'greedy', mode === 'hold');
            if (!S.over) { R.startTurn(S, E, false); act(S, E, rnd, true, false); }
            if (!S.over) S.turn++;
          }
        } catch (e) {
          crashed++;
          ok(false, `実戦 ${key}#${i} 例外`, e && e.message);
          continue;
        }
        const s = stats[key];
        s.games++; s.turns += S.turn;
        if (!S.over) s.none++;
        else {
          if (S.over.winner === P) s.p++; else s.e++;
          if (S.over.k === 'log_base_fall') s.base++; else s.elim++;
        }
        ok(S.turn <= 110, `決着が110ターン以内 ${key}#${i}`, 'turn=' + S.turn);
        ok(S.coins.p <= 99 && S.coins.e <= 99, '資金は上限以内');
      }
    }
  }
}
console.log('\n  stage/diff/mode      games  自軍勝  敵勝  未決  平均ターン  本営落/全滅');
for (const k of Object.keys(stats)) {
  const s = stats[k];
  console.log('  ' + k.padEnd(23) + String(s.games).padStart(4) + String(s.p).padStart(7) + String(s.e).padStart(6) +
    String(s.none).padStart(6) + (s.turns / s.games).toFixed(1).padStart(11) +
    String(s.base + '/' + s.elim).padStart(12));
}
function agg(suffix) {
  let g = 0, w = 0, u = 0;
  for (const k of Object.keys(stats)) if (k.endsWith('/' + suffix)) { g += stats[k].games; w += stats[k].p; u += stats[k].none; }
  return { games: g, win: w / Math.max(1, g), und: u };
}
const aGreedy = agg('greedy'), aHold = agg('hold');
const total = Object.values(stats).reduce((a, s) => a + s.games, 0);
const undecided = Object.values(stats).reduce((a, s) => a + s.none, 0);
ok(undecided === 0, '全試行が決着する', 'undecided=' + undecided);
ok(crashed === 0, '例外なし', 'crashed=' + crashed);
ok(aHold.und === 0, '受け身モードも決着する');
ok(aGreedy.win >= 0.22 && aGreedy.win <= 0.78, 'AI同士の勝率が健全な範囲（先手の不利が大きすぎない）',
  'greedy=' + (100 * aGreedy.win).toFixed(1) + '%');
ok(aHold.win < aGreedy.win, '何もしなければ勝てない（村と高みを奪い合うゲームである）',
  'hold=' + (100 * aHold.win).toFixed(1) + '%');

console.log('\n' + (fails ? `✗ ${fails} 件失敗（チェック ${checks} 件）` : `✓ 全チェック通過（${checks} 件・実戦 ${total} 試行・例外 ${crashed}）`));
process.exit(fails ? 1 : 0);
