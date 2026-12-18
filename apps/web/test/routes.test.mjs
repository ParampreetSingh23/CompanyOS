import assert from 'node:assert/strict';
import { test } from 'node:test';
const base = process.env.WEB_TEST_URL ?? 'http://localhost:3000';
const signedIn = { headers: { cookie: 'cos_authed=1' }, redirect: 'manual' };

test('known aliases preserve query strings and land on real routes', async () => {
  for (const [source, target] of [['/meeting', '/meetings'], ['/dashboard', '/'], ['/dasboard', '/']]) {
    const response = await fetch(`${base}${source}?check=route`, signedIn);
    assert.equal(response.status, 307, source);
    const location = new URL(response.headers.get('location'), base);
    assert.equal(location.pathname, target);
    assert.equal(location.searchParams.get('check'), 'route');
    assert.equal((await fetch(location, signedIn)).status, 200);
  }
});
test('all sidebar destinations exist and signed-out access is guarded', async () => {
  for (const path of ['/', '/chat', '/meetings', '/documents', '/projects', '/calendar', '/directory', '/assistant', '/settings']) {
    const response = await fetch(base + path, signedIn);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), /<title>[^<]*Rabbitt AI<\/title>/, path);
    const anonymous = await fetch(base + path, { redirect: 'manual' });
    assert.equal(anonymous.status, 307, path);
    assert.equal(new URL(anonymous.headers.get('location'), base).pathname, '/login');
  }
});
test('unknown addresses show a readable recovery page', async () => {
  const response = await fetch(base + '/no-such-companyos-page', signedIn);
  assert.equal(response.status, 404);
  const html = await response.text();
  assert.ok(html.includes('Page not found'));
  assert.ok(html.includes('Return to Home'));
});
