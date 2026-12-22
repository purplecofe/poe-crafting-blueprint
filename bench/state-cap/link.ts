/** The largest and the slowest goals as app links, for verify-ui.mjs. */
import fs from 'node:fs';
import { poolOf, data } from './lib';
import { planToHash } from '../../src/ui/planLink';
const D = 'bench/state-cap/results/'; const rows = fs.readdirSync(D).filter((f) => /^(sample|guided|ceiling|climb|hunt)-\d+\.jsonl$/.test(f)).flatMap((f) => fs.readFileSync(D + f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)));
const main = JSON.parse(fs.readFileSync(D + 'cases.json', 'utf8')).main;
const of = (id: string) => { const m = main.find((x: any) => x.id === id); const c = rows.find((r) => r.states === m.states && r.transitions === m.transitions).c; return planToHash({ base: data.bases.find((b) => b.id === c.baseId)!, ilvl: c.ilvl, picks: c.picks, mechs: c.mechs, orbTier: c.orbTier, magic: null }, poolOf(c.baseId, c.ilvl).kinds); };
fs.writeFileSync(D + 'links.json', JSON.stringify({ largest: of('maxStates-most-t') }, null, 1));
