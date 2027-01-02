// node shoot.cjs <out folder> <home:weather> ...  Takes a picture of each rendered home's card, and checks that it moves.
// Uses the Playwright in frontend/apps/web and the Chrome on this Mac.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(require.resolve(process.env.PLAYWRIGHT || '@playwright/test', { paths: [path.join(__dirname, '../../frontend/apps/web')] }));
const root = path.join(__dirname, 'build', 'page'), [, , out, ...pairs] = process.argv;
const types = { '.js': 'text/javascript', '.webp': 'image/webp', '.json': 'application/json' };
const homes = pairs.map(p => p.split(':'));
const html = '<!DOCTYPE html><style>body{margin:0;background:#000}div{width:370px;height:320px}canvas{width:370px;height:320px;display:block}</style>'
  + homes.map(([h, s]) => `<div data-home="${h}" data-sky="${s}"></div>`).join('') + '<script src="scene.js"></script>';
const server = http.createServer((req, res) => {
  if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); res.end(html); return; }
  const file = path.join(root, path.normalize(req.url.split('?')[0]));
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
});
server.listen(0, '127.0.0.1', async () => {
  let bad = 0; fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 370, height: 320 * homes.length }, deviceScaleFactor: 3 });
  page.on('pageerror', e => { bad += 1; console.log('page error', e.message); });
  page.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) { bad += 1; console.log(m.text().slice(0, 300)); } });
  await page.addInitScript(() => { window.HOLD = true; });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction('window.READY === true');
  for (const [home] of homes) {
    const card = page.locator(`[data-home="${home}"]`);
    await page.evaluate(h => window.shotOf(h), home); const first = await card.screenshot({ path: path.join(out, home + '.png') });
    await page.evaluate(h => window.shotOf(h, 44.4), home); const moves = !first.equals(await card.screenshot());
    if (!moves) bad += 1; console.log(home, moves ? 'drawn, moves' : 'DOES NOT MOVE');
  }
  await browser.close(); server.close(); process.exit(bad ? 1 : 0);
});
