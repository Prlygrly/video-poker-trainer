/* Video Poker Trainer — engine.
 * Pure JS, no DOM. Loaded by the page, the Web Worker, and Node tests.
 *
 * Cards are ints 0..51: rank = c >> 2 (0 = deuce .. 12 = ace), suit = c & 3.
 * A "hold" is a 5-bit mask over the dealt hand (bit i = keep card i).
 *
 * Key idea: solveHand() counts, for each of the 32 holds, how many draws end
 * in each hand category. Those counts don't depend on the paytable, so the EV
 * under ANY paytable is a dot product — which is what makes custom paytables,
 * and "what would change under 9/6?" comparisons, essentially free.
 */
(function (root) {
  'use strict';

  // ---------- hand categories ----------
  const C = {
    NOTHING: 0, LOW_PAIR: 1, HIGH_PAIR: 2, TWO_PAIR: 3, TRIPS: 4, STRAIGHT: 5,
    FLUSH: 6, FULL_HOUSE: 7, QUAD_5_10: 8, QUAD_JQK: 9, QUAD_234: 10,
    QUAD_234_K: 11, QUAD_A: 12, QUAD_A_K: 13, STRAIGHT_FLUSH: 14, ROYAL: 15,
  };
  const NCAT = 16;
  const CAT_NAMES = [
    'Nothing', 'Low pair', 'Jacks or better', 'Two pair', 'Three of a kind',
    'Straight', 'Flush', 'Full house', 'Four 5s–10s', 'Four J/Q/K',
    'Four 2s–4s', 'Four 2s–4s + A–4 kicker', 'Four aces', 'Four aces + 2–4 kicker',
    'Straight flush', 'Royal flush',
  ];

  const RANKS = '23456789TJQKA';
  const SUITS = ['♠', '♥', '♦', '♣'];
  const RANK_NAMES = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const RANK_WORDS = ['2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s', '10s', 'Jacks', 'Queens', 'Kings', 'Aces'];
  const HIGH = 9; // J or better

  // ---------- lookup tables ----------
  const POP = new Uint8Array(8192);
  const STRAIGHT = new Uint8Array(8192);
  for (let m = 1; m < 8192; m++) POP[m] = POP[m >> 1] + (m & 1);
  // 5-card rank windows: A2345, then 23456 .. TJQKA
  const WINDOWS = [0x100F];
  for (let s = 0; s <= 8; s++) WINDOWS.push(0x1F << s);
  for (const w of WINDOWS) STRAIGHT[w] = 1;

  const cnt = new Uint8Array(13);

  /** Category of a 5-card hand (cards as ints). */
  function cat5(a, b, c, d, e) {
    const ra = a >> 2, rb = b >> 2, rc = c >> 2, rd = d >> 2, re = e >> 2;
    const mask = (1 << ra) | (1 << rb) | (1 << rc) | (1 << rd) | (1 << re);
    const n = POP[mask];
    if (n === 5) {
      const flush = (((a ^ b) | (a ^ c) | (a ^ d) | (a ^ e)) & 3) === 0;
      if (STRAIGHT[mask]) {
        if (flush) return mask === 0x1F00 ? 15 : 14;
        return 5;
      }
      return flush ? 6 : 0;
    }
    cnt[ra]++; cnt[rb]++; cnt[rc]++; cnt[rd]++; cnt[re]++;
    let res;
    if (n === 4) {
      const p = cnt[ra] === 2 ? ra : cnt[rb] === 2 ? rb : cnt[rc] === 2 ? rc : cnt[rd] === 2 ? rd : re;
      res = p >= HIGH ? 2 : 1;
    } else if (n === 3) {
      res = (cnt[ra] === 3 || cnt[rb] === 3 || cnt[rc] === 3) ? 4 : 3;
    } else { // n === 2: quads or full house
      const q = cnt[ra] === 4 ? ra : cnt[rb] === 4 ? rb : cnt[rc] === 4 ? rc : -1;
      if (q < 0) res = 7;
      else {
        const k = ra !== q ? ra : rb !== q ? rb : rc !== q ? rc : rd !== q ? rd : re;
        if (q === 12) res = k <= 2 ? 13 : 12;
        else if (q <= 2) res = (k <= 2 || k === 12) ? 11 : 10;
        else if (q >= HIGH) res = 9;
        else res = 8;
      }
    }
    cnt[ra] = 0; cnt[rb] = 0; cnt[rc] = 0; cnt[rd] = 0; cnt[re] = 0;
    return res;
  }
  function catOf(hand) { return cat5(hand[0], hand[1], hand[2], hand[3], hand[4]); }

  // ---------- paytables ----------
  // Pays are per coin bet; royal is quoted at max bet (4000 for 5 coins = 800 per coin).
  function mkPays(p) {
    const pay = new Array(NCAT).fill(0);
    pay[C.HIGH_PAIR] = p.jb; pay[C.TWO_PAIR] = p.tp; pay[C.TRIPS] = p.tk;
    pay[C.STRAIGHT] = p.st; pay[C.FLUSH] = p.fl; pay[C.FULL_HOUSE] = p.fh;
    pay[C.QUAD_5_10] = p.q5; pay[C.QUAD_JQK] = p.qjqk ?? p.q5;
    pay[C.QUAD_234] = p.q234 ?? p.q5; pay[C.QUAD_234_K] = p.q234k ?? pay[C.QUAD_234];
    pay[C.QUAD_A] = p.qa ?? p.q5; pay[C.QUAD_A_K] = p.qak ?? pay[C.QUAD_A];
    pay[C.STRAIGHT_FLUSH] = p.sf ?? 50; pay[C.ROYAL] = p.rf ?? 800;
    return pay;
  }
  const JOB = (fh, fl) => mkPays({ jb: 1, tp: 2, tk: 3, st: 4, fl, fh, q5: 25 });
  const BONUS = (fh, fl) => mkPays({ jb: 1, tp: 2, tk: 3, st: 4, fl, fh, q5: 25, q234: 40, qa: 80 });
  const DB = (fh, fl) => mkPays({ jb: 1, tp: 1, tk: 3, st: 5, fl, fh, q5: 50, q234: 80, qa: 160 });
  const DDB = (fh, fl) => mkPays({ jb: 1, tp: 1, tk: 3, st: 4, fl, fh, q5: 50, q234: 80, q234k: 160, qa: 160, qak: 400 });

  // family = which memorization chart applies. ret = return with perfect play,
  // computed by tools/analyze.js (exact, all 2,598,960 deals).
  const PRESETS = [
    { id: 'job96', name: 'Jacks or Better 9/6', family: 'job', pays: JOB(9, 6), note: 'Full-pay. Common in Vegas locals casinos.' },
    { id: 'job95', name: 'Jacks or Better 9/5', family: 'job', pays: JOB(9, 5) },
    { id: 'job86', name: 'Jacks or Better 8/6', family: 'job', pays: JOB(8, 6) },
    { id: 'job85', name: 'Jacks or Better 8/5', family: 'job', pays: JOB(8, 5), note: 'Very common on the Strip and in tribal casinos.' },
    { id: 'job75', name: 'Jacks or Better 7/5', family: 'job', pays: JOB(7, 5) },
    { id: 'job65', name: 'Jacks or Better 6/5', family: 'job', pays: JOB(6, 5), note: 'Low-pay table, common in tribal and airport casinos.' },
    { id: 'bon85', name: 'Bonus Poker 8/5', family: 'bonus', pays: BONUS(8, 5) },
    { id: 'bon75', name: 'Bonus Poker 7/5', family: 'bonus', pays: BONUS(7, 5) },
    { id: 'bon65', name: 'Bonus Poker 6/5', family: 'bonus', pays: BONUS(6, 5) },
    { id: 'bpd96', name: 'Bonus Poker Deluxe 9/6', family: 'bonus', pays: mkPays({ jb: 1, tp: 1, tk: 3, st: 4, fl: 6, fh: 9, q5: 80 }) },
    { id: 'af85', name: 'Aces & Faces 8/5', family: 'bonus', pays: mkPays({ jb: 1, tp: 2, tk: 3, st: 4, fl: 5, fh: 8, q5: 25, qjqk: 40, qa: 80 }) },
    { id: 'db107', name: 'Double Bonus 10/7', family: 'db', pays: DB(10, 7), note: 'Over 100% with perfect play.' },
    { id: 'db97', name: 'Double Bonus 9/7', family: 'db', pays: DB(9, 7) },
    { id: 'db96', name: 'Double Bonus 9/6', family: 'db', pays: DB(9, 6) },
    { id: 'ddb96', name: 'Double Double Bonus 9/6', family: 'ddb', pays: DDB(9, 6) },
    { id: 'ddb95', name: 'Double Double Bonus 9/5', family: 'ddb', pays: DDB(9, 5) },
    { id: 'ddb85', name: 'Double Double Bonus 8/5', family: 'ddb', pays: DDB(8, 5) },
  ];

  // Exact returns (%) from tools/analyze.js: [perfect play, memorization chart].
  const RETURNS = {
    job96: [99.5439, 99.4592], job95: [98.4498, 98.3506], job86: [98.3927, 98.3075],
    job85: [97.2984, 97.1988], job75: [96.1472, 96.0471], job65: [94.9961, 94.8953],
    bon85: [99.1660, 99.0650], bon75: [98.0147, 97.9133], bon65: [96.8687, 96.7615],
    bpd96: [99.6417, 99.4989], af85: [99.2555, 99.1545],
    db107: [100.1725, 100.0616], db97: [99.1065, 98.9397], db96: [97.8062, 97.4952],
    ddb96: [98.9808, 98.9191], ddb95: [97.8729, 97.7910], ddb85: [96.7861, 96.7039],
  };
  for (const p of PRESETS) { p.ret = RETURNS[p.id][0]; p.chartRet = RETURNS[p.id][1]; }

  // Rows the paytable editor shows, top to bottom.
  const PAY_ROWS = [
    C.ROYAL, C.STRAIGHT_FLUSH, C.QUAD_A_K, C.QUAD_A, C.QUAD_234_K, C.QUAD_234,
    C.QUAD_JQK, C.QUAD_5_10, C.FULL_HOUSE, C.FLUSH, C.STRAIGHT, C.TRIPS,
    C.TWO_PAIR, C.HIGH_PAIR,
  ];

  // ---------- combinatorics ----------
  const BINOM = [];
  for (let n = 0; n <= 52; n++) {
    BINOM.push(new Array(6).fill(0));
    BINOM[n][0] = 1;
    for (let k = 1; k <= 5 && k <= n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + (k <= n - 1 ? BINOM[n - 1][k] : 0);
  }
  const DRAWS = [1, 47, 1081, 16215, 178365, 1533939]; // C(47, n) for n cards drawn

  function popcount5(m) { return (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1) + ((m >> 4) & 1); }

  // ---------- per-hand solver ----------
  /**
   * For a dealt hand, count final categories for all 32 holds.
   * Returns Int32Array(32 * NCAT): counts[mask * NCAT + cat].
   */
  function solveCounts(hand) {
    const out = new Int32Array(32 * NCAT);
    const inHand = new Uint8Array(52);
    for (const c of hand) inHand[c] = 1;
    const deck = [];
    for (let c = 0; c < 52; c++) if (!inHand[c]) deck.push(c);
    const D = deck.length; // 47
    const h = new Array(5);
    for (let mask = 0; mask < 32; mask++) {
      let k = 0;
      for (let i = 0; i < 5; i++) if (mask & (1 << i)) h[k++] = hand[i];
      const base = mask * NCAT;
      const need = 5 - k;
      if (need === 0) { out[base + cat5(h[0], h[1], h[2], h[3], h[4])]++; continue; }
      if (need === 1) {
        for (let i = 0; i < D; i++) out[base + cat5(h[0], h[1], h[2], h[3], deck[i])]++;
        continue;
      }
      if (need === 2) {
        for (let i = 0; i < D; i++) for (let j = i + 1; j < D; j++)
          out[base + cat5(h[0], h[1], h[2], deck[i], deck[j])]++;
        continue;
      }
      if (need === 3) {
        for (let i = 0; i < D; i++) for (let j = i + 1; j < D; j++) for (let l = j + 1; l < D; l++)
          out[base + cat5(h[0], h[1], deck[i], deck[j], deck[l])]++;
        continue;
      }
      if (need === 4) {
        const h0 = h[0];
        for (let i = 0; i < D; i++) for (let j = i + 1; j < D; j++) for (let l = j + 1; l < D; l++)
          for (let m = l + 1; m < D; m++) out[base + cat5(h0, deck[i], deck[j], deck[l], deck[m])]++;
        continue;
      }
      for (let i = 0; i < D; i++) for (let j = i + 1; j < D; j++) for (let l = j + 1; l < D; l++)
        for (let m = l + 1; m < D; m++) for (let n = m + 1; n < D; n++)
          out[base + cat5(deck[i], deck[j], deck[l], deck[m], deck[n])]++;
    }
    return out;
  }

  /** EV (per coin) of every hold under a paytable. */
  function evsFromCounts(counts, pays) {
    const ev = new Float64Array(32);
    for (let mask = 0; mask < 32; mask++) {
      let s = 0;
      const base = mask * NCAT;
      for (let c = 0; c < NCAT; c++) s += counts[base + c] * pays[c];
      ev[mask] = s / DRAWS[5 - popcount5(mask)];
    }
    return ev;
  }

  const EPS = 1e-9;
  function bestMasks(ev) {
    let best = -Infinity;
    for (let m = 0; m < 32; m++) if (ev[m] > best) best = ev[m];
    const masks = [];
    for (let m = 0; m < 32; m++) if (ev[m] > best - EPS) masks.push(m);
    return { best, masks };
  }

  // ---------- hold descriptions ----------
  function heldCards(hand, mask) {
    const out = [];
    for (let i = 0; i < 5; i++) if (mask & (1 << i)) out.push(hand[i]);
    return out;
  }

  /** Number of 5-rank straight windows that contain every rank in rmask. */
  function windowsContaining(rmask) {
    let n = 0;
    for (const w of WINDOWS) if ((rmask & ~w) === 0) n++;
    return n;
  }

  /** Feature summary of a set of held cards — used by labels and charts. */
  function features(cards) {
    const k = cards.length;
    const ranks = cards.map(c => c >> 2);
    const suits = cards.map(c => c & 3);
    const counts = new Array(13).fill(0);
    for (const r of ranks) counts[r]++;
    let rmask = 0;
    for (const r of ranks) rmask |= 1 << r;
    const distinct = POP[rmask];
    const suited = k > 0 && suits.every(s => s === suits[0]);
    const high = ranks.filter(r => r >= HIGH).length;
    const maxCount = Math.max(0, ...counts);
    const pairs = counts.filter(x => x === 2).length;
    const pairRank = counts.findIndex(x => x === 2);
    const noDup = distinct === k;
    const sw = noDup && k > 0 ? windowsContaining(rmask) : 0; // straight windows
    const royalRanks = (rmask & ~0x1F00) === 0; // all of T J Q K A
    return { k, ranks, suits, counts, rmask, distinct, suited, high, maxCount, pairs, pairRank, noDup, sw, royalRanks };
  }

  /** A short pattern key + human label for a hold. */
  function describeHold(hand, mask) {
    const cards = heldCards(hand, mask);
    const f = features(cards);
    const k = f.k;
    if (k === 0) return { key: 'none', label: 'Discard everything' };
    if (k === 5) {
      const c = catOf(cards);
      if (c >= C.QUAD_5_10 && c <= C.QUAD_A_K) return { key: 'quad5', label: 'Four of a kind (keep kicker)' };
      const names = { 15: 'Royal flush', 14: 'Straight flush', 7: 'Full house', 6: 'Flush', 5: 'Straight' };
      if (names[c]) return { key: 'pat' + c, label: names[c] + ' (keep all 5)' };
      return { key: 'all5', label: 'Keep all 5' };
    }
    if (f.maxCount === 4) return { key: 'quad', label: 'Four of a kind' };
    if (f.maxCount === 3 && k === 3) return { key: 'trips', label: 'Three of a kind' + (f.ranks[0] === 12 ? ' (aces)' : '') };
    if (f.maxCount === 3 && k === 4) return { key: 'tripsK', label: 'Three of a kind + kicker' };
    if (k === 4 && f.pairs === 2) return { key: 'twopair', label: 'Two pair' };
    if (k === 2 && f.pairs === 1) {
      return f.pairRank >= HIGH
        ? { key: 'hpair', label: 'High pair (' + RANK_WORDS[f.pairRank] + ')' }
        : { key: 'lpair', label: 'Low pair (' + RANK_WORDS[f.pairRank] + ')' };
    }
    if (f.pairs >= 1) return { key: 'pairX', label: (f.pairRank >= HIGH ? 'High' : 'Low') + ' pair + extra card' + (k > 3 ? 's' : '') };
    // all distinct ranks from here
    if (f.suited && f.royalRanks && k >= 2) {
      if (k === 2) return { key: '2rf', label: '2 to a royal' };
      return { key: k + 'rf', label: k + ' to a royal flush' };
    }
    if (f.suited && f.sw > 0 && k >= 3) return { key: k + 'sf', label: k + ' to a straight flush' };
    if (f.suited && k === 4) return { key: '4fl', label: '4 to a flush' };
    if (f.suited && k === 3) return { key: '3fl', label: '3 to a flush' };
    if (k === 4 && f.sw === 2) return { key: '4os', label: '4 to an outside straight' };
    if (k === 4 && f.sw === 1) return { key: '4is', label: '4 to an inside straight' + (f.high ? ' (' + f.high + ' high)' : '') };
    if (k === 3 && f.high === 3) return { key: '3h', label: '3 unsuited high cards' };
    if (k === 2 && f.high === 2) return f.suited ? { key: '2sh', label: '2 suited high cards' } : { key: '2uh', label: '2 unsuited high cards' };
    if (k === 2 && f.suited && f.high === 1 && f.counts[8]) return { key: 'tsh', label: 'Suited 10 + ' + RANK_NAMES[Math.max(...f.ranks)] };
    if (k === 1 && f.high === 1) return { key: '1h', label: 'One high card (' + RANK_NAMES[f.ranks[0]] + ')' };
    return { key: 'other' + k, label: 'Hold ' + cards.map(cardText).join(' ') };
  }

  function cardText(c) { return RANK_NAMES[c >> 2] + SUITS[c & 3]; }
  function holdText(hand, mask) {
    const cs = heldCards(hand, mask);
    return cs.length ? cs.map(cardText).join(' ') : '(nothing)';
  }

  // ---------- memorization charts ----------
  // Each rule tests the held cards (as features). The chart's play is the hold
  // matching the earliest rule; ties go to the lowest-ranked cards.
  const isPatMade = (cards) => { const c = catOf(cards); return c === 5 || c === 6 || c === 7; };
  const isPatSF = (cards) => { const c = catOf(cards); return c === 14 || c === 15; };
  const R = {
    quadOrSF: { label: 'Royal flush, straight flush, or four of a kind', test: (f, cs) => (f.k === 5 && isPatSF(cs)) || (f.k === 4 && f.maxCount === 4) },
    quadKick: { label: 'Four aces or four 2s–4s WITH a kicker that pays extra (keep all 5)', test: (f, cs) => { if (f.k !== 5) return false; const c = catOf(cs); return c === 11 || c === 13; } },
    rf4: { label: '4 to a royal flush', test: (f) => f.k === 4 && f.noDup && f.suited && f.royalRanks },
    made: { label: 'Full house, flush, straight, or three of a kind', test: (f, cs) => (f.k === 5 && isPatMade(cs)) || (f.k === 3 && f.maxCount === 3) },
    pat5: { label: 'Full house, flush, or straight', test: (f, cs) => f.k === 5 && isPatMade(cs) },
    trips: { label: 'Three of a kind', test: (f) => f.k === 3 && f.maxCount === 3 },
    tripAces: { label: 'Three aces', test: (f) => f.k === 3 && f.maxCount === 3 && f.ranks[0] === 12 },
    fh: { label: 'Full house', test: (f, cs) => f.k === 5 && catOf(cs) === 7 },
    flushStr: { label: 'Flush or straight', test: (f, cs) => { if (f.k !== 5) return false; const c = catOf(cs); return c === 5 || c === 6; } },
    sf4: { label: '4 to a straight flush', test: (f) => f.k === 4 && f.noDup && f.suited && f.sw > 0 },
    twoPair: { label: 'Two pair', test: (f) => f.k === 4 && f.pairs === 2 },
    highPair: { label: 'High pair (J, Q, K, A)', test: (f) => f.k === 2 && f.pairs === 1 && f.pairRank >= HIGH },
    acePair: { label: 'Pair of aces', test: (f) => f.k === 2 && f.pairs === 1 && f.pairRank === 12 },
    jqkPair: { label: 'High pair (J, Q, K)', test: (f) => f.k === 2 && f.pairs === 1 && f.pairRank >= HIGH && f.pairRank < 12 },
    rf3: { label: '3 to a royal flush', test: (f) => f.k === 3 && f.noDup && f.suited && f.royalRanks },
    fl4: { label: '4 to a flush', test: (f) => f.k === 4 && f.noDup && f.suited },
    lowPair: { label: 'Low pair (2s–10s)', test: (f) => f.k === 2 && f.pairs === 1 && f.pairRank < HIGH },
    os4: { label: '4 to an outside straight', test: (f) => f.k === 4 && f.noDup && f.sw === 2 },
    sh2: { label: '2 suited high cards', test: (f) => f.k === 2 && f.noDup && f.suited && f.high === 2 },
    sf3: { label: '3 to a straight flush', test: (f) => f.k === 3 && f.noDup && f.suited && f.sw > 0 },
    uh2: { label: '2 unsuited high cards (if 3+, keep the 2 lowest)', test: (f) => f.k === 2 && f.noDup && f.high === 2 },
    th: { label: 'Suited 10 with J, Q, or K', test: (f) => f.k === 2 && f.noDup && f.suited && f.counts[8] === 1 && (f.counts[9] || f.counts[10] || f.counts[11]) },
    h1: { label: 'One high card', test: (f) => f.k === 1 && f.high === 1 },
    is4h: { label: '4 to an inside straight with 3–4 high cards', test: (f) => f.k === 4 && f.noDup && f.sw === 1 && f.high >= 3 },
    is4h1: { label: '4 to an inside straight with a high card', test: (f) => f.k === 4 && f.noDup && f.sw === 1 && f.high >= 1 },
    is4: { label: '4 to an inside straight', test: (f) => f.k === 4 && f.noDup && f.sw === 1 },
    uh3: { label: '3 unsuited high cards (K Q J)', test: (f) => f.k === 3 && f.noDup && f.high === 3 && !f.counts[12] },
    ace1: { label: 'Lone ace', test: (f) => f.k === 1 && f.ranks[0] === 12 },
    uh2NoAce: { label: '2 unsuited high cards, no ace (J Q K)', test: (f) => f.k === 2 && f.noDup && f.high === 2 && !f.counts[12] },
    fl3h2: { label: '3 to a flush with 2 high cards', test: (f) => f.k === 3 && f.noDup && f.suited && f.high === 2 },
    fl3h1: { label: '3 to a flush with 1 high card', test: (f) => f.k === 3 && f.noDup && f.suited && f.high === 1 },
    fl3: { label: '3 to a flush', test: (f) => f.k === 3 && f.noDup && f.suited },
    none: { label: 'Discard everything', test: (f) => f.k === 0 },
  };

  // Charts are a simple-strategy priority list (top wins). Jacks-or-Better
  // follows the widely published "simple strategy"; the others are adapted for
  // the bigger quad payouts. Each one's real cost vs. perfect play is computed
  // by tools/analyze.js and stored in `ret`.
  const CHARTS = {
    job: {
      name: 'Jacks or Better — simple chart',
      rules: ['quadOrSF', 'rf4', 'made', 'sf4', 'twoPair', 'highPair', 'rf3', 'fl4', 'lowPair', 'os4', 'sh2', 'sf3', 'uh2', 'th', 'h1', 'none'],
    },
    bonus: {
      name: 'Bonus Poker — simple chart',
      rules: ['quadOrSF', 'rf4', 'made', 'sf4', 'twoPair', 'highPair', 'rf3', 'fl4', 'lowPair', 'os4', 'sh2', 'sf3', 'uh2', 'th', 'h1', 'none'],
    },
    db: {
      name: 'Double Bonus — simple chart',
      rules: ['quadOrSF', 'rf4', 'tripAces', 'pat5', 'trips', 'sf4', 'twoPair', 'acePair', 'jqkPair', 'rf3', 'fl4', 'os4', 'lowPair', 'sf3', 'fl3h2', 'is4h', 'sh2', 'is4h1', 'uh3', 'uh2NoAce', 'fl3h1', 'ace1', 'uh2', 'th', 'h1', 'is4', 'fl3', 'none'],
    },
    ddb: {
      name: 'Double Double Bonus — simple chart',
      rules: ['quadKick', 'quadOrSF', 'rf4', 'tripAces', 'pat5', 'trips', 'sf4', 'acePair', 'twoPair', 'jqkPair', 'rf3', 'fl4', 'lowPair', 'os4', 'sf3', 'is4h', 'sh2', 'uh3', 'ace1', 'uh2NoAce', 'uh2', 'th', 'h1', 'is4', 'none'],
    },
  };

  function rankSum(hand, mask) { let s = 0; for (let i = 0; i < 5; i++) if (mask & (1 << i)) s += hand[i] >> 2; return s; }

  /**
   * Chart play for a hand: { ruleIndex, ruleId, masks (all holds that match the
   * winning rule with the chosen ranks), mask (the canonical one) }.
   */
  function chartPlay(hand, chart) {
    const feats = new Array(32);
    const cards = new Array(32);
    for (let m = 0; m < 32; m++) { cards[m] = heldCards(hand, m); feats[m] = features(cards[m]); }
    for (let ri = 0; ri < chart.rules.length; ri++) {
      const rule = R[chart.rules[ri]];
      let matches = [];
      for (let m = 0; m < 32; m++) if (rule.test(feats[m], cards[m])) matches.push(m);
      if (!matches.length) continue;
      // tie-break: most cards (full house beats its own trips), then lowest
      // rank sum (e.g. keep the two LOWEST high cards)
      let most = 0;
      for (const m of matches) most = Math.max(most, popcount5(m));
      matches = matches.filter(m => popcount5(m) === most);
      let lo = Infinity;
      for (const m of matches) lo = Math.min(lo, rankSum(hand, m));
      matches = matches.filter(m => rankSum(hand, m) === lo);
      return { ruleIndex: ri, ruleId: chart.rules[ri], masks: matches, mask: matches[0] };
    }
    return { ruleIndex: chart.rules.length, ruleId: 'none', masks: [0], mask: 0 };
  }

  /** Which chart rule (index) does a given hold satisfy first, or -1. */
  function chartRuleOf(hand, mask, chart) {
    const cs = heldCards(hand, mask);
    const f = features(cs);
    for (let ri = 0; ri < chart.rules.length; ri++) if (R[chart.rules[ri]].test(f, cs)) return ri;
    return -1;
  }

  // ---------- full solve for the UI ----------
  /**
   * Everything the trainer needs about one deal under one paytable.
   * Returns plain data (safe to postMessage).
   */
  function analyzeDeal(hand, pays, opts) {
    opts = opts || {};
    const counts = solveCounts(hand);
    const ev = evsFromCounts(counts, pays);
    const { best, masks } = bestMasks(ev);
    // Ranking of holds: best per distinct pattern, top 6.
    const order = Array.from({ length: 32 }, (_, m) => m).sort((a, b) => ev[b] - ev[a]);
    // EV of the best hold under every preset → sensitivity notes.
    const presetBest = PRESETS.map(p => {
      const e = evsFromCounts(counts, p.pays);
      return { id: p.id, masks: bestMasks(e).masks };
    });
    return {
      hand: hand.slice(),
      counts: Array.from(counts),
      ev: Array.from(ev),
      best, bestMasks: masks, order,
      presetBest,
    };
  }

  /** Outcome probabilities for one hold (array of NCAT). */
  function outcomeProbs(counts, mask) {
    const total = DRAWS[5 - popcount5(mask)];
    const p = new Array(NCAT);
    for (let c = 0; c < NCAT; c++) p[c] = counts[mask * NCAT + c] / total;
    return p;
  }

  // ---------- whole-game return (exact) ----------
  // Inclusion–exclusion over subset tables: tables[k][idx * NCAT + cat] counts
  // 5-card hands containing a given k-card subset. Built once (~1–3 s), then the
  // return of any paytable takes ~1 s more. Used for custom paytables in a worker.
  let TABLES = null;
  function subsetIndex(sortedCards) {
    let idx = 0;
    for (let i = 0; i < sortedCards.length; i++) idx += BINOM[sortedCards[i]][i + 1];
    return idx;
  }
  function buildTables(progress) {
    if (TABLES) return TABLES;
    const t = [];
    for (let k = 0; k <= 4; k++) t.push(new Int32Array(BINOM[52][k] * NCAT));
    const B1 = BINOM.map(r => r[1]), B2 = BINOM.map(r => r[2]), B3 = BINOM.map(r => r[3]), B4 = BINOM.map(r => r[4]);
    const t0 = t[0], t1 = t[1], t2 = t[2], t3 = t[3], t4 = t[4];
    for (let a = 0; a < 52; a++) {
      if (progress) progress(a / 52);
      for (let b = a + 1; b < 52; b++) for (let c = b + 1; c < 52; c++) for (let d = c + 1; d < 52; d++) for (let e = d + 1; e < 52; e++) {
        const k = cat5(a, b, c, d, e);
        t0[k]++;
        t1[B1[a] * NCAT + k]++; t1[B1[b] * NCAT + k]++; t1[B1[c] * NCAT + k]++; t1[B1[d] * NCAT + k]++; t1[B1[e] * NCAT + k]++;
        t2[(B1[a] + B2[b]) * NCAT + k]++; t2[(B1[a] + B2[c]) * NCAT + k]++; t2[(B1[a] + B2[d]) * NCAT + k]++; t2[(B1[a] + B2[e]) * NCAT + k]++;
        t2[(B1[b] + B2[c]) * NCAT + k]++; t2[(B1[b] + B2[d]) * NCAT + k]++; t2[(B1[b] + B2[e]) * NCAT + k]++;
        t2[(B1[c] + B2[d]) * NCAT + k]++; t2[(B1[c] + B2[e]) * NCAT + k]++; t2[(B1[d] + B2[e]) * NCAT + k]++;
        t3[(B1[a] + B2[b] + B3[c]) * NCAT + k]++; t3[(B1[a] + B2[b] + B3[d]) * NCAT + k]++; t3[(B1[a] + B2[b] + B3[e]) * NCAT + k]++;
        t3[(B1[a] + B2[c] + B3[d]) * NCAT + k]++; t3[(B1[a] + B2[c] + B3[e]) * NCAT + k]++; t3[(B1[a] + B2[d] + B3[e]) * NCAT + k]++;
        t3[(B1[b] + B2[c] + B3[d]) * NCAT + k]++; t3[(B1[b] + B2[c] + B3[e]) * NCAT + k]++; t3[(B1[b] + B2[d] + B3[e]) * NCAT + k]++;
        t3[(B1[c] + B2[d] + B3[e]) * NCAT + k]++;
        t4[(B1[a] + B2[b] + B3[c] + B4[d]) * NCAT + k]++; t4[(B1[a] + B2[b] + B3[c] + B4[e]) * NCAT + k]++;
        t4[(B1[a] + B2[b] + B3[d] + B4[e]) * NCAT + k]++; t4[(B1[a] + B2[c] + B3[d] + B4[e]) * NCAT + k]++;
        t4[(B1[b] + B2[c] + B3[d] + B4[e]) * NCAT + k]++;
      }
    }
    TABLES = t;
    return t;
  }

  /**
   * Exact return of a paytable with perfect play (and optionally a chart).
   * Returns { ret, chartRet?, freq: probability of each final category }.
   */
  function gameReturn(pays, opts) {
    opts = opts || {};
    const t = buildTables(opts.progressBuild);
    // pay-weighted scalar per subset
    const w = t.map(tab => {
      const n = tab.length / NCAT;
      const out = new Float64Array(n);
      for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < NCAT; c++) s += tab[i * NCAT + c] * pays[c]; out[i] = s; }
      return out;
    });
    const B = [null, BINOM.map(r => r[1]), BINOM.map(r => r[2]), BINOM.map(r => r[3]), BINOM.map(r => r[4])];
    const f = new Float64Array(32);
    const sizeOf = new Uint8Array(32), div = new Float64Array(32);
    for (let m = 0; m < 32; m++) { sizeOf[m] = popcount5(m); div[m] = DRAWS[5 - sizeOf[m]]; }
    const hand = [0, 0, 0, 0, 0];
    let total = 0, chartTotal = 0;
    const chart = opts.chart || null;
    const sample = [];
    let n = 0;
    for (let a = 0; a < 52; a++) {
      if (opts.progress) opts.progress(a / 52);
      hand[0] = a;
      for (let b = a + 1; b < 52; b++) { hand[1] = b;
        for (let c = b + 1; c < 52; c++) { hand[2] = c;
          for (let d = c + 1; d < 52; d++) { hand[3] = d;
            for (let e = d + 1; e < 52; e++) { hand[4] = e;
              // f[mask] = pay-sum of 5-card hands containing held subset
              for (let m = 0; m < 31; m++) {
                let idx = 0, j = 0;
                for (let i = 0; i < 5; i++) if (m & (1 << i)) { j++; idx += B[j][hand[i]]; }
                f[m] = sizeOf[m] === 0 ? w[0][0] : w[sizeOf[m]][idx];
              }
              f[31] = pays[cat5(a, b, c, d, e)];
              // superset Möbius: exclude hands containing other dealt cards
              for (let bit = 1; bit < 32; bit <<= 1)
                for (let m = 0; m < 32; m++) if (!(m & bit)) f[m] -= f[m | bit];
              let best = -Infinity;
              for (let m = 0; m < 32; m++) { const v = f[m] / div[m]; if (v > best) best = v; }
              total += best;
              if (chart) {
                const cp = chartPlay(hand, chart);
                chartTotal += f[cp.mask] / div[cp.mask];
              }
              n++;
            }
          }
        }
      }
    }
    const res = { ret: total / n };
    if (chart) res.chartRet = chartTotal / n;
    return res;
  }

  // ---------- dealing ----------
  function randInt(n) {
    if (root.crypto && root.crypto.getRandomValues) {
      const a = new Uint32Array(1);
      const lim = Math.floor(0x100000000 / n) * n;
      do root.crypto.getRandomValues(a); while (a[0] >= lim);
      return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  }
  function shuffledDeck() {
    const d = Array.from({ length: 52 }, (_, i) => i);
    for (let i = 51; i > 0; i--) { const j = randInt(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  }

  function parseHand(str) {
    // "AS KS QS JS TS" or "As Ks ..." ; suits s h d c
    return str.trim().split(/\s+/).map(t => {
      const r = RANKS.indexOf(t[0].toUpperCase().replace('1', 'T'));
      const s = 'shdc'.indexOf(t[t.length - 1].toLowerCase());
      if (r < 0 || s < 0) throw new Error('bad card ' + t);
      return r * 4 + s;
    });
  }

  const VP = {
    C, NCAT, CAT_NAMES, RANK_NAMES, SUITS, HIGH, PRESETS, PAY_ROWS, CHARTS, RULES: R, DRAWS,
    cat5, catOf, mkPays, solveCounts, evsFromCounts, bestMasks, analyzeDeal, outcomeProbs,
    describeHold, heldCards, holdText, cardText, features, chartPlay, chartRuleOf,
    buildTables, gameReturn, shuffledDeck, parseHand, popcount5,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = VP;
  else root.VP = VP;
})(typeof globalThis !== 'undefined' ? globalThis : this);
