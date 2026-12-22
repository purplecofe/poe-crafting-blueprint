/** Everything the report quotes, computed from results/*.jsonl. */
import fs from 'node:fs';
const D = 'bench/state-cap/results/';
const read = (f) => (fs.existsSync(D + f) ? fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const q = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const med = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const group = (rows) => { const m = new Map(); for (const r of rows) if (r.id) (m.get(r.id) ?? m.set(r.id, []).get(r.id)).push(r); return m; };
/** Least squares on log(y) = a + b1 log(x1) + ... */
export function ols(X, y) {
  const n = X[0].length; const A = Array.from({ length: n }, (_, i) => [...Array.from({ length: n }, (_, j) => X.reduce((s, r) => s + r[i] * r[j], 0)), X.reduce((s, r, k) => s + r[i] * y[k], 0)]);
  for (let i = 0; i < n; i++) { let p = i; for (let k = i; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k; [A[i], A[p]] = [A[p], A[i]]; for (let k = 0; k < n; k++) if (k !== i) { const f = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j]; } }
  return A.map((r, i) => r[n] / r[i]);
}
for (const mode of ['main', 'slow']) {
  const rows = read(`time-${mode}.jsonl`); if (!rows.length) continue;
  console.log(`\n## ${mode}`, JSON.stringify(rows[0].env), 'spin after', rows.at(-1).spinAfter, 'errors', rows.filter((r) => r.error).length);
  for (const [id, r] of group(rows)) { const t = r.map((x) => x.total); console.log(id.padEnd(20), r[0].knownStates, r[0].knownTransitions, `n=${t.length} median ${med(t) | 0} p95 ${q(t, 0.95) | 0} range ${Math.min(...t) | 0}-${Math.max(...t) | 0} ms`); }
}
const fitRows = read('time-fit.jsonl').filter((r) => r.id);
if (fitRows.length) {
  const pts = [...group(fitRows).values()].map((r) => ({ holdout: r[0].holdout, S: r[0].knownStates, S2: r[0].states, T: r[0].transitions, T2: r[0].knownTransitions, iters: r[0].iters, mv: r[0].matVecs, act: r[0].actions, ms: med(r.map((x) => x.total)), marks: Object.fromEntries(Object.keys(r[0].marks).map((k) => [k, med(r.map((x) => x.marks[k]))])), over: med(r.map((x) => x.total - x.inWorker)) }));
  console.log(`\n## fit: ${pts.length} goals, sizes in Chrome equal to Node: ${pts.every((p) => (p.T === p.T2) && p.S === p.S2)}`);
  const tr = pts.filter((p) => !p.holdout); const ho = pts.filter((p) => p.holdout);
  for (const [name, x] of [['states', (p) => [1, Math.log(p.S)]], ['transitions', (p) => [1, Math.log(p.T)]], ['both', (p) => [1, Math.log(p.S), Math.log(p.T)]]]) {
    const b = ols(tr.map(x), tr.map((p) => Math.log(p.ms))); const pred = (p) => Math.exp(x(p).reduce((s, v, i) => s + v * b[i], 0));
    const res = tr.map((p) => Math.log(p.ms) - Math.log(pred(p))); const sd = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / (tr.length - b.length));
    const y = tr.map((p) => Math.log(p.ms)); const mean = y.reduce((a, c) => a + c) / y.length; const r2 = 1 - res.reduce((s, r) => s + r * r, 0) / y.reduce((s, v) => s + (v - mean) ** 2, 0);
    const err = ho.map((p) => Math.abs(p.ms / pred(p) - 1)); const band = Math.exp(2.1 * sd);
    console.log(name.padEnd(12), 'coef', b.map((v) => v.toFixed(3)).join(' '), 'R2', r2.toFixed(3), `±x${band.toFixed(2)} (95%)`, `holdout n=${ho.length} median err ${(med(err) * 100).toFixed(0)}% max ${(Math.max(...err) * 100).toFixed(0)}% inside ${ho.filter((p) => Math.abs(Math.log(p.ms / pred(p))) <= Math.log(band)).length}/${ho.length}`);
  }
  console.log('big goals, share of total:'); for (const p of pts.sort((a, b) => b.ms - a.ms).slice(0, 5)) console.log(p.S, p.T, `${p.ms | 0} ms`, Object.entries(p.marks).map(([k, v]) => `${k} ${v | 0}`).join(', '), `worker start+messages ${p.over | 0}`, `iters ${p.iters} matVecs ${p.mv}`);
}
const mem = read('memory.jsonl'); if (mem.length) { console.log('\n## memory'); for (const [id, r] of group(mem)) console.log(id.padEnd(20), r[0].states, r[0].transitions, `peak working set ${med(r.map((x) => x.peakWorkingSetMB))} MB (${r.map((x) => x.peakWorkingSetMB).join('/')})`, `commit ${med(r.map((x) => x.peakCommitMB))} MB`); }
// What a state cap can promise for each waiting time.
const main = group(read('time-main.jsonl')); const slowG = group(read('time-slow.jsonl'));
const tot = (r) => med(r.map((x) => x.total));
const ratios = [...slowG].map(([id, r]) => tot(r) / tot(main.get(id))); const k = med(ratios);
console.log('\n## capped Chrome vs normal:', ratios.map((x) => x.toFixed(1)).join(' '), 'median', k.toFixed(2));
const hunt = fs.readdirSync(D).filter((f) => f.startsWith('hunt-')).flatMap((f) => read(f)).filter((r) => r.solveMs !== undefined).map((r) => ({ S: r.states, ms: r.buildMs + r.solveMs }));
const seen = [...hunt, ...[...group(fitRows).values(), ...main.values()].filter((r) => !r[0].id.startsWith('synth')).map((r) => ({ S: r[0].knownStates, ms: tot(r) }))];
const pts2 = [...group(fitRows).values()].filter((r) => !r[0].holdout).map((r) => ({ S: r[0].knownStates, ms: tot(r) }));
const [a, b1] = ols(pts2.map((p) => [1, Math.log(p.S)]), pts2.map((p) => Math.log(p.ms)));
for (const [name, f] of [['normal', 1], ['4x-capped', k]]) for (const B of [2000, 5000, 10000, 30000]) {
  const typical = Math.exp((Math.log(B / f) - a) / b1); const over = seen.filter((p) => p.ms * f > B); const late = hunt.filter((p) => p.ms * f > B).length;
  console.log(name.padEnd(10), `${B / 1000}s: typical-goal cap ${Math.round(typical / 1000)}k; smallest goal seen over budget ${over.length ? Math.min(...over.map((p) => p.S)) : 'none'}; random goals over budget ${late}/${hunt.length}`);
}
const mp = [...group(mem)].filter(([id]) => id !== 'idle page').map(([, r]) => ({ T: r[0].transitions / 1e6, S: r[0].states / 1e3, mb: med(r.map((x) => x.peakWorkingSetMB)) }));
if (mp.length >= 3) {
  const mt = ols(mp.map((p) => [1, p.S, p.T]), mp.map((p) => p.mb));
  const densest = Math.max(...mp.map((p) => p.T / p.S));
  const synthS = Math.max(...mp.map((p) => p.S));
  const rounded = Math.ceil(synthS / 5) * 5;
  console.log('memory MB =', mt.map((x) => x.toFixed(1)).join(', '), '(const, per 1k states, per 1M transitions); worst residual', Math.max(...mp.map((p) => Math.abs(p.mb - mt[0] - mt[1] * p.S - mt[2] * p.T))).toFixed(0), 'MB');
  for (const S of [...new Set([synthS, rounded, 120])]) console.log(`  ${S.toFixed(3)}k states at densest ratio (${(densest * 1000).toFixed(1)} T/S): ${Math.round(mt[0] + mt[1] * S + mt[2] * S * densest)} MB`);
}
