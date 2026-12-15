// Fast engine checks (~2 s): node test/engine.test.js
// The slow, exhaustive check is tools/analyze.js (exact returns for every preset).
const assert = require('assert');
const VP = require('../js/engine.js');
const job = VP.PRESETS.find(p => p.id === 'job96');
const db = VP.PRESETS.find(p => p.id === 'db107');
const ddb = VP.PRESETS.find(p => p.id === 'ddb96');
let n = 0;
function t(name, fn) { fn(); n++; console.log('ok -', name); }
const H = VP.parseHand;
const best = (s, g) => { const h = H(s); const ev = VP.evsFromCounts(VP.solveCounts(h), g.pays); return VP.holdText(h, VP.bestMasks(ev).masks[0]); };
const chart = (s, g) => { const h = H(s); return VP.holdText(h, VP.chartPlay(h, VP.CHARTS[g.family]).mask); };

t('categories', () => {
  assert.strictEqual(VP.catOf(H('As Ks Qs Js Ts')), VP.C.ROYAL);
  assert.strictEqual(VP.catOf(H('As 2s 3s 4s 5s')), VP.C.STRAIGHT_FLUSH);
  assert.strictEqual(VP.catOf(H('Ah 2s 3d 4c 5s')), VP.C.STRAIGHT);
  assert.strictEqual(VP.catOf(H('Qh Ks Ad 2c 3s')), VP.C.NOTHING);
  assert.strictEqual(VP.catOf(H('Ah As Ad Ac 3s')), VP.C.QUAD_A_K);
  assert.strictEqual(VP.catOf(H('Ah As Ad Ac 5s')), VP.C.QUAD_A);
  assert.strictEqual(VP.catOf(H('3h 3s 3d 3c As')), VP.C.QUAD_234_K);
  assert.strictEqual(VP.catOf(H('Jh Js Jd 9c 9s')), VP.C.FULL_HOUSE);
  assert.strictEqual(VP.catOf(H('Th Ts 2d 9c 8s')), VP.C.LOW_PAIR);
  assert.strictEqual(VP.catOf(H('Jh Js 2d 9c 8s')), VP.C.HIGH_PAIR);
});

t('pat royal EV = 800 per coin', () => {
  const ev = VP.evsFromCounts(VP.solveCounts(H('As Ks Qs Js Ts')), job.pays);
  assert.strictEqual(ev[31], 800);
});

t('known 9/6 JoB plays', () => {
  assert.strictEqual(best('7c 8h 9s 7h 6h', job), '7♣ 7♥');            // low pair > 4 outside straight
  assert.strictEqual(best('As Ks Qs Js 3s', job), 'A♠ K♠ Q♠ J♠');      // break flush for 4 to royal
  assert.strictEqual(best('Jh Jd 2c 9s Ts', job), 'J♥ J♦');
  assert.strictEqual(best('Ah Kc Qd 7s 2c', job), 'K♣ Q♦');            // two lowest high cards
});

t('paytable changes the play (DB: 4 outside straight > low pair)', () => {
  assert.strictEqual(best('7c 8h 9s 7h 6h', db), '7♣ 8♥ 9♠ 6♥');
});

t('DDB: keep kicker with four aces', () => {
  assert.strictEqual(best('Ah As Ad Ac 3s', ddb), 'A♥ A♠ A♦ A♣ 3♠');
  assert.strictEqual(chart('Ah As Ad Ac 3s', ddb), 'A♥ A♠ A♦ A♣ 3♠');
  assert.strictEqual(best('Ah As Ad Ac 3s', job), 'A♥ A♠ A♦ A♣');     // JoB: kicker irrelevant (tie)
});

t('charts', () => {
  assert.strictEqual(chart('Jh Jd Jc 9s 9h', job), 'J♥ J♦ J♣ 9♠ 9♥'); // keep the full house
  assert.strictEqual(chart('Ah Kc Qd 7s 2c', job), 'K♣ Q♦');
  assert.strictEqual(chart('9h Th 4c 5d 2s', job), '(nothing)');
  assert.strictEqual(chart('Th Jh 4c 5d 2s', job), '10♥ J♥');
});

t('describeHold labels', () => {
  const h = H('7c 8h 9s 7h 6h');
  assert.strictEqual(VP.describeHold(h, 0b01001).label, 'Low pair (7s)');
  assert.strictEqual(VP.describeHold(h, 0b10111).key, '4os');
  assert.strictEqual(VP.describeHold(H('Ah 2c 3d 4s 9s'), 0b01111).key, '4is');
});
console.log(n, 'tests passed');
