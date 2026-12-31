/** Works through the board in a real Chrome: add, edit, connect, group, undo, reload, export and import. */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { launch, openPage } from '../../scripts/loading-frames.mjs';

const shots = process.argv[2];
const gameData = JSON.parse(readFileSync('public/data/poe2-weapons.json', 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, seen) => {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(seen)?.slice(0, 600)}`}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const vite = await createServer({ server: { port: 0 }, logLevel: 'error' });
await vite.listen();
const url = vite.resolvedUrls.local[0];
const browser = await launch();
const files = mkdtempSync(join(tmpdir(), 'board-'));
try {
  const { cdp, evaluate } = await openPage(browser, { external: true });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  const dialogs = [];
  browser.listeners.add(({ method, params }) => {
    if (method !== 'Page.javascriptDialogOpening') return;
    dialogs.push(params.message);
    void cdp('Page.handleJavaScriptDialog', { accept: true });
  });
  await cdp('Page.enable');
  const errors = [];
  browser.listeners.add(({ method, params }) => method === 'Runtime.exceptionThrown' && errors.push(params.exceptionDetails.exception?.description));
  await cdp('Runtime.enable');
  // The checks read the Chinese page.
  await cdp('Network.setUserAgentOverride', { userAgent: await evaluate('navigator.userAgent'), acceptLanguage: 'zh-TW' });
  const until = async (test, what) => {
    const end = Date.now() + 30_000;
    while (!(await evaluate(test).catch(() => false))) {
      if (Date.now() > end) throw new Error(`Timed out: ${what}`);
      await sleep(30);
    }
  };
  const ready = () => until(`!!document.querySelector('.react-flow__viewport') && !!document.querySelector('.save.saved')`, 'the board');
  const go = async (to) => (await cdp('Page.navigate', { url: 'about:blank' }), cdp('Page.navigate', { url: to }));
  /** What is on disk, not what is on screen. */
  const stored = () => evaluate(`new Promise((ok, no) => { const r = indexedDB.open('creator-boards', 1); r.onerror = no; r.onsuccess = () => { const g = r.result.transaction('boards').objectStore('boards').get(location.hash.slice(1)); g.onsuccess = () => (r.result.close(), ok(g.result?.board)); }; })`);
  const settled = async () => (await sleep(500), await ready(), stored());
  const press = (text) => evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(text)}); if (!b || b.disabled) throw new Error('No button ' + ${JSON.stringify(text)}); b.click(); })()`);
  const undo = (name) => evaluate(`document.querySelector('[aria-label=${name}]').click()`);
  const mouse = (type, x, y, buttons = 0, modifiers = 0) => cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1, modifiers });
  const drag = async ([x, y], [dx, dy]) => {
    await mouse('mouseMoved', x, y);
    await mouse('mousePressed', x, y, 1);
    for (let i = 1; i <= 10; i++) (await mouse('mouseMoved', x + (dx * i) / 10, y + (dy * i) / 10, 1), await sleep(16));
    await mouse('mouseReleased', x + dx, y + dy);
    await sleep(100);
  };
  const click = async ([x, y], modifiers = 0) => (await mouse('mouseMoved', x, y, 0, modifiers), await mouse('mousePressed', x, y, 1, modifiers), await mouse('mouseReleased', x, y, 0, modifiers), await sleep(100));
  const at = (selector, fx = 0.5, fy = 0.5) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [r.left + r.width * ${fx}, r.top + r.height * ${fy}]; })()`);
  const nodeAt = (id, part = '') => `.react-flow__node[data-id="${id}"]${part}`;
  const key = async (k, code, vk, modifiers = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers }); await sleep(120); };
  const type = async (label, text) => {
    await evaluate(`(() => { const l = [...document.querySelectorAll('#b-panel label')].find((x) => x.firstChild.textContent.startsWith(${JSON.stringify(label)})); const i = l.querySelector('input, textarea'); i.focus(); i.select(); })()`);
    await cdp('Input.insertText', { text });
    await sleep(60);
  };
  const shot = async (name) => {
    if (!shots) return;
    await sleep(600);
    const { data } = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    writeFileSync(join(shots, `${name}.jpg`), Buffer.from(data, 'base64'));
  };
  const placed = (b, id) => b.nodes.find((n) => n.id === id);
  const spot = (b, id) => [placed(b, id).x, placed(b, id).y];

  /* From nothing. */
  await go(`${url}creator/`);
  await ready();
  const firstHash = await evaluate('location.hash');
  await press('新畫板');
  await until(`location.hash !== ${JSON.stringify(firstHash)}`, 'a new board');
  await ready();
  check('a new board is empty', (await stored()).nodes.length === 0);
  const reachable = await evaluate(`[...document.querySelectorAll('[data-add]')].filter((b) => { const r = b.getBoundingClientRect(); return b.querySelector('.pv') && document.elementFromPoint(r.left + 14, r.top + 14)?.closest('[data-add]') === b; }).length`);
  await evaluate(`document.querySelector('[data-add=item]').focus()`);
  await sleep(60);
  check('the toolbar shows all six parts, and a large preview of the one in focus', reachable === 6 && await evaluate(`document.querySelector('.fly')?.textContent.includes('物品狀態')`), reachable);
  await shot('2-toolbar');
  await evaluate(`document.querySelector('[data-add=item]').click()`);
  await sleep(100);
  await evaluate(`document.querySelector('[data-add=currency]').click()`);
  await sleep(100);
  await type('說明', '先別急');
  await evaluate(`(() => { const i = document.querySelector('[aria-label="加入通貨"]'); i.focus(); })()`);
  await cdp('Input.insertText', { text: '完美混沌石' });
  await sleep(60);
  await key('Enter', 'Enter', 13);
  let b = await settled();
  const [item, currency] = b.nodes.map((n) => n.id);
  check('a currency part takes a material and a text', same(b.nodes[1].part, { type: 'currency', materials: ['Perfect Chaos Orb'], text: '先別急' }), b.nodes[1]);

  await evaluate(`document.querySelector('[data-material="Exalted Orb"]').click()`);
  check('a picture on the shelf adds that material', same((await settled()).nodes[1].part.materials, ['Perfect Chaos Orb', 'Exalted Orb']));
  await evaluate(`document.querySelector('[aria-label="移除崇高石"]').click()`);
  const shelf = () => evaluate(`document.querySelectorAll('[data-material]').length`);
  const everything = Object.values(gameData.currencies).flat().length + gameData.runes.length;
  check('the shelf has every material in the game data', (await shelf()) === everything, [await shelf(), everything]);
  await press('符文');
  await sleep(60);
  check('and sorts them into groups', (await shelf()) === gameData.runes.length, await shelf());
  await shot('5-materials');
  await press('全部');

  await drag(await at(nodeAt(currency, ' .n'), 0.5, 0.2), [420, 0]);
  b = await settled();
  const [before, itemAt] = [spot(b, currency), spot(b, item)];
  await drag(await at(nodeAt(currency, ' .n'), 0.5, 0.2), [70, 140]);
  b = await settled();
  // React Flow counts from where the pointer passed its drag threshold, so the last pixels differ.
  const [dx, dy] = [spot(b, currency)[0] - before[0], spot(b, currency)[1] - before[1]];
  check('dragging moves only that part', dx > 80 && dx <= 100 && dy > 160 && dy <= 200 && same(spot(b, item), itemAt), [dx, dy]);
  await undo('復原');
  check('one undo takes back the whole drag', same(spot(await settled(), currency), before));
  await undo('重做');

  const from = await at(nodeAt(item, ' .react-flow__handle.source'));
  const to = await at(nodeAt(currency, ' .react-flow__handle.target'));
  await drag(from, [to[0] - from[0], to[1] - from[1]]);
  b = await settled();
  check('a path is drawn from one part to another', b.edges.length === 1 && b.edges[0].from === item && b.edges[0].to === currency, b.edges);
  await evaluate(`(() => { const p = document.querySelector('.react-flow__edge-path'); const q = p.getPointAtLength(p.getTotalLength() / 2).matrixTransform(p.getScreenCTM()); window.__mid = [q.x, q.y]; })()`);
  await click(await evaluate('window.__mid'));
  await type('線上的文字', '沒中就再來');
  b = await settled();
  check('a path takes a text', b.edges[0].label === '沒中就再來', b.edges);

  await evaluate(`document.querySelector('[data-add=outcome]').click()`);
  await sleep(100);
  await type('機率', '12.5');
  await type('結果', '出 {物理傷害}');
  b = await settled();
  const outcome = b.nodes.find((n) => n.part.type === 'outcome');
  check('an outcome takes a chance and a text', outcome.part.chance === 0.125 && outcome.part.text === '出 {物理傷害}', outcome);
  await type('結果', '出 {附加攻擊');
  await until(`document.querySelectorAll('#b-choices li').length > 0`, 'the modifier list');
  const offered = await evaluate(`[...document.querySelectorAll('#b-choices li .mod')].map((x) => x.textContent)`);
  await key('ArrowDown', 'ArrowDown', 40);
  await key('Enter', 'Enter', 13);
  check('a modifier is completed from the list', (await settled()).nodes.find((n) => n.id === outcome.id).part.text === `出 {${offered[1]}}` && await evaluate(`!document.querySelector('#b-choices')`), offered);
  await press('＋ 插入詞綴');
  await until(`document.querySelectorAll('#b-choices li').length > 0`, 'the modifier list');
  await shot('3-modifiers');
  const second = await at('#b-choices li:nth-child(2)');
  const wanted = await evaluate(`document.querySelector('#b-choices li:nth-child(2) .mod').textContent`);
  await click(second);
  check('a click on the list inserts a second one', (await settled()).nodes.find((n) => n.id === outcome.id).part.text === `出 {${offered[1]}}{${wanted}}`, wanted);
  await evaluate('document.activeElement.blur()');
  await press('＋ 插入通貨');
  await sleep(100);
  check('inserting without the caret in the text adds to its end', await evaluate(`document.querySelector('#b-panel textarea').value`) === `出 {${offered[1]}}{${wanted}}[]`);
  await type('結果', '用 [完美混沌');
  await until(`document.querySelectorAll('#b-choices li img').length > 0`, 'the currency list');
  await key('Enter', 'Enter', 13);
  check('a currency is completed from the list', (await settled()).nodes.find((n) => n.id === outcome.id).part.text === '用 [完美混沌石]');
  await type('結果', '出 {物理傷害}');
  await type('機率', '140');
  check('a chance above 100 is refused', (await settled()).nodes.find((n) => n.id === outcome.id).part.chance === 0.125 && await evaluate(`document.querySelector('#b-panel').textContent.includes('請填 0 到 100')`));
  await key('z', 'KeyZ', 90, 4);
  check('typing a letter in a field does not undo the board', (await settled()).nodes.length === 3);
  await evaluate('document.activeElement.blur()');
  await key('d', 'KeyD', 68, process.platform === 'darwin' ? 4 : 2);
  b = await settled();
  check('a part can be duplicated', b.nodes.length === 4 && same(b.nodes[3].part, b.nodes[2].part), b.nodes);
  await key('Delete', 'Delete', 46);
  check('and deleted', (await settled()).nodes.length === 3);
  await undo('復原');
  check('and brought back', (await settled()).nodes.length === 4);
  await shot('1-board');

  /* A frame around everything. */
  await press_fit();
  await evaluate(`document.querySelector('[data-add=frame]').click()`);
  await sleep(200);
  b = await settled();
  const frame = b.nodes.find((n) => n.part.type === 'frame').id;
  // Reload with the frame around the first part; dragging handles pixel by pixel would only test React Flow.
  const f = { ...b, nodes: b.nodes.map((n) => (n.id === frame ? { ...n, x: placed(b, item).x - 60, y: placed(b, item).y - 60, part: { ...n.part, w: 400, h: 300 } } : n)) };
  await importBoard(f, 'framed.json');
  b = await settled();
  await drag(await at(nodeAt(frame), 0.5, 0.04), [60, 40]);
  let moved = await settled();
  const by = (id) => [placed(moved, id).x - placed(b, id).x, placed(moved, id).y - placed(b, id).y];
  check('a frame takes its contents along, and nothing else', by(frame)[0] > 0 && same(by(frame), by(item)) && same(by(outcome.id), [0, 0]), [by(frame), by(item), by(outcome.id)]);
  await undo('復原');
  check('one undo puts the frame and its contents back', same((await settled()).nodes.map((n) => [n.x, n.y]), b.nodes.map((n) => [n.x, n.y])));
  await click(await at(nodeAt(item), 0.5, 0.2));
  await press('＋ 加一條前綴');
  await sleep(60);
  await evaluate(`document.querySelector('[aria-label="鎖定前綴第 2 條"]').click()`);
  await sleep(60);
  const kindOf = async () => placed(await settled(), item).part.prefixes[1].kind;
  const kinds = [await kindOf()];
  for (const k of ['junk', 'empty']) {
    await evaluate(`(() => { const s = document.querySelector('[aria-label="前綴第 2 條的種類"]'); s.value = '${k}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    kinds.push(await kindOf());
  }
  check('a line keeps its lock when its kind changes, unless that kind has none', same(kinds, ['locked', 'lockedJunk', 'empty']), kinds);
  await evaluate(`document.querySelector('[aria-label="前綴第 2 條"]').focus()`);
  await until(`document.querySelectorAll('#b-choices li').length > 0`, 'the prefixes');
  await shot('4-item-modifiers');
  const all = await evaluate(`document.querySelectorAll('#b-choices li').length`);
  check('the whole list can be scrolled, not only its start', all > 300, all);
  const sides = await evaluate(`[...new Set([...document.querySelectorAll('#b-choices li small')].map((x) => x.textContent))]`);
  await cdp('Input.insertText', { text: '附加攻擊' });
  await sleep(100);
  const first = await evaluate(`document.querySelector('#b-choices li .mod').textContent`);
  await key('Enter', 'Enter', 13);
  const chosen = placed(await settled(), item).part.prefixes[1];
  check('an empty place takes a modifier of its own side', same(sides, ['前綴']) && first.includes('攻擊附加') && same(chosen, { kind: 'hit', text: first }), [sides, first, chosen]);
  await evaluate(`document.querySelector('[aria-label="移除前綴第 2 條"]').click()`);
  await evaluate(`document.querySelector('[aria-label="關閉編輯"]').click()`);
  await sleep(60);
  check('the panel can be closed', await evaluate(`!document.querySelector('#b-panel')`));
  await click(await at(nodeAt(item), 0.5, 0.2));
  const i0 = spot(await settled(), item);
  await key('ArrowRight', 'ArrowRight', 39);
  const i1 = spot(await settled(), item);
  check('arrow keys move the selected part', i1[0] > i0[0] && i1[1] === i0[1], [i0, i1]);

  /* Keeping it. */
  const saved = await settled();
  await cdp('Page.reload');
  await sleep(300);
  await ready();
  check('a reload keeps everything', same(await stored(), saved) && (await evaluate(`document.querySelectorAll('.b-part').length`)) > 0);
  await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: files });
  await press('匯出');
  let file;
  for (let i = 0; i < 100 && !file; i++) (await sleep(50), file = readdirSync(files).find((n) => n.endsWith('.json') && n !== 'framed.json'));
  check('the exported file is the board', !!file && same(JSON.parse(readFileSync(join(files, file), 'utf8')), saved), file);
  const own = await evaluate('location.hash');
  await importBoard(saved, 'again.json');
  check('importing it back gives an equal, separate board', same(await stored(), saved) && (await evaluate('location.hash')) !== own);
  const mine = await evaluate('location.hash');
  writeFileSync(join(files, 'bad.json'), '{"v":2,"title":"x","nodes":[{"id":');
  await choose('bad.json');
  await sleep(300);
  check('a broken file is refused and changes nothing', dialogs.at(-1)?.includes('沒有變動') && (await evaluate('location.hash')) === mine && same(await stored(), saved), dialogs);

  /* Another tab saved in between. */
  await evaluate(`new Promise((ok) => { const r = indexedDB.open('creator-boards', 1); r.onsuccess = () => { const s = r.result.transaction('boards', 'readwrite').objectStore('boards'); const g = s.get(location.hash.slice(1)); g.onsuccess = () => { s.put({ ...g.result, rev: g.result.rev + 1 }).onsuccess = () => (r.result.close(), ok()); }; }; })`);
  await evaluate(`document.querySelector('[data-add=note]').click()`);
  await sleep(700);
  check('it does not overwrite what another tab saved', same(await stored(), saved) && await evaluate(`document.querySelector('[role=status]').textContent.includes('另一個分頁')`));

  /* Unreadable data stays. */
  await evaluate(`new Promise((ok) => { const r = indexedDB.open('creator-boards', 1); r.onsuccess = () => { const s = r.result.transaction('boards', 'readwrite').objectStore('boards'); s.put({ id: 'broken', rev: 1, saved: 0, title: 'b', board: { v: 2, nodes: 'oops' } }).onsuccess = () => (r.result.close(), ok()); }; })`);
  await go(`${url}creator/#broken`);
  await until(`document.body.textContent.includes('讀不出來')`, 'the message about a broken board');
  check('an unreadable board is reported and left alone', same(await stored(), { v: 2, nodes: 'oops' }));

  check('no worker ran on the board page', await evaluate(`!performance.getEntriesByType('resource').some((r) => /worker|howardSolver|mdpGraph/.test(r.name))`), await evaluate(`performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /worker|howardSolver|mdpGraph/.test(n))`));

  await go(`${url}creator/${mine}`);
  await ready();
  await press('English');
  await until(`location.pathname === '/en/creator/'`, 'the English page');
  await ready();
  await evaluate(`document.querySelector('[data-add=item]').click()`);
  await sleep(100);
  const chinese = await evaluate(`[document.title, ...[...document.querySelectorAll('#b-tools, #b-panel, #b-top .island:not(:first-child)')].map((x) => x.innerText), ...[...document.querySelectorAll('#root [aria-label]')].map((x) => x.ariaLabel)].filter((t) => /\\p{Script=Han}/u.test(t.replace('中文', '')))`);
  check('the language button opens the same board in English', chinese.length === 0 && (await evaluate('location.hash')) === mine, chinese);
  await shot('6-english');
  await ready();

  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await go(`${url}creator/${mine}`);
  await ready();
  check('a phone can only look', await evaluate(`!document.querySelector('#b-tools') && !document.querySelector('#b-panel') && !document.querySelector('.react-flow__node.draggable')`));
  await shot('5-phone');
  check('no script errors', errors.length === 0, errors);

  async function press_fit() {
    await evaluate(`document.querySelector('.react-flow__controls-fitview').click()`);
    await sleep(500);
  }
  async function choose(name) {
    const { root } = await cdp('DOM.getDocument');
    const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await cdp('DOM.setFileInputFiles', { nodeId, files: [join(files, name)] });
  }
  async function importBoard(board, name) {
    const old = await evaluate('location.hash');
    writeFileSync(join(files, name), JSON.stringify(board));
    await choose(name);
    await until(`location.hash !== ${JSON.stringify(old)}`, 'the imported board');
    await sleep(300);
    await ready();
  }
} finally {
  await browser.close();
  await vite.close();
  rmSync(files, { recursive: true, force: true });
}
console.log(failures ? `${failures} failed` : 'all passed');
process.exitCode = failures ? 1 : 0;
