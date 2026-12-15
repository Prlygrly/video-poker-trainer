/* Video Poker Trainer — UI. Depends on VP (engine.js). */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const C = VP.C;
  const BET = 5;
  const VERSION = 1;

  // ---------- storage ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('vpt.' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('vpt.' + k, JSON.stringify(v)); } catch (e) { /* full/private */ } },
  };
  const DEFAULTS = { gameId: 'job96', coach: 'perfect', feedback: 'hand', stopBefore: false, sessionLen: 0 };
  const settings = Object.assign({}, DEFAULTS, LS.get('settings', {}));
  let customs = LS.get('customs', []); // {id, name, family, pays, ret?, chartRet?}
  let stats = LS.get('stats', {});     // "gameId|coach" -> {hands, correct, evLost, groups}
  let mistakes = LS.get('mistakes', []);
  let credits = LS.get('credits', 1000);
  const MAX_MISTAKES = 300;

  const saveSettings = () => LS.set('settings', settings);
  const saveAll = () => { LS.set('stats', stats); LS.set('mistakes', mistakes); LS.set('credits', credits); };

  // ---------- games ----------
  const allGames = () => VP.PRESETS.concat(customs);
  const findGame = (id) => allGames().find(g => g.id === id);
  const game = () => findGame(settings.gameId) || VP.PRESETS[0];
  const chartFor = (g) => VP.CHARTS[g.family] || VP.CHARTS.job;
  const FAMILY_NAMES = { job: 'Jacks or Better', bonus: 'Bonus Poker', db: 'Double Bonus', ddb: 'Double Double Bonus' };

  // ---------- helpers ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isRed = (c) => (c & 3) === 1 || (c & 3) === 2;
  const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
  const f3 = (x) => x.toFixed(3);
  function cardSpan(c, held) {
    return '<span class="' + (isRed(c) ? 'r' : '') + '"' + (held === false ? ' style="opacity:.35"' : '') + '>' + VP.cardText(c) + '</span>';
  }
  function miniHand(hand, mask) {
    return '<span class="mini-cards">' + hand.map((c, i) => cardSpan(c, mask == null ? null : !!(mask & (1 << i)))).join(' ') + '</span>';
  }
  function holdCards(hand, mask) {
    const cs = VP.heldCards(hand, mask);
    return cs.length ? '<span class="mini-cards">' + cs.map(c => cardSpan(c)).join(' ') + '</span>' : '<i>nothing</i>';
  }
  const rankText = (hand, mask) => VP.heldCards(hand, mask).map(c => VP.RANK_NAMES[c >> 2]).join('') || 'none';
  const groupLabel = (d) => d.key.startsWith('other') ? 'Other hold' : d.label.replace(/\s*\(.*\)\s*/, '');

  // ---------- state ----------
  const S = { phase: 'idle', deck: null, hand: null, held: [false, false, false, false, false], analysis: null,
    final: null, grade: null, firstGrade: null, drill: null };
  let session = newSession();
  function newSession() { return { hands: 0, correct: 0, evLost: 0, mistakes: [], start: Date.now() }; }
  const heldMask = () => S.held.reduce((m, h, i) => m | (h ? 1 << i : 0), 0);

  // ---------- analysis / grading ----------
  function analyze(hand, g) {
    const a = VP.analyzeDeal(hand, g.pays);
    a.chartPlay = VP.chartPlay(hand, chartFor(g));
    return a;
  }

  function grade(hand, mask, a, coach, g) {
    const ev = a.ev;
    const cp = a.chartPlay;
    const r = {
      mask, coach, yourEv: ev[mask], best: a.best,
      perfectOk: ev[mask] >= a.best - 1e-9,
      chartOk: cp.masks.includes(mask),
      chartEv: ev[cp.mask],
      userRule: VP.chartRuleOf(hand, mask, chartFor(g)),
    };
    if (coach === 'chart') {
      r.ok = r.chartOk;
      r.target = cp.mask;
      r.lost = Math.max(0, r.chartEv - r.yourEv);
    } else {
      r.ok = r.perfectOk;
      r.target = a.bestMasks.includes(mask) ? mask : a.bestMasks[0];
      r.lost = Math.max(0, a.best - r.yourEv);
    }
    r.level = r.ok ? 'ok' : (r.lost < 0.01 ? 'close' : 'bad');
    return r;
  }

  function record(gr) {
    const g = game();
    session.hands++;
    if (gr.ok) session.correct++;
    session.evLost += gr.lost;
    const key = g.id + '|' + gr.coach;
    const st = stats[key] || (stats[key] = { hands: 0, correct: 0, evLost: 0, groups: {} });
    st.hands++;
    if (gr.ok) st.correct++;
    st.evLost += gr.lost;
    if (!gr.ok) {
      const bestD = VP.describeHold(S.hand, gr.target);
      const youD = VP.describeHold(S.hand, gr.mask);
      let gk = groupLabel(bestD) + ' → ' + groupLabel(youD);
      if (groupLabel(bestD) === groupLabel(youD)) gk = groupLabel(bestD) + ': ' + rankText(S.hand, gr.target) + ' → ' + rankText(S.hand, gr.mask);
      const grp = st.groups[gk] || (st.groups[gk] = { n: 0, ev: 0 });
      grp.n++; grp.ev += gr.lost;
      const rec = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        hand: S.hand.slice(), mask: gr.mask, gameId: g.id, gameName: g.name, family: g.family,
        pays: g.pays.slice(), coach: gr.coach, lost: gr.lost, best: bestD.label, yours: youD.label, t: Date.now(),
      };
      mistakes.unshift(rec);
      if (mistakes.length > MAX_MISTAKES) mistakes.length = MAX_MISTAKES;
      session.mistakes.push(rec);
    }
    saveAll();
  }

  // ---------- dealing ----------
  function disguise(hand) {
    // random suit relabel + card order, so drills test the pattern, not memory
    const perm = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    const h = hand.map(c => (c & ~3) | perm[c & 3]);
    for (let i = 4; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [h[i], h[j]] = [h[j], h[i]]; }
    return h;
  }

  function deal() {
    let deck = VP.shuffledDeck();
    let hand;
    if (S.drill) {
      if (!S.drill.queue.length) { endDrill(true); return; }
      const rec = S.drill.queue.shift();
      S.drill.done++;
      hand = disguise(rec.hand);
      deck = hand.concat(deck.filter(c => !hand.includes(c)));
    } else {
      hand = deck.slice(0, 5);
      credits -= BET;
    }
    Object.assign(S, { phase: 'hold', deck, hand, held: [false, false, false, false, false], analysis: null,
      final: null, grade: null, firstGrade: null });
    render();
    // solve after the cards paint
    setTimeout(() => { if (S.hand === hand && !S.analysis) S.analysis = analyze(hand, game()); }, 30);
  }

  function draw(force) {
    const g = game();
    if (!S.analysis) S.analysis = analyze(S.hand, g);
    const mask = heldMask();
    const gr = grade(S.hand, mask, S.analysis, settings.coach, g);
    if (!S.firstGrade) {
      S.firstGrade = gr;
      record(gr);
      if (settings.stopBefore && !gr.ok && !force) { stopModal(gr); return; }
    }
    S.grade = gr;
    let k = 5;
    S.final = S.hand.map((c, i) => (S.held[i] ? c : S.deck[k++]));
    S.finalCat = VP.catOf(S.final);
    S.win = g.pays[S.finalCat] * BET;
    if (!S.drill) credits += S.win;
    LS.set('credits', credits);
    S.phase = 'done';
    render(true);
    if (!S.drill && settings.sessionLen && session.hands >= settings.sessionLen) setTimeout(showSummary, 600);
  }

  function stopModal(gr) {
    openModal(
      '<h2>Wait — there\'s a better play</h2>' +
      '<p>By ' + (gr.coach === 'chart' ? 'the chart' : 'perfect play') + ', your hold isn\'t the best one. This hand already counts as a miss, but you can still rethink it.</p>' +
      '<div class="btn-row"><button class="btn primary" data-act="rethink">Let me rethink</button>' +
      '<button class="btn" data-act="anyway">Draw anyway</button></div>',
      { rethink: closeModal, anyway: () => { closeModal(); draw(true); } });
  }

  // ---------- drill ----------
  function startDrill(recs) {
    if (!recs.length) return;
    const queue = recs.slice(0, 25).sort(() => Math.random() - 0.5);
    S.drill = { queue, total: queue.length, done: 0 };
    S.phase = 'idle'; S.hand = null;
    closeModal();
    showView('play');
    deal();
  }
  function endDrill(finished) {
    S.drill = null; S.phase = 'idle'; S.hand = null;
    render();
    if (finished) $('#resultLine').textContent = 'Drill complete!';
  }

  // ---------- rendering: play ----------
  function payRows(p) {
    const rows = [{ l: 'Royal Flush', cats: [C.ROYAL] }, { l: 'Straight Flush', cats: [C.STRAIGHT_FLUSH] }];
    const q = [C.QUAD_A_K, C.QUAD_A, C.QUAD_234_K, C.QUAD_234, C.QUAD_JQK, C.QUAD_5_10];
    if (q.every(c => p[c] === p[q[0]])) rows.push({ l: '4 of a Kind', cats: q });
    else {
      if (p[C.QUAD_A_K] !== p[C.QUAD_A]) rows.push({ l: '4 Aces + 2–4', cats: [C.QUAD_A_K] });
      rows.push({ l: '4 Aces', cats: p[C.QUAD_A_K] === p[C.QUAD_A] ? [C.QUAD_A, C.QUAD_A_K] : [C.QUAD_A] });
      if (p[C.QUAD_234_K] !== p[C.QUAD_234]) rows.push({ l: '4 2–4 + A–4', cats: [C.QUAD_234_K] });
      const low = p[C.QUAD_234_K] === p[C.QUAD_234] ? [C.QUAD_234, C.QUAD_234_K] : [C.QUAD_234];
      const jqkMerged = p[C.QUAD_JQK] === p[C.QUAD_5_10];
      const mid = { l: jqkMerged ? '4 5s–Ks' : '4 5s–10s', cats: jqkMerged ? [C.QUAD_5_10, C.QUAD_JQK] : [C.QUAD_5_10] };
      if (!jqkMerged) rows.push({ l: '4 J–K', cats: [C.QUAD_JQK] });
      if (p[C.QUAD_234] === p[C.QUAD_5_10]) { mid.cats = mid.cats.concat(low); mid.l = jqkMerged ? '4 2s–Ks' : '4 2s–10s'; rows.push(mid); }
      else { rows.push({ l: '4 2s–4s', cats: low }); rows.push(mid); }
    }
    rows.push({ l: 'Full House', cats: [C.FULL_HOUSE] }, { l: 'Flush', cats: [C.FLUSH] }, { l: 'Straight', cats: [C.STRAIGHT] },
      { l: '3 of a Kind', cats: [C.TRIPS] }, { l: 'Two Pair', cats: [C.TWO_PAIR] }, { l: 'Jacks or Better', cats: [C.HIGH_PAIR] });
    return rows.map(r => Object.assign(r, { pay: p[r.cats[0]] }));
  }

  function renderPaytable() {
    const g = game();
    const rows = payRows(g.pays);
    const hit = S.phase === 'done' ? S.finalCat : -1;
    const half = Math.ceil(rows.length / 2);
    let html = '';
    for (let i = 0; i < half; i++) {
      for (const r of [rows[i], rows[i + half]]) {
        if (!r) { html += '<span></span><span></span>'; continue; }
        const cls = r.cats.includes(hit) ? ' hit' : '';
        html += '<span class="nm' + cls + '">' + r.l + '</span><span class="pv' + cls + '">' + r.pay * BET + '</span>';
      }
    }
    $('#paytable').innerHTML = html;
  }

  function renderCards(animate) {
    const el = $('#cards');
    const hand = S.phase === 'done' ? S.final : S.hand;
    let html = '';
    for (let i = 0; i < 5; i++) {
      const held = S.held[i] && S.phase !== 'idle';
      if (!hand) {
        html += '<div class="cardwrap"><div class="held-tag"></div><div class="card back"></div></div>';
        continue;
      }
      const c = hand[i];
      const flip = animate && S.phase === 'done' && !S.held[i] ? ' flip' : '';
      html += '<div class="cardwrap" data-i="' + i + '"><div class="held-tag">' + (held ? 'HELD' : '') + '</div>' +
        '<div class="card' + (isRed(c) ? ' red' : '') + (held ? ' held' : '') + flip + '">' +
        '<span class="rk">' + VP.RANK_NAMES[c >> 2] + '</span><span class="st">' + VP.SUITS[c & 3] + '</span>' +
        '<span class="big">' + VP.SUITS[c & 3] + '</span></div></div>';
    }
    el.innerHTML = html;
  }

  function renderStatus() {
    const s = session;
    let line;
    if (!s.hands) line = 'New session';
    else if (settings.feedback === 'session' && !S.drill) line = 'Session: ' + s.hands + ' hand' + (s.hands === 1 ? '' : 's') + (settings.sessionLen ? ' of ' + settings.sessionLen : '');
    else line = 'Session: ' + s.correct + '/' + s.hands + ' (' + Math.round(100 * s.correct / s.hands) + '%) · cost ' + f3(s.evLost);
    $('#sessionLine').textContent = line;
    $('#credits').textContent = S.drill ? 'Drill — no credits' : 'Credits ' + credits + ' · bet ' + BET;
    const db = $('#drillBanner');
    if (S.drill) {
      db.classList.remove('hidden');
      db.innerHTML = '<span>Drill: hand ' + S.drill.done + ' of ' + S.drill.total + '</span><button class="link-btn" id="exitDrill">Exit drill</button>';
      $('#exitDrill').onclick = () => endDrill(false);
    } else db.classList.add('hidden');
  }

  function renderHeader() {
    const g = game();
    $('#gameBtn').textContent = g.name;
    $('#coachChip').textContent = settings.coach === 'chart' ? 'Chart coach' : 'Perfect coach';
    $('#fbChip').textContent = settings.feedback === 'session' ? 'End-of-session' : 'Every hand';
  }

  function render(animate) {
    renderHeader();
    renderPaytable();
    renderCards(animate);
    renderStatus();
    const btn = $('#dealBtn');
    btn.textContent = S.phase === 'hold' ? 'DRAW' : 'DEAL';
    const rl = $('#resultLine');
    const fb = $('#feedback');
    if (S.phase === 'done') {
      rl.textContent = S.finalCat >= C.HIGH_PAIR && game().pays[S.finalCat] > 0
        ? VP.CAT_NAMES[S.finalCat] + (S.drill ? '' : ' — wins ' + S.win) : (S.drill ? 'No win' : 'No win');
      if (settings.feedback === 'hand' || S.drill) {
        fb.classList.remove('hidden');
        fb.innerHTML = explainHTML(S.hand, S.analysis, S.grade, game(), { firstGrade: S.firstGrade });
      } else {
        fb.classList.add('hidden');
      }
    } else {
      rl.innerHTML = S.phase === 'hold' ? '<span class="muted">Tap cards to hold, then Draw</span>' : '&nbsp;';
      fb.classList.add('hidden');
    }
  }

  // ---------- explanation ----------
  function runnerUp(a, target) {
    const tEv = a.ev[target];
    for (const m of a.order) if (m !== target && a.ev[m] < tEv - 1e-9) return m;
    return null;
  }

  function barsHTML(a, pays, mA, mB, labA, labB) {
    const pA = VP.outcomeProbs(a.counts, mA), pB = VP.outcomeProbs(a.counts, mB);
    const cats = [];
    for (let c = VP.NCAT - 1; c >= 0; c--) if (pays[c] > 0 && (pA[c] > 0 || pB[c] > 0)) cats.push(c);
    // merge categories with equal pay into their display rows
    const rows = payRows(pays).map(r => ({ l: r.l, pay: r.pay, a: r.cats.reduce((s, c) => s + pA[c], 0), b: r.cats.reduce((s, c) => s + pB[c], 0) }))
      .filter(r => r.pay > 0 && (r.a > 0 || r.b > 0));
    const max = Math.max(...rows.map(r => Math.max(r.a, r.b)), 1e-9);
    const w = (p) => (100 * Math.sqrt(p / max)).toFixed(1) + '%';
    let winA = 0, winB = 0;
    for (let c = 0; c < VP.NCAT; c++) if (pays[c] > 0) { winA += pA[c]; winB += pB[c]; }
    let html = '<div class="bars"><div class="small muted">Chance of each result after the draw — <span style="color:var(--good)">■ ' + labA + '</span> &nbsp;<span style="color:var(--warn)">■ ' + labB + '</span></div>';
    for (const r of rows) {
      html += '<div class="bar-row"><div class="bar-lbl">' + r.l + ' <span class="muted">(' + r.pay + ')</span></div><div class="bar-pair">' +
        '<div style="display:flex;gap:6px;align-items:center"><div class="bar b" style="width:' + w(r.a) + '"></div><span class="small">' + pct(r.a, r.a < 0.01 ? 2 : 1) + '</span></div>' +
        '<div style="display:flex;gap:6px;align-items:center"><div class="bar y" style="width:' + w(r.b) + '"></div><span class="small">' + pct(r.b, r.b < 0.01 ? 2 : 1) + '</span></div>' +
        '</div></div>';
    }
    html += '<div class="small" style="margin-top:6px">Chance of any paying hand: <b>' + pct(winA) + '</b> vs <b>' + pct(winB) + '</b></div>';
    // the biggest driver of the EV gap
    let bestRow = null, gain = 0, backRow = null, back = 0;
    for (const r of rows) {
      const d = (r.a - r.b) * r.pay;
      if (d > gain) { gain = d; bestRow = r; }
      if (-d > back) { back = -d; backRow = r; }
    }
    if (bestRow) {
      html += '<div class="small" style="margin-top:4px">Most of the gap comes from <b>' + bestRow.l + '</b> (' + pct(bestRow.a, 2) + ' vs ' + pct(bestRow.b, 2) + ', pays ' + bestRow.pay + ').';
      if (backRow) html += ' ' + labB + ' does better on <b>' + backRow.l + '</b> (' + pct(backRow.b, 2) + ' vs ' + pct(backRow.a, 2) + '), but not by enough.';
      html += '</div>';
    }
    return html + '</div>';
  }

  function sensitivityHTML(hand, a, g, target) {
    const diffs = [];
    for (const pb of a.presetBest) {
      if (pb.id === g.id) continue;
      if (pb.masks.includes(target)) continue;
      const p = findGame(pb.id);
      diffs.push({ name: p.name, d: VP.describeHold(hand, pb.masks[0]), m: pb.masks[0] });
    }
    if (!diffs.length) return '<div class="small muted" style="margin-top:8px">This is the best play on all ' + VP.PRESETS.length + ' paytables in the app.</div>';
    // group by the alternative hold
    const by = new Map();
    for (const x of diffs) { const k = x.m; if (!by.has(k)) by.set(k, { d: x.d, m: x.m, names: [] }); by.get(k).names.push(x.name); }
    let html = '<div class="note"><b>Paytable matters here.</b> ';
    const parts = [];
    for (const v of by.values()) {
      parts.push('On ' + v.names.slice(0, 3).join(', ') + (v.names.length > 3 ? ' and ' + (v.names.length - 3) + ' more' : '') +
        ', the best play is ' + holdCards(hand, v.m) + ' (' + esc(v.d.label) + ').');
    }
    return html + parts.slice(0, 3).join(' ') + '</div>';
  }

  function optionsTable(hand, a, mine, target) {
    const seen = new Set();
    let rows = '';
    let n = 0;
    for (const m of a.order) {
      if (n >= 8 && m !== mine) continue;
      const d = VP.describeHold(hand, m);
      const sig = d.label + '|' + a.ev[m].toFixed(6);
      if (seen.has(sig) && m !== mine) continue;
      seen.add(sig);
      n++;
      const cls = (m === target ? 'best' : '') + (m === mine ? ' mine' : '');
      rows += '<tr class="' + cls + '"><td>' + holdCards(hand, m) + (m === mine ? '<span class="pill">you</span>' : '') +
        '</td><td>' + esc(d.label) + '</td><td class="n">' + f3(a.ev[m]) + '</td></tr>';
    }
    return '<table class="t"><tr><th>Hold</th><th>Pattern</th><th class="n">Return</th></tr>' + rows + '</table>' +
      '<div class="small muted">Return = average coins back per coin bet, over every possible draw.</div>';
  }

  function explainHTML(hand, a, gr, g, opts) {
    opts = opts || {};
    const chart = chartFor(g);
    const mine = gr.mask, target = gr.target;
    const dMine = VP.describeHold(hand, mine), dT = VP.describeHold(hand, target);
    let h = '';
    const verdicts = {
      ok: '✓ ' + (gr.coach === 'chart' ? 'Chart play!' : 'Best play!'),
      close: '≈ Close — tiny mistake',
      bad: '✗ ' + (gr.coach === 'chart' ? 'Not the chart play' : 'Not the best play'),
    };
    h += '<div class="verdict ' + gr.level + '">' + verdicts[gr.level] + '</div>';
    h += '<div class="fb-line small muted">Dealt: ' + miniHand(hand) + '</div>';
    if (gr.coach === 'chart') {
      const cp = a.chartPlay;
      h += '<div class="fb-line">Chart line <b>#' + (cp.ruleIndex + 1) + ': ' + esc(VP.RULES[cp.ruleId].label) + '</b> → hold ' + holdCards(hand, cp.mask) + '</div>';
      if (!gr.ok) {
        let why;
        if (gr.userRule < 0) why = 'not a pattern on the chart.';
        else if (gr.userRule === cp.ruleIndex) why = 'the same line, but when several holds fit a line the chart keeps the most cards, then the lowest-ranked ones.';
        else why = 'chart line #' + (gr.userRule + 1) + ' (' + esc(VP.RULES[chart.rules[gr.userRule]].label) + '), which is lower on the chart.';
        h += '<div class="fb-line">You held ' + holdCards(hand, mine) + ' — ' + why + '</div>';
      }
      if (gr.perfectOk && !gr.ok) h += '<div class="note">Your hold is actually the <b>perfect</b> play here — the chart simplifies this spot and costs ' + f3(a.best - gr.chartEv) + '. Still counted as off-chart.</div>';
      else if (a.chartPlay.mask !== undefined && !a.bestMasks.includes(cp.mask))
        h += '<div class="note">Perfect play would hold ' + holdCards(hand, a.bestMasks[0]) + ' (' + esc(VP.describeHold(hand, a.bestMasks[0]).label) + '), worth ' + f3(a.best - gr.chartEv) + ' more per coin. The chart trades this for being easy to remember.</div>';
    } else {
      h += '<div class="fb-line">Best: ' + holdCards(hand, target) + ' — <b>' + esc(dT.label) + '</b> · returns ' + f3(a.ev[target]) + '</div>';
      if (!gr.ok) {
        h += '<div class="fb-line">Yours: ' + holdCards(hand, mine) + ' — <b>' + esc(dMine.label) + '</b> · returns ' + f3(gr.yourEv) + '</div>';
        h += '<div class="fb-line">Cost: <b>' + f3(gr.lost) + '</b> per coin (' + (gr.lost * BET).toFixed(2) + ' credits on a ' + BET + '-coin bet).</div>';
      }
      const crule = a.chartPlay;
      if (!a.bestMasks.includes(crule.mask)) h += '<div class="small muted">The memorization chart would hold ' + holdCards(hand, crule.mask) + ' here (line #' + (crule.ruleIndex + 1) + ').</div>';
    }
    if (opts.firstGrade && opts.firstGrade.mask !== gr.mask) h += '<div class="small muted">Your first choice (' + holdCards(hand, opts.firstGrade.mask) + ') is what counted in your stats.</div>';

    // Why — compare target vs yours (or vs the runner-up when right)
    let other = gr.ok ? runnerUp(a, target) : mine, labB = gr.ok ? 'Next best' : 'Yours';
    const labA = gr.coach === 'chart' ? 'Chart' : 'Best';
    if (other != null && other !== target) {
      h += '<details' + (gr.ok ? '' : ' open') + '><summary>Why? ' + (gr.ok ? '(vs. next-best: ' + esc(VP.describeHold(hand, other).label) + ', ' + f3(a.ev[other]) + ')' : '') + '</summary>' +
        barsHTML(a, g.pays, target, other, labA, labB) + '</details>';
    }
    h += '<details><summary>All options</summary>' + optionsTable(hand, a, mine, target) + '</details>';
    h += sensitivityHTML(hand, a, g, a.bestMasks[0]);
    return h;
  }

  // ---------- views ----------
  function showView(name) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    if (name === 'stats') renderStats();
    if (name === 'chart') renderChart();
    if (name === 'settings') renderSettings();
    if (name === 'play') render();
    document.querySelector('main').scrollTop = 0;
  }

  function kpis(st) {
    const acc = st.hands ? Math.round(100 * st.correct / st.hands) + '%' : '—';
    const cost = st.hands ? (st.evLost / st.hands * 100).toFixed(2) + '%' : '—';
    return '<div class="kpis"><div class="k"><div class="big-num">' + st.hands + '</div><div class="l">hands</div></div>' +
      '<div class="k"><div class="big-num">' + acc + '</div><div class="l">correct</div></div>' +
      '<div class="k"><div class="big-num">' + cost + '</div><div class="l">return lost</div></div></div>';
  }

  function renderStats() {
    const g = game();
    const key = g.id + '|' + settings.coach;
    const st = stats[key] || { hands: 0, correct: 0, evLost: 0, groups: {} };
    let h = '<div class="panel"><h3>' + esc(g.name) + ' · ' + (settings.coach === 'chart' ? 'chart coach' : 'perfect coach') + '</h3>' + kpis(st);
    h += '<div class="small muted" style="margin-top:8px">"Return lost" = how much your hold choices cost on average, as a % of money bet. ' +
      'Perfect play returns ' + (g.ret ? g.ret.toFixed(2) + '%' : 'see Settings') + ' on this paytable.</div></div>';

    const groups = Object.entries(st.groups).sort((a, b) => b[1].ev - a[1].ev);
    h += '<div class="panel"><h3>Your most expensive mistakes</h3>';
    if (!groups.length) h += '<div class="muted small">None yet.</div>';
    else {
      h += '<table class="t"><tr><th>Should hold → you held</th><th class="n">#</th><th class="n">Cost</th></tr>';
      for (const [k, v] of groups.slice(0, 12)) h += '<tr><td>' + esc(k) + '</td><td class="n">' + v.n + '</td><td class="n">' + f3(v.ev) + '</td></tr>';
      h += '</table>';
    }
    const mine = mistakes.filter(m => m.gameId === g.id);
    h += '<div class="btn-row"><button class="btn primary" id="drillGame"' + (mine.length ? '' : ' disabled') + '>Drill my mistakes (' + Math.min(25, mine.length) + ')</button></div></div>';

    h += '<div class="panel"><h3>Recent mistakes</h3>';
    if (!mistakes.length) h += '<div class="muted small">None yet.</div>';
    mistakes.slice(0, 15).forEach((m, i) => {
      h += '<div class="mistake"><div>' + miniHand(m.hand, m.mask) + ' <span class="small muted">' + esc(m.gameName) + '</span></div>' +
        '<div class="small">Should: ' + esc(m.best) + ' · You: ' + esc(m.yours) + ' · <span style="color:var(--bad)">−' + f3(m.lost) + '</span> ' +
        '<button class="link-btn" data-mi="' + i + '">explain</button></div></div>';
    });
    h += '</div>';

    // other games
    const others = Object.entries(stats).filter(([k]) => k !== key && stats[k].hands);
    if (others.length) {
      h += '<div class="panel"><h3>Other games</h3><table class="t"><tr><th>Game</th><th class="n">Hands</th><th class="n">Correct</th></tr>';
      for (const [k, v] of others) {
        const [gid, coach] = k.split('|');
        const gg = findGame(gid);
        h += '<tr><td>' + esc(gg ? gg.name : gid) + ' <span class="pill">' + coach + '</span></td><td class="n">' + v.hands + '</td><td class="n">' + Math.round(100 * v.correct / v.hands) + '%</td></tr>';
      }
      h += '</table></div>';
    }
    $('#view-stats').innerHTML = h;
    const dg = $('#drillGame');
    if (dg) dg.onclick = () => startDrill(mistakes.filter(m => m.gameId === g.id));
    document.querySelectorAll('#view-stats [data-mi]').forEach(b => b.onclick = () => explainMistake(mistakes[+b.dataset.mi]));
  }

  function explainMistake(m) {
    const g = { id: m.gameId, name: m.gameName, family: m.family, pays: m.pays };
    const a = analyze(m.hand, g);
    const gr = grade(m.hand, m.mask, a, m.coach, g);
    openModal('<h2>' + esc(m.gameName) + '</h2>' + explainHTML(m.hand, a, gr, g) +
      '<div class="btn-row"><button class="btn" data-act="close">Close</button></div>', { close: closeModal });
  }

  function renderChart() {
    const g = game();
    const chart = chartFor(g);
    const lastRule = S.analysis && S.phase === 'done' ? S.analysis.chartPlay.ruleIndex : -1;
    let h = '<div class="panel"><h3>' + esc(chart.name) + '</h3>';
    if (g.ret && g.chartRet) {
      h += '<div class="small">On <b>' + esc(g.name) + '</b>: perfect play returns <b>' + g.ret.toFixed(2) + '%</b>; following this chart exactly returns <b>' +
        g.chartRet.toFixed(2) + '%</b> (costs ' + (g.ret - g.chartRet).toFixed(2) + '%).</div>';
    } else {
      h += '<div class="small muted">Custom paytable: this is the ' + esc(FAMILY_NAMES[g.family] || '') + ' chart. Calculate its exact cost in Settings.</div>';
    }
    h += '<p class="small muted">Find the <b>highest</b> line that matches your hand and hold those cards. If several holds fit one line, keep the most cards, then the lowest-ranked ones (e.g. with A K Q unsuited, hold K Q). High cards = J, Q, K, A.</p>';
    h += '<ol class="chart">' + chart.rules.map((r, i) => '<li class="' + (i === lastRule ? 'hl' : '') + '">' + esc(VP.RULES[r].label) + '</li>').join('') + '</ol>';
    if (lastRule >= 0) h += '<div class="small muted">Highlighted: the line that applied to your last hand.</div>';
    h += '</div>';
    h += '<div class="panel small muted">Charts are a priority list that is easy to remember and close to perfect. The Perfect coach computes the exact best hold for your paytable on every hand, so it also catches the rare spots where the chart is wrong.</div>';
    $('#view-chart').innerHTML = h;
  }

  // ---------- settings ----------
  let editPays = null;   // working copy for the editor
  let editFamily = null;
  let returnWorker = null;

  function seg(name, opts, cur) {
    return '<div class="seg" data-seg="' + name + '">' + opts.map(([v, l]) =>
      '<button data-v="' + v + '" class="' + (String(cur) === String(v) ? 'on' : '') + '">' + l + '</button>').join('') + '</div>';
  }

  function renderSettings() {
    const g = game();
    if (!editPays || editPays._for !== g.id) { editPays = g.pays.slice(); editPays._for = g.id; editFamily = g.family; }
    const fams = ['job', 'bonus', 'db', 'ddb'];
    let opts = '';
    for (const f of fams) {
      opts += '<optgroup label="' + FAMILY_NAMES[f] + '">' + VP.PRESETS.filter(p => p.family === f).map(p =>
        '<option value="' + p.id + '"' + (p.id === g.id ? ' selected' : '') + '>' + p.name + '</option>').join('') + '</optgroup>';
    }
    if (customs.length) opts += '<optgroup label="My paytables">' + customs.map(p => '<option value="' + p.id + '"' + (p.id === g.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</optgroup>';
    let h = '<div class="panel"><h3>Game</h3><select id="gameSel">' + opts + '</select>';
    h += '<div class="small" style="margin-top:8px">' + returnLine(g) + '</div>';
    if (g.note) h += '<div class="small muted">' + esc(g.note) + '</div>';
    h += '</div>';

    h += '<div class="panel"><h3>Coach</h3>' + seg('coach', [['perfect', 'Perfect play'], ['chart', 'Memorization chart']], settings.coach) +
      '<div class="small muted" style="margin-top:6px">Perfect = the exact best hold for this paytable. Chart = what the simple chart on the Chart tab says.</div>' +
      '<div class="row" style="margin-top:12px"><span>Feedback</span></div>' + seg('feedback', [['hand', 'Every hand'], ['session', 'End of session']], settings.feedback) +
      '<div class="row"><span>Warn me before a mistake</span></div>' + seg('stopBefore', [['false', 'Off'], ['true', 'On']], settings.stopBefore) +
      '<div class="row"><span>Session length (hands)</span></div>' + seg('sessionLen', [[0, 'Open'], [25, '25'], [50, '50'], [100, '100']], settings.sessionLen) +
      '</div>';

    // paytable editor
    h += '<div class="panel pay-edit"><h3>Paytable</h3><div class="small muted">Pays per coin bet (the game uses a ' + BET + '-coin bet). Edit to match a real machine, then save it as your own.</div>';
    for (const c of VP.PAY_ROWS) {
      h += '<div class="row"><label for="pay' + c + '">' + VP.CAT_NAMES[c] + '</label><input type="number" min="0" step="1" inputmode="numeric" id="pay' + c + '" data-c="' + c + '" value="' + editPays[c] + '"></div>';
    }
    h += '<div class="row"><span>Chart to use</span><select id="famSel" style="width:auto">' + fams.map(f => '<option value="' + f + '"' + (f === editFamily ? ' selected' : '') + '>' + FAMILY_NAMES[f] + '</option>').join('') + '</select></div>';
    const changed = editPays.some((v, i) => v !== g.pays[i]) || editFamily !== g.family;
    const isCustom = customs.some(x => x.id === g.id);
    h += '<div class="btn-row">';
    if (isCustom) h += '<button class="btn primary" id="saveCustom"' + (changed ? '' : ' disabled') + '>Save changes</button>';
    h += '<button class="btn' + (isCustom ? '' : ' primary') + '" id="saveNew">Save as new…</button>';
    if (changed) h += '<button class="btn" id="resetEdit">Undo edits</button>';
    if (isCustom) h += '<button class="btn danger" id="delCustom">Delete</button>';
    h += '</div>';
    h += '<div id="retCalc" style="margin-top:10px"></div></div>';

    h += '<div class="panel"><h3>Data</h3><div class="btn-row">' +
      '<button class="btn" id="resetCredits">Reset credits to 1000</button>' +
      '<button class="btn danger" id="resetStats">Reset stats & mistakes</button></div>' +
      '<div class="small muted" style="margin-top:8px">Everything is stored on this device only.</div></div>';
    h += '<div class="small muted" style="text-align:center;margin:12px 0">Video Poker Trainer v' + VERSION + ' · exact math over all 2,598,960 deals</div>';
    $('#view-settings').innerHTML = h;
    wireSettings(g, isCustom);
  }

  function returnLine(g) {
    if (g.ret) return 'Perfect play: <b>' + g.ret.toFixed(2) + '%</b> · Chart: <b>' + (g.chartRet ? g.chartRet.toFixed(2) + '%' : '—') + '</b>';
    return '<span class="muted">Return not calculated yet — use "Calculate return" below.</span>';
  }

  function wireSettings(g, isCustom) {
    $('#gameSel').onchange = (e) => { settings.gameId = e.target.value; saveSettings(); newGameReset(); renderSettings(); };
    document.querySelectorAll('#view-settings [data-seg]').forEach(sg => {
      sg.querySelectorAll('button').forEach(b => b.onclick = () => {
        const k = sg.dataset.seg;
        let v = b.dataset.v;
        if (k === 'stopBefore') v = v === 'true';
        if (k === 'sessionLen') v = +v;
        settings[k] = v; saveSettings(); renderSettings(); renderHeader();
      });
    });
    document.querySelectorAll('#view-settings input[data-c]').forEach(inp => inp.oninput = () => {
      const v = Math.max(0, Math.round(+inp.value || 0));
      editPays[+inp.dataset.c] = v;
      // keep linked rows in step when they were equal (e.g. kicker rows)
      refreshEditButtons(g, isCustom);
    });
    $('#famSel').onchange = (e) => { editFamily = e.target.value; refreshEditButtons(g, isCustom); };
    const sn = $('#saveNew');
    sn.onclick = () => {
      const name = prompt('Name for this paytable (e.g. "Casino X 7/5 JoB"):', isCustom ? g.name + ' copy' : g.name + ' (custom)');
      if (!name) return;
      const id = 'c' + Date.now().toString(36);
      customs.push({ id, name: name.slice(0, 40), family: editFamily, pays: editPays.slice(0, VP.NCAT) });
      LS.set('customs', customs);
      settings.gameId = id; saveSettings(); editPays = null; newGameReset(); renderSettings();
    };
    const sc = $('#saveCustom');
    if (sc) sc.onclick = () => {
      const cg = customs.find(x => x.id === g.id);
      cg.pays = editPays.slice(0, VP.NCAT); cg.family = editFamily; delete cg.ret; delete cg.chartRet;
      LS.set('customs', customs); editPays = null; newGameReset(); renderSettings();
    };
    const re = $('#resetEdit');
    if (re) re.onclick = () => { editPays = null; renderSettings(); };
    const dc = $('#delCustom');
    if (dc) dc.onclick = () => {
      if (!confirm('Delete "' + g.name + '"? Its stats stay but the paytable is removed.')) return;
      customs = customs.filter(x => x.id !== g.id); LS.set('customs', customs);
      settings.gameId = 'job96'; saveSettings(); editPays = null; newGameReset(); renderSettings();
    };
    $('#resetCredits').onclick = () => { credits = 1000; LS.set('credits', credits); render(); renderSettings(); };
    $('#resetStats').onclick = () => {
      if (!confirm('Erase all stats and the mistake log? This cannot be undone.')) return;
      stats = {}; mistakes = []; session = newSession(); saveAll(); renderSettings();
    };
    renderRetCalc(g, isCustom);
  }

  function refreshEditButtons(g, isCustom) {
    // re-render buttons only (keep input focus)
    const changed = editPays.some((v, i) => i < VP.NCAT && v !== g.pays[i]) || editFamily !== g.family;
    const sc = $('#saveCustom'); if (sc) sc.disabled = !changed;
    let re = $('#resetEdit');
    if (changed && !re) {
      re = document.createElement('button'); re.className = 'btn'; re.id = 'resetEdit'; re.textContent = 'Undo edits';
      re.onclick = () => { editPays = null; renderSettings(); };
      $('#saveNew').after(re);
    } else if (!changed && re) re.remove();
  }

  function renderRetCalc(g, isCustom) {
    const el = $('#retCalc');
    if (!isCustom) { el.innerHTML = ''; return; }
    if (g.ret) { el.innerHTML = '<div class="small">Exact return: perfect <b>' + g.ret.toFixed(2) + '%</b> · chart <b>' + g.chartRet.toFixed(2) + '%</b></div>'; return; }
    el.innerHTML = '<button class="btn" id="calcRet">Calculate return (takes ~1 min)</button><div class="progress hidden" id="retProg"><div></div></div><div class="small muted" id="retMsg"></div>';
    $('#calcRet').onclick = () => {
      $('#calcRet').disabled = true;
      $('#retProg').classList.remove('hidden');
      $('#retMsg').textContent = 'Checking all 2,598,960 deals…';
      try {
        if (!returnWorker) returnWorker = new Worker('js/worker.js');
      } catch (e) { $('#retMsg').textContent = 'Background workers are not available here.'; return; }
      const gid = g.id;
      returnWorker.onmessage = (ev) => {
        const d = ev.data;
        if (d.type === 'progress') { const bar = $('#retProg > div'); if (bar) bar.style.width = (d.p * 100).toFixed(0) + '%'; }
        if (d.type === 'done') {
          const cg = customs.find(x => x.id === gid);
          if (cg) { cg.ret = d.ret * 100; cg.chartRet = d.chartRet * 100; LS.set('customs', customs); }
          if (document.querySelector('#view-settings.active')) renderSettings();
        }
      };
      returnWorker.postMessage({ type: 'return', pays: g.pays, family: g.family });
    };
  }

  function newGameReset() {
    S.phase = 'idle'; S.hand = null; S.analysis = null; S.drill = null;
    session = newSession();
    render();
  }

  // ---------- session summary ----------
  function showSummary() {
    const s = session;
    if (!s.hands) { toastModal('No hands played yet this session.'); return; }
    const g = game();
    let h = '<h2>Session summary</h2>' + kpis({ hands: s.hands, correct: s.correct, evLost: s.evLost });
    h += '<p class="small">Your hold choices cost about <b>' + (s.evLost / s.hands * 100).toFixed(2) + '%</b> of the money bet. ' +
      (g.ret ? 'Perfect play on ' + esc(g.name) + ' returns ' + g.ret.toFixed(2) + '%, so you played at about <b>' + (g.ret - s.evLost / s.hands * 100).toFixed(2) + '%</b>.' : '') + '</p>';
    if (s.mistakes.length) {
      h += '<h3 style="font-size:15px">Mistakes (' + s.mistakes.length + ')</h3>';
      s.mistakes.forEach((m, i) => {
        h += '<details class="mistake"><summary>' + miniHand(m.hand, m.mask) + ' <span class="small" style="color:var(--bad)">−' + f3(m.lost) + '</span></summary><div data-sm="' + i + '"></div></details>';
      });
    } else h += '<p>No mistakes — perfect session!</p>';
    h += '<div class="btn-row">' + (s.mistakes.length ? '<button class="btn primary" data-act="drill">Drill these</button>' : '') +
      '<button class="btn" data-act="new">New session</button></div>';
    openModal(h, {
      drill: () => { const r = s.mistakes.slice(); session = newSession(); startDrill(r); },
      new: () => { session = newSession(); closeModal(); S.phase = 'idle'; S.hand = null; render(); },
    });
    // lazy explanations
    document.querySelectorAll('#modalBody details').forEach(d => d.addEventListener('toggle', () => {
      const box = d.querySelector('[data-sm]');
      if (!d.open || box.dataset.done) return;
      const m = s.mistakes[+box.dataset.sm];
      const gg = { id: m.gameId, name: m.gameName, family: m.family, pays: m.pays };
      const a = analyze(m.hand, gg);
      box.innerHTML = explainHTML(m.hand, a, grade(m.hand, m.mask, a, m.coach, gg), gg);
      box.dataset.done = '1';
    }));
  }

  // ---------- modal ----------
  function openModal(html, actions) {
    $('#modalBody').innerHTML = html;
    $('#modal').classList.remove('hidden');
    $('#modalBody').querySelectorAll('[data-act]').forEach(b => b.onclick = () => actions[b.dataset.act] && actions[b.dataset.act]());
  }
  function closeModal() { $('#modal').classList.add('hidden'); }
  function toastModal(msg) { openModal('<p>' + esc(msg) + '</p><div class="btn-row"><button class="btn" data-act="c">OK</button></div>', { c: closeModal }); }

  // ---------- wiring ----------
  $('#dealBtn').onclick = () => { if (S.phase === 'hold') draw(false); else deal(); };
  $('#cards').onclick = (e) => {
    if (S.phase !== 'hold') return;
    const w = e.target.closest('.cardwrap');
    if (!w || w.dataset.i == null) return;
    S.held[+w.dataset.i] = !S.held[+w.dataset.i];
    renderCards(false);
  };
  $('#endSessionBtn').onclick = showSummary;
  $('#gameBtn').onclick = () => showView('settings');
  $('#coachChip').onclick = () => { settings.coach = settings.coach === 'chart' ? 'perfect' : 'chart'; saveSettings(); render(); };
  $('#fbChip').onclick = () => { settings.feedback = settings.feedback === 'session' ? 'hand' : 'session'; saveSettings(); render(); };
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showView(b.dataset.view));
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('#view-play.active') == null || !$('#modal').classList.contains('hidden')) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key >= '1' && e.key <= '5' && S.phase === 'hold') { S.held[+e.key - 1] = !S.held[+e.key - 1]; renderCards(false); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#dealBtn').click(); }
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // test hook (used by tools/ and browser checks)
  window.__vpt = { S, settings, deal, draw, get session() { return session; }, showSummary, startDrill, get mistakes() { return mistakes; } };

  render();
})();
