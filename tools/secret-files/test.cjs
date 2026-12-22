// Run with NODE_PATH pointing to an installed Playwright module.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../../docs');
const server = http.createServer((req, res) => {
  const file = path.join(root, new URL(req.url, 'http://localhost').pathname);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  try { res.setHeader('Content-Type', types[path.extname(file)] || 'text/plain'); res.end(fs.readFileSync(file)); }
  catch { res.writeHead(404); res.end(); }
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => requests.push(r.url()));
    await page.goto(origin + '/secret_files.html');
    await page.waitForFunction(() => typeof editor !== 'undefined' && editor.getMarkdown);
    await page.evaluate(() => editor.setMarkdown('# Hello\n\n**bold** and [link](https://example.com)\n\n- item'));
    assert((await page.evaluate(() => editor.getMarkdown())).includes('**bold**'));
    await page.locator('#contents a:visible').click();
    assert(await page.locator('#link-dialog').isVisible());
    await page.locator('#close-link').click();
    for (const html of [
      '<img src=x onerror="window.pwned=1">',
      '<svg><g onload="window.pwned=1"></g></svg>',
      '<a href="javascript:window.pwned=1">bad</a>',
      '<iframe srcdoc="<script>parent.pwned=1</script>"></iframe>',
      '<math><mtext><table><mglyph><style><!--</style><img title="--><img src=x onerror=window.pwned=1>">',
    ]) {
      // The malformed MathML case can be rejected by TOAST UI's parser.
      // Rejection is not an execution bypass, but remains a library limitation.
      await page.evaluate(html => {
        try { editor.setMarkdown(html); }
        catch (error) {
          if (!html.startsWith('<math>')) throw error;
          editor.setMarkdown('');
        }
      }, html);
      assert.equal(await page.evaluate(() => !!window.pwned), false);
      assert.equal(await page.locator('#contents').evaluate(el => [...el.querySelectorAll('*')].some(node => [...node.attributes].some(a => /^on/i.test(a.name) || (/^(href|src)$/i.test(a.name) && /^javascript:/i.test(a.value))))), false);
    }
    await page.evaluate(() => {
      const s = document.createElement('script'); s.textContent = 'window.inlineRan = true'; document.body.append(s);
      const b = document.createElement('button'); b.setAttribute('onclick', 'window.handlerRan = true'); document.body.append(b); b.click();
    });
    assert.equal(await page.evaluate(() => !!window.inlineRan || !!window.handlerRan), false);
    const cryptoResult = await page.evaluate(async () => {
      const data = await encode('test secret', 'test-only-password');
      const text = await decode(data, 'test-only-password');
      data[data.length - 1] ^= 1;
      let rejected = false; try { await decode(data, 'test-only-password'); } catch { rejected = true; }
      return { text, rejected };
    });
    assert.deepEqual(cryptoResult, { text: 'test secret', rejected: true });
    await page.evaluate(() => { editor.setMarkdown('test'); handle = {}; savedContents = editorText(); });
    for (const key of ['Escape', 'Enter']) {
      await page.locator('#password').click();
      assert(await page.locator('#cancel-password').evaluate(el => el === document.activeElement));
      await page.keyboard.press(key);
      assert(!(await page.locator('#password-dialog').isVisible()));
    }
    await page.evaluate(() => {
      window.calls = [];
      recentHandles.set(1, {
        requestPermission: async options => { calls.push(['permission', options.mode, navigator.userActivation.isActive]); return 'granted'; },
        getFile: async () => { calls.push(['read']); return new File(['fresh disk text'], 'test.md'); },
      });
      remember = async () => {};
      recent.add(new Option('test.md', '1'));
    });
    await page.selectOption('#recent', '1');
    await page.waitForFunction(() => document.querySelector('#status').textContent === 'Opened test.md.');
    assert.deepEqual(await page.evaluate(() => calls), [['permission', 'readwrite', true], ['read']]);
    assert((await page.evaluate(() => editorText())).includes('fresh disk text'));
    assert.deepEqual(errors, []);
    assert(requests.every(url => url.startsWith(origin + '/') || url.startsWith('data:') || url.startsWith('blob:')));
    console.log('PASS: editor formatting and link confirmation; malicious HTML sanitization; CSP blocks inline scripts/handlers; encryption roundtrip and tamper rejection; dialog keyboard focus; recent-file permission flow (mocked); no remote requests or page errors.');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); server.close(); process.exitCode = 1; });
