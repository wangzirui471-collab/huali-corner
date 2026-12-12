const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const {chromium} = require(process.env.HUALI_PLAYWRIGHT_MODULE || 'playwright-core');

const root = path.resolve(__dirname, '../web 7M/dist');
let role = 'user';
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://local.invalid').pathname;
  if (pathname.startsWith('/api/')) {
    const config = {name:'Demo', trial:true, ai:false, auth_mode:'password', campus:'Campus', pilot:'College', colleges:[], grades:[], buildings:[]};
    const me = {id:42, nickname:'Synthetic User', role, college:'College', education:'', score:100};
    const staff = [{id:43,nickname:'Synthetic Staff',phone:'13900000000',role:'support',role_name:'客服',status:'active',online:false}];
    const value = pathname === '/api/config' ? config : pathname === '/api/me' ? me : pathname === '/api/admin/staff' ? staff : pathname === '/api/notifications' ? {unread:0} : [];
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(value));
  }
  let file = path.resolve(root, '.' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) && !path.extname(file)) file = path.join(root, 'index.html');
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  const mime = {'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.jpg':'image/jpeg'};
  res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({headless:true, executablePath:process.env.HUALI_BROWSER_EXECUTABLE || 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    for (const spec of [
      {role:'admin', width:800, admin:true, staff:true},
      {role:'owner', width:390, admin:true, staff:true},
      {role:'developer', width:800, admin:true, staff:true},
      {role:'support', width:800, admin:false, staff:true},
      {role:'user', width:1440, admin:false, staff:false},
    ]) {
      role = spec.role;
      const context = await browser.newContext({viewport:{width:spec.width,height:900}});
      await context.addInitScript(() => {
        localStorage.setItem('hc-token','synthetic-session');
        localStorage.setItem('hc-token-expires',String(Date.now()+86400000));
      });
      const page = await context.newPage();
      try {
        await page.goto('http://127.0.0.1:' + server.address().port + '/me', {waitUntil:'domcontentloaded'});
        await page.locator('.me-page').waitFor({timeout:10000});
        const admin = page.locator('.me-tools [data-go="admin"]');
        const staff = page.locator('.me-tools [data-go="staff"]');
        assert.equal(await admin.count(), Number(spec.admin), `${spec.role}: admin entry`);
        assert.equal(await staff.count(), Number(spec.staff), `${spec.role}: staff entry`);
        if (spec.admin) assert.equal(await admin.isVisible(), true, 'admin entry must be visible');
        if (spec.staff) assert.equal(await staff.isVisible(), true, 'staff entry must be visible');
        if (spec.admin) {
          await page.goto('http://127.0.0.1:' + server.address().port + '/admin/people', {waitUntil:'domcontentloaded'});
          await page.locator('[data-action="change-role"][data-id="43"]').click();
          const choices = await page.locator('#change-role-form select[name="role"] option').evaluateAll(nodes => nodes.map(node => node.value));
          assert.ok(choices.includes('support'), `${spec.role} can manage support`);
          assert.equal(choices.includes('admin'), ['owner','developer'].includes(spec.role), `${spec.role} high role choice`);
          assert.equal(choices.includes('developer'), ['owner','developer'].includes(spec.role), `${spec.role} developer choice`);
          assert.ok(!choices.includes('owner'), 'owner cannot be assigned through the UI');
        }
        console.log(`PASS ${spec.role} at ${spec.width}px`);
      } finally { await context.close(); }
    }
  } finally { await browser.close(); server.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
