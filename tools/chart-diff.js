// Where does a chart lose EV vs perfect play? Random sample of deals.
// Usage: node tools/chart-diff.js <presetId> [samples]
const VP = require('../js/engine.js');
const p = VP.PRESETS.find(x => x.id === (process.argv[2] || 'job96'));
const N = +(process.argv[3] || 3000);
const chart = VP.CHARTS[p.family];
const agg = new Map();
let lossTotal = 0;
for (let i = 0; i < N; i++) {
  const hand = VP.shuffledDeck().slice(0, 5);
  const ev = VP.evsFromCounts(VP.solveCounts(hand), p.pays);
  const { best, masks } = VP.bestMasks(ev);
  const cp = VP.chartPlay(hand, chart);
  const loss = best - ev[cp.mask];
  if (loss < 1e-9) continue;
  lossTotal += loss;
  const key = chart.rules[cp.ruleIndex] + '  →  ' + VP.describeHold(hand, masks[0]).key;
  const a = agg.get(key) || { n: 0, loss: 0, ex: '' };
  a.n++; a.loss += loss;
  if (!a.ex) a.ex = hand.map(VP.cardText).join(' ') + ' | chart ' + VP.holdText(hand, cp.mask) + ' | best ' + VP.holdText(hand, masks[0]);
  agg.set(key, a);
}
console.log(p.name, 'sampled', N, 'avg loss per hand', (lossTotal / N * 100).toFixed(3) + '%');
[...agg.entries()].sort((a, b) => b[1].loss - a[1].loss).slice(0, 25).forEach(([k, a]) =>
  console.log((a.loss / N * 100).toFixed(3).padStart(7) + '%', String(a.n).padStart(4), k.padEnd(28), a.ex));
