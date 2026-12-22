/** Write the hunt's goals to results/goals.json for compare.mjs. */
import fs from 'node:fs';
import { toGoal } from './lib';
const D = 'bench/state-cap/results/';
const cases = fs.readdirSync(D).filter((f) => /^hunt-\d+\.jsonl$/.test(f)).sort().flatMap((f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => JSON.parse(l).c));
fs.writeFileSync(`${D}goals.json`, JSON.stringify(cases.map(toGoal)));
