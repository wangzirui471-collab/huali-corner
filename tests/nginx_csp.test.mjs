import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';

const conf = fs.readFileSync(new URL('../deploy/nginx/default.conf', import.meta.url), 'utf8');

test('repo nginx config carries strict CSP on every static-serving location', () => {
  const cspLines = conf.split(/\r?\n/).filter(l => l.includes('add_header Content-Security-Policy'));
  assert.equal(cspLines.length, 4);
  for (const line of cspLines) {
    for (const directive of [
      "default-src 'self'",
      "img-src 'self' data: blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "worker-src 'self' blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ]) {
      assert.ok(line.includes(directive), `missing directive: ${directive}`);
    }
    assert.ok(!line.includes("script-src 'self' 'unsafe-inline'"));
    assert.ok(!line.includes("'unsafe-eval'"));
  }
  for (const marker of [
    'location ^~ /assets/night-market/ {',
    'location ^~ /assets/ {',
    'location ~* \\.(css|js',
    'location / {',
  ]) {
    const idx = conf.indexOf(marker);
    assert.ok(idx >= 0, `missing location: ${marker}`);
    const end = conf.indexOf('}', idx);
    const block = conf.slice(idx, end);
    assert.ok(block.includes('add_header Content-Security-Policy'), `CSP missing in ${marker}`);
  }
});
