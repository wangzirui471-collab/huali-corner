"""商品模块：发布、三图校验、浏览筛选、收藏点赞、出价、下架与重新上架。"""
import hashlib, io, json, re, secrets, time
from PIL import Image, ImageOps, UnidentifiedImageError
from ..core.errors import ValidationMixin, DomainError
from ..core.recommend import recommend_order
from ..moderation import scan_product, message_for, report_of

WECHAT_RE = re.compile(r'^[A-Za-z0-9_.@-]{2,40}$')

# 付费置顶档位：档位 -> (天数, 模拟价格·分)。低价非强制，免费商品自然下沉。
PROMOTE_TIERS={'1d':(1,100),'3d':(3,300),'7d':(7,500)}


class CatalogService(ValidationMixin):
    def add_upload(self,u,content,angle,private=False):
        self.require(angle in ['front','side','top','extra','proof','receipt'],'图片角度不正确')
        if angle=='receipt':private=True
        self.require(0<len(content)<=5*1024*1024,'单张图片需小于5MB')
        # 防止恶意脚本只循环上传孤儿图片却不发布，打爆服务器硬盘。
        # 已关联订单的凭证不占用待发布图片额度。
        if private:
            binding = "CONCAT('receipt:',uploads.id)" if self.dialect=='mysql' else "('receipt:' || uploads.id)"
            owned=self.rows(f'''SELECT id FROM uploads WHERE user_id=? AND private=1
                AND NOT EXISTS (SELECT 1 FROM settings WHERE key={binding}) LIMIT 40''',(u,))
        else:
            owned=self.rows('SELECT id FROM uploads WHERE user_id=? AND private=0',(u,))
        if len(owned)>=40:
            used_text=' '.join(r['data'] or '' for r in self.rows('SELECT data FROM products WHERE seller_id=?',(u,)))
            orphans=[r['id'] for r in owned if ('/media/'+r['id']) not in used_text]
            self.require(len(orphans)<40,'暂存未发布的图片过多，请先完成商品发布或稍后再试',429)
        try:
            with Image.open(io.BytesIO(content)) as im:
                self.require(im.width*im.height<=20000000,'图片尺寸过大')
                # 自动按拍摄方向纠偏并转为纯净 RGB，显式清空 EXIF（剥离 GPS 经纬度与设备隐私）
                clean_im=ImageOps.exif_transpose(im).convert('RGB')
                full_im=clean_im.copy();full_im.thumbnail((1600,1600))
                out=io.BytesIO();full_im.save(out,'WEBP',quality=84,exif=b'')
                thumb_im=clean_im.copy();thumb_im.thumbnail((480,480))
                thumb_out=io.BytesIO();thumb_im.save(thumb_out,'WEBP',quality=76,exif=b'')
        except (UnidentifiedImageError,OSError,ValueError,Image.DecompressionBombError):raise DomainError('请上传有效的JPEG/PNG/WebP图片')
        digest=hashlib.sha256(out.getvalue()).hexdigest();fid=secrets.token_hex(16)
        path=self.root/'uploads'/(fid+'.webp');path.write_bytes(out.getvalue())
        thumb_path=self.root/'uploads'/(fid+'_thumb.webp')
        try:
            thumb_path.write_bytes(thumb_out.getvalue())
            with self.tx() as c:c.execute('INSERT INTO uploads VALUES(?,?,?,?,?,?)',(fid,u,str(path),digest,angle,int(private)))
        except Exception:
            path.unlink(missing_ok=True)
            thumb_path.unlink(missing_ok=True)
            raise
        return {'id':fid,'url':'/media/'+fid,'thumb_url':'/media/'+fid+'?size=thumb','angle':angle,'private':private,'exif_stripped':True}

    def publish(self,u,d):
        self.require(self.profile(u)['score']>=60,'信誉分低于60，暂不能发布；可在客服中心申诉',403)
        title=self.text(d.get('title'),80,'标题');description=self.text(d.get('description'),3000,'商品介绍')
        self.require(d.get('category') in ['books','living','sports','electronics'],'请选择二手书、宿舍生活、运动闲置或电子产品')
        price=self.cents(d.get('price'));fee=self.cents(d.get('delivery_fee',0),'送货费')
        delivery=d.get('delivery','pickup');self.require(delivery in ['pickup','delivery','both'],'请选择交付方式')
        region=self.text(d.get('region'),80,'自提/送货区域')
        ids=d.get('photos',[]);light_mode=bool(d.get('light_mode'))
        min_photos=1 if light_mode else 3
        self.require(isinstance(ids,list) and min_photos<=len(ids)<=9 and len(set(ids))==len(ids),'轻量发布至少需要一张实拍图，最多九张' if light_mode else '需要三张不同角度实拍图，最多九张')
        photos=[self.row('SELECT * FROM uploads WHERE id=?',(i,)) for i in ids]
        self.require(all(p and p['user_id']==u and not p['private'] for p in photos),'只能使用本人上传的公开商品图')
        angles={p['angle'] for p in photos}
        if light_mode:
            self.require('front' in angles,'请至少上传一张正面实拍图')
        else:
            self.require({'front','side','top'}.issubset(angles),'请补齐正面、侧面和顶部照片')
        self.require(len({p['digest'] for p in photos})==len(photos),'重复图片不能凑数')
        if d['category']=='books':
            for k,label in [('edition','版次'),('publisher','出版社'),('notes','笔记情况'),('missing','缺页情况'),('accessories','附件情况')]:self.text(d.get(k),100,label)
        clean={k:d.get(k,'') for k in ['edition','publisher','notes','missing','accessories','bought','condition','author','isbn','course','major','college']}
        clean['multi_angle']={'front','side','top'}.issubset(angles)
        grade_term=str(d.get('grade_term') or '').strip()[:20]
        if grade_term:clean['grade_term']=grade_term
        bundle_tag=bool(d.get('bundle_tag'))
        bundle_note=str(d.get('bundle_note') or '').strip()[:80]
        if bundle_tag or bundle_note:
            clean['bundle_tag']=True
            clean['bundle_note']=bundle_note
        swap_enabled=bool(d.get('swap_enabled'))
        swap_want=str(d.get('swap_want') or '').strip()[:60]
        if swap_enabled or swap_want:
            clean['swap_enabled']=True
            clean['swap_want']=swap_want
        campus=str(d.get('campus') or 'gz-huali').strip()[:20]
        clean['campus']=campus if campus in ('gz-huali','jm-huali','zc-union') else 'gz-huali'
        for mk in ('video_url','voice_url'):
            mv=str(d.get(mk) or '').strip()
            if mv and re.fullmatch(r'/media/av_[a-f0-9]{24}',mv):
                clean[mk]=mv
        wechat=str(d.get('contact_wechat') or '').strip()
        if wechat:
            self.require(WECHAT_RE.fullmatch(wechat),'微信号格式不正确（仅支持字母、数字及 _.-@，2~40 个字符）')
            clean['contact_wechat']=wechat
        clean['description']=description;clean['photos']=[{'id':p['id'],'url':'/media/'+p['id'],'angle':p['angle']} for p in photos]
        proof=d.get('proof')
        if proof:
            pr=self.row('SELECT * FROM uploads WHERE id=?',(proof,));self.require(pr and pr['user_id']==u and pr['private'],'凭证无效');clean['proof']=proof
        clean['original_price']=self.cents(d.get('original_price',0),'原价');clean['simulation']=False
        # 违禁品与交易外流的自动审核（app/moderation）。
        # 高危（法定禁止 / 加微信这类明确外流指令）直接拦死；
        # 中危（平台限制类目 / 疑似联系方式）放行但打标，进工作台的人工待审队列。
        # 放在所有字段校验之后：先让用户看到「标题没填」这种具体问题，
        # 而不是一上来就被审核拦掉、搞不清到底是哪儿不对。
        report=scan_product(d)
        self.require(not report['blocked'],'不能发布：'+message_for(report),422)
        marked=report_of(report)
        if marked:clean['moderation']=marked
        with self.tx() as c:
            pid=c.execute('INSERT INTO products(seller_id,title,category,price,delivery_fee,delivery,region,data,created) VALUES(?,?,?,?,?,?,?,?,?)',(u,title,d['category'],price,fee,delivery,region,json.dumps(clean,ensure_ascii=False),time.time())).lastrowid
        try:
            self.notify_matching_wants(u,pid,title,description,d['category'],price)
            self.notify_followers_on_publish(u,pid,title)
        except Exception:
            pass
        return {'id':pid,'moderation':{'action':report['action'],'message':message_for(report)} if marked else None}

    def product(self,p,u=None):
        r=self.row('SELECT p.*,u.nickname,u.college seller_college,u.score FROM products p JOIN users u ON u.id=p.seller_id WHERE p.id=?',(p,))
        self.require(r,'商品不存在',404)
        data=json.loads(r.pop('data'));data.pop('proof',None)
        wechat=data.pop('contact_wechat','')
        moderation=data.pop('moderation',None);r.update(data)
        r['has_contact']=bool(wechat)
        # 诚信客户标签：按真实经营记录算（发布≥10、至少1笔交付、全部按时、无退款），
        # 不再用「信誉分≥90」——新账号初始就是100分，旧规则等于人手一个标签。
        r['seller_trusted']=self.trusted_map([r['seller_id']]).get(r['seller_id'],False)
        # 审核标记对外只暴露「是否在审」这一个布尔值，**不公开命中词**——
        # 公开了就等于把词表变成「哪个词会触发审核」的查询接口，等于教人绕过。
        # 卖家本人和工作台能看到具体命中了什么，便于申诉与处置。
        r['under_review']=bool(moderation and not moderation.get('reviewed'))
        if moderation and (u==r['seller_id'] or (u and self.profile(u)['role'] in ['support','admin'])):
            r['moderation']=moderation
        r['likes']=self.row("SELECT COUNT(*) n FROM reactions WHERE product_id=? AND kind='like'",(p,))['n']
        r['favorites']=self.row("SELECT COUNT(*) n FROM reactions WHERE product_id=? AND kind='favorite'",(p,))['n']
        r['liked']=bool(u and self.row("SELECT 1 FROM reactions WHERE product_id=? AND user_id=? AND kind='like'",(p,u)))
        r['favorited']=bool(u and self.row("SELECT 1 FROM reactions WHERE product_id=? AND user_id=? AND kind='favorite'",(p,u)))
        r['views']=self.get_product_views(p)
        last_active=max(float(r.get('refreshed_at') or 0),float(r.get('created') or 0))
        r['stale']=bool(r['status']=='available' and (time.time()-last_active)>30*86400)
        r['dormant']=bool(r['status']=='available' and (time.time()-last_active)>60*86400)
        wl=self.waitlist_status(u,p)
        r['waitlist_count']=wl['count']
        r['waitlisted']=wl['waitlisted']
        r['qa']=r.get('qa') if isinstance(r.get('qa'),list) else []
        rep=self.seller_reputation(r['seller_id'])
        r['reputation']=rep
        r['campus_verified']=rep['campus_verified']
        r['warm_senior']=rep['warm_senior']
        r['following']=self.is_following(u,r['seller_id'])
        return r

    def products(self,u=None,filters=None):
        """商品流：SQL 一次取候选，Python 过滤排序后分页，富化只发生在当前页。

        旧实现 `SELECT id FROM products` 全量 + 逐件 product()（每件 4 个子查询），
        再 `[:100]` 硬截断——商品超过 100 件后，第 101 件起逛/搜/分类/求购匹配
        永远看不到。这里改成：
          - status/category/seller 过滤下推到 SQL，不再逐件 product()；
          - 点赞/收藏富化延迟到「当前页」，N+1 从全量降到一页；
          - limit 缺省 0 表示不分页（返回全部，供求购匹配 / 卖家主页等全量场景），
            前端「逛逛」传 limit+page 分页加载。
        """
        f=filters or {}
        page=max(1,int(f.get('page') or 1));limit=max(0,int(f.get('limit') or 0))
        include_sold=str(f.get('include_sold') or '')=='1'
        # 公开商品流只展示状态正常卖家的在售商品（F-01）：被封禁 / 注销 / 停用的
        # 卖家，其商品即使还挂在 available 也不再出现在列表，买家也就摸不到下单入口。
        where=["p.status IN ('available','sold')" if include_sold else 'p.status=?',"u.status='active'"];args=[] if include_sold else ['available']
        if f.get('max_price') is not None:
            where.append('p.price<=?')
            args.append(max(0,int(f['max_price'])))
        if f.get('seller'):where.append('p.seller_id=?');args.append(int(f['seller']))
        if f.get('category'):where.append('p.category=?');args.append(f['category'])
        rows=self.rows('SELECT p.*,u.nickname,u.college seller_college,u.score FROM products p JOIN users u ON u.id=p.seller_id WHERE '+(' AND '.join(where))+' ORDER BY p.id DESC',tuple(args))
        base=[]
        for r in rows:
            zone=f.get('zone')
            if zone:
                region=r['region'].upper()
                if zone=='教学综合区':
                    if not re.search('综合楼|行政楼|仓库|教学|图书馆|文体',region):
                        continue
                elif not (region.startswith(zone) or ' '+zone in region):
                    continue
            d=json.loads(r['data'] or '{}');d.pop('proof',None)
            wechat=d.pop('contact_wechat','')
            mod=d.pop('moderation',None)
            p=dict(r);p.pop('data',None);p.update(d)
            p['has_contact']=bool(wechat)
            # 审核标记只外露「是否在审」布尔值，不公开命中词（否则词表变成绕行指引）。
            p['under_review']=bool(mod and not mod.get('reviewed'))
            base.append(p)
        if f.get('favorite'):
            fav_ids={r['product_id'] for r in self.rows("SELECT product_id FROM reactions WHERE user_id=? AND kind='favorite'",(u,))} if u else set()
            base=[p for p in base if p['id'] in fav_ids]
        # 拉黑彻底隔离：列表中隐藏已被当前用户拉黑的卖家商品。
        if u and not f.get('seller'):
            blocked=self.blocked_user_ids(u)
            if blocked:
                base=[p for p in base if int(p['seller_id']) not in blocked]
        verified_ids=self.verified_user_ids()
        if str(f.get('verified') or '')=='1':
            base=[p for p in base if int(p['seller_id']) in verified_ids]
        if str(f.get('bundle') or '')=='1':
            base=[p for p in base if bool(p.get('bundle_tag'))]
        if str(f.get('swap') or '')=='1':
            base=[p for p in base if bool(p.get('swap_enabled'))]
        campus=str(f.get('campus') or '').strip()
        if campus and campus!='all':
            base=[p for p in base if (p.get('campus') or 'gz-huali') in (campus,'zc-union')]
        now=time.time()
        if str(f.get('dropped') or '')=='1':
            base=[p for p in base if float(p.get('price_dropped_at') or 0)>(now-7*86400) and int(p.get('original_price') or 0)>int(p.get('price') or 0)]
        grade_term=str(f.get('grade_term') or '').strip()
        if grade_term:
            base=[p for p in base if str(p.get('grade_term') or '')==grade_term]
        raw_q=str(f.get('q') or '').strip()
        q=raw_q.lower().split()
        if q:
            def _match_prod(p):
                hay=' '.join(str(p.get(k,'')) for k in ['title','description','isbn','publisher','major','edition','grade_term','course','bundle_note','swap_want','region']).lower()
                return all(any(term in hay for term in self.expand_search_terms(w)) for w in q)
            base=[p for p in base if _match_prod(p)]
            if not base and page==1:
                self.record_search_gap(raw_q)
        prefer_region=str(f.get('prefer_region') or '').strip()
        for p in base:
            last_act=max(float(p.get('refreshed_at') or 0),float(p.get('created') or 0))
            p['stale']=bool(p['status']=='available' and (now-last_act)>30*86400)
            p['dormant']=bool(p['status']=='available' and (now-last_act)>60*86400)
            orig=int(p.get('original_price') or 0);curp=int(p.get('price') or 0)
            p['price_dropped_amount']=(orig-curp) if (float(p.get('price_dropped_at') or 0)>(now-7*86400) and orig>curp) else 0
        if f.get('sort')=='price':base.sort(key=lambda p:p['price']+(p['delivery_fee'] if p['delivery']=='delivery' else 0))
        else:base.sort(key=lambda p:max(float(p.get('refreshed_at') or 0),float(p.get('created') or 0)),reverse=True)
        # 超过 30 天未活跃的僵尸闲置温和下沉，不抢活跃好物位置
        if not f.get('seller'):
            base.sort(key=lambda p:1 if p.get('stale') else 0)
        if prefer_region:
            for p in base:
                p['same_region']=prefer_region in str(p.get('region') or '')
            base.sort(key=lambda p:0 if p.get('same_region') else 1)
        # 置顶商品提到最前（稳定排序：置顶组内仍保持上面的价格/最新顺序）。
        base.sort(key=lambda p:0 if (p['status']=='available' and (p.get('promoted_until') or 0)>now) else 1)
        if include_sold:base.sort(key=lambda p:0 if p['status']=='available' else 1)
        # 「小转推荐」轨：按看得见好坏的程度排，同类打散（与 Worker 同一份规则）。
        if f.get('rec'):base=recommend_order(base,now)
        page_items=base[(page-1)*limit:page*limit] if limit else base
        # 诚信客户与点赞/收藏按页批量查询，避免逐件发 3 次子查询的 N+1 性能风暴。
        trusted=self.trusted_map([p['seller_id'] for p in page_items])
        gifted=self.free_gifted_map([p['seller_id'] for p in page_items])
        likes_map={};liked_set=set();fav_set=set()
        if page_items:
            pids=[p['id'] for p in page_items]
            marks=','.join('?'*len(pids));pargs=tuple(pids)
            for r in self.rows(f"SELECT product_id,COUNT(*) n FROM reactions WHERE kind='like' AND product_id IN ({marks}) GROUP BY product_id",pargs):
                likes_map[r['product_id']]=r['n']
            if u:
                for r in self.rows(f"SELECT product_id,kind FROM reactions WHERE user_id=? AND kind IN ('like','favorite') AND product_id IN ({marks})",(u,*pargs)):
                    if r['kind']=='like':liked_set.add(r['product_id'])
                    elif r['kind']=='favorite':fav_set.add(r['product_id'])
        for p in page_items:
            p['seller_trusted']=trusted.get(p['seller_id'],False)
            p['campus_verified']=int(p['seller_id']) in verified_ids
            p['warm_senior']=gifted.get(int(p['seller_id']),0)>=1
            p['likes']=likes_map.get(p['id'],0)
            p['liked']=p['id'] in liked_set
            p['favorited']=p['id'] in fav_set
        return page_items

    def my_products(self,u,status=None):
        """卖家自己的商品列表，含已下架。products() 会把 removed 过滤掉，
        而卖家需要在「我发布的」里看到自己下架掉的东西，所以单独走这里。

        已下架商品附带 relist_locked / lock_reason：前端据此把注定失败的
        「重新上架」按钮换成「申请客服复核」入口。锁定原因与 set_product_status
        relist 分支的三条 require 完全一致——按钮和闸门必须看同一份规则，
        否则就是「按钮能点、点了必挂」的死胡同。"""
        result=[]
        for row in self.rows('SELECT id FROM products WHERE seller_id=? ORDER BY id DESC',(u,)):
            p=self.product(row['id'],u)
            if status and p['status']!=status:continue
            if p['status']=='removed':
                p['relist_locked'],p['lock_reason']=self._relist_lock(p,u)
            result.append(p)
        return result

    def _relist_lock(self,p,u):
        """卖家能否自行重新上架；锁定时给一句人话原因，前端直接展示。"""
        if p.get('delisted_by'):return True,'平台处置下架，需客服复核'
        with self.connect() as c:
            if self.refund_locked(c,p['id']):return True,'卷入退款或争议，需客服复核'
        if (self.profile(u).get('score') or 0)<60:return True,'信誉分低于60，暂不能上架'
        return False,''

    def refund_locked(self,c,pid):
        """该商品是否卷入过退款/争议订单。

        需求 §10.6：仅退款或部分退款时物品留在买家处，原卖家不再持有实物，
        不能自行恢复出售；退款直接置 removed 后卖家又能点「重新上架」，
        等于绕过了这条规则。凡是有争议或已退款订单引用过的商品，重新上架需客服复核。"""
        for r in c.execute("SELECT items FROM orders WHERE status IN ('refunded','partial_refunded','disputed')").fetchall():
            if any(i['id']==pid for i in json.loads(r['items'])):return True
        return False

    def set_product_status(self,u,pid,action):
        """下架 / 重新上架。只允许在 available 与 removed 之间切换。
        已被预订(reserved)或已售出(sold)的商品不能下架 —— 它们已经挂在别人的订单上，
        下架会让那张订单指向一个消失的商品。下架会一并清掉未到期的置顶，
        否则重新上架时会带着旧的置顶时间直接跳到最前面。"""
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']==u,'只能管理自己发布的商品',403)
        if action=='delist':
            self.require(p['status']=='available','只有「在售」的商品可以下架；已预订或已售出的不能下架')
            target='removed';clear_promote=True
        elif action=='relist':
            self.require(p['status']=='removed','只有「已下架」的商品可以重新上架')
            # 这一句是「平台强制下架」能不能立住的关键：没有它，管理员刚下架，
            # 卖家点一下「重新上架」就绕过去了，处置等于白做。
            # delisted_by=0 表示卖家自己下架的，可以自行恢复；>0 表示平台处置，必须走申诉。
            self.require(not (p['delisted_by'] or 0),'该商品由平台处置下架，需在客服中心申诉后由客服恢复',403)
            self.require(self.profile(u)['score']>=60,'信誉分低于60，暂不能重新上架；可在客服中心申诉',403)
            with self.connect() as c:
                self.require(not self.refund_locked(c,pid),'该商品曾发生退款或争议，需联系客服复核后才能重新上架',403)
            target='available';clear_promote=False
        else:raise DomainError('不支持的商品操作')
        with self.tx() as c:
            cur=c.execute('UPDATE products SET status=?,promoted_until=? WHERE id=? AND seller_id=? AND status=? AND COALESCE(delisted_by,0)=0',
                          (target,0 if clear_promote else (p['promoted_until'] or 0),pid,u,p['status']))
            self.require(cur.rowcount==1,'商品状态已变化，请刷新后重试',409)
            if action=='delist':
                self.record_trash(c,u,'product',pid,p['title'])
            else:
                c.execute('DELETE FROM settings WHERE key=?',(f'trash:{u}:product:{pid}',))
        return self.product(pid,u)

    def polish_product(self,u,pid):
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']==u,'只能擦亮自己发布的商品',403)
        self.require(p['status']=='available','只有「在售」的商品可以擦亮')
        data=json.loads(p['data'] or '{}');now=time.time()
        self.require(now-float(data.get('refreshed_at') or 0)>=86400,'每件商品 24 小时内可擦亮一次',429)
        data['refreshed_at']=now
        with self.tx() as c:
            current=c.execute("SELECT seller_id,status,data FROM products WHERE id=?",(pid,)).fetchone()
            self.require(current and current['seller_id']==u and current['status']=='available' and current['data']==p['data'],'商品状态已变化，请刷新后重试',409)
            c.execute('UPDATE products SET data=? WHERE id=?',(json.dumps(data,ensure_ascii=False),pid))
        return {'id':pid,'refreshed_at':now}

    def mark_product_sold(self,u,pid):
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']==u,'只能管理自己发布的商品',403)
        self.require(p['status']=='available','只有「在售」的商品可以标记已出')
        data=json.loads(p['data'] or '{}');now=time.time()
        data['sold_at']=now;data['manual_sold']=True
        with self.tx() as c:
            current=c.execute("SELECT seller_id,status,data FROM products WHERE id=?",(pid,)).fetchone()
            self.require(current and current['seller_id']==u and current['status']=='available' and current['data']==p['data'],'商品状态已变化，请刷新后重试',409)
            c.execute("UPDATE products SET status='sold',promoted_until=0,data=? WHERE id=?",(json.dumps(data,ensure_ascii=False),pid))
        return self.product(pid,u)

    def product_contact(self,u,pid):
        self.require(u,'请先登录',401)
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        is_seller=(p['seller_id']==u)
        if not is_seller:
            self.require(p['status']=='available','商品已出或已下架，已自动隐藏卖家联系方式',403)
            seller=self.row('SELECT status FROM users WHERE id=?',(p['seller_id'],))
            self.require(seller and seller['status']=='active','卖家账号已停用或注销，暂无法查看联系方式',403)
        data=json.loads(p['data'] or '{}')
        wechat=str(data.get('contact_wechat') or '')
        if not is_seller and wechat:
            now=time.time()
            tag=f'product:{pid}'
            already=self.row("SELECT 1 FROM audit WHERE actor=? AND type='contact_unlock' AND reason=? AND created>?",(u,tag,now-86400))
            if not already:
                recent=self.row("SELECT COUNT(DISTINCT reason) n FROM audit WHERE actor=? AND type='contact_unlock' AND created>?",(u,now-86400))
                self.require((recent['n'] if recent else 0)<10,'为保护同学隐私，每天最多解锁 10 件商品的联系方式，请明天再试',429)
                viewer=self.profile(u)
                with self.tx() as c:
                    c.execute("INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)",(u,p['seller_id'],'contact_unlock',tag,now))
                    c.execute("INSERT INTO notifications(user_id,kind,body,created) VALUES(?,?,?,?)",(p['seller_id'],'contact_unlock',f"同学「{viewer['nickname']}」查看了你的商品「{p['title'][:20]}」的联系方式",now))
        return {'id':pid,'title':p['title'],'wechat':wechat,'status':p['status']}

    def set_product_contact(self,u,pid,wechat_raw):
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']==u,'只能修改自己商品的联系方式',403)
        wechat=str(wechat_raw or '').strip()
        if wechat:self.require(WECHAT_RE.fullmatch(wechat),'微信号格式不正确（仅支持字母、数字及 _.-@，2~40 个字符）')
        data=json.loads(p['data'] or '{}')
        if wechat:data['contact_wechat']=wechat
        else:data.pop('contact_wechat',None)
        with self.tx() as c:
            current=c.execute('SELECT seller_id,data FROM products WHERE id=?',(pid,)).fetchone()
            self.require(current and current['seller_id']==u and current['data']==p['data'],'商品状态已变化，请刷新后重试',409)
            c.execute('UPDATE products SET data=? WHERE id=?',(json.dumps(data,ensure_ascii=False),pid))
        return {'id':pid,'has_contact':bool(wechat)}

    def moderate_product(self,u,pid,action,reason):
        """平台处置商品：强制下架 / 恢复上架。

        为什么不复用卖家的 set_product_status：平台处置必须多做三件事，
        而这三件事每一件都是「处置」这件事成立的前提：

          1. 写审计 —— 谁在什么时候因为什么下架了哪件商品；
          2. 通知卖家 —— 否则卖家只会发现东西凭空消失，不知道该找谁；
          3. 记下 delisted_by —— 把「平台下架」和「卖家自己下架」区分开，
             被平台处置的商品卖家不能自行恢复。

        管理员可下架包括本人在内的在售商品；客服管理他人商品，
        客服本人商品走普通自主下架。恢复上架由客服/管理员在申诉工单
        复核后执行，全程写审计并通知卖家。
        """
        self.staff(u);reason=self.text(reason,500,'处置理由')
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']!=u or (action=='delist' and self.is_admin(u)),'该操作不能用于自己发布的商品',403)
        if action=='delist':
            # 已预留/已售出的商品挂在别人的订单上，强行下架会让那张订单指向消失的商品。
            # 这类要走工单流程（退款时会置 removed）。
            self.require(p['status']=='available','只有在售商品可以强制下架；已预留或已售出的请通过工单处理')
        elif action=='restore':
            # 恢复上架是「把平台已经判过违规的商品放回市场」，属于改判。
            # 改判由申诉流程触发：卖家提交申诉工单，客服/管理员在工单里复核。
            # 客服与管理员都可以执行——若只有管理员能恢复，申诉就在客服手里
            # 断头了（客服看了工单却什么都做不了，卖家永远等不到上架）。
            # 「客服下架 → 客服自己恢复」的闭环风险由审计留痕兜底：
            # 每次 restore 都写审计并通知卖家，谁改的判一查便知。
            self.require(p['status']=='removed','只有已下架的商品可以恢复上架')
            # 最小制衡：客服可以复核恢复他人处置的商品，但不能恢复自己下架的——
            # 「客服下架 → 客服自己恢复」仍然是一个没有第二双眼睛的闭环。
            # 换人复核（其他客服或管理员）后审计里自然留下两段记录。
        else:raise DomainError('不支持的处置动作')
        now=time.time()
        with self.tx() as c:
            actor=c.execute('SELECT role,status FROM users WHERE id=?',(u,)).fetchone()
            self.require(actor and actor['status']=='active' and actor['role'] in ['admin','support','developer'],'当前账号无商品管理权限',403)
            self.require(p['seller_id']!=u or (action=='delist' and actor['role'] in ('admin','developer')),'该操作不能用于自己发布的商品',403)
            if action=='restore':self.require(actor['role'] in ['admin','support','developer'],'只有客服、管理员或开发者可以恢复上架',403)
            if action=='restore' and actor['role']=='support':
                # 最小制衡落地：客服可以复核恢复他人处置的商品，
                # 但不能恢复自己下架的——否则「下架→恢复」没有第二双眼睛。
                self.require(p['delisted_by']!=u,'不能恢复自己下架的商品，请交由其他客服或管理员复核',403)
            current=c.execute('SELECT seller_id,status FROM products WHERE id=?',(pid,)).fetchone()
            self.require(current and current['seller_id']==p['seller_id'] and current['status']==p['status'],'商品状态已变化，请刷新后重试',409)
            if action=='delist':
                # 一并清掉未到期的置顶，否则恢复后会带着旧置顶时间直接跳到最前面。
                c.execute("UPDATE products SET status='removed',delisted_by=?,promoted_until=0 WHERE id=?",(u,pid))
            else:
                c.execute("UPDATE products SET status='available',delisted_by=0 WHERE id=?",(pid,))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',(u,p['seller_id'],'product_moderate',reason,now))
            body=(f'你的商品「{p["title"]}」（#{pid}）已被平台下架。理由：{reason}。'
                  f'如有异议，可在客服中心提交申诉。') if action=='delist' else \
                 f'你的商品「{p["title"]}」（#{pid}）已恢复上架。'
            self.notify(c,p['seller_id'],'product_moderate',body,product_id=pid)
        return self.product(pid,u)

    def review_product(self,u,pid,decision,reason=None):
        """人工复核被自动审核标记为「平台限制」的商品。

        自动审核（app/moderation）只把命中结果写进 products.data.moderation，
        在此之前**没有任何代码把 reviewed 改回 true**，所以中危商品会永久停在
        「审核中」角标上，message_for() 承诺的「通过后会正常展示」无法兑现。
        这个方法是那个缺口的出口。

        approve —— 撤下标记，商品照常展示；
        reject  —— 驳回归到 moderate_product 走强制下架（含审计、通知、delisted_by）。
        """
        self.staff(u);self.require(decision in ['approve','reject'],'复核结论无效')
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']!=u,'不能复核自己发布的商品',403)
        data=json.loads(p['data']);mark=data.get('moderation')
        self.require(mark and not mark.get('reviewed'),'该商品当前没有待复核的审核标记')
        if decision=='reject':
            return self.moderate_product(u,pid,'delist',self.text(reason,500,'驳回理由'))
        note=str(reason or '').strip()[:500]
        mark.update({'reviewed':True,'reviewed_by':u,'reviewed_at':time.time()})
        if note:mark['review_note']=note
        data['moderation']=mark
        with self.tx() as c:
            c.execute('UPDATE products SET data=? WHERE id=?',(json.dumps(data,ensure_ascii=False),pid))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',(u,p['seller_id'],'product_review',note or '复核通过，未记录说明',time.time()))
            self.notify(c,p['seller_id'],'product_review',f'你的商品「{p["title"]}」（#{pid}）已通过人工复核，恢复正常展示。',product_id=pid)
        return self.product(pid,u)

    def removed_products(self,u):
        """平台视角的「已下架」列表。

        products() 只出在售，my_products() 只出自己发布的，两处都看不到
        「被平台下架的是哪些、谁下的、还能不能恢复」。没有这个视图，
        强制下架就是个单向操作——下完之后连管理员自己都找不回来。

        附带 relist_locked：退款冻结（delisted_by=0 但卷入退款/争议）的
        商品同样需要平台复核后恢复，工作台要能把这类行也标出来。"""
        self.staff(u)
        result=[]
        for row in self.rows("SELECT id FROM products WHERE status='removed' ORDER BY id DESC LIMIT 200"):
            p=self.product(row['id'],u)
            p['relist_locked'],p['lock_reason']=self._relist_lock(p,p['seller_id'])
            result.append(p)
        return result

    def sellers(self,u):
        """店铺视角：每个卖家还有多少在售、多少已被平台下架。

        反引流实战里最常见的是「这个人整店都在导流」，而商品流是按商品平的，
        运营得先自己看出「这 8 件都是同一个人发的」。这个接口就是那个视图。
        """
        self.staff(u)
        return self.rows(
            """SELECT p.seller_id id,u.nickname,u.score,u.status user_status,
                      SUM(CASE WHEN p.status='available' THEN 1 ELSE 0 END) available,
                      SUM(CASE WHEN p.status='removed' THEN 1 ELSE 0 END) removed,
                      COUNT(*) total
               FROM products p JOIN users u ON u.id=p.seller_id
               GROUP BY p.seller_id
               ORDER BY available DESC, total DESC LIMIT 200""")

    def moderate_seller(self,u,seller_id,reason):
        """批量下架整店：一次把该卖家全部在售商品置为平台处置。

        为什么要有它：单件下架要一件一件点，遇到整店导流时运营会点到放弃，
        或者干脆只下架最显眼的两件——剩下的继续在商品流里挂着。

        为什么是**一个事务一次审计**而不是循环调用 moderate_product：
        循环会产生 N 条审计、N 条通知，卖家打开通知中心看到 8 条一模一样的消息，
        而审计里也看不出「这是一次整店处置」还是「运营点了 8 次」。
        处置是一个动作，就应该只有一条记录。

        权限：仅管理员。单件下架客服就能做，批量属于「一次改变一个店铺的状态」，
        按分权原则（会不会让平台自己成为需要被追责的一方）归管理员。
        """
        self.admin(u)
        seller_id=int(seller_id)
        reason=self.text(reason,500,'处置理由')
        self.require(seller_id!=u,'不能处置自己发布的商品')
        seller=self.row('SELECT id,nickname FROM users WHERE id=?',(seller_id,))
        self.require(seller,'卖家不存在',404)
        rows=self.rows("SELECT id FROM products WHERE seller_id=? AND status='available'",(seller_id,))
        self.require(rows,'该卖家当前没有在售商品可下架')
        now=time.time()
        with self.tx() as c:
            for p in rows:
                # 与单件下架一致：一并清掉未到期的置顶，避免恢复后带着旧置顶时间跳到最前。
                c.execute("UPDATE products SET status='removed',delisted_by=?,promoted_until=0 WHERE id=?",(u,p['id']))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u,seller_id,'seller_moderate',f'整店下架 {len(rows)} 件：{reason}',now))
            self.notify(c,seller_id,'product_moderate',
                        f'你在售的 {len(rows)} 件商品已被平台下架。理由：{reason}。'
                        f'如有异议，可在客服中心提交申诉。')
        return {'id':seller_id,'count':len(rows),'ids':[p['id'] for p in rows]}

    def promote(self,u,pid,tier):
        """付费置顶：把自己的在售商品顶到首页/分类顶部，低价非强制。
        模拟支付（不扣真实款项）。未到期续期从当前到期时间累加，不吞剩余时长。"""
        self.require(tier in PROMOTE_TIERS,'置顶档位无效')
        days,price=PROMOTE_TIERS[tier]
        p=self.row('SELECT * FROM products WHERE id=?',(pid,))
        self.require(p,'商品不存在',404)
        self.require(p['seller_id']==u,'只能置顶自己发布的商品',403)
        self.require(p['status']=='available','只有「在售」的商品可以置顶')
        base=max(p['promoted_until'] or 0,time.time())
        until=base+days*86400
        with self.tx() as c:
            c.execute('UPDATE products SET promoted_until=? WHERE id=?',(until,pid))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',(u,u,'promote',f'商品 #{pid} 置顶 {days} 天（模拟支付 ¥{price/100:.2f}）',time.time()))
        return {'id':pid,'tier':tier,'days':days,'price':price,'promoted_until':until,'simulation':True}

    def react(self,u,p,kind,on):
        item=self.product(p);self.require(kind in ['like','favorite'],'无效操作')
        self.require(item['status']!='removed','商品已下架，无法收藏或点赞')
        with self.tx() as c:
            if on:c.execute('INSERT OR IGNORE INTO reactions VALUES(?,?,?)',(u,p,kind))
            else:c.execute('DELETE FROM reactions WHERE user_id=? AND product_id=? AND kind=?',(u,p,kind))
        return self.product(p,u)

    def offer(self,u,p,amount):
        item=self.product(p);amount=self.cents(amount,'出价')
        self.require(item['seller_id']!=u and item['status']=='available','当前商品不能出价')
        self.require(0<amount<item['price'],'出价需低于商品价且不能为0')
        # 独占：该商品已有被接受的报价在等成交，暂不接受新报价——
        # 否则卖家能一边接受 A 的报价、一边又收 B 的报价，回到「先结算者得」。
        self.require(not self.row("SELECT 1 FROM offers WHERE product_id=? AND status='accepted' AND (accepted_at IS NULL OR accepted_at>?)",(p,time.time()-86400)),'该商品已有报价被接受，正在等待成交')
        with self.tx() as c:
            oid=c.execute('INSERT INTO offers(product_id,buyer_id,amount,created) VALUES(?,?,?,?)',(p,u,amount,time.time())).lastrowid
            buyer_nick=self.profile(u)['nickname']
            self.notify(c,item['seller_id'],'offer_new',f"同学「{buyer_nick}」对「{item['title'][:20]}」快捷出价 ¥{amount/100:.2f}，去订单页可一键接受或还个价！",product_id=p)
        return {'id':oid}

    def offers(self,u):
        rows=self.rows('SELECT o.*,p.title,p.seller_id,p.price product_price,u.nickname FROM offers o JOIN products p ON p.id=o.product_id JOIN users u ON u.id=o.buyer_id WHERE o.buyer_id=? OR p.seller_id=? ORDER BY o.id DESC',(u,u))
        for r in rows:
            co=self._setting_json(f'coffer:{r["id"]}',None)
            r['counter']=co if isinstance(co,dict) and co.get('status')=='pending' else None
        return rows

    def accept_offer(self,u,oid,accept):
        with self.tx() as c:
            r=c.execute('SELECT o.*,p.seller_id,p.title,p.status product_status FROM offers o JOIN products p ON p.id=o.product_id WHERE o.id=?',(oid,)).fetchone()
            self.require(r and r['seller_id']==u,'不能处理他人报价',403)
            self.require(r['status']=='pending','该报价已处理')
            if accept:
                self.require(r['product_status']=='available','商品已下架或售出，不能接受报价')
                # 独占：接受一个报价时，同商品其他 pending 报价一并作废——
                # 卖家不能对多个买家同时接受同一商品的报价。
                c.execute("UPDATE offers SET status='rejected' WHERE product_id=? AND status='pending' AND id<>?",(r['product_id'],oid))
                c.execute('UPDATE offers SET status=?,accepted_at=? WHERE id=?',('accepted',time.time(),oid))
                self.notify(c,r['buyer_id'],'offer_result',f"卖家已同意你对「{r['title'][:20]}」的出价 ¥{r['amount']/100:.2f}，快去预约面交锁单吧！",product_id=r['product_id'])
            else:
                c.execute('UPDATE offers SET status=? WHERE id=?',('rejected',oid))
                self.notify(c,r['buyer_id'],'offer_result',f"卖家婉拒了你对「{r['title'][:20]}」的出价，可重新议价或按原价预约。",product_id=r['product_id'])
        return {'ok':True}
