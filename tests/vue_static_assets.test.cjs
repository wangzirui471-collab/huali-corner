/** 检查前端生产构建保留原公开样式、图片和办公/宠物静态包，不泄露项目配置与小程序源码。 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../web 7M');
const dist = path.join(root, 'dist');

/** 递归列出公开文件，排除新增的包作用域声明。 */
function walk(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.name === 'package.json') return [];
    return entry.isDirectory() ? walk(file) : [file];
  });
}

const cssFiles = [
  ...fs.readdirSync(root).filter(name => name.endsWith('.css')).map(name => path.join(root, name)),
  path.join(root, 'src/components/product-moderation.css'),
];
const assetFiles = walk(path.join(root, 'assets'));
const minifiedAssetCss = new Set([
  path.normalize('assets/home-mint/market-carousel-v2.css'),
  path.normalize('assets/home-mint/campus-experiences.css'),
  path.normalize('assets/home-mint/campus-ads.css'),
  path.normalize('assets/home-mint/platform.css'),
  path.normalize('assets/home-mint/showcase-fx.css'),
]);
for (const file of assetFiles) {
  const relative = path.relative(root, file);
  const builtFile = path.join(dist, relative);
  assert.ok(fs.existsSync(builtFile), '构建遗漏 ' + relative);
  if (minifiedAssetCss.has(path.normalize(relative))) {
    assert.ok(fs.statSync(builtFile).size <= fs.statSync(file).size, '样式瘦身异常 ' + relative);
  } else {
    assert.ok(fs.readFileSync(file).equals(fs.readFileSync(builtFile)), '原资源字节改变 ' + relative);
  }
}
for (const file of cssFiles) {
  const relative = path.relative(root, file);
  const builtFile = path.join(dist, relative);
  assert.ok(fs.existsSync(builtFile), '构建遗漏样式 ' + relative);
  assert.ok(fs.statSync(builtFile).size > 0 && fs.statSync(builtFile).size <= fs.statSync(file).size, '样式输出异常 ' + relative);
}
for (const file of ['favicon.ico', 'robots.txt', 'theme-boot.js']) {
  assert.ok(fs.existsSync(path.join(dist, file)), '缺少标准站点文件 ' + file);
}
for (const file of ['package.json', 'package-lock.json', 'vite.config.js', 'node_modules', 'src/main.js', 'miniprogram', 'miniprogram/package.json']) {
  assert.ok(!fs.existsSync(path.join(dist, file)), '构建混入配置、未编译入口或小程序源码 ' + file);
}
const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const built = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const stripQuery = tags => (tags || []).map(t => t.replace(/\?v=[^"]+/, ''));
assert.deepEqual(stripQuery(built.match(/<link\b[^>]*rel="stylesheet"[^>]*>/g)), stripQuery(source.match(/<link\b[^>]*rel="stylesheet"[^>]*>/g)), '样式链接加载顺序变化');
assert.ok(!(built.match(/<link\b[^>]*rel="stylesheet"[^>]*href="[^"?]+\.css"[^>]*>/)), '存在缺少版本号指纹的外链样式');
console.log(JSON.stringify({ok: true, staticFiles: assetFiles.length + cssFiles.length, stylesheetOrderPreserved: true, miniprogramExcluded: true, projectConfigExcluded: true}));
