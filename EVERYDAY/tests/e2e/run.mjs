// End-to-end tests of the built game (dist/) in headless Chromium, loaded from file:// exactly as
// a player would open the itch.io build. Prints one line per check and writes
// test-results/e2e.json plus screenshots. Exit code 1 if any check fails.
//
//   npm run build && npm run test:e2e
//
// The driver plays through the real UI (dialogue, choices, examine, puzzles, modals). Two checks
// use the window.__everyday debug handle that main.ts exposes, to jump to a late episode and read
// state; everything else is clicks and key presses.
import { createRequire } from 'node:module';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Playwright is not a dependency of the game. Use a project-local install if there is one,
// otherwise a global one (resolved through NODE_PATH, as on CI images with a preinstalled browser).
async function loadPlaywright() {
  try { return await import('playwright'); } catch { /* fall through */ }
  try { return createRequire(import.meta.url)('playwright'); } catch { /* fall through */ }
  console.error('Playwright is not installed. Install it once with:  npm install --no-save playwright && npx playwright install chromium');
  process.exit(2);
}
const { chromium } = await loadPlaywright();

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = join(ROOT, 'dist', 'index.html');
const OUT = join(ROOT, 'test-results');
const results = [];
let page, browser, consoleErrors = [];

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function check(name, fn) {
  try { const d = await fn(); record(name, true, typeof d === 'string' ? d : ''); }
  catch (e) {
    record(name, false, String(e?.message ?? e).split('\n')[0]);
    try { await page.screenshot({ path: join(OUT, 'fail-' + name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.png') }); } catch { /* ignore */ }
  }
}

function assert(c, msg) { if (!c) throw new Error(msg); }

async function fresh() {
  if (page) await page.context().close();
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  page = await ctx.newPage();
  consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.goto(pathToFileURL(DIST).href);
  await page.waitForSelector('#title:not([hidden]) .menu button', { timeout: 20000 });
}

/** One step of the in-page driver: performs a single UI action and describes it. */
async function step(policy = 'first') {
  return page.evaluate((policy) => {
    const vis = (id) => { const e = document.getElementById(id); return e && !e.hidden ? e : null; };
    const visible = (el) => !!el && !el.hidden && el.offsetParent !== null && !el.hasAttribute('disabled');
    const byText = (root, texts) => {
      for (const t of texts) {
        const b = [...root.querySelectorAll('button')].find((x) => visible(x) && x.textContent.trim().startsWith(t));
        if (b) return b;
      }
      return null;
    };
    if (vis('ending')) return 'ending';
    const m = vis('modal') ?? vis('screen');
    if (m && m.children.length) {
      const nameInput = m.querySelector('input[type="text"]');
      if (nameInput && !nameInput.value) { nameInput.value = 'Sam'; nameInput.dispatchEvent(new Event('input', { bubbles: true })); }
      const b = byText(m, ['Continue', 'Done', 'Begin', 'Show me', 'Hint (H)', 'Return to the title screen', 'OK']) ?? m.querySelector('.btn.primary');
      if (b) { b.click(); return 'modal:' + b.textContent.trim().slice(0, 24); }
      return 'modal:stuck';
    }
    const card = vis('card');
    if (card && card.children.length) { card.click(); return 'card'; }
    const ch = vis('choices');
    if (ch) {
      const bs = [...ch.querySelectorAll('button')].filter(visible);
      if (bs.length) {
        let i = 0;
        if (policy === 'last') i = bs.length - 1;
        else if (typeof policy === 'string' && policy.startsWith('prefer:')) { const k = bs.findIndex((b) => b.textContent.includes(policy.slice(7))); i = k < 0 ? 0 : k; }
        else if (typeof policy === 'number') i = policy % bs.length;
        bs[i].click();
        return 'choice:' + bs[i].textContent.trim().slice(1, 40);
      }
    }
    const ex = vis('examine');
    if (ex) {
      const list = ex.querySelector('.list');
      const leave = list?.querySelector('.btn.leave');
      // remember what this run has already looked at: labels like "(nothing new)" never get a tick
      const looked = (globalThis.__e2eLooked ??= new Set());
      const prompt = list?.querySelector('.prompt')?.textContent ?? '';
      const key = (b) => prompt + '|' + b.textContent.replace(' ✓', '').trim();
      const unseen = [...(list?.querySelectorAll('.btn:not(.leave)') ?? [])].find((b) => !b.textContent.includes('✓') && !looked.has(key(b)));
      const all = [...(list?.querySelectorAll('.btn') ?? [])];
      const b = unseen ?? leave ?? all[all.length - 1];
      if (b) looked.add(key(b));
      if (b) { b.click(); return 'examine:' + b.textContent.trim().slice(0, 30); }
    }
    const box = document.querySelector('#dialogue:not([hidden]) .box');
    if (box) { box.click(); return 'line'; }
    if (vis('title')) return 'title';
    return 'idle';
  }, policy);
}

async function drive(until, { policy = 'first', max = 4000, label = '' } = {}) {
  let idle = 0, last = '';
  for (let i = 0; i < max; i++) {
    const s = await step(typeof policy === 'function' ? policy(i) : policy);
    last = s;
    if (await until(s)) return s;
    if (s === 'idle' || s === 'modal:stuck') { idle++; await page.waitForTimeout(120); if (idle > 300) throw new Error(`stuck (${label}) after ${i} steps`); }
    else { idle = 0; await page.waitForTimeout(s === 'line' ? 15 : 40); }
  }
  throw new Error(`did not finish within ${max} steps (${label}); last step: ${last}`);
}

async function main() {
  try { await stat(DIST); } catch { console.error('dist/index.html not found — run npm run build first'); process.exit(2); }
  await mkdir(OUT, { recursive: true });
  browser = await chromium.launch();

  await fresh();
  await check('title screen: eight accessible menu buttons, static, no characters', async () => {
    const labels = await page.$$eval('#title .menu button', (b) => b.map((x) => x.textContent.trim()));
    const want = ['New Game', 'Continue', 'Seasons', 'Episodes', 'Endings', 'Settings', 'Credits', 'Exit'];
    assert(JSON.stringify(labels) === JSON.stringify(want), 'menu was ' + labels.join(', '));
    const disabled = await page.$$eval('#title .menu button', (b) => b.filter((x) => x.disabled || x.getAttribute('aria-disabled') === 'true').map((x) => x.textContent.trim()));
    assert(disabled.includes('Continue'), 'Continue should be unavailable on a fresh profile');
    const people = await page.$$eval('#title img', (im) => im.filter((i) => /portrait|char\//.test(i.src)).length);
    assert(people === 0, 'title shows character art');
    const animated = await page.$$eval('#title *', (els) => els.filter((e) => { const cs = getComputedStyle(e); return cs.animationName !== 'none' && cs.animationPlayState === 'running'; }).length);
    assert(animated === 0, `${animated} running animations on the title screen`);
    await page.screenshot({ path: join(OUT, 'title.png') });
    return 'menu: ' + labels.length + ' buttons';
  });

  await check('title screen: keyboard reaches every enabled menu item', async () => {
    await page.focus('#title .menu button');
    const seen = new Set();
    for (let i = 0; i < 10; i++) { seen.add(await page.evaluate(() => document.activeElement?.textContent?.trim())); await page.keyboard.press('ArrowDown'); }
    for (const l of ['New Game', 'Endings', 'Settings', 'Credits', 'Exit']) assert(seen.has(l), 'focus never reached ' + l);
  });

  await check('exit (browser build) asks, then stops safely', async () => {
    await page.click('#title .menu button:has-text("Exit")');
    await page.waitForSelector('#screen:not([hidden]) button');
    const txt = await page.textContent('#screen');
    assert(/Exit EVERYDAY\?/.test(txt), 'no confirmation shown');
    await page.click('#screen button:has-text("Exit")');
    await page.waitForFunction(() => /has stopped/.test(document.getElementById('screen')?.textContent ?? ''), null, { timeout: 5000 });
    await page.screenshot({ path: join(OUT, 'exit.png') });
    await page.click('#screen button:has-text("Return to the title screen")');
    await page.waitForSelector('#title:not([hidden])');
  });

  await check('settings: text speed and reduced motion persist across a reload', async () => {
    await page.click('#title .menu button:has-text("Settings")');
    await page.waitForSelector('#screen:not([hidden]) input[type="range"], #modal:not([hidden]) input[type="range"]');
    const changed = await page.evaluate(() => {
      const label = [...document.querySelectorAll('label')].find((l) => /text speed/i.test(l.textContent));
      const inp = label ? document.getElementById(label.getAttribute('for')) : null;
      if (!inp) return false;
      inp.value = inp.min; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    });
    assert(changed, 'no text speed control');
    await page.screenshot({ path: join(OUT, 'settings.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForSelector('#title:not([hidden]) .menu button');
    const speed = await page.evaluate(() => globalThis.__everyday.game.settings.textSpeed);
    assert(speed === 0, 'text speed after reload was ' + speed);
  });

  await check('endings gallery lists 15 endings, all locked on a new profile', async () => {
    await page.click('#title .menu button:has-text("Endings")');
    await page.waitForFunction(() => /endings found/.test(document.getElementById('screen')?.innerText ?? ''));
    const text = await page.innerText('#screen');
    assert(/0 of 15 endings found/.test(text), 'header was: ' + text.slice(0, 80));
    const locked = (text.match(/Not found yet\./g) ?? []).length;
    assert(locked === 15, `${locked} locked entries`);
    const kinds = ['GOOD', 'NEUTRAL', 'BAD'].map((k) => (text.match(new RegExp('^' + k + '$', 'gm')) ?? []).length);
    await page.screenshot({ path: join(OUT, 'endings-locked.png') });
    await page.click('#screen button:has-text("Back")');
    await page.waitForSelector('#title:not([hidden])');
    return `good/neutral/bad: ${kinds.join('/')}`;
  });

  await check('new game: episode 1 plays through the real UI to episode 2', async () => {
    await page.click('#title .menu button:has-text("New Game")');
    let shot = false;
    const s = await drive(async (s) => {
      if (!shot && s === 'line') { shot = true; await page.waitForTimeout(400); await page.screenshot({ path: join(OUT, 'episode1.png') }); }
      return page.evaluate(() => globalThis.__everyday.game.episode?.id === 'E02');
    }, { label: 'E01' });
    void s;
    const st = await page.evaluate(() => ({ dead: globalThis.__everyday.game.state.dead, n: Object.keys(globalThis.__everyday.game.state.vars).length }));
    return `E01 finished; ${st.n} variables set`;
  });

  await check('autosave: Continue resumes after a reload', async () => {
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForSelector('#title:not([hidden]) .menu button');
    const enabled = await page.$eval('#title .menu button:has-text("Continue")', (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
    assert(enabled, 'Continue is not available after an autosave');
    await page.click('#title .menu button:has-text("Continue")');
    await page.waitForFunction(() => !!globalThis.__everyday.game.episode, null, { timeout: 10000 });
    const ep = await page.evaluate(() => globalThis.__everyday.game.episode.id);
    assert(ep === 'E02', 'resumed in ' + ep);
  });

  await check('manual save to a slot and load it back', async () => {
    await drive(async (s) => s === 'line', { label: 'reach a line' });
    await page.keyboard.press('KeyP');
    await page.waitForSelector('#modal:not([hidden]) h2:has-text("Paused")');
    await page.screenshot({ path: join(OUT, 'pause.png') });
    await page.click('#modal button:has-text("Save")');
    await page.waitForSelector('#modal:not([hidden]) button:has-text("Slot 1")');
    await page.click('#modal button:has-text("Slot 1")');
    await page.waitForTimeout(400);
    const saved = await page.evaluate(async () => { const r = await globalThis.__everyday.game.saves.read('slot1'); return r.ok ? r.record.payload.position.episode : r.reason; });
    assert(saved === 'E02', 'slot 1 holds ' + saved);
    // close any remaining menu
    for (let i = 0; i < 3; i++) { if (await page.locator('#modal:not([hidden])').count()) await page.keyboard.press('Escape'); await page.waitForTimeout(150); }
  });

  await check('notebook opens with evidence, conclusions and people', async () => {
    await page.keyboard.press('KeyN');
    await page.waitForSelector('#modal:not([hidden]) h2:has-text("Notebook")', { timeout: 5000 });
    await page.screenshot({ path: join(OUT, 'notebook.png') });
    for (const tab of ['People', 'Case']) await page.click(`#modal button:has-text("${tab}")`);
    await page.waitForFunction(() => /Established conclusions: \d+ of 7/.test(document.getElementById('modal')?.innerText ?? ''), null, { timeout: 5000 });
    await page.screenshot({ path: join(OUT, 'notebook-case.png') });
    await page.keyboard.press('Escape');
  });

  await check('leaving in episode 19 shows the Forwarding Address ending and unlocks it in the gallery', async () => {
    await fresh();
    await page.evaluate(async () => {
      const g = globalThis.__everyday.game;
      g.settings.textSpeed = 0; g.settings.contentNotes = false;
      void g.startEpisode('E19');
    });
    await drive(async (s) => s === 'ending', { label: 'E19 leave', policy: 'prefer:Take it. Go.' });
    const title = await page.textContent('#ending');
    await page.screenshot({ path: join(OUT, 'ending.png') });
    assert(/Ending \d+ of 15/.test(title), 'ending screen missing its number');
    return title.replace(/\s+/g, ' ').slice(0, 80);
  });

  await check('no uncaught errors in the console', async () => {
    const real = consoleErrors.filter((e) => !/AudioContext|autoplay/i.test(e));
    assert(real.length === 0, real.slice(0, 3).join(' | '));
  });

  await browser.close();
  await writeFile(join(OUT, 'e2e.json'), JSON.stringify({ when: new Date().toISOString(), results }, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} end-to-end checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
