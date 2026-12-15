/* Background exact-return calculation for custom paytables. */
importScripts('engine.js');
self.onmessage = (e) => {
  const d = e.data;
  if (d.type !== 'return') return;
  let last = 0;
  const r = VP.gameReturn(d.pays, {
    chart: VP.CHARTS[d.family] || VP.CHARTS.job,
    progress: (p) => { if (p - last >= 0.02 || p === 0) { last = p; self.postMessage({ type: 'progress', p }); } },
  });
  self.postMessage({ type: 'done', ret: r.ret, chartRet: r.chartRet });
};
