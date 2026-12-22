/** live.mjs <origin> : open two goals on a deployed site and read what the player sees. */
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const origin = process.argv[2]; const goals = {
  'half a minute before': '#base=Items/Rings/FourRingB1&ilvl=86&mods=essence:Perfect+Essence+of+the+Mind,ColdResist8,LifeRegeneration7,ItemFoundRarityIncreasePrefix3,ColdDamagePercent6,LifeLeech3&off=desecration&orb=normal',
  'looped before': '#base=Items/Armours/Boots/FourBootsStrDex4Endgame&ilvl=86&mods=AbyssModArmourJewelleryUlamanSuffixLightningChaosResistance,MovementVelocity6,ReducedChillDuration5,StunThreshold11,LocalBaseArmourAndEvasionRating4,LocalArmourAndEvasionAndStunThreshold6&off=omens,fracture&orb=normal' };
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'state-cap-')); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proc = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--lang=en-US', '--window-size=1400,900', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const pf = `${profile}/DevToolsActivePort`; while (!fs.existsSync(pf) || !fs.readFileSync(pf, 'utf8').includes('/devtools')) await sleep(50);
const [port, p] = fs.readFileSync(pf, 'utf8').trim().split('\n'); const ws = new WebSocket(`ws://127.0.0.1:${port}${p}`); await new Promise((r) => (ws.onopen = r));
let id = 0; const w = new Map(); const errors = []; const send = (method, params = {}, sessionId) => new Promise((r) => { w.set(++id, r); ws.send(JSON.stringify({ id, method, params, sessionId })); });
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) w.get(m.id)?.(m.result ?? m.error); else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text); };
for (const [name, hash] of Object.entries(goals)) {
  const { targetId } = await send('Target.createTarget', { url: `${origin}/${hash}` }); const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }); await send('Runtime.enable', {}, sessionId);
  const t0 = performance.now(); let v; const ev = async (x) => (await send('Runtime.evaluate', { expression: x, returnByValue: true }, sessionId)).result?.value;
  do { await sleep(150); v = await ev(`({ s: document.querySelector('#hero [role=status]')?.textContent ?? '', steps: document.querySelectorAll('[id^="step-"]').length })`); } while (!(v?.steps > 0) && performance.now() - t0 < 40000);
  console.log(name, '|', v?.s, '| steps shown', v?.steps, '| ms', Math.round(performance.now() - t0));
}
console.log('page errors', errors.length, errors.slice(0, 2)); await send('Browser.close'); await sleep(800); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
