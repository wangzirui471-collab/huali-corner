import argparse,base64,hashlib,ipaddress,json,mimetypes,os,secrets,socket,time,threading,traceback
from decimal import Decimal
from pathlib import Path
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlsplit,parse_qs,unquote
from app.market import Market,DomainError
from app.account.avatars import MAX_AVATAR_BYTES
from app.seed import seed as seed_data
from app.core.config import WEB,COLLEGES_JSON,GRADES,data_dir
# 头像走 JSON base64 上传：编码后体积是原文件的 4/3，再留一点 JSON 外壳余量。
# 这个上限只用在头像路由上；其余 POST 仍是下面那个 8 MiB，不扩大既有面。
AVATAR_JSON_LIMIT=4*((MAX_AVATAR_BYTES+2)//3)+65536
# Windows registry associations can label .js as text/plain. Core web types
# must be deterministic because browsers enforce nosniff for scripts/styles.
ASSET_TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml; charset=utf-8','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon'}


def _json_number(value):
    # MySQL returns Decimal for aggregate values such as SUM(integer), whereas
    # SQLite returns JSON-compatible numbers. Keep integer totals exact.
    if isinstance(value,Decimal) and value.is_finite():
        return int(value) if value==value.to_integral_value() else float(value)
    raise TypeError(f'Object of type {type(value).__name__} is not JSON serializable')

class Handler(BaseHTTPRequestHandler):
    # HTTP/1.1 才能复用连接。默认是 1.0，每个请求都要新开一条 TCP：
    # 本机感觉不出来，但走 Cloudflare Tunnel 时首页要拉 39 个 ES 模块，
    # 39 次握手 × 一百多毫秒就是几秒，还容易让边缘侧超时回 502。
    # respond() 每条响应都带 Content-Length，所以开着 keep-alive 是安全的。
    protocol_version='HTTP/1.1'
    def setup(self):
        super().setup();self.connection.settimeout(20)
    def log_message(self,*args):pass
    def respond(self,data,status=200,kind='application/json; charset=utf-8',cache='no-store',etag=None,head_only=False,extra_headers=None):
        body=json.dumps(data,ensure_ascii=False,default=_json_number).encode() if kind.startswith('application/json') else data
        if etag and status==200 and self.headers.get('If-None-Match','').strip()==etag:
            self.send_response(304);self.send_header('Cache-Control',cache);self.send_header('ETag',etag)
            self.send_header('X-Content-Type-Options','nosniff');self.send_header('X-Frame-Options','DENY')
            self.send_header('Referrer-Policy','same-origin');self.end_headers();return
        self.send_response(status);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(body)))
        self.send_header('Cache-Control',cache);self.send_header('X-Content-Type-Options','nosniff');self.send_header('X-Frame-Options','DENY')
        if etag:self.send_header('ETag',etag)
        if extra_headers:
            for k,v in extra_headers.items():self.send_header(k,v)
        self.send_header('Referrer-Policy','same-origin');self.send_header('Permissions-Policy','camera=(), microphone=(), geolocation=()')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'")
        self.end_headers()
        if not head_only:self.wfile.write(body)
    def discard_body(self,length,cap=32*1024*1024):
        """超限请求也要先把 body 读掉，再回 413。

        旧写法在读完 Content-Length 后直接 raise，连接随即关闭；浏览器 fetch
        往往只看到「连接被重置」，用户不知道是图片太大。这里按 64KB 分块读掉
        （最多 cap，避免被异常超大请求拖住），让客户端能正常读到 JSON 错误。
        """
        remaining=min(max(int(length or 0),0),cap)
        previous=None
        try:
            previous=self.connection.gettimeout()
            # 只等一小会儿：客户端可能只是「声明了 Content-Length 却没真发」，
            # 或者发到一半断了。不能为了一条错误请求把工作线程挂满 20 秒。
            self.connection.settimeout(2.0)
            while remaining>0:
                chunk=self.rfile.read(min(65536,remaining))
                if not chunk:break
                remaining-=len(chunk)
        except OSError:
            pass
        finally:
            try:
                if previous is not None:self.connection.settimeout(previous)
            except OSError:
                pass

    def token(self):
        authorization=self.headers.get('Authorization','')
        return authorization[len('Bearer '):] if authorization.startswith('Bearer ') else ''
    def uid(self):return self.server.market.user(self.token())
    def optional_user(self):
        try:return self.uid()
        except DomainError:return None
    def do_GET(self):self.handle_request('GET')
    def do_HEAD(self):self.handle_request('HEAD')
    def do_POST(self):self.handle_request('POST')
    def handle_request(self,method):
        head_only=(method=='HEAD')
        req_method='GET' if head_only else method
        m=self.server.market;p=urlsplit(self.path).path;query={k:v[0] for k,v in parse_qs(urlsplit(self.path).query).items()}
        try:
            origin=self.headers.get('Origin')
            if origin:
                # 允许的 Origin 有两个来源，缺一不可：
                #   1. 显式配置的 public_origin（反代/公网域名）；
                #   2. 请求自身的 Host（X-Forwarded-Proto 推导，直连则 http）。
                # 只留 (1) 会在 --lan 时把本机访问憋死：--lan 把 public_origin 固定成
                # http://<局域网IP>:8081，而浏览器打开 http://127.0.0.1:8081 时，Chrome 对
                # ES 模块请求一定带 Origin，于是 /src/main.js 被 403、页面永远停在加载文案。
                # 本机名、localhost、局域网 IP 指向的是同一个实例，都该放行；
                # 而跨站页面（evil.example）的 Origin 既不是 public_origin 也不是本站 Host，
                # 仍然被拦住，CSRF 防护不受影响。
                proto=(self.headers.get('X-Forwarded-Proto') or 'http').split(',')[0].strip().lower()
                host=self.headers.get('Host','')
                allowed={f'{proto}://'+host,'http://'+host,'https://'+host}
                if self.server.public_origin:allowed.add(self.server.public_origin)
                m.require(origin in allowed,'不允许跨站请求',403)
            data={}
            if method=='POST':
                length=int(self.headers.get('Content-Length','0'))
                # 头像有更严的上限。超限时仍要把 body 读掉再拒——直接关连接会让
                # 浏览器只报「网络错误」，用户看不到「头像过大」这句具体提示。
                limit=AVATAR_JSON_LIMIT if p=='/api/user/avatar/upload' else (18*1024*1024 if p=='/api/upload/media' else 8*1024*1024)
                if not (0<length<=limit):
                    self.discard_body(length)
                    # 请求体没有完整读过（客户端没发或发到一半），这条连接不能再复用。
                    self.close_connection=True
                    if length<=0:m.require(False,'请求过大或为空',413)
                    m.require(False,'头像过大' if p=='/api/user/avatar/upload' else '请求过大或为空',413)
                try:data=json.loads(self.rfile.read(length))
                except (ValueError,UnicodeDecodeError):raise DomainError('无效JSON')
                m.require(isinstance(data,dict),'请求需为对象')
                client_ip=self.client_address[0]
                if self.server.trust_proxy:
                    # Single trusted ingress overwrites or appends the actual peer.
                    # Ignore user-supplied prefixes in an appended forwarded chain.
                    forwarded=self.headers.get('X-Forwarded-For','').split(',')[-1].strip()
                    try:client_ip=str(ipaddress.ip_address(forwarded))
                    except ValueError:pass
                self.server.limit(client_ip,p)
            if p=='/api/health':
                m.require(req_method=='GET','请求方式不支持',405)
                m.row('SELECT 1');return self.respond({'ok':True,'trial':m.trial},head_only=head_only)
            if p=='/api/config':
                directory=COLLEGES_JSON
                colleges=json.loads(directory.read_text(encoding='utf-8'))['colleges'] if directory.exists() else []
                if m.trial:colleges=[{'source_name':'计算机工程学院'}]
                cfg={'simulation':True,'trial':m.trial,'platform_pro':True,'operations_desk':True,'auth_mode':'password' if m.trial else 'demo','phone_verified':False,'name':'转角','pilot':'计算机工程学院','campus':'广州校区','support_hours':'08:00–20:00','colleges':colleges,'grades':GRADES,'buildings':['本科综合楼','行政楼','7号楼仓库','A1','A2','A3','A4','B1','B2','B3','B4','B9','C1','C2','C3','C4','C5','C6','C7','C8','D1','D2','D5','D6','G1主楼','G1副楼','G2','G3','G4主楼','G4副楼','L1','L2','L3','L4','L5','L6','L7','L8','L9','L10','L11','L12','L13','L15','L16','L17','L18'],'ai':m.ai_enabled(),'ai_local':m.ai_local()}
                cfg.update(m.public_platform_settings())
                return self.respond(cfg)
            if p=='/api/auth/code' and method=='POST':return self.respond(m.request_code(data.get('phone')))
            if p=='/api/auth/login' and method=='POST':return self.respond(m.login_password(data.get('phone'),data.get('password')) if m.trial else m.login(data.get('phone'),data.get('code')))
            if p=='/api/auth/register' and method=='POST':return self.respond(m.register_password(data.get('phone'),data.get('password'),data.get('nickname'),data.get('college'),data.get('grade'),data.get('major')))
            if p=='/api/auth/recover' and method=='POST':return self.respond(m.recover_password(data.get('phone'),data.get('recovery_code'),data.get('new_password')))
            if p=='/api/campaign' and method=='GET':return self.respond(m.get_campaign())
            if p=='/api/books/isbn' and method=='GET':return self.respond(m.lookup_book_isbn(query.get('code','')))
            if p=='/api/lockers' and method=='GET':return self.respond(m.locker_stations())
            if p=='/api/eco' and method=='GET':return self.respond(m.eco_feed(self.optional_user(),query.get('kind',''),query.get('campus',''),query.get('q','')))
            if p=='/api/carbon/leaderboard' and method=='GET':return self.respond(m.carbon_leaderboard())
            if p=='/api/campuses' and method=='GET':return self.respond(m.campuses_config())
            if p=='/api/services/verified' and method=='GET':return self.respond(m.verified_services())
            if p=='/api/products' and method=='GET':return self.respond(m.products(self.optional_user(),query))
            if p=='/api/product' and method=='GET':
                viewer=self.optional_user();pid=int(query['id']);prod=m.product(pid,viewer)
                if viewer!=prod.get('seller_id'):
                    prod['views']=m.bump_product_view(pid)
                return self.respond(prod)
            if p=='/api/product/qa' and method=='GET':return self.respond(m.product_qa(int(query['id'])))
            if p=='/api/product/similar' and method=='GET':return self.respond(m.product_similar_and_benchmark(int(query['id']),self.optional_user()))
            if p=='/api/bulletins' and method=='GET':return self.respond(m.public_bulletins(query.get('campus','all')))
            if p=='/api/ticker/live' and method=='GET':return self.respond(m.live_campus_ticker(query.get('campus','all'),self.optional_user()))
            if p=='/api/profile' and method=='GET':
                client_ip=self.client_address[0]
                if self.server.trust_proxy:
                    forwarded=self.headers.get('X-Forwarded-For','').split(',')[-1].strip()
                    try:client_ip=str(ipaddress.ip_address(forwarded))
                    except ValueError:pass
                self.server.limit(client_ip,'/api/profile')
                viewer=self.optional_user()
                who=int(query['id']);profile=m.profile(who)
                if profile.get('status')!='active' and (not viewer or (viewer!=who and m.profile(viewer)['role'] not in ['admin','support'])):
                    raise DomainError('该同学主页暂不可访问',404)
                # 公开主页只给最小必要信息：未登录访客隐藏专业、学历和个人简介，防校外爬虫拖库拼凑学生画像。
                if viewer:
                    public={k:profile[k] for k in ('id','nickname','college','major','education','bio','score','avatar_url')}
                else:
                    public={'id':profile['id'],'nickname':profile['nickname'],'college':profile['college'],'major':'','education':'','bio':'','score':profile['score'],'avatar_url':profile['avatar_url']}
                public['trusted']=m.trusted_map([who]).get(who,False)
                rep=m.seller_reputation(who)
                public['reputation']=rep
                public['campus_verified']=rep['campus_verified']
                public['warm_senior']=rep['warm_senior']
                public['following']=m.is_following(viewer,who) if viewer else False
                return self.respond({'user':public,'products':m.products(viewer,{'seller':str(who)})})
            if p=='/api/posts' and method=='GET':return self.respond(m.posts(query.get('topic',''),query.get('limit','20'),query.get('offset','0'),query,self.optional_user()))
            if p=='/api/comments' and method=='GET':return self.respond(m.comments(int(query['id']),query.get('before'),query.get('limit',100),query.get('after'),query.get('order','desc'),self.optional_user()))
            if p=='/api/wants' and method=='GET':return self.respond(m.wants(self.optional_user(),query.get('q',''),query.get('limit',50),query.get('offset',0)))
            if p=='/api/want' and method=='GET':return self.respond(m.want(self.optional_user(),int(query['id'])))
            if p.startswith('/media/av_'):
                raw,mime=m.read_media_clip(p.split('/')[-1])
                etag='"'+hashlib.sha256(raw).hexdigest()[:16]+'"'
                return self.respond(raw,kind=mime,cache='public, max-age=604800',etag=etag,head_only=head_only)
            if p.startswith('/media/ua_'):
                # 头像必须优先分流：它们不登记在旧 uploads 表里，落到下面那条通用查询
                # 只会得到 404。授权完全在 user_avatar_bytes 里判（当前公开的任何人可读，
                # 其余只有启用中的本人可读），这里不做第二次放行，也不走客服越权那套。
                raw=m.user_avatar_bytes(self.optional_user(),p.split('/')[-1])
                etag='"'+hashlib.sha256(raw).hexdigest()[:16]+'"'
                return self.respond(raw,kind='image/webp',cache='private, max-age=86400',etag=etag,head_only=head_only)
            if p.startswith('/media/'):
                fid=p.split('/')[-1];upload=m.row('SELECT * FROM uploads WHERE id=?',(fid,));m.require(upload,'图片不存在',404)
                cache='no-store'
                if upload['private']:
                    uid=self.uid()
                    if upload['angle']=='receipt':
                        m.require(uid==upload['user_id'] or m.can_read_receipt(uid,fid),'无权读取交易凭证',403)
                    else:
                        m.require(uid==upload['user_id'] or m.profile(uid)['role'] in ['admin','support'],'无权读取私密图片',403)
                else:
                    needle='/media/'+fid
                    listed=m.row("SELECT 1 FROM products WHERE status<>'removed' AND data LIKE ?",('%'+needle+'%',))
                    if listed:
                        cache='private, no-cache'
                    else:
                        uid=self.optional_user()
                        m.require(uid and (uid==upload['user_id'] or m.row(
                            "SELECT 1 FROM orders WHERE (buyer_id=? OR seller_id=?) AND items LIKE ? LIMIT 1",
                            (uid,uid,'%'+needle+'%'))),'图片尚未发布',403)
                img_path=Path(upload['path'])
                if query.get('size')=='thumb':
                    cand=img_path.with_name(img_path.stem+'_thumb.webp')
                    if cand.is_file():img_path=cand
                raw=img_path.read_bytes()
                etag=('"'+hashlib.sha256(raw).hexdigest()[:16]+'"') if cache!='no-store' else None
                return self.respond(raw,kind='image/webp',cache=cache,etag=etag,head_only=head_only)
            if not p.startswith('/api/'):
                web=self.server.web
                relative=unquote(p).lstrip('/') if p!='/' else 'index.html'
                # 直连后端时隐藏点文件/点目录（.env、.git/config 等）必须 404，绝不能回退成首页 200。
                if any(seg.startswith('.') for seg in relative.split('/') if seg):
                    m.require(False,'页面不存在',404)
                file=(web/relative).resolve()
                root=str(web)
                try:inside=os.path.commonpath([root,str(file)])==root
                except ValueError:inside=False
                m.require(inside,'页面不存在',404)
                if not file.is_file() and req_method=='GET' and not file.suffix:
                    file=(web/'index.html').resolve()
                m.require(file.is_file(),'页面不存在',404)
                return self.respond(file.read_bytes(),kind=ASSET_TYPES.get(file.suffix.lower()) or mimetypes.guess_type(str(file))[0] or 'application/octet-stream',head_only=head_only)
            u=self.uid()
            # 用户中心：资料读写。写接口只认白名单字段（昵称/专业/简介/学历/在读状态/版本），
            # 出现 education、college、role、score 等未列字段直接 400，不静默忽略——
            # 静默忽略会让前端以为改成功了，用户看到的却是没变。
            if p=='/api/user/profile':
                return self.respond(m.user_profile(u) if method=='GET' else m.user_update_profile(u,data))
            if p=='/api/user/avatar/upload' and method=='POST':
                m.require(set(data)=={'content'},'头像参数不合法')
                value=data['content'];m.require(isinstance(value,str) and value,'无效图片编码')
                m.require(len(value)<=4*((MAX_AVATAR_BYTES+2)//3),'头像过大',413)
                try:content=base64.b64decode(value,validate=True)
                except (ValueError,TypeError):raise DomainError('无效图片编码')
                # 二进制合法性（格式/像素/动画/meta）全部由领域函数判，这里不重复实现。
                return self.respond(m.user_upload_avatar(u,content))
            if p=='/api/user/avatar' and method=='POST':
                m.require(set(data)=={'upload_id','profile_version'},'头像参数不合法')
                return self.respond(m.user_set_avatar(u,data['upload_id'],data['profile_version']))
            if p=='/api/auth/password' and method=='POST':return self.respond(m.change_password(u,data.get('old_password'),data.get('new_password')))
            if p=='/api/me':
                if method=='POST':return self.respond(m.update_profile(u,data))
                me=m.profile(u)
                # 个人页的「诚信客户」pill 读这个字段；它和商品卡上的标签
                # 必须来自同一套判定（发布≥10 + 至少1笔交付 + 全按时 + 无退款）。
                me['trusted']=m.trusted_map([u]).get(u,False)
                vstate=m.campus_verify_status(u)
                me['campus_verified']=vstate['verified']
                me['verify_pending']=vstate['pending']
                me['reputation']=m.seller_reputation(u)
                return self.respond(me)
            if p=='/api/auth/logout':m.logout(self.token());return self.respond({'ok':True})
            if p=='/api/auth/deactivate' and method=='POST':return self.respond(m.deactivate(u))
            if p=='/api/notifications':return self.respond(m.read_notifications(u,data.get('id') or None) if method=='POST' else m.notifications(u))
            if p=='/api/badges':return self.respond(m.badges(u))
            if p=='/api/wants' and method=='POST':return self.respond(m.create_want(u,data))
            if p=='/api/publish' and method=='POST':return self.respond(m.publish(u,data))
            if p=='/api/my-products':return self.respond(m.my_products(u,query.get('status')))
            if p=='/api/product/status' and method=='POST':return self.respond(m.set_product_status(u,int(data['id']),data['action']))
            if p=='/api/product/polish' and method=='POST':return self.respond(m.polish_product(u,int(data['id'])))
            if p=='/api/product/mark-sold' and method=='POST':return self.respond(m.mark_product_sold(u,int(data['id'])))
            if p=='/api/product/reopen-sold' and method=='POST':return self.respond(m.reopen_sold_product(u,int(data['id'])))
            if p=='/api/product/edit' and method=='POST':return self.respond(m.edit_product(u,int(data['id']),data))
            if p=='/api/product/waitlist' and method=='POST':return self.respond(m.join_waitlist(u,int(data['id']),bool(data.get('on',True))))
            if p=='/api/blocks' and method=='GET':return self.respond(m.blocked_users(u))
            if p=='/api/my-wants' and method=='GET':return self.respond(m.my_wants(u))
            if p=='/api/want/close' and method=='POST':return self.respond(m.close_want(u,int(data['id'])))
            if p=='/api/notify/prefs':
                return self.respond(m.get_notify_prefs(u) if method=='GET' else m.save_notify_prefs(u,data))
            if p=='/api/admin/no-show/decide' and method=='POST':return self.respond(m.decide_no_show(u,int(data['ticket_id']),bool(data.get('confirmed',True)),data.get('reason','')))
            if p=='/api/admin/search-gaps/clear' and method=='POST':return self.respond(m.clear_search_gap(u,data.get('keyword','')))
            if p=='/api/product/price' and method=='POST':return self.respond(m.update_product_price(u,int(data['id']),data.get('price')))
            if p=='/api/product/qa' and method=='POST':return self.respond(m.ask_product_qa(u,int(data['id']),data.get('question','')))
            if p=='/api/product/qa/answer' and method=='POST':return self.respond(m.answer_product_qa(u,int(data['id']),data.get('qa_id',''),data.get('answer','')))
            if p=='/api/ai/recognize-photo' and method=='POST':return self.respond(m.ai_recognize_photo(u,data))
            if p=='/api/follows' and method=='GET':return self.respond(m.follows(u))
            if p=='/api/follow' and method=='POST':return self.respond(m.toggle_follow(u,int(data['seller_id']),bool(data.get('on',True))))
            if p=='/api/verify/campus':
                return self.respond(m.campus_verify_status(u) if method=='GET' else m.apply_campus_verify(u,data))
            if p=='/api/order/handover-code' and method=='GET':return self.respond(m.order_handover_code(u,int(query['id'])))
            if p=='/api/order/verify-code' and method=='POST':return self.respond(m.verify_handover_code(u,int(data['id']),data.get('code','')))
            if p=='/api/order/no-show' and method=='POST':return self.respond(m.report_no_show(u,int(data['id']),data.get('reason','')))
            if p=='/api/messages/search' and method=='GET':return self.respond(m.search_messages(u,query.get('q',''),query.get('limit',30)))
            if p=='/api/admin/campaign' and method=='POST':return self.respond(m.set_campaign(u,data))
            if p=='/api/admin/analytics' and method=='GET':return self.respond(m.admin_analytics(u))
            if p=='/api/admin/verify/campus' and method=='POST':return self.respond(m.review_campus_verify(u,int(data['ticket_id']),bool(data.get('approved',True)),data.get('reason','')))
            if p=='/api/pet/prefs' and method=='GET':return self.respond(m.get_pet_prefs(u))
            if p=='/api/pet/prefs/save' and method=='POST':return self.respond(m.save_pet_prefs(u,data))
            if p=='/api/upload/media' and method=='POST':
                try:raw_bytes=base64.b64decode(data.get('content',''),validate=True)
                except ValueError:raise DomainError('无效媒体编码')
                return self.respond(m.add_media_clip(u,raw_bytes,data.get('mime',''),data.get('kind','video')))
            if p=='/api/order/locker' and method=='GET':return self.respond(m.locker_order_status(u,int(query['id'])))
            if p=='/api/order/locker/deposit' and method=='POST':return self.respond(m.locker_deposit(u,int(data['id']),data.get('station_id','')))
            if p=='/api/order/locker/pickup' and method=='POST':return self.respond(m.locker_pickup(u,int(data['id']),data.get('code','')))
            if p=='/api/eco/create' and method=='POST':return self.respond(m.eco_create(u,data))
            if p=='/api/eco/join' and method=='POST':return self.respond(m.eco_join(u,data.get('kind',''),data.get('id',''),data.get('note','')))
            if p=='/api/eco/close' and method=='POST':return self.respond(m.eco_close(u,data.get('kind',''),data.get('id','')))
            if p=='/api/carbon/me' and method=='GET':return self.respond(m.carbon_profile(u))
            if p=='/api/carbon/redeem' and method=='POST':return self.respond(m.redeem_carbon_reward(u,data.get('reward','')))
            if p=='/api/invite/claim' and method=='POST':return self.respond(m.claim_invite_code(u,data.get('code','')))
            if p=='/api/charity' and method=='GET':return self.respond(m.charity_summary(u))
            if p=='/api/charity/apply' and method=='POST':return self.respond(m.charity_apply(u,data))
            if p=='/api/services/verified/review' and method=='POST':return self.respond(m.review_verified_service(u,data.get('id',''),data.get('rating',5),data.get('body','')))
            if p=='/api/admin/dashboard' and method=='GET':return self.respond(m.admin_dashboard_metrics(u))
            if p=='/api/admin/campaign/schedules' and method=='POST':return self.respond(m.save_campaign_schedules(u,data.get('schedules',[])))
            if p=='/api/post/trash' and method=='POST':return self.respond(m.trash_post(u,int(data['id'])))
            if p=='/api/trash' and method=='GET':return self.respond(m.list_trash(u))
            if p=='/api/trash/restore' and method=='POST':return self.respond(m.restore_trash(u,data.get('id','')))
            if p=='/api/products/batch' and method=='POST':return self.respond(m.batch_manage_products(u,data.get('ids',[]),data.get('action',''),data.get('discount_percent')))
            if p=='/api/order/receipt' and method=='POST':return self.respond(m.add_order_receipt(u,int(data['order_id']),data.get('upload_id',''),data.get('note','')))
            if p=='/api/campus-email/send' and method=='POST':
                self.server.limit(str(u),'/api/campus-email/send')
                return self.respond(m.send_campus_email_code(u,data.get('email','')))
            if p=='/api/campus-email/verify' and method=='POST':return self.respond(m.verify_campus_email_code(u,data.get('email',''),data.get('code','')))
            if p=='/api/messages/poll' and method=='GET':
                rid=int(query['room_id']);after_id=int(query.get('after',0));wait_s=min(12,max(0,int(query.get('wait',8))))
                deadline=time.time()+wait_s
                msgs=m.messages(u,rid,after_id,0)
                while not msgs and time.time()<deadline:
                    time.sleep(0.5)
                    msgs=m.messages(u,rid,after_id,0)
                return self.respond({'messages':msgs,'receipts':m.message_receipts(u,rid)})
            if p=='/api/admin/export-report' and method=='GET':
                kind=query.get('type','summary')
                body=m.export_admin_report_csv(u,kind)
                safe_kind=kind if kind in ('orders','staff','colleges','summary') else 'summary'
                return self.respond(body,kind='text/csv; charset=utf-8',cache='no-store',
                                    extra_headers={'Content-Disposition':f'attachment; filename="zhuanjiao-report-{safe_kind}.csv"'})
            if p=='/api/staff/products/batch-moderate' and method=='POST':return self.respond(m.batch_moderate_products(u,data.get('ids',[]),data.get('action',''),data.get('reason','')))
            if p=='/api/admin/bulletins' and method in ('GET','POST'):
                return self.respond(m.bulletin_board(u,data if method=='POST' else None))
            if p=='/api/admin/follow' and method=='GET':return self.respond(m.follow_queue(u,query))
            if p=='/api/admin/follow' and method=='POST':return self.respond(m.follow_order(u,data))
            if p=='/api/admin/orders' and method=='GET':return self.respond(m.admin_orders_list(u,query))
            if p=='/api/admin/order' and method=='GET':return self.respond(m.admin_order_detail(u,int(query['id'])))
            if p=='/api/admin/products' and method=='GET':return self.respond(m.admin_products_list(u,query))
            if p=='/api/admin/product/feature' and method=='POST':return self.respond(m.admin_feature_product(u,data))
            if p=='/api/admin/platform-settings' and method in ('GET','POST'):
                return self.respond(m.admin_platform_settings(u,data if method=='POST' else None))
            if p=='/api/admin/ops-backup' and method=='POST':return self.respond(m.admin_trigger_backup(u))
            if p=='/api/admin/ops-overview' and method=='GET':return self.respond(m.ops_overview_counts(u))
            if p=='/api/admin/ops-health' and method=='GET':return self.respond(m.ops_health_overview(u))
            if p=='/api/admin/ops-cleanup' and method=='POST':return self.respond(m.ops_cleanup_storage(u))
            if p=='/api/admin/ops-alert-test' and method=='POST':return self.respond(m.ops_send_alert_test(u))
            if p=='/api/product/contact':
                if method=='GET':
                    client_ip=self.client_address[0]
                    if self.server.trust_proxy:
                        forwarded=self.headers.get('X-Forwarded-For','').split(',')[-1].strip()
                        try:client_ip=str(ipaddress.ip_address(forwarded))
                        except ValueError:pass
                    self.server.limit(client_ip,'/api/product/contact')
                return self.respond(m.product_contact(u,int(query['id'])) if method=='GET' else m.set_product_contact(u,int(data['id']),data.get('contact_wechat','')))
            if p=='/api/product/promote' and method=='POST':return self.respond(m.promote(u,int(data['id']),data.get('tier')))
            if p=='/api/product/moderate' and method=='POST':return self.respond(m.moderate_product(u,int(data['id']),data.get('action'),data.get('reason','')))
            if p=='/api/product/review' and method=='POST':return self.respond(m.review_product(u,int(data['id']),data.get('decision'),data.get('reason')))
            if p=='/api/product/removed' and method=='GET':return self.respond(m.removed_products(u))
            if p=='/api/user/dossier' and method=='GET':return self.respond(m.dossier(u,int(query['id'])))
            if p=='/api/admin/chats' and method=='GET':return self.respond(m.admin_chats(u,int(query['user_id'])))
            if p=='/api/admin/chat' and method=='GET':return self.respond(m.admin_chat(u,int(query['user_id']),int(query['room_id'])))
            if p=='/api/upload' and method=='POST':
                try:content=base64.b64decode(data.get('content',''),validate=True)
                except ValueError:raise DomainError('无效图片编码')
                return self.respond(m.add_upload(u,content,data.get('angle'),bool(data.get('private',False))))
            if p=='/api/react' and method=='POST':return self.respond(m.react(u,int(data['product_id']),data['kind'],bool(data['on'])))
            if p=='/api/checkout' and method=='POST':return self.respond(m.checkout(u,data))
            if p=='/api/orders':return self.respond(m.orders(u))
            if p=='/api/order':return self.respond(m.order(u,int(query['id'])))
            if p=='/api/order/action' and method=='POST':return self.respond(m.order_action(u,int(data['id']),data['action'],data))
            # 首批新增：售后 / 退款 / 退货工作流（独立售后单，旧订单/工单接口保持兼容）
            if p=='/api/after-sales' and method=='GET':return self.respond(m.my_after_sales(u))
            if p=='/api/after-sales' and method=='POST':return self.respond(m.create_after_sale(u,data))
            if p=='/api/after-sales/case' and method=='GET':return self.respond(m.after_sale_detail(u,int(query['id'])))
            if p=='/api/after-sales/cancel' and method=='POST':return self.respond(m.cancel_after_sale(u,int(data['id'])))
            if p=='/api/after-sales/return' and method=='POST':return self.respond(m.submit_return(u,int(data['id']),data))
            # 首批新增：优惠券 / 促销活动中心 MVP
            if p=='/api/coupons' and method=='GET':return self.respond(m.list_coupons(u))
            if p=='/api/coupons/claim' and method=='POST':return self.respond(m.claim_coupon(u,int(data.get('template_id') or 0)))
            if p=='/api/my-coupons' and method=='GET':return self.respond(m.my_coupons(u))
            if p=='/api/order/update' and method=='POST':return self.respond(m.update_order(u,int(data['id']),data))
            if p=='/api/order/change' and method=='POST':return self.respond(m.respond_change(u,int(data['id']),bool(data['accept'])))
            if p=='/api/offers':return self.respond(m.offers(u))
            if p=='/api/offer' and method=='POST':return self.respond(m.offer(u,int(data['product_id']),data['amount']))
            if p=='/api/offer/accept' and method=='POST':return self.respond(m.accept_offer(u,int(data['id']),bool(data['accept'])))
            if p=='/api/offer/counter' and method=='POST':return self.respond(m.counter_offer(u,int(data['id']),data.get('amount')))
            if p=='/api/offer/accept-counter' and method=='POST':return self.respond(m.accept_counter_offer(u,int(data['id']),bool(data.get('accept',True))))
            if p=='/api/post/lost-resolve' and method=='POST':return self.respond(m.resolve_lost_post(u,int(data['id'])))
            if p=='/api/products/wake-stale' and method=='POST':return self.respond(m.wake_stale_products(u))
            if p=='/api/tickets':return self.respond(m.create_ticket(u,data) if method=='POST' else m.tickets(u))
            if p=='/api/ticket':return self.respond(m.ticket(u,int(query['id'])))
            if p=='/api/ticket/reply' and method=='POST':return self.respond(m.reply_ticket(u,int(data['id']),data))
            if p=='/api/ai/reply' and method=='POST':return self.respond(m.ai_reply(u,int(data['ticket_id'])))
            if p=='/api/ai/chat' and method=='POST':return self.respond(m.ai_chat(u,data.get('question','')))
            if p=='/api/ai/office' and method=='POST':return self.respond(m.ai_office(u,data.get('question',''),data.get('mode','query')))
            if p=='/api/ai/office/confirm' and method=='POST':return self.respond(m.ai_office_confirm(u,data.get('kind'),data.get('target'),data.get('role')))
            if p=='/api/ai/office/generate' and method=='POST':return self.respond(m.ai_office_generate(u,data.get('prompt',''),data.get('count',5)))
            if p=='/api/ai/office/publish' and method=='POST':return self.respond(m.ai_office_publish(u,data.get('items')))
            if p=='/api/ai/work/tools' and method=='GET':return self.respond(m.work_tools(u))
            if p=='/api/ai/work/chat' and method=='POST':return self.respond(m.work_chat(u,data.get('question','')))
            if p=='/api/ai/work/call' and method=='POST':return self.respond(m.work_call(u,data.get('tool'),data.get('args'),data.get('token')))
            if p=='/api/ai/work/confirm' and method=='POST':return self.respond(m.work_confirm(u,data.get('token')))
            if p=='/api/ai/describe' and method=='POST':return self.respond(m.ai_describe(u,data))
            if p=='/api/ai/price' and method=='POST':return self.respond(m.ai_price(u,data))
            # 首批新增：统一 AI 工具注册表（角色裁剪目录 + 提议/确认/执行/幂等/审计）
            if p=='/api/ai/tools' and method=='GET':return self.respond(m.ai_tools(u))
            if p=='/api/ai/tools/call' and method=='POST':return self.respond(m.ai_tool_call(u,data.get('tool'),data.get('args'),data.get('token'),data.get('idempotency_key','')))
            if p=='/api/admin/ai/probe' and method=='POST':return self.respond(m.ai_admin_probe(u))
            if p=='/api/admin/ai/tool-calls' and method=='GET':return self.respond(m.ai_tool_logs(u,query.get('limit',100)))
            if p=='/api/admin/ai':
                return self.respond(m.ai_admin_update(u,data) if method=='POST' else m.ai_admin_get(u))
            if p=='/api/admin/ai/config' and method=='POST':
                return self.respond(m.ai_config_update(u,data))
            if p=='/api/admin/ai/reload' and method=='POST':return self.respond(m.ai_reload(u))
            if p=='/api/ticket/resolve' and method=='POST':return self.respond(m.resolve_ticket(u,int(data['id']),data))
            # 历史工单补交易凭证：候选订单只返回当事人/所涉商品相关的那些，
            # 绑定后处理人才看得到金额、双方和交付记录，也才能据此扣信誉。
            if p=='/api/ticket/candidates':return self.respond(m.ticket_order_candidates(u,int(query['id'])))
            if p=='/api/ticket/link-order' and method=='POST':return self.respond(m.link_ticket_order(u,int(data['id']),int(data['order_id'])))
            if p=='/api/credit' and method=='POST':return self.respond(m.credit_action(u,int(data['target']),data.get('delta'),data['reason'],int(data['ticket_id']),data.get('violation'),bool(data.get('dry_run',False))))
            if p=='/api/credit/history':return self.respond(m.credit_history(u))
            if p=='/api/review' and method=='POST':return self.respond(m.review(u,int(data['order_id']),data['rating'],data['body']))
            if p=='/api/rooms':return self.respond(m.rooms(u))
            if p=='/api/rooms/join' and method=='POST':return self.respond(m.join_room(u,data['kind']))
            if p=='/api/rooms/private' and method=='POST':return self.respond(m.private_room(u,int(data['peer']),int(data.get('product_id') or 0)))
            # 好友系统：与 Cloudflare 版同一套规则（申请 → 同意 → 才能私聊）。
            if p=='/api/friends' and method=='GET':return self.respond(m.friends(u))
            if p=='/api/friend/state':return self.respond(m.friend_state(u,int(query.get('user_id') or query['id'])))
            if p=='/api/friend/request' and method=='POST':
                return self.respond(m.friend_request(u,int(data['target']),data.get('message',''),data.get('want_id') or 0))
            if p=='/api/friend/decide' and method=='POST':
                return self.respond(m.friend_decide(u,int(data['id']),bool(data.get('accept',True))))
            # 置顶 / 取消置顶：只动当前用户的视图，不影响其他成员。
            if p=='/api/rooms/pin' and method=='POST':return self.respond(m.pin_room(u,int(data['room_id']),bool(data.get('pinned',True))))
            # 删除聊天记录：只清自己这边的 message_hides，对方不受影响。
            if p=='/api/rooms/clear' and method=='POST':return self.respond(m.clear_room(u,int(data['room_id'])))
            if p=='/api/support/room' and method=='POST':return self.respond(m.support_room(u,data.get('ticket_id')))
            if p=='/api/support/claim' and method=='POST':return self.respond(m.claim_support_room(u,int(data['room_id']),data.get('action','claim')))
            if p=='/api/support/close' and method=='POST':return self.respond(m.close_support_room(u,int(data['room_id'])))
            if p=='/api/support/sessions' and method=='GET':return self.respond(m.support_sessions(u))
            if p=='/api/messages':return self.respond(m.send_message(u,int(data['room_id']),data['body'],data['key']) if method=='POST' else m.messages(u,int(query['room_id']),int(query.get('after',0)),int(query.get('before',0))))
            if p=='/api/messages/recall' and method=='POST':return self.respond(m.recall_message(u,int(data['message_id'])))
            # 已读回执：返回本会话其他成员的已读位点，前端据此给自己的消息算「几人已读」。
            if p=='/api/messages/receipts':return self.respond(m.message_receipts(u,int(query['room_id'])))
            # 仅自己删除：只从我的聊天记录里移除，对方仍可见。
            if p=='/api/messages/hide' and method=='POST':return self.respond(m.hide_message(u,int(data['message_id'])))
            if p=='/api/room/members':return self.respond(m.room_members(u,int(query['room_id'])))
            if p=='/api/block' and method=='POST':return self.respond(m.block(u,int(data['target']),bool(data.get('enabled',True))))
            if p=='/api/posts' and method=='POST':return self.respond(m.add_post(u,data))
            if p=='/api/comments' and method=='POST':return self.respond(m.comment(u,int(data['post_id']),data['body'],int(data.get('parent_id') or 0)))
            if p=='/api/moderate' and method=='POST':return self.respond(m.moderate(u,data))
            if p=='/api/nominate' and method=='POST':return self.respond(m.nominate(u,data))
            if p=='/api/admin':
                m.staff(u)
                audit_rows=m.audit_log(u,limit=100) if m.is_admin(u) else []
                return self.respond({'users':m.rows('SELECT id,nickname,college,score,role,status FROM users'),'audit':audit_rows,'nominations':m.rows('SELECT n.*,u.nickname,r.name FROM nominations n JOIN users u ON u.id=n.user_id JOIN rooms r ON r.id=n.room_id')})
            if p=='/api/audit' and method=='GET':
                return self.respond(m.audit_log(u,kind=query.get('type',''),actor=query.get('actor'),
                                                since=query.get('since'),until=query.get('until'),
                                                limit=query.get('limit',200)))
            if p=='/api/audit/export' and method=='GET':
                body=m.audit_csv(u,kind=query.get('type',''),actor=query.get('actor'),
                                 since=query.get('since'),until=query.get('until'))
                return self.respond(body,kind='text/csv; charset=utf-8',cache='no-store',
                                    extra_headers={'Content-Disposition':'attachment; filename="zhuanjiao-audit.csv"'})
            if p=='/api/admin/staff' and method=='GET':return self.respond(m.staff_accounts(u))
            # 全量注册账号（管理员/开发者）：默认脱敏手机号，显式查看完整手机号须走审计接口。
            if p=='/api/admin/accounts' and method=='GET':return self.respond(m.all_accounts(u,query.get('q','')))
            if p=='/api/admin/account/phone' and method=='POST':return self.respond(m.reveal_account_phone(u,int(data['id']),data.get('reason','')))
            if p=='/api/admin/staff' and method=='POST':return self.respond(m.create_staff(u,data))
            if p=='/api/admin/staff/status' and method=='POST':return self.respond(m.set_staff_status(u,int(data['id']),data.get('status')))
            if p=='/api/admin/staff/password' and method=='POST':return self.respond(m.reset_staff_password(u,int(data['id'])))
            if p=='/api/admin/role' and method=='POST':return self.respond(m.change_role(u,data))
            if p=='/api/admin/session/revoke' and method=='POST':return self.respond(m.revoke_sessions(u,int(data['id'])))
            if p=='/api/admin/sellers' and method=='GET':return self.respond(m.sellers(u))
            if p=='/api/admin/seller/delist' and method=='POST':return self.respond(m.moderate_seller(u,int(data['seller_id']),data.get('reason','')))
            if p=='/api/admin/content' and method=='GET':return self.respond(m.flagged_content(u))
            if p=='/api/admin/content/action' and method=='POST':return self.respond(m.content_action(u,data.get('kind'),int(data['id']),data.get('action','remove'),data.get('reason','')))
            if p=='/api/moderation/words' and method=='GET':return self.respond(m.moderation_words(u))
            if p=='/api/moderation/words' and method=='POST':
                op=data.get('op')
                if op=='add':return self.respond(m.add_moderation_word(u,data))
                if op=='remove':return self.respond(m.remove_moderation_word(u,data.get('word')))
                if op=='restore':return self.respond(m.restore_moderation_word(u,data.get('word')))
                raise DomainError('不支持的操作')
            if p=='/api/admin/nominate' and method=='POST':
                m.require(m.profile(u)['role']=='admin','仅平台管理员可任命',403)
                with m.tx() as c:
                    n=c.execute("SELECT * FROM nominations WHERE id=? AND status='pending'",(int(data['id']),)).fetchone();m.require(n,'申请不存在或已处理')
                    c.execute("UPDATE nominations SET status='approved' WHERE id=?",(n['id'],));c.execute("UPDATE members SET role='moderator' WHERE room_id=? AND user_id=?",(n['room_id'],n['user_id']))
                    c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',(u,n['user_id'],'appointment','群管理员申请审核通过',time.time()))
                return self.respond({'ok':True})
            if p=='/api/admin/ban' and method=='POST':return self.respond(m.ban_user(u,int(data['target']),bool(data.get('banned',True)),data.get('reason','')))
            if p=='/api/admin/stars' and method=='POST':return self.respond(m.adjust_stars(u,int(data['target']),int(data['delta']),data.get('reason','')))
            # 开发者清除账号：匿名化并释放手机号，本人可用原号重新注册。
            if p=='/api/admin/purge' and method=='POST':return self.respond(m.purge_account(u,int(data['target']),data.get('reason','')))
            # 首批新增：后台售后处置台 / 优惠券活动中心
            if p=='/api/admin/after-sales' and method=='GET':return self.respond(m.admin_after_sales(u,query.get('status','')))
            if p=='/api/admin/after-sales/review' and method=='POST':return self.respond(m.review_after_sale(u,int(data['id']),bool(data.get('approve',True)),data.get('note','')))
            if p=='/api/admin/after-sales/receive' and method=='POST':return self.respond(m.receive_after_sale(u,int(data['id']),data.get('note','')))
            if p=='/api/admin/after-sales/refund' and method=='POST':return self.respond(m.refund_after_sale(u,int(data['id']),data.get('refund_ref','')))
            if p=='/api/admin/coupons' and method=='GET':return self.respond(m.coupon_templates(u))
            if p=='/api/admin/coupons' and method=='POST':return self.respond(m.save_coupon_template(u,data))
            if p=='/api/admin/coupons/toggle' and method=='POST':return self.respond(m.toggle_coupon_template(u,int(data['id']),bool(data.get('active',True))))
            if p=='/api/admin/coupons/stats' and method=='GET':return self.respond(m.coupon_stats(u))
            if p=='/api/reconcile':return self.respond(m.reconcile(u))
            if p=='/api/backup' and method=='POST':return self.respond({'ok':True,'file':Path(m.backup(u)).name})
            raise DomainError('接口不存在',404)
        except DomainError as e:self.respond({'error':str(e)},e.status)
        except (ValueError,TypeError,KeyError,OverflowError) as e:self.respond({'error':'输入格式或字段不完整'},400)
        except Exception:
            traceback.print_exc();self.respond({'error':'服务暂时异常，请重试'},500)

class Server(ThreadingHTTPServer):
    daemon_threads=True
    # 将内核连接等待队列上限从默认 5 提升至 128，避免群发链接瞬间涌入导致连接被拒。
    request_queue_size=128
    def __init__(self,*args,**kwargs):
        # 并发上限。原先是 32，超了直接 shutdown_request —— 本机够用，但走公网隧道时
        # 首页冷启动会同时打开三四十条连接（每个 ES 模块一条），被拒的连接在
        # Cloudflare 边缘侧表现为 502，于是页面随机加载不出来。放宽到 256 并允许短暂排队。
        self.slots=threading.BoundedSemaphore(256)
        super().__init__(*args,**kwargs)
    def process_request(self,request,client_address):
        if not self.slots.acquire(timeout=5):self.shutdown_request(request);return
        try:super().process_request(request,client_address)
        except Exception:self.slots.release();raise
    def process_request_thread(self,request,client_address):
        try:super().process_request_thread(request,client_address)
        finally:self.slots.release()
    def limit(self,ip,path):
        now=time.time();key=(ip,path)
        with self.rate_lock:
            if len(self.rates)>2000:
                stale=[k for k,v in self.rates.items() if not v or now-v[-1]>=60]
                for k in stale:self.rates.pop(k,None)
            hist=[t for t in self.rates.get(key,[]) if now-t<60]
            cap=(10 if path=='/api/campus-email/send' else
                 20 if path.startswith('/api/auth') else
                 15 if path=='/api/product/contact' else
                 40 if path=='/api/profile' else 120)
            if len(hist)>=cap:raise DomainError('操作过于频繁，请稍后再试',429)
            hist.append(now);self.rates[key]=hist

def make_server(root,port=8080,seed=False,trial=False,host='127.0.0.1',public_origin=None,trust_proxy=False,admin=None,web=None):
    if trial and seed:raise ValueError('学院试用不能载入共享演示账号或商品')
    if host not in ['127.0.0.1','localhost'] and not trial:raise ValueError('本地演示版只能绑定本机地址')
    if public_origin:
        public_origin=public_origin.rstrip('/');parsed=urlsplit(public_origin)
        # https 是正式部署的要求；--lan 局域网联调允许 http，但仅限 --trial。
        bad_scheme = parsed.scheme!='https' and not (trial and parsed.scheme=='http')
        if bad_scheme or not parsed.netloc or parsed.path or parsed.query or parsed.fragment or parsed.username or parsed.password:
            raise ValueError('公网地址必须是完整HTTPS源地址，不含路径或账号密码（--trial 局域网调试可用 http）')
    if host not in ['127.0.0.1','localhost'] and not public_origin:raise ValueError('公网绑定前需配置HUALI_PUBLIC_ORIGIN并通过HTTPS代理访问')
    market=Market(root,trial=trial)
    if admin:market.bootstrap_admin(*admin)
    server=Server((host,port),Handler);server.market=market;server.public_origin=public_origin;server.trust_proxy=trust_proxy;server.rates={};server.rate_lock=threading.Lock()
    server.web=Path(web).resolve() if web else WEB
    if seed:seed_data(server.market)
    return server

def mirror_server(primary,port):
    """在同一个进程里再监听一个端口，共用同一个 Market 与限流表。

    使用者的习惯地址可能是 3080，而项目文档、脚本、局域网分享都用 8081。
    与其另起一个进程（两份数据目录、两套写锁，容易「一改就打不开」），
    不如让同一个进程多监听一个端口：数据、限流、会话完全一致，
    少一个会死掉的进程，也就少一种「莫名其妙打不开」。
    """
    twin=Server((primary.server_address[0],port),Handler)
    twin.market=primary.market
    twin.public_origin=primary.public_origin
    twin.trust_proxy=primary.trust_proxy
    twin.rates=primary.rates
    twin.rate_lock=primary.rate_lock
    twin.web=primary.web
    return twin

def lan_ip():
    """取本机局域网 IPv4，供 --lan 自动推导 public-origin 与打印访问地址。

    直接连 8.8.8.8 取出口 IP 在开 VPN 时会拿到 198.18.x（虚拟网卡），别人的电脑打不开。
    这里枚举全部本机地址后按「192.168 > 10.x > 172.16-31」排序，
    并排除回环、169.254 与 198.18/198.19 基准测试段（VPN 常用）。
    """
    candidates=set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(),None,socket.AF_INET):
            candidates.add(info[4][0])
    except OSError:pass
    try:
        s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
        try:
            s.connect(('8.8.8.8',80));candidates.add(s.getsockname()[0])
        finally:s.close()
    except OSError:pass
    def rank(ip):
        try:a=ipaddress.IPv4Address(ip)
        except ValueError:return -1
        if a.is_loopback or a.is_link_local or a.is_multicast:return -1
        if ip.startswith(('198.18.','198.19.')):return -1
        if not a.is_private:return -1
        if ip.startswith('192.168.'):return 3
        if ip.startswith('10.'):return 2
        return 1
    for ip in sorted(candidates,key=lambda x:(-rank(x),x)):
        if rank(ip)>0:return ip
    return '127.0.0.1'


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--port',type=int,default=int(os.environ.get('PORT','8080')))
    ap.add_argument('--data',default=os.environ.get('HUALI_DATA_DIR'))
    ap.add_argument('--no-seed',action='store_true')
    ap.add_argument('--trial',action='store_true')
    ap.add_argument('--host',default='127.0.0.1')
    ap.add_argument('--public-origin',default=os.environ.get('HUALI_PUBLIC_ORIGIN') or os.environ.get('RENDER_EXTERNAL_URL'))
    ap.add_argument('--trust-proxy',action='store_true')
    ap.add_argument('--web',default=os.environ.get('HUALI_WEB_DIR'))
    # --lan：学院试用想让同学用自己的电脑/手机访问时用。
    # 这行原本和上面挤在一起、超过 512 字节，Python 3.8 在 Windows 上按块
    # 读源码时会把中文 help 文本切成半个字符，直接报 Non-UTF-8 起不来。
    ap.add_argument('--lan',action='store_true',help='开放局域网访问（仅 --trial）：自动绑定 0.0.0.0 并推导 public-origin')
    # 额外端口：同一个进程、同一份数据再监听一个地址（如习惯用 3080 的入口）。
    ap.add_argument('--extra-port',type=int,default=int(os.environ.get('HUALI_EXTRA_PORT') or 0))
    args=ap.parse_args()
    # --lan：学院试用想让同学用自己的电脑/手机访问时用。
    # 只放开监听与 Origin 校验，不改任何业务规则；演示模式仍只允许本机。
    if args.lan:
        if not args.trial:ap.error('--lan 只在 --trial 试用模式下可用（演示模式仅允许本机访问）')
        args.host='0.0.0.0'
        if not args.public_origin:args.public_origin='http://%s:%d'%(lan_ip(),args.port)
    root=args.data or data_dir(args.trial)
    phone=os.environ.get('HUALI_ADMIN_PHONE');password=os.environ.get('HUALI_ADMIN_PASSWORD')
    if bool(phone)!=bool(password):ap.error('管理员手机号与密码必须同时配置，或均不配置')
    if phone and not args.trial:ap.error('管理员初始化仅供--trial模式使用')
    try:server=make_server(root,args.port,not args.trial and not args.no_seed,trial=args.trial,host=args.host,public_origin=args.public_origin,trust_proxy=args.trust_proxy,admin=(phone,password) if phone else None,web=args.web)
    except (DomainError,ValueError) as error:ap.error(str(error))
    if args.trial and not phone:
        # 学院试用版默认不 seed 任何账号，客服/群管理/信誉调整会无人可用。
        # 这里自动补一个管理员：号码固定，密码**每次部署随机生成**，
        # 只打印一次并写入数据目录（该文件在 .gitignore 里，不进仓库）。
        # 历史版本把固定口令写死在源码与前端一键按钮里，仓库又是公开的，
        # 等于任何人都能拿到管理员身份——不再提供默认共享密码。
        auto_phone='19065322759'
        created=not server.market.row('SELECT 1 FROM users WHERE phone=?',(auto_phone,))
        try:
            if not created:
                print(f'管理员 {auto_phone} 已存在，未重复创建；忘记密码可用 manage_trial.py 处理',flush=True)
            else:
                auto_password=secrets.token_urlsafe(12)
                server.market.bootstrap_admin(auto_phone,auto_password)
                hint=server.market.root/'admin-initial-password.txt'
                hint.write_text(f'管理员手机号：{auto_phone}\n初始密码：{auto_password}\n'
                                f'首次登录后请在「我的 → 修改密码」改掉，改完可删除本文件。\n',encoding='utf-8')
                print(f'已创建管理员：手机号 {auto_phone}',flush=True)
                print(f'初始密码：{auto_password}',flush=True)
                print(f'（同一份也写到了 {hint}，该文件不入库；也可用 HUALI_ADMIN_PHONE/HUALI_ADMIN_PASSWORD 指定）',flush=True)
        except DomainError as error:
            # 号码已被注册成普通账号时不能自动提权（防越权校验拦截）。
            # 不能因此让整个服务起不来——提示运营者手动处理即可。
            print(f'自动创建管理员跳过：{error}',flush=True)
            print('如需把该号码升级为管理员，请直接在数据库中将其 users.role 改为 admin。',flush=True)
    def timer():
        while True:
            try:
                server.market.tick()
            except Exception:traceback.print_exc()
            time.sleep(30)
    def backup_timer():
        # 导出大文件时不能阻塞订单超时和交付提醒。
        market = server.market
        pattern = 'mysql-daily-*.zip' if market.dialect=='mysql' else 'market-*.zip'
        while True:
            try:
                latest=max((p.stat().st_mtime for p in (market.root/'backups').glob(pattern)),default=0)
                if time.time()-latest>=86400:
                    if market.dialect=='mysql':
                        market._mysql_backup(automatic=True)
                    else:
                        market._backup()
            except Exception:
                traceback.print_exc()
            time.sleep(3600)
    threading.Thread(target=backup_timer,daemon=True).start()
    threading.Thread(target=timer,daemon=True).start()
    mode='计算机学院试用版 · 手机号密码登录 · 模拟交易' if args.trial else '本地模拟版'
    print(f'转角 · {mode} · port {server.server_port} · Ctrl+C停止',flush=True)
    # 额外端口：端口被占或地址不合法时只提示，不影响主端口启动。
    if args.extra_port and args.extra_port!=args.port:
        try:
            twin=mirror_server(server,args.extra_port)
            threading.Thread(target=twin.serve_forever,daemon=True).start()
            print(f'同一进程额外监听：http://{args.host}:{args.extra_port}',flush=True)
        except OSError as error:
            print(f'额外端口 {args.extra_port} 未启用：{error}',flush=True)
    if args.lan:
        print(f'局域网访问：http://{lan_ip()}:{server.server_port}',flush=True)
        print('同一 WiFi 的手机/其他电脑可直接打开；连不上先检查 Windows 防火墙是否放行该端口。',flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
if __name__=='__main__':main()
