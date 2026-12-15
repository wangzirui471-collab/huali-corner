import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('shell modal keeps close button outside scrolling body (Z-08)', () => {
  const shell = read('web 7M/src/core/shell.js');
  assert.match(shell, /class="modal"[^>]*><button[^>]*class="modal-close"[^>]*>.*?<\/button><div class="modal-body">\$\{html\}<\/div><\/section>/s);
  assert.ok(!shell.includes('</button>${html}</section>'));
});

test('modal CSS scrolls inner body and mobile close touch target >=44px', () => {
  const css = read('web 7M/styles.css');
  assert.match(css, /\.modal\{[^}]*overflow:hidden[^}]*display:flex;flex-direction:column\}/);
  assert.match(css, /\.modal-body\{flex:1 1 auto;min-height:0;overflow-y:auto/);
  assert.match(css, /\.modal-close\{[^}]*min-width:44px;min-height:44px/);
  const home = read('web 7M/home.css');
  assert.match(home, /\.modal:has\(\.settings-modal\) \.modal-body\s*\{[^}]*overflow:\s*hidden/s);
});

test('ai-pet migrates legacy saved position overlapping gift and persists safe position', () => {
  const s = read('web 7M/src/components/ai-pet.js');
  assert.match(s, /function giftVisibleRect\(\)/);
  assert.match(s, /function overlapsGift\(pos\)/);
  assert.match(s, /if \(ok && overlapsGift\(pos\)\) \{[\s\S]*?const safe = defaultPos\(\);[\s\S]*?pos = moveTo\(safe\.x, safe\.y\);[\s\S]*?savePos\(\);/);
  assert.match(s, /let pos = moveTo\(prev\.left \+ prev\.width \/ 2 - now\.width \/ 2, prev\.bottom - now\.height\);[\s\S]*?if \(overlapsGift\(pos\)\) \{[\s\S]*?const safe = defaultPos\(\);/);
});

test('public demo CSP allows blob image previews and workers', () => {
  const py = read('scripts/build_public_demo.py');
  const line = py.split(/\r?\n/).find(l => l.includes('Content-Security-Policy:'));
  assert.ok(line);
  assert.match(line, /img-src 'self' data: blob:/);
  assert.match(line, /worker-src 'self' blob:/);
  assert.match(line, /script-src 'self'/);
});
