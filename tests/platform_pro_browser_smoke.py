"""使用临时 SQLite 数据和打包后的前端验证交易与后台入口。"""
import os
import sys
import tempfile
import threading
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'Backend mission'))
from server import make_server
from test_platform_pro import make_jpeg_bytes


def run():
    with tempfile.TemporaryDirectory() as folder, sync_playwright() as pw:
        server = make_server(folder, 0, web=ROOT / 'web 7M' / 'dist')
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f'http://127.0.0.1:{server.server_port}'
        m = server.market

        def login(phone):
            return m.login(phone, m.request_code(phone)['demo_code'])

        seller, buyer, admin = map(login, ['13800000001','13800000002','19065322759'])
        uid = seller['user']['id']
        ids = []
        for i, title in enumerate(['台灯','阅读灯','书桌灯','护眼灯']):
            photo = m.add_upload(uid, make_jpeg_bytes((50,120,80+i*12)), 'front')
            ids.append(m.publish(uid,dict(title=title,description='九成新，图书馆面交',category='living',
                price=1200+i*400,delivery='pickup',region='图书馆',photos=[photo['id']],light_mode=True))['id'])
        order = m.checkout(buyer['user']['id'],dict(product_ids=[ids[3]],delivery='pickup',appointment=time.time()+3600,key='order1'))
        browser = pw.chromium.launch(channel=os.environ.get('HUALI_BROWSER_CHANNEL'))
        page = browser.new_page(viewport={'width':390,'height':844})
        page.set_default_timeout(7000)
        errors = []
        page.on('pageerror',lambda err: errors.append(str(err)))
        page.on('response',lambda r: print(r.status,r.url) if r.status>=400 and '/api/' in r.url else None)
        page.goto(base)
        action = lambda name: page.locator(f'[data-action="{name}"]').first

        def visit(user, path):
            page.evaluate("token=>localStorage.setItem('hc-token',token)",user['token'])
            page.goto(base+'/'+path,wait_until='load')

        def capture(name):
            page.wait_for_timeout(250)
            if os.environ.get('HUALI_PRO_SHOTS'):
                page.screenshot(path=str(Path(tempfile.gettempdir())/('huali-pro-'+name+'.png')))
            assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'), name

        try:
            page.locator('.campus-ticker a').wait_for()
            visit(buyer,'item/'+str(ids[1]))
            page.locator('.campus-range').wait_for()
            page.locator('.campus-range').evaluate("el => el.scrollIntoView({block:'center'})")
            capture('item')
            assert not page.locator('.mobile-nav').is_visible()
            assert not page.locator('#ai-pet').is_visible()
            if page.locator('[data-action=ai-pet-open]:visible').count():
                page.locator('[data-action=ai-pet-open]:visible').first.click()
                page.locator('#ai-pet-panel').wait_for()
            page.set_viewport_size({'width':320,'height':720})
            page.evaluate("document.documentElement.dataset.theme='dark'")
            if page.locator('#ai-pet-panel').is_visible():
                page.locator('#ai-pet-close').click()
            capture('item-narrow')
            page.set_viewport_size({'width':390,'height':844})
            visit(seller,'publish')
            page.locator('#publish-form [name=title]').fill('实拍图草稿')
            page.locator('#publish-form [name=campus]').select_option('jm-huali')
            page.locator('#publish-form [name=front]').set_input_files(
                {'name':'draft.jpg','mimeType':'image/jpeg','buffer':make_jpeg_bytes()})
            page.get_by_text('本标签页已暂存',exact=False).wait_for(state='attached')
            page.locator('#publish-draft-status').filter(has_text='已于').wait_for(state='attached')
            page.reload()
            page.get_by_text('已恢复 1 张实拍图',exact=False).wait_for(state='attached')
            assert page.locator('#publish-form [name=campus]').input_value()=='jm-huali'
            assert page.locator('#publish-form [name=front]').evaluate('el=>el.files.length')==1
            action('clear-draft').click()
            page.reload()
            assert page.locator('#publish-form [name=front]').evaluate('el=>el.files.length')==0
            visit(seller,'listings')
            check = page.locator('[name=listing-id]').first
            check.check()
            capture('listings')
            page.locator('[data-value=discount]').click()
            page.locator('[data-dialog-ok]').click()
            page.locator('[name=listing-id]:checked').wait_for(state='detached')
            assert sum(m.product(pid)['price'] for pid in ids) < 7200
            page.locator('[name=listing-id]').first.check()
            page.locator('[data-value=delist]').click()
            page.locator('[data-dialog-ok]').click()
            action('relist').wait_for()
            action('trash-list').click()
            action('trash-restore').click()
            action('relist').wait_for(state='detached')
            visit(seller,'orders')
            action('show-receipts').click()
            page.locator('#receipt-form input[type=file]').set_input_files(
                {'name':'receipt.jpg','mimeType':'image/jpeg','buffer':make_jpeg_bytes()})
            page.locator('#receipt-form button').click()
            page.locator('.trade-proof img[src]').wait_for()
            visit(buyer,'orders')
            action('show-receipts').click()
            page.locator('.trade-proof img[src]').evaluate('img => img.decode()')
            capture('order')
            url = base + m.order_receipts(order['id'])[0]['url']
            for suffix in ('','?size=thumb'):
                for actor,expected in ((None,401),(admin,403),(buyer,200),(seller,200)):
                    headers = {'Authorization':'Bearer '+actor['token']} if actor else {}
                    response = page.request.get(url+suffix,headers=headers)
                    assert response.status == expected, (expected,response.status)
                    assert response.headers.get('cache-control') == 'no-store'
            photo = m.order(uid,order['id'])['items'][0]['photo']
            with m.tx() as db:
                db.execute("UPDATE products SET status='removed' WHERE id=?",(ids[3],))
            for actor,expected in ((None,403),(admin,403),(buyer,200),(seller,200)):
                headers = {'Authorization':'Bearer '+actor['token']} if actor else {}
                response = page.request.get(base+photo+'?size=thumb',headers=headers)
                assert response.status == expected, (expected,response.status)
                assert response.headers.get('cache-control') == 'no-store'
            visit(buyer,'orders/?id='+str(order['id']))
            page.locator('.order-card:focus img[src]').evaluate('img=>img.decode()')
            visit(buyer,'me')
            action('campus-verify').click()
            page.locator('#email-verify [name=email]').fill('student@hualixy.edu.cn')
            action('email-send').click()
            notice = page.locator('#email-verify [role=status]')
            notice.wait_for()
            page.locator('#email-verify [name=code]').fill(notice.inner_text()[-6:])
            page.locator('#email-verify button.primary').click()
            page.locator('#email-verify').wait_for(state='detached')
            assert m.campus_verify_status(buyer['user']['id'])['verified']
            page.set_viewport_size({'width':1280,'height':850})
            visit(admin,'admin/dashboard')
            action('ops-health').wait_for()
            capture('ops')
            with page.expect_download() as download:
                action('export-csv').click()
            assert download.value.path().read_bytes().startswith(bytes.fromhex('efbbbf'))
            action('ops-health').click()
            action('ops-clean').wait_for()
            visit(admin,'admin/bulletins')
            form=page.locator('#bulletin-form')
            form.locator('[name=title]').fill('周五夜市')
            form.locator('[name=body]').fill('来试试星星纸袋')
            form.locator('[name=link]').select_option('night')
            capture('bulletins')
            form.locator('[type=submit]').click()
            page.locator('[data-dialog-ok]').click()
            action('bulletin-revoke').wait_for()
            visit(buyer,'home')
            page.locator('.night-entry-banner a').wait_for()
            capture('home-banner')
            page.locator('.campus-bulletin a').click()
            page.locator('#bag').wait_for()
            assert 'CAMPUS AFTER HOURS' not in page.locator('body').inner_text()
            page.mouse.move(245,240)
            capture('night')
            page.locator('#bag').click()
            page.locator('.tickets a').first.wait_for()
            assert page.locator('.tickets a').count() == 4
            assert page.locator('.tickets a[href^="/item/"]').count() >= 3
            page.locator('#reroll').click()
            assert page.locator('.tickets a').count() == 4
            page.wait_for_timeout(500)
            capture('night-open')
            page.set_viewport_size({'width':375,'height':812})
            capture('night-mobile')
            page.locator('#motion').click()
            page.locator('#open').click()
            assert page.locator('.tickets').is_hidden()
            page.set_viewport_size({'width':1280,'height':850})
            visit(admin,'admin/bulletins')
            action('bulletin-revoke').click()
            page.locator('[data-dialog-ok]').click()
            action('bulletin-revoke').wait_for(state='detached')
            assert not m.public_bulletins('gz-huali')['items']
            with m.tx() as db:
                db.execute("UPDATE orders SET status='paid',appointment=? WHERE id=?",(time.time()-60,order['id']))
            visit(admin,'admin/follow')
            page.locator('[data-value=claim]').click()
            page.locator('[data-value=note]').click()
            page.locator('.dialog-form input[name=value]').fill('跟进中')
            page.locator('.dialog-form').press('Enter')
            page.locator('.ops-case summary').filter(has_text='跟进中').wait_for()
            capture('follow')
            page.locator('[data-value=remind]').click()
            page.locator('[data-dialog-ok]').click()
            page.get_by_text('24 小时内已提醒').wait_for()
            page.locator('[data-value=release]').click()
            page.locator('[data-dialog-ok]').click()
            page.locator('[data-value=claim]').wait_for()
            visit(admin,'admin/orders')
            page.locator('#admin-orders-search [name=q]').fill(str(order['id']))
            page.locator('#admin-orders-search button[type=submit]').click()
            page.locator('[data-action=admin-order-detail]').first.click()
            page.locator('#overlay h2').filter(has_text='订单明细').wait_for()
            capture('admin-orders')
            page.locator('#overlay .modal-close').click()
            visit(admin,'admin/ops')
            page.locator('#platform-settings-form [name=support_hours]').fill('09:00–21:30')
            page.locator('#platform-settings-form [name=night_market_slogan]').fill('校园夜间好物盲袋已就位')
            page.locator('#platform-settings-form button[type=submit]').click()
            page.locator('[data-dialog-ok]').click()
            page.locator('#platform-settings-form[data-rev="1"]').wait_for()
            action('ops-refresh').click()
            assert page.locator('#platform-settings-form [name=support_hours]').input_value() == '09:00–21:30'
            capture('admin-ops')
            action('ops-backup-now').click()
            page.locator('[data-dialog-ok]').click()
            page.get_by_text('.zip',exact=False).first.wait_for()
            visit(admin,'admin/overview')
            page.get_by_text('待跟进订单').wait_for()
            visit(admin,'staff/products')
            page.locator('input[name=moderation-id]').first.check()
            action('moderate-selection').wait_for()
            assert not errors, errors
            print('PASS platform browser')
        except Exception:
            print('page',page.url,errors,page.locator('body').inner_text()[-420:])
            raise
        finally:
            browser.close()
            server.shutdown()
            server.server_close()


if __name__ == '__main__':
    run()
