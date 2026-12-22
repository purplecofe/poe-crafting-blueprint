// Checks in a real Chrome that the loading screen does not flash. Run `npm run build` first.
//   node scripts/check-loading.mjs [build folder]
// Pictures go to artifacts/loading/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch, openPage, record, serve } from './loading-frames.mjs';

const dist = process.argv[2] ?? 'dist';
const SHOTS = 'artifacts/loading';
mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const check = (name, ok, seen) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${seen}`}`);
};
const range = (values) => `${Math.round(Math.min(...values))}–${Math.round(Math.max(...values))} ms`;
const save = (name, frame) => writeFileSync(`${SHOTS}/${name}.jpg`, Buffer.from(frame.jpeg, 'base64'));

async function withBrowser(run) {
  const browser = await launch();
  try {
    return await run(browser);
  } finally {
    await browser.close();
  }
}

/** Loads the page `times` times with an empty cache, each followed by a load with a filled one. */
async function loads(url, network, times) {
  const cold = [];
  const warm = [];
  await withBrowser(async (browser) => {
    for (let i = 0; i < times; i++) {
      const page = await openPage(browser);
      cold.push(await record(browser, page, url, { network }));
      warm.push(await record(browser, page, url, { network }));
      await page.close();
    }
  });
  return { cold, warm };
}

const site = await serve(dist);

// Alone, because a busy computer makes a fast load slow.
for (const path of ['/', '/en/', '/faq/']) {
  const { cold, warm } = await loads(site.url + path, 'fast', path === '/' ? 10 : 3);
  for (const [cache, runs] of Object.entries({ cold, warm })) {
    const shown = runs.filter((r) => r.blueprint.frames || r.blueprint.ticks);
    check(`${path} fast network, ${cache} cache: the blueprint is in no frame (app at ${range(runs.map((r) => r.app))})`, !shown.length, `it showed in ${shown.length} of ${runs.length} loads, for ${range(shown.map((r) => r.blueprint.ms))}`);
  }
}

const slowNetwork = Promise.all([1, 2, 3].map(() => loads(site.url + '/', 'slow4g', 2))).then((all) => {
  const runs = all.flatMap((r) => r.cold);
  check('slow network: the blueprint shows exactly once', runs.every((r) => r.blueprint.times === 1), runs.map((r) => r.blueprint.times));
  check('slow network: React takes over while it shows', runs.every((r) => r.ticks.some((k) => k.boot && k.opacity > 0) && r.ticks.some((k) => !k.boot && k.opacity > 0)), 'the takeover was not on screen, so the next checks prove nothing');
  check('slow network: the drawing keeps its place', runs.every((r) => r.replay < 60), `it moved by ${range(runs.map((r) => r.replay))}`);
  check('slow network: no drawn line disappears', runs.every((r) => r.erased < 0.05), `lost ${runs.map((r) => `${Math.round(r.erased * 100)}%`)}`);
  check('slow network: the layout stays still', runs.every((r) => r.jump < 1), `the title moved by ${Math.max(...runs.map((r) => r.jump))}px`);
  save('slow-network', runs[0].frames.filter((f) => f.kind === 'blueprint').at(-1));
});

/** A page that stops at another screen, which has to be fully visible in the first frame it is in. */
async function screen(name, state, { path = '/', intercept, reducedMotion } = {}) {
  const broken = await serve(dist, { intercept });
  await withBrowser(async (browser) => {
    const page = await openPage(browser, { reducedMotion });
    const r = await record(browser, page, broken.url + path, { network: 'fast', until: `!!document.querySelector('.status[data-state=${state}]')` });
    const first = r.ticks.find((k) => k.state === state);
    check(`${name}: shown at once as "${first?.title}" (at ${Math.round(first?.t)} ms)`, first?.opacity === 1 && r.frames.at(-1).kind === 'blueprint', `opacity ${first?.opacity}, last frame ${r.frames.at(-1).kind}`);
    save(name.replaceAll(' ', '-'), r.frames.at(-1));
  });
  broken.close();
}
const reply = (res, status) => (res.writeHead(status).end(), true);

const reducedMotion = withBrowser(async (browser) => {
  const page = await openPage(browser, { reducedMotion: true });
  const r = await record(browser, page, site.url + '/', { network: 'slow4g' });
  check('reduced motion: the blueprint shows without drawing itself', r.blueprint.times === 1 && r.ticks.every((k) => k.drawing === null), 'the drawing moves');
});

await Promise.all([
  slowNetwork,
  reducedMotion,
  screen('script fails', 'failed', { intercept: (p, res) => p.startsWith('/assets/') && p.endsWith('.js') && reply(res, 404) }),
  screen('data fails', 'failed', { intercept: (p, res) => p.startsWith('/data/') && reply(res, 500) }),
  screen('script is slow', 'slow', { intercept: (p) => p.startsWith('/assets/main') }),
  screen('data is slow', 'slow', { intercept: (p) => p.startsWith('/data/') }),
  screen('page is missing', 'missing', { path: '/nothing-here' }),
]);
site.close();
console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exitCode = failures ? 1 : 0;
