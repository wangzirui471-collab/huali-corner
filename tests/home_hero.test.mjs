import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { homeHero, heroSlides } = await import('../web 7M/src/components/home-hero.js');

// 验证旧专题入口在轮播加载失败时仍有可用的静态链接。
test('mint home keeps topic destinations available before the carousel mounts', () => {
  const html = homeHero();
  assert.ok(html.includes('data-mint-carousel'));
  for (const go of ['home/living', 'home/books', 'home/free', 'forum/wants', 'publish']) {
    assert.ok(html.includes(`data-go="${go}"`), go);
  }
  assert.deepEqual(heroSlides.map(slide => slide.go), ['publish', 'home/books', 'home/living', 'forum/wants']);
});

test('mint carousel drops controls and autoplays every 2.5s without dorm photo', () => {
  const html = homeHero();
  // 四个文字 tab 和底部翻页箭头/页码控件均已移除。
  assert.doesNotMatch(html, /mint-carousel-pages|data-slide-index|mint-carousel-controls|data-slide-step|data-slide-status/);
  // 不再使用旧宿舍照片。
  assert.doesNotMatch(html, /dorm-room\.jpg/);
  // 四张专题均启用 3D 校园广告镜头。
  assert.equal((html.match(/data-campus-ad="/g) || []).length, 4);
  // 每 2.5 秒自动切换，且节点离开文档后自行清理定时器。
  const src = fs.readFileSync(path.join(ROOT, 'web 7M', 'src', 'components', 'home-hero.js'), 'utf8');
  assert.match(src, /setInterval\(/);
  assert.match(src, /show\(current \+ 1\)/);
  assert.match(src, /\},\s*2500\s*\)/);
  assert.match(src, /!carousel\.isConnected.*clearInterval\(timer\)/s);
  // 尊重减少动态效果偏好：监听变化并动态启停；悬停或聚焦时暂停防误触；手机端支持左右滑动。
  assert.match(src, /prefers-reduced-motion: reduce/);
  assert.match(src, /addEventListener\('change'/);
  assert.match(src, /pointerenter/);
  assert.match(src, /pointerleave/);
  assert.match(src, /touchstart/);
  assert.match(src, /touchend/);
});

test('homes no longer ship the codex龙娘推荐 rail', () => {
  const src = path.join(ROOT, 'web 7M', 'src');
  assert.equal(fs.existsSync(path.join(src, 'components', 'rec-rail.js')), false, 'rec-rail 组件应已删除');
  assert.equal(fs.existsSync(path.join(src, 'components', 'home-promos.js')), false, '旧单窗口专题组件应已删除');
  const home = fs.readFileSync(path.join(src, 'pages', 'home.js'), 'utf8');
  assert.doesNotMatch(home, /rec=1|recRail|codex龙娘/);
});
