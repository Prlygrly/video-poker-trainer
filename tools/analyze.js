// Exact returns for every preset (perfect play + memorization chart).
// Usage: node tools/analyze.js [presetId ...]
const VP = require('../js/engine.js');
const t0 = Date.now();
const T = VP.buildTables();
console.log('tables built in', ((Date.now() - t0) / 1000).toFixed(1), 's');
const counts = Array.from(T[0]);
console.log('category counts:', VP.CAT_NAMES.map((n, i) => n + '=' + counts[i]).join(', '));
const ids = process.argv.slice(2);
for (const p of VP.PRESETS) {
  if (ids.length && !ids.includes(p.id)) continue;
  const t1 = Date.now();
  const r = VP.gameReturn(p.pays, { chart: VP.CHARTS[p.family] });
  console.log(p.id.padEnd(6), p.name.padEnd(28), 'perfect', (r.ret * 100).toFixed(4) + '%', ' chart', (r.chartRet * 100).toFixed(4) + '%',
    ' (' + ((Date.now() - t1) / 1000).toFixed(0) + 's)');
}
