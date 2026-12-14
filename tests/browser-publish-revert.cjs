// Isolated loopback only. Exercise the real editor, browser storage and publish endpoint.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const playwright = require('playwright');
const base = process.env.TEST_BASE_URL;
assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(process.env.HEYQUIZ_DATA_DIR, 'Supply the isolated server data directory');
const engine = process.env.BROWSER || 'chromium';
const id = 'qa-revert-' + randomUUID(), api = base + '/api/forms/' + id;
const headers = { Origin: base }, original = 'Original title', changed = 'Other tab saved this';

(async () => {
  const browser = await playwright[engine].launch(engine === 'chromium' ? { channel: process.env.CHROME_CHANNEL || 'chrome' } : {});
  const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
  context.setDefaultTimeout(20000);
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  await context.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const title = page => page.getByLabel('Quiz title', { exact: true });
  async function load(page, expected) {
    const hydrated = page.waitForResponse(r => r.url().startsWith(base + '/api/auth/session') || r.url().startsWith(base + '/api/session'));
    await page.goto(base + '/editor/' + id);
    await hydrated;
    await title(page).waitFor();
    assert.equal(await title(page).inputValue(), expected);
  }
  async function publish(page, revision, status) {
    await page.getByRole('navigation', { name: 'Quiz setup steps' }).getByRole('button', { name: 'Publish', exact: true }).click();
    await page.getByRole('button', { name: 'Review & publish', exact: true }).first().click();
    const response = page.waitForResponse(r => r.url() === api + '/publish' && r.request().method() === 'POST');
    await page.getByRole('dialog', { name: 'Ready to publish?' }).getByRole('button', { name: 'Publish now' }).click();
    const result = await response;
    assert.equal(result.request().headers()['if-match'], '"' + revision + '"');
    assert.equal(result.status(), status, await result.text());
    return result.json();
  }
  let created = false;
  try {
    assert.equal((await context.request.post(base + '/api/auth', { headers, data: { local: true } })).status(), 200);
    const result = await context.request.post(base + '/api/forms', { headers, data: {
      id, title: original, mode: 'survey', questions: [{ id: 'plain', title: 'What matters?', type: 'short_answer' }],
    } });
    assert.equal(result.status(), 201, await result.text());
    created = true;
    const initial = await result.json(), first = await context.newPage();
    await load(first, original);
    const copies = count => first.waitForFunction(({ id, count }) => [localStorage, sessionStorage].every(store =>
      Object.keys(store).filter(key => key.startsWith('pippi-draft:v2:') && key.includes(id)).length === count), { id, count });
    await title(first).fill('Transient title');
    await copies(1);
    await title(first).fill(original);
    await copies(0);
    await load(first, original);
    await copies(0);
    assert.equal((await (await context.request.get(api)).json()).revision, initial.revision);
    console.log('PASS undo before autosave clears both device copies and reload retains the original.');

    const second = await context.newPage();
    await load(second, original);
    const saved = second.waitForResponse(r => r.url() === api && r.request().method() === 'PUT');
    await title(second).fill(changed);
    const savedResponse = await saved;
    assert.equal(savedResponse.status(), 200, await savedResponse.text());
    const latest = await savedResponse.json();
    assert.equal(latest.title, changed);
    await first.bringToFront();
    await publish(first, initial.revision, 412);
    await first.getByRole('alert').filter({ hasText: 'changed elsewhere' }).waitFor();
    assert.equal((await context.request.get(base + '/play/' + id)).status(), 404);
    console.log('PASS another tab saved a newer revision and stale confirmation kept the quiz private.');
    await second.bringToFront();
    const receipt = await publish(second, latest.revision, 200);
    assert.equal(JSON.parse(receipt.publication.fingerprint).title, changed);
    await second.getByRole('dialog', { name: 'Your Quiz is Published!' }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS the editor holding the acknowledged revision can publish its reviewed draft.');
    await second.getByRole('button', { name: 'Close publication confirmation' }).click();
    const calls = [];
    let offline = true;
    await second.route(api + '/publish', async route => {
      const method = route.request().method();
      calls.push(method);
      if (method === 'GET') return offline ? route.abort() : route.continue();
      // Discard the response only after the actual local mutation committed.
      assert.equal((await route.fetch()).status(), 200);
      return route.abort();
    });
    const button = name => second.getByRole('button', { name, exact: true });
    await button('Pause publication').click();
    await second.getByRole('dialog', { name: 'Pause this quiz?' }).getByRole('button', { name: 'Pause publication' }).click();
    await second.getByText(/We couldn’t verify whether your public link is open/).waitFor();
    assert.ok(await button('Review & publish').first().isDisabled());
    assert.equal(await button('Share & embed').count(), 0);
    assert.equal(await second.getByRole('link', { name: /Open published quiz/ }).count(), 0);
    assert.deepEqual(calls, ['DELETE', 'GET']);
    offline = false;
    await button('Check live status').click();
    await second.getByText('Status checked. Your public link is closed to new responses.').waitFor();
    assert.deepEqual(calls, ['DELETE', 'GET', 'GET']);
    assert.ok(await button('Review & publish').first().isEnabled());
    assert.equal((await context.request.get(base + '/play/' + id)).status(), 404);
    console.log('PASS lost pause response plus offline check locks sharing until read-only retry verifies closure.');
    await button('Review & publish').first().click();
    await second.getByRole('dialog', { name: 'Ready to publish?' }).getByRole('button', { name: 'Publish now' }).click();
    await second.getByText('Status checked. Your public link is accepting new responses.').waitFor();
    await button('Share & embed').waitFor();
    assert.equal(await second.getByRole('dialog', { name: 'Your Quiz is Published!' }).count(), 0);
    assert.deepEqual(calls, ['DELETE', 'GET', 'GET', 'POST', 'GET']);
    assert.deepEqual(errors, []);
    console.log('PASS dropped publish response automatically recovers live status without a duplicate write.');
  } finally {
    try { if (created) assert.ok((await context.request.delete(api, { headers })).ok()); }
    finally { await browser.close(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
