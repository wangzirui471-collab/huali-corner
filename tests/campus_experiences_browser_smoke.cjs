/** 在已构建的首页比对地图点位、试读翻页和窄屏，不访问生产接口。 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.HUALI_PLAYWRIGHT_MODULE || 'playwright-core');

const candidate = path.resolve(__dirname, '../web 7M/dist');
const baseline = process.env.HUALI_CAMPUS_BASELINE;
const review = process.env.HUALI_CAMPUS_REVIEW;
const mime = {'.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.jpg':'image/jpeg', '.webp':'image/webp', '.png':'image/png', '.svg':'image/svg+xml'};
const exampleProducts = [{id:101,title:'合成数据结构教材',category:'books',nickname:'合成卖家',seller_id:9,price:1200,region:'广州校区',status:'available',photos:[]}];
const testApi = {'/api/config':{name:'华立转角',trial:true,ai:false,categories:[['books','教材书籍']],regions:['广州校区']},'/api/products':exampleProducts,'/api/me':{id:42,nickname:'合成同学',role:'user'}};

/** 提供构建资源与最小合成接口，拒绝离开静态文件根目录。 */
async function serve(dir) {
  const server = http.createServer((req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    if (pathname.startsWith('/api/')) {
      res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify(testApi[pathname] ?? []));
    }
    const file = path.resolve(dir,'.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.statusCode = 404;
      return res.end('missing');
    }
    res.setHeader('Content-Type',mime[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  return {server,origin:`http://127.0.0.1:${server.address().port}`};
}

/** 从可见的轮播入口打开真实专题弹窗。 */
async function openTopic(page, topic) {
  const carousel = page.locator('.mint-carousel');
  const active = carousel.locator('.mint-slide:not([hidden])');
  const art = topic === 'tour' ? 'gate' : topic;
  for (let step = 0; step < 4 && await active.getAttribute('data-art') !== art; step++) {
    await carousel.press('ArrowRight');
  }
  await active.locator(`[data-campus-open="${topic}"]`).click();
  return page.locator('dialog.campus-dialog[open]');
}

async function checkCarousel(browser, origin) {
  const page = await browser.newPage({reducedMotion:'no-preference'});
  try {
    await page.clock.install({time:0});
    await page.clock.pauseAt(1000);
    await page.goto(origin + '/#home');
    const slide = page.locator('.mint-slide:not([hidden])');
    await slide.waitFor();
    assert.equal(await page.locator('[data-slide-index],[data-slide-status]').count(),0);
    assert.equal(await slide.getAttribute('data-art'),'gate');
    await page.clock.runFor(2499);
    assert.equal(await slide.getAttribute('data-art'),'gate');
    await page.clock.runFor(1);
    assert.equal(await slide.getAttribute('data-art'),'books','首张应在 2500 ms 切换');
    for (const art of ['dorm','swap','gate']) {
      await page.clock.runFor(2500);
      assert.equal(await slide.getAttribute('data-art'),art);
    }
    const carousel = page.locator('.mint-carousel');
    await carousel.dispatchEvent('pointerenter',{pointerType:'mouse'});
    await page.clock.runFor(5000);
    assert.equal(await slide.getAttribute('data-art'),'gate');
    await carousel.dispatchEvent('pointerleave',{pointerType:'mouse'});
    await page.clock.runFor(2500);
    assert.equal(await slide.getAttribute('data-art'),'books');
    await slide.locator('[data-campus-open]').focus();
    await page.clock.runFor(2500);
    assert.equal(await slide.getAttribute('data-art'),'books','阅读或操作当前专题时应暂停');
    await carousel.press('ArrowRight');
    assert.equal(await slide.getAttribute('data-art'),'dorm');
  } finally {
    await page.close();
  }
}

async function checkTrade(trade) {
  const steps = trade.locator('[data-trade-step]');
  assert.equal(await steps.count(),4,'面交演示应有四个可单独查看的步骤');
  const photos = new Set();
  for (const [index,caption] of ['约','验书','交接','确认'].entries()) {
    await steps.nth(index).click();
    assert.equal(await steps.nth(index).getAttribute('aria-pressed'),'true');
    assert.match(await trade.locator('[data-trade-caption]').innerText(),new RegExp(caption));
    const pixels = await trade.locator('.campus-trade-image').evaluate(async node => {
      const photo = new Image();
      photo.src = getComputedStyle(node).backgroundImage.slice(5,-2);
      await photo.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 24;
      canvas.getContext('2d').drawImage(photo,0,0,32,24);
      return canvas.toDataURL();
    });
    photos.add(pixels);
  }
  assert.equal(photos.size,4,'四个步骤的照片应能解码且画面各不相同');
}

/** 有验收目录时，记录同尺寸的页面表现。 */
async function screenshot(dialog, name) {
  if (review) await dialog.screenshot({path:path.join(review, name + '.png')});
}

/** 对照原图检查代表点位的像素，并实际点击全部地点、实景及缩放控制。 */
async function checkMap(dialog) {
  const map = dialog.locator('[data-campus-model]');
  const img = map.locator('img');
  await img.evaluate(node => node.decode());
  assert.deepEqual(await img.evaluate(node => [node.naturalWidth,node.naturalHeight]), [1080,540]);
  const pointPixels = await map.evaluate(node => {
    const rect = node.querySelector('img').getBoundingClientRect();
    return [...node.querySelectorAll('[data-campus-point]')].map(pin => {
      const {x,y,width,height} = pin.getBoundingClientRect();
      return [Math.round((x + width/2 - rect.x) * 1080/rect.width),Math.round((y + height/2 - rect.y) * 540/rect.height)];
    });
  });
  assert.equal(pointPixels.length,15);
  assert.deepEqual(pointPixels[4],[872,74],'D1 在原图的右上角');
  assert.deepEqual(pointPixels[5],[222,181],'D2/D5/D6 在原图的左侧');
  assert.deepEqual(pointPixels[11],[755,275],'图书馆位置对齐原图');
  const choices = await dialog.locator('[data-campus-list]').all();
  for (const [i,choice] of choices.entries()) {
    await choice.click();
    assert.equal(await dialog.locator(`[data-campus-point="${i}"]`).getAttribute('aria-pressed'),'true');
    assert.match(await dialog.locator('[data-map-selection]').innerText(),new RegExp('^' + (i + 1) + ' · '));
  }
  await map.locator('[data-campus-point="11"]').click();
  assert.match(await dialog.locator('[data-map-selection]').innerText(),/本科图书馆/);
  await dialog.getByRole('button',{name:'放大地图'}).click();
  assert.ok(await map.evaluate(node => node.scrollWidth > node.clientWidth));
  await dialog.locator('[data-map-reset]').click();
  assert.equal(await map.evaluate(node => node.scrollLeft),0);
  await dialog.getByRole('button',{name:'3D 校园'}).click();
  const canvas = dialog.locator('[data-campus-scene] canvas');
  await canvas.waitFor();
  assert.ok(await map.isHidden());
  const page = dialog.page();
  /** 等待投影重画两帧，再比较旋转和复位后的像素。 */
  async function scenePixels() {
    return canvas.evaluate(node => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(node.toDataURL())))));
  }
  const start = await scenePixels();
  assert.ok(start.length > 7000,'画布应绘制楼群和地形');
  await dialog.getByRole('button',{name:'向右旋转'}).click();
  assert.notEqual(await scenePixels(),start);
  await dialog.locator('[data-map-reset]').click();
  assert.equal(await scenePixels(),start);
  await canvas.press('ArrowUp');
  assert.notEqual(await scenePixels(),start);
  await dialog.locator('[data-map-reset]').click();
  await dialog.getByRole('button',{name:'放大地图'}).click();
  assert.notEqual(await scenePixels(),start);
  await dialog.locator('[data-map-reset]').click();
  const {x,y,width,height} = await canvas.boundingBox();
  if (page.viewportSize().width < 500) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width*.45,y:y+height*.5}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+width*.62,y:y+height*.54}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await cdp.detach();
  } else {
    await page.mouse.move(x + width*.45,y + height*.50);
    await page.mouse.down();
    await page.mouse.move(x + width*.62,y + height*.54,{steps:5});
    await page.mouse.up();
  }
  assert.notEqual(await scenePixels(),start);
  await dialog.locator('[data-map-reset]').click();
  const picker=dialog.locator('[data-place-list]');
  assert.equal(await picker.locator('option:not([value=""])').count(),71);
  for(const key of ['L1','L2','L3','L4','L5','L6','L7','L8','L9','L10','L11','L12','L13','L15','L16','L17','L18']){
    assert.equal(await picker.locator(`option[value="${key}"]`).textContent(),key+' 栋');
  }
  await picker.selectOption('t5');
  const photo=dialog.locator('[data-place-image]');
  await photo.evaluate(node=>node.decode());
  assert.match(await dialog.locator('[data-place-name]').innerText(),/第五教学楼/);
  assert.match(await dialog.locator('[data-place-caption]').innerText(),/对应实景/);
  const firstPhoto=await photo.getAttribute('src');
  await dialog.getByRole('button',{name:'下一张'}).click();
  await photo.evaluate(node=>node.decode());
  assert.notEqual(await photo.getAttribute('src'),firstPhoto);
  await picker.selectOption('t3');
  assert.match(await dialog.locator('[data-place-caption]').innerText(),/区域航拍/);
  assert.match(await dialog.locator('[data-place-note]').innerText(),/暂未找到可确认的单栋照片/);
  const search=dialog.locator('[data-place-query]');
  await search.fill('L7');
  assert.equal(await picker.locator('option:not([value=""])').count(),1);
  await search.press('Enter');
  assert.equal(await dialog.locator('[data-place-name]').innerText(),'L7 栋');
  await search.fill('');
  await picker.selectOption('library');
  await photo.evaluate(node=>node.decode());
  assert.notEqual(await scenePixels(),start);
  await dialog.getByRole('button',{name:'楼名'}).click();
  await dialog.getByRole('button',{name:'俯视'}).click();
  await dialog.locator('[data-map-reset]').click();
  await scenePixels();
  await screenshot(dialog,'campus-3d-'+page.viewportSize().width);
  await dialog.getByRole('button',{name:'返回平面图'}).click();
  assert.ok(await map.isVisible());
  await dialog.locator('[data-campus-teaching-photo]').click();
  await dialog.locator('[data-campus-photo]').evaluate(node => node.decode());
  assert.match(await dialog.locator('[data-campus-caption]').innerText(),/图书馆正面/);
  await dialog.locator('[data-campus-mode="reference"]').click();
  assert.equal(await dialog.locator('[data-reference-map]').getAttribute('src'),await img.getAttribute('src'));
  await dialog.locator('[data-campus-mode="map"]').click();
  assert.match(await dialog.locator('[data-map-selection]').innerText(),/本科图书馆/);
}

/** 逐章翻过七章，检查公式、例题、展开答案，最后用目录和键盘定位。 */
async function checkBook(dialog) {
  const picker = dialog.locator('[data-book-chapter]');
  assert.equal(await picker.locator('option').count(),7);
  const prev = dialog.getByRole('button',{name:'上一页'});
  const next = dialog.getByRole('button',{name:'翻到下一页'});
  assert.ok(await prev.isDisabled());
  for (let i = 0; i < 7; i++) {
    const paper = dialog.locator('[data-campus-book] > article');
    assert.equal(await dialog.locator('[data-book-position]').innerText(),`${i + 1} / 7`);
    assert.equal(await paper.locator('.campus-book-formulas li').count(),3);
    assert.equal(await paper.locator('.campus-book-example li').count(),3);
    const summary = paper.locator('summary');
    await summary.click();
    assert.ok(await paper.locator('details p').isVisible());
    await summary.click();
    if (i < 6) await next.click();
  }
  assert.ok(await next.isDisabled());
  await picker.selectOption('5');
  assert.equal(await dialog.locator('h3').innerText(),'定积分的应用');
  await prev.press('ArrowLeft');
  assert.equal(await picker.inputValue(),'4');
  assert.match(await dialog.getByRole('link',{name:/出版社目录/}).getAttribute('href'),/^https:\/\/xuanshu\.hep\.com\.cn/);
}

/** 验证两张高清快照、原卡片的路由及页面可返回。 */
async function checkSideCards(page, width) {
  const side = page.locator('.mint-side');
  const cards = [['books','reading-room.jpg'],['free','shaded-garden.jpg']];
  for (const [channel, file] of cards) {
    const image = side.locator(`[data-go="home/${channel}"] img`);
    await image.evaluate(node => node.decode());
    assert.ok((await image.getAttribute('src')).endsWith('/' + file));
    assert.equal(await image.evaluate(node => node.naturalWidth),1080);
  }
  await screenshot(side,`side-cards-${width}`);
  for (const [channel] of cards) {
    await side.locator(`[data-go="home/${channel}"]`).click();
    await page.waitForURL(url => url.pathname === '/home/' + channel || ['#home/','#/home/'].some(prefix => url.hash === prefix + channel));
    await page.goBack();
    await page.waitForURL(url => url.pathname === '/home' || ['#home','#/home'].includes(url.hash));
  }
}

/** 从磁盘打开交互预览，验证它可离线使用并能展开原图。 */
async function checkPortablePreview(browser) {
  const preview = process.env.HUALI_CAMPUS_PORTABLE_PREVIEW;
  if (!preview) return;
  const {pathToFileURL} = require('node:url');
  const page = await browser.newPage({viewport:{width:1080,height:820},deviceScaleFactor:2});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(pathToFileURL(preview).href);
  const canvas=page.locator('#campus');
  await page.waitForFunction(()=>document.querySelector('#campus').width>1000);
  assert.ok((await canvas.evaluate(node=>node.toDataURL())).length>7000);
  await page.locator('[data-place-list]').selectOption('sports');
  assert.equal(await page.locator('[data-place-name]').innerText(),'文体楼');
  const galleryImage=page.locator('[data-place-image]');
  await galleryImage.evaluate(node=>node.decode());
  assert.match(await page.locator('[data-place-caption]').innerText(),/文体楼外观/);
  // 点击实际楼体/名称的画布热区，确保照片面板不是仅能从名录打开。
  const actual=await page.evaluate(() => {
    const cvs=document.getElementById('campus');
    const ctx=cvs.getContext('2d');
    const w=cvs.getBoundingClientRect().width,h=cvs.getBoundingClientRect().height;
    const view={yaw:-.18,pitch:.91,zoom:1,focus:null};
    const place=campusModelByKey.get('main');
    const roof=Math.max(...campusBuildings.filter(b=>b.key==='main').map(b=>b.h+b.roof+b.base));
    const [x,y]=projection(view,w,h).point(place.position,roof);
    return {x,y};
  });
  await page.locator('#reset').click();
  await canvas.evaluate(node=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await canvas.click({position:{x:actual.x,y:actual.y-16}});
  assert.match(await page.locator('[data-place-name]').innerText(),/本科综合楼/);
  await galleryImage.evaluate(node=>node.decode());
  await page.locator('summary').click();
  const image=page.locator('details img');
  await image.evaluate(node=>node.decode());
  assert.equal(await image.evaluate(node=>node.naturalWidth),1080);
  assert.deepEqual(errors,[]);
  if(review){
    const poster=await browser.newPage({viewport:{width:1680,height:980},deviceScaleFactor:1.5});
    await poster.goto(pathToFileURL(preview).href+'?poster=1');
    await poster.waitForFunction(()=>document.body.dataset.poster==='true'&&document.querySelector('canvas').width>2000);
    await poster.screenshot({path:path.join(review,'huali-campus-3d-labeled.png'),fullPage:true});
    await poster.close();
    await page.locator('summary').click();
    await page.screenshot({path:path.join(review,'huali-campus-3d-building-photo.png'),fullPage:true});
  }
  await page.close();
  console.log('离线互动预览、楼体点选及照片通过');
}

/** 两种视口逐项验证，旧版只用于同尺寸截图。 */
async function main() {
  const sites = [];
  let browser;
  try {
    sites.push(await serve(candidate));
    if (baseline) sites.push(await serve(baseline));
    browser = await chromium.launch({headless:true, executablePath:process.env.HUALI_BROWSER_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
    await checkPortablePreview(browser);
    for (const [{origin}, before] of sites.map((site,i) => [site,i === 1])) {
      for (const width of [1440,390]) {
        const page = await browser.newPage({viewport:{width,height:900},isMobile:width===390,hasTouch:width===390,reducedMotion:'reduce'});
        const errors = [];
        page.on('pageerror',error => errors.push(error.message));
        await page.goto(origin + '/#home');
        await page.locator('.mint-hero').waitFor();
        await page.locator('[data-home-catalog][aria-busy="false"]').waitFor();
        if (!before) assert.ok(await page.locator('[data-slide-playback]').isHidden());
        const map = await openTopic(page,'dorm');
        if (!before) await checkMap(map);
        await screenshot(map,`${before?'before':'after'}-map-${width}`);
        await map.getByRole('button',{name:'关闭专题'}).click();
        const book = await openTopic(page,'books');
        if (!before) {
          await checkBook(book);
          await book.locator('[data-book-chapter]').selectOption('1');
          await book.locator('[data-campus-book] > article summary').click();
          assert.ok(await book.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
          await book.evaluate(node => node.scrollTo(0,0));
        }
        await screenshot(book,`${before?'before':'after'}-book-${width}`);
        await book.getByRole('button',{name:'关闭专题'}).click();
        if (!before) {
          const tour = await openTopic(page,'tour');
          assert.ok(await tour.locator('[data-campus-model]').isVisible());
          await tour.getByRole('button',{name:'关闭专题'}).click();
          const trade = await openTopic(page,'swap');
          await checkTrade(trade);
          await trade.getByRole('button',{name:'关闭专题'}).click();
          await checkSideCards(page,width);
          await page.evaluate(() => sessionStorage.setItem('hc-token','synthetic-campus-user'));
          await page.goto(origin + '/?campus-smoke#/forum/wants');
          await page.locator('.campus-want-banner [data-campus-open="swap"]').click();
          await checkTrade(page.locator('dialog.campus-dialog[open]'));
        }
        assert.deepEqual(errors,[]);
        await page.close();
        console.log(`${before?'改前取证':'功能通过'} · ${width}px`);
      }
    }
    await checkCarousel(browser, sites[0].origin);
    console.log('首页轮播 2500 ms 切换、循环、暂停与恢复通过');
  } finally {
    await browser?.close();
    await Promise.all(sites.map(({server}) => new Promise(resolve => server.close(resolve))));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
