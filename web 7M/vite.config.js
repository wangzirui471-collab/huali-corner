/** 当前网页框架构建：编译 Vue 入口，原样保留样式、图片和办公/宠物静态包。 */
import {defineConfig} from 'vite';
import vue from '@vitejs/plugin-vue';
import {fileURLToPath} from 'node:url';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

const root = fileURLToPath(new URL('.', import.meta.url));
const stylesheetTags = new Map();

/** 对公开静态样式做安全瘦身：仅移除多行注释与多余空行，不改写任何选择器与层叠顺序。 */
function minifyStaticCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** 计算静态文件短内容指纹，防止缺少版本号参数的样式被长缓存锁死。 */
function shortHash(filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return '';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 8);
}

/** 留住现有样式链接，避免合并改变层叠顺序，同时排除小程序源码并补齐静态协议文件。 */
function preserveStyles() {
  return [{
    name: 'huali-preserve-static-styles',
    /** 开发时同样按原字节提供链接样式，避免开发与预览不一致。 */
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url, 'http://local.invalid');
        if (url.pathname === '/theme-boot.js') {
          const bootFile = path.resolve(root, 'theme-boot.js');
          if (fs.existsSync(bootFile)) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            return fs.createReadStream(bootFile).pipe(res);
          }
        }
        if (!url.pathname.endsWith('.css') || url.searchParams.has('import')) return next();
        const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
        if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', 'text/css; charset=utf-8');
        fs.createReadStream(file).pipe(res);
      });
    },
    transformIndexHtml:
      {order: 'pre', handler(html) {
        stylesheetTags.clear();
        return html
          .replace(/<script\b[^>]*src="\/theme-boot\.js(?:\?[^"]*)?"[^>]*><\/script>/g, () => '<!--huali-theme-boot-->')
          .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/g, tag => {
            const marker = '<!--huali-style-' + stylesheetTags.size + '-->';
            stylesheetTags.set(marker, tag);
            return marker;
          });
      }},
    /** 仅复制公开网页资源，绝不把小程序源码、依赖、源码和配置当成公网网页文件发布。 */
    writeBundle(options) {
      const out = path.resolve(options.dir || path.join(root, 'dist'));
      for (const item of fs.readdirSync(root, {withFileTypes: true})) {
        if (item.name === 'assets') {
          fs.cpSync(path.join(root, item.name), path.join(out, item.name), {
            recursive: true,
            filter: source => path.basename(source) !== 'package.json',
          });
        } else if (item.name.endsWith('.css')) {
          const srcText = fs.readFileSync(path.join(root, item.name), 'utf8');
          fs.writeFileSync(path.join(out, item.name), minifyStaticCss(srcText), 'utf8');
        }
      }
      // 对 assets 下常用的公开样式也同步瘦身
      for (const relCss of ['assets/home-mint/market-carousel-v2.css', 'assets/home-mint/campus-experiences.css', 'assets/home-mint/campus-ads.css', 'assets/home-mint/platform.css', 'assets/home-mint/showcase-fx.css']) {
        const absCss = path.join(out, relCss);
        if (fs.existsSync(absCss)) {
          fs.writeFileSync(absCss, minifyStaticCss(fs.readFileSync(absCss, 'utf8')), 'utf8');
        }
      }
      const css = 'src/components/product-moderation.css';
      fs.mkdirSync(path.dirname(path.join(out, css)), {recursive: true});
      fs.writeFileSync(path.join(out, css), minifyStaticCss(fs.readFileSync(path.join(root, css), 'utf8')), 'utf8');
      const themeBoot = path.join(root, 'theme-boot.js');
      if (fs.existsSync(themeBoot)) fs.copyFileSync(themeBoot, path.join(out, 'theme-boot.js'));
      // 输出标准根路径小图标与爬虫规则，消除浏览器报错并阻止搜索引擎抓取后台路径
      const ico = path.join(root, 'assets/favicon.ico');
      if (fs.existsSync(ico)) fs.copyFileSync(ico, path.join(out, 'favicon.ico'));
      fs.writeFileSync(
        path.join(out, 'robots.txt'),
        'User-agent: *\nDisallow: /api/\nDisallow: /admin\nDisallow: /staff\nDisallow: /messages\nDisallow: /orders\nDisallow: /me\n',
        'utf8'
      );
    },
  }, {
    name: 'huali-restore-static-styles',
    transformIndexHtml: {order: 'post', handler(html) {
      for (const [marker, tag] of stylesheetTags) {
        const versioned = tag.replace(/href="([^"?]+\.css)(?:\?[^"]*)?"/, (full, href) => {
          const h = shortHash(path.resolve(root, '.' + href));
          return h ? `href="${href}?v=${h}"` : full;
        });
        html = html.replace(marker, versioned);
      }
      const bootHash = shortHash(path.join(root, 'theme-boot.js'));
      const bootTag = bootHash ? `<script src="/theme-boot.js?v=${bootHash}"></script>` : '<script src="/theme-boot.js"></script>';
      html = html.replace('<!--huali-theme-boot-->', bootTag);
      return html;
    }},
  }];
}

/** 开发代理只允许本机服务；不读取旧 remote:true Worker 配置。 */
function localBackend() {
  const target = process.env.HUALI_DEV_API_ORIGIN || 'http://127.0.0.1:8081';
  const url = new URL(target);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('HUALI_DEV_API_ORIGIN 仅允许本机 HTTP 服务');
  }
  return target;
}

export default defineConfig({
  root,
  publicDir: false,
  plugins: [vue(), ...preserveStyles()],
  build: {
    outDir: 'dist', target: ['es2022', 'safari16.4'], assetsDir: 'assets/framework', assetsInlineLimit: 0, sourcemap: false,
    rolldownOptions: {output: {
      /** 既有图片保持原地址与字节，只有新编译的脚本使用内容摘要文件名。 */
      assetFileNames(asset) {
        const original = asset.originalFileNames?.[0]?.replaceAll('\\', '/');
        return original?.startsWith('assets/') ? original : 'assets/framework/[name]-[hash][extname]';
      },
    }},
  },
  server: {proxy: {'/api': {target: localBackend()}, '/media': {target: localBackend()}}},
});
