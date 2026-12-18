// Regression checks for the December 2026 bug audit.
// Serves the repo on a local port and drives it with Playwright, at phone and
// desktop widths. Needs Playwright installed (npm i -g playwright, or point
// NODE_PATH at one); nothing is added to the site itself.
//   node tests/regressions.js
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  const file = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

let failures = 0;
function check(name, ok, detail) {
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '  -> ' + detail));
  if (!ok) failures++;
}

(async () => {
  await new Promise(r => server.listen(0, r));
  const BASE = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch();
  for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const page = await (await browser.newContext({ viewport: vp })).newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const tag = ' @' + vp.width;
    async function withProfile(profile, hash) {
      await page.goto(BASE);
      await page.evaluate(p => localStorage.setItem('fim.profile.v1', JSON.stringify(p)), profile);
      await page.goto('about:blank');
      await page.goto(BASE + hash);
      await page.waitForSelector('main h1');
    }
    const text = sel => page.textContent(sel).then(s => s.replace(/\s+/g, ' '));

    // A stray "%" in a search link used to throw and leave the old page up.
    await page.goto(BASE + '#/medicinal'); await page.waitForSelector('#medSearch');
    await page.goto(BASE + '#/foods?q=100%'); await page.waitForTimeout(300);
    check('malformed search link still routes' + tag, await page.$('#foodSearch') !== null, 'no search box');

    // 182 cm used to show as 5 ft 12 in, which the form refused to submit.
    await withProfile({ age: 30, sex: 'male', heightCm: 182, weightKg: 80, activity: 1.375 }, '#/you');
    await page.click('[data-unit=imperial]');
    const ft = await page.inputValue('#pHeight'), inch = await page.inputValue('#pHeightIn');
    check('imperial height 182 cm = 6 ft 0 in' + tag, ft === '6' && inch === '0', ft + ' ft ' + inch + ' in');

    // No calorie figure for under-18s, the profile strip included.
    await withProfile({ age: 15, sex: 'female', heightCm: 160, weightKg: 50, activity: 1.375 }, '#/foods');
    check('no kcal in strip at 15' + tag, !/kcal/.test(await text('#profileStrip')), await text('#profileStrip'));
    await withProfile({ age: 18, sex: 'male', heightCm: 175, weightKg: 65, activity: 1.375 }, '#/foods');
    check('kcal in strip at 18' + tag, /kcal/.test(await text('#profileStrip')), await text('#profileStrip'));

    // A child's upper limit is not "for adults".
    await withProfile({ age: 5, sex: 'male', heightCm: 110, weightKg: 19, activity: 1.375 }, '#/food/brazilnut');
    const ul = await text('.note.danger');
    check('child UL note names the age' + tag, /at age 5/.test(ul) && !/for adults/.test(ul), ul.slice(0, 120));

    // The weight form starts with target = current weight; that is no deficit.
    await withProfile({ age: 30, sex: 'female', heightCm: 165, weightKg: 60, activity: 1.375 }, '#/weight');
    const w = await text('#weightResults');
    check('no deficit when target = current' + tag, !/-550/.test(w) && /not below your current weight/.test(w), w.slice(0, 120));
    await page.fill('#wTarget', '55');
    check('deficit when target < current' + tag, /-550/.test(await text('#weightResults')), 'no -550');

    check('no page errors' + tag, errors.length === 0, errors.join(' | '));
  }
  await browser.close();
  server.close();
  console.log(failures ? failures + ' failed' : 'all passed');
  process.exit(failures ? 1 : 0);
})();
