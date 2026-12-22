/** Peak memory of the renderer process, as Windows recorded it. A new Chrome per solve, so peaks never mix. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open } from './chrome.mjs';
const all = JSON.parse(fs.readFileSync('bench/state-cap/results/cases.json', 'utf8'));
const file = 'bench/state-cap/results/memory.jsonl';
fs.writeFileSync(file, '');
const peak = (profile) => JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command',
  `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(profile)}*' -and $_.CommandLine -match '--type=renderer' } | Sort-Object PeakWorkingSetSize -Descending | Select-Object -First 1 PeakWorkingSetSize,PeakPageFileUsage | ConvertTo-Json`], { encoding: 'utf8' }));
for (let round = 0; round < 3; round++) for (const c of [{ id: 'idle page' }, ...all.main, ...all.synthetic]) {
  const b = await open();
  const r = c.goal ? await b.evaluate(`stages(${JSON.stringify(c.goal)}, ${JSON.stringify(c.groupsOf ? { groupsOf: c.groupsOf } : {})})`) : {};
  const p = peak(b.profile);
  await b.close();
  fs.appendFileSync(file, JSON.stringify({ id: c.id, round, states: r.states ?? 0, transitions: r.transitions ?? 0, error: r.error, peakWorkingSetMB: Math.round(p.PeakWorkingSetSize / 1024), peakCommitMB: Math.round(p.PeakPageFileUsage / 1024) }) + '\n');
}
console.log(fs.readFileSync(file, 'utf8'));
