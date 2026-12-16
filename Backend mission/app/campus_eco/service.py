"""校园超级生态引擎（零改旧表，双库兼容，支持扫码查书/小视频/自提柜/租赁/技能/笔记/拼团/碳积分/风控大屏）。"""
import hashlib, json, os, re, secrets, time
from pathlib import Path
from ..core.errors import ValidationMixin, DomainError
from ..moderation import scan_text, message_for

# 大学高频教材标准书号（ISBN）内置书目库，支持手机扫码 3 秒填表
_ISBN_CATALOG = {
    '9787040396638': {'title': '高等数学（第七版）上册', 'author': '同济大学数学系', 'publisher': '高等教育出版社', 'edition': '第七版', 'grade_term': '大一上', 'original_price': 4500, 'course': '高等数学'},
    '9787040396621': {'title': '高等数学（第七版）下册', 'author': '同济大学数学系', 'publisher': '高等教育出版社', 'edition': '第七版', 'grade_term': '大一下', 'original_price': 4400, 'course': '高等数学'},
    '9787040396614': {'title': '工程数学 线性代数（第六版）', 'author': '同济大学数学系', 'publisher': '高等教育出版社', 'edition': '第六版', 'grade_term': '大一上', 'original_price': 2800, 'course': '线性代数'},
    '9787040519624': {'title': '概率论与数理统计（第五版）', 'author': '盛骤 等', 'publisher': '高等教育出版社', 'edition': '第五版', 'grade_term': '大二上', 'original_price': 4800, 'course': '概率论'},
    '9787302257646': {'title': '数据结构（C语言版）', 'author': '严蔚敏 / 吴伟民', 'publisher': '清华大学出版社', 'edition': '第二版', 'grade_term': '大二上', 'original_price': 4200, 'course': '数据结构'},
    '9787302481447': {'title': 'C程序设计（第五版）', 'author': '谭浩强', 'publisher': '清华大学出版社', 'edition': '第五版', 'grade_term': '大一上', 'original_price': 4900, 'course': 'C语言程序设计'},
    '9787121302954': {'title': '计算机网络（第八版）', 'author': '谢希仁', 'publisher': '电子工业出版社', 'edition': '第八版', 'grade_term': '大三上', 'original_price': 5900, 'course': '计算机网络'},
    '9787560633503': {'title': '计算机操作系统（第四版）', 'author': '汤小丹 等', 'publisher': '西安电子科技大学出版社', 'edition': '第四版', 'grade_term': '大二下', 'original_price': 4500, 'course': '操作系统'},
    '9787040545180': {'title': '计算机组成原理（第三版）', 'author': '唐朔飞', 'publisher': '高等教育出版社', 'edition': '第三版', 'grade_term': '大二下', 'original_price': 5200, 'course': '计算机组成原理'},
    '9787040406641': {'title': '数据库系统概论（第五版）', 'author': '王珊 / 萨师煊', 'publisher': '高等教育出版社', 'edition': '第五版', 'grade_term': '大二下', 'original_price': 4600, 'course': '数据库原理'},
    '9787544655958': {'title': '全新版大学进阶英语综合教程', 'author': '李荫华', 'publisher': '上海外语教育出版社', 'edition': '第二版', 'grade_term': '大一下', 'original_price': 4800, 'course': '大学英语'},
    '9787121436901': {'title': '王道 408 计算机考研复习指导', 'author': '王道论坛', 'publisher': '电子工业出版社', 'edition': '最新修订版', 'grade_term': '考研/考公', 'original_price': 6800, 'course': '考研408'},
}

_LOCKER_STATIONS = [
    {'id': 'lib-west', 'name': '图书馆西门共享自提柜', 'area': '教学综合区', 'hours': '07:00–22:30', 'total': 24},
    {'id': 'canteen-1', 'name': '一饭北侧转角自提驿站', 'area': '生活区', 'hours': '07:00–23:00', 'total': 20},
    {'id': 'dorm-a', 'name': 'A区宿管大厅自助柜', 'area': 'A区', 'hours': '全天 24 小时', 'total': 16},
    {'id': 'dorm-c', 'name': 'C区宿管大厅自助柜', 'area': 'C区', 'hours': '全天 24 小时', 'total': 16},
]

_CAMPUSES = [
    {'id': 'gz-huali', 'name': '广州华立学院 · 广州校区', 'short': '广州校区', 'badge': '主校区'},
    {'id': 'jm-huali', 'name': '广州华立学院 · 江门校区', 'short': '江门校区', 'badge': '分校区'},
    {'id': 'zc-union', 'name': '增城高教园高校联盟', 'short': '增城联盟', 'badge': '跨校流转'},
]

_DEFAULT_VERIFIED_SERVICES = [
    {
        'id': 'svc-express', 'category': '毕业寄件', 'name': '华立毕业季顺丰/中通校内团购寄件',
        'desc': '大件行李与整箱书籍校内上门打包，学生证专享首重 6 元起，避免毕业季被校外黑快递宰客。',
        'location': '一饭广场 / 宿舍楼下预约上门', 'contact': '校内菜鸟驿站转角合作窗口', 'price_hint': '首重 6 元起',
        'reviews': [{'nick': '林***', 'rating': 5, 'body': '毕业寄了三大箱书回家，比外面便宜快一半。', 'created': 1760000000}],
    },
    {
        'id': 'svc-print', 'category': '线上打印', 'name': '宿舍区云端自助打印站（免排队）',
        'desc': '提前传课件讲义与毕业论文，下课路过扫码秒取，单面 0.08 元、双面 0.12 元，支持绿色积分抵扣。',
        'location': '本科综合楼一楼 / A区与C区宿管旁', 'contact': '自助终端扫码下单', 'price_hint': '0.08 元/页起',
        'reviews': [{'nick': '陈***', 'rating': 5, 'body': '期末周不用排队抢打印店电脑了，很省事。', 'created': 1760000000}],
    },
    {
        'id': 'svc-rent-guide', 'category': '避坑指南', 'name': '增城周边租房与驾校学生真实评价墙',
        'desc': '仅收录本校在校生真实体验反馈，拒绝中介刷单广告，帮大三大四实习与学车同学避坑。',
        'location': '线上透明评价专区', 'contact': '匿名提交真实反馈', 'price_hint': '公益免费查看',
        'reviews': [{'nick': '周***', 'rating': 5, 'body': '看学长避坑评价避开了乱收模拟费的驾校！', 'created': 1760000000}],
    },
]

_DEFAULT_ECO_SEED = {
    'rental': [
        {'id': 'ec_r1', 'user_id': 0, 'nickname': '学长共享驿站', 'campus': 'gz-huali', 'title': '面试正装西服套装（男M/女S可借）', 'price': 1500, 'deposit': 5000, 'unit': '天', 'desc': '秋招/教资面试临时穿一次不用花几百买，干洗后归还即可，教学楼大厅面交。', 'region': '图书馆正门口', 'status': 'open', 'created': 1764000000, 'bookings': []},
        {'id': 'ec_r2', 'user_id': 0, 'nickname': '摄影社闲置角', 'campus': 'gz-huali', 'title': '拍立得 Mini12 + 便携露营帐篷短租', 'price': 1200, 'deposit': 8000, 'unit': '天', 'desc': '周末校园打卡、社团团建或毕业拍照超好用，自带电池，相纸可自备或平价拿。', 'region': '本科综合楼一楼', 'status': 'open', 'created': 1764001000, 'bookings': []},
    ],
    'skill': [
        {'id': 'ec_s1', 'user_id': 0, 'nickname': '计科修机小哥', 'campus': 'gz-huali', 'title': '笔记本清灰换硅脂 / 重装系统与环境配置', 'price': 2000, 'eta': '当晚完成', 'desc': '帮同学解决电脑卡顿、蓝屏、双系统与实验环境报错，现场操作放心透明。', 'region': 'A区 / 图书馆自习区', 'status': 'open', 'created': 1764002000, 'bookings': []},
        {'id': 'ec_s2', 'user_id': 0, 'nickname': '设计系学姐', 'campus': 'gz-huali', 'title': '答辩演示文稿排版 / 毕业照精修剪辑', 'price': 2500, 'eta': '24小时交付', 'desc': '擅长比赛答辩排版、海报设计与精修人像，按页或按套收费，校内同学优惠价。', 'region': '线上交付 / 校内沟通', 'status': 'open', 'created': 1764003000, 'bookings': []},
    ],
    'note': [
        {'id': 'ec_n1', 'user_id': 0, 'nickname': '绩点4.0学霸', 'campus': 'gz-huali', 'title': '高数下 + 线代期末高频题型手写思维导图', 'course': '高等数学', 'points': 10, 'price': 0, 'desc': '整理了近三年期末高频考点、常考公式速记和易错题总结，原创无版权问题，10绿色积分即可领。', 'content_hint': '领取后可联系作者获取高清电子版或校内复印件', 'downloads': 12, 'status': 'open', 'created': 1764004000, 'claimed_by': []},
        {'id': 'ec_n2', 'user_id': 0, 'nickname': '上岸学长', 'campus': 'gz-huali', 'title': '数据结构与计算机网络 408 重点笔记汇总', 'course': '数据结构', 'points': 15, 'price': 0, 'desc': '包含二叉树、图论模板与计网五层协议易混淆对比表，助你考前冲刺。', 'content_hint': '领取后可与作者站内交流领取完整版资料', 'downloads': 9, 'status': 'open', 'created': 1764005000, 'claimed_by': []},
    ],
    'group': [
        {'id': 'ec_g1', 'user_id': 0, 'nickname': '周五返程小队长', 'campus': 'gz-huali', 'title': '周五 17:30 校门口拼车去广州南站（缺2人）', 'target': 4, 'price': 1800, 'desc': '已约好正规网约车，AA 均摊每人约 18 元，校门口准时出发不等人。', 'region': '学校正门牌坊', 'status': 'open', 'created': 1764006000, 'members': [{'user_id': 0, 'nickname': '周五返程小队长'}]},
        {'id': 'ec_g2', 'user_id': 0, 'nickname': '宿舍水果团长', 'campus': 'gz-huali', 'title': '整箱红颜草莓宿舍拼单（4人成团）', 'target': 4, 'price': 1990, 'desc': '直发校门口新鲜水果，4 份拼团立减运费，到货在一饭门口自提。', 'region': '一饭正门广场', 'status': 'open', 'created': 1764007000, 'members': [{'user_id': 0, 'nickname': '宿舍水果团长'}]},
    ],
}

_ALLOWED_MEDIA_MIMES = {
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/webm': 'weba',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
}


class CampusEcoService(ValidationMixin):
    # --- 1. 扫书背条形码 3 秒查书 + 本校二手均价（#2） ---------------------
    def lookup_book_isbn(self, raw_code):
        code = re.sub(r'[^0-9Xx]', '', str(raw_code or '')).upper()
        self.require(len(code) in (10, 13), '请输入或扫描 10 位 / 13 位标准书背条形码')
        meta = _ISBN_CATALOG.get(code)
        # 实时查询本校历史同书号或同书名的二手均价
        rows = self.rows("SELECT title,price,data FROM products WHERE category='books' AND status IN ('available','sold') ORDER BY id DESC LIMIT 300")
        matched_prices = []
        title_hint = meta['title'][:4] if meta else ''
        for r in rows:
            data = json.loads(r['data'] or '{}')
            if str(data.get('isbn') or '').replace('-', '').upper() == code or (title_hint and title_hint in str(r['title'] or '')):
                if int(r['price'] or 0) > 0:
                    matched_prices.append(int(r['price']))
        campus_avg = int(round(sum(matched_prices) / len(matched_prices))) if matched_prices else 0
        if meta:
            suggest = campus_avg or max(500, int(meta['original_price'] * 0.35))
            return {
                'found': True,
                'isbn': code,
                **meta,
                'campus_samples': len(matched_prices),
                'campus_avg_price': campus_avg,
                'suggest_price': suggest,
                'description': f"自用{meta['title']}（{meta['edition']}，{meta['publisher']}），内页整洁无缺页，适合{meta['grade_term']}修读{meta['course']}的同学，校内公共区域面交。",
            }
        # 未在内置常用书目命中时，也依据标准书号规则与本校教材均价给出智能草稿
        suggest = campus_avg or 1500
        return {
            'found': False,
            'isbn': code,
            'title': '',
            'author': '',
            'publisher': '高等教育出版社' if code.startswith('978704') else ('清华大学出版社' if code.startswith('9787302') else ('电子工业出版社' if code.startswith('9787121') else '')),
            'edition': '版本待确认',
            'grade_term': '通用',
            'original_price': 0,
            'campus_samples': len(matched_prices),
            'campus_avg_price': campus_avg,
            'suggest_price': suggest,
            'description': '自用正版校园教材，无缺页污损，支持校内当面翻阅核对版次。',
        }

    # --- 2. 15 秒实拍验货短视频 / 卖家语音介绍上传与安全读取（#3） ---------
    def add_media_clip(self, u, raw_bytes, mime, kind='video'):
        mime = str(mime or '').split(';')[0].strip().lower()
        self.require(mime in _ALLOWED_MEDIA_MIMES, '仅支持 MP4 / WebM 验货小视频或 MP3 / WebM 语音介绍')
        self.require(0 < len(raw_bytes) <= 12 * 1024 * 1024, '验货视频或语音文件需小于 12MB')
        ext = _ALLOWED_MEDIA_MIMES[mime]
        # 轻量魔数检查，防止伪装脚本或网页文件
        head = raw_bytes[:16]
        if ext in ('mp4', 'm4a'):
            self.require(b'ftyp' in head or b'moov' in raw_bytes[:64], '无效的视频/音频文件格式')
        elif ext in ('webm', 'weba'):
            self.require(head.startswith(b'\x1a\x45\xdf\xa3'), '无效的 WebM 媒体格式')
        elif ext == 'mp3':
            self.require(head.startswith(b'ID3') or (len(head) >= 2 and head[0] == 0xff and (head[1] & 0xe0) == 0xe0), '无效的 MP3 音频格式')
        fid = 'av_' + secrets.token_hex(12)
        up_dir = self.root / 'uploads'
        up_dir.mkdir(exist_ok=True)
        path = up_dir / f'{fid}.{ext}'
        path.write_bytes(raw_bytes)
        with self.tx() as c:
            self._set_setting_json(c, f'avm:{fid}', {'user_id': int(u), 'mime': mime, 'ext': ext, 'kind': kind, 'created': time.time()})
        return {'id': fid, 'url': '/media/' + fid, 'mime': mime, 'kind': kind}

    def read_media_clip(self, fid):
        fid = str(fid or '').strip()
        self.require(bool(re.fullmatch(r'av_[a-f0-9]{24}', fid)), '媒体文件不存在', 404)
        meta = self._setting_json(f'avm:{fid}', None)
        self.require(isinstance(meta, dict), '媒体文件不存在', 404)
        path = (self.root / 'uploads' / f"{fid}.{meta['ext']}").resolve()
        self.require(path.is_file(), '媒体文件不存在', 404)
        return path.read_bytes(), str(meta['mime'])

    # --- 3. 校园共享自提柜存/取件码流转（#4） ------------------------------
    def locker_stations(self):
        rows = self.rows("SELECT value FROM settings WHERE key LIKE ?", ('lko:%',))
        used = {}
        for r in rows:
            try:
                info = json.loads(r['value'] or '{}')
                if info.get('status') == 'deposited':
                    sid = info.get('station_id')
                    used[sid] = used.get(sid, 0) + 1
            except (ValueError, TypeError):
                continue
        out = []
        for st in _LOCKER_STATIONS:
            occ = used.get(st['id'], 0)
            out.append({**st, 'occupied': occ, 'free': max(0, st['total'] - occ)})
        return out

    def locker_order_status(self, u, oid):
        oid = int(oid)
        o = self.row('SELECT * FROM orders WHERE id=?', (oid,))
        self.require(o, '订单不存在', 404)
        self.require(u in (o['buyer_id'], o['seller_id']), '无权查看他人自提柜信息', 403)
        info = self._setting_json(f'lko:{oid}', None)
        if not isinstance(info, dict):
            return {'deposited': False, 'stations': self.locker_stations()}
        is_buyer = (u == o['buyer_id'])
        return {
            'deposited': True,
            'status': info.get('status'),
            'station_id': info.get('station_id'),
            'station_name': info.get('station_name'),
            'cell_no': info.get('cell_no'),
            'pickup_code': info.get('pickup_code') if is_buyer else '',
            'deposited_at': info.get('deposited_at'),
            'picked_at': info.get('picked_at', 0),
        }

    def locker_deposit(self, u, oid, station_id):
        oid = int(oid)
        st = next((x for x in _LOCKER_STATIONS if x['id'] == str(station_id)), None)
        self.require(st, '请选择有效的校内共享自提柜点位')
        now = time.time()
        code = f'{secrets.randbelow(900000) + 100000}'
        cell_no = f'{secrets.randbelow(st["total"]) + 1:02d}号格'
        with self.tx() as c:
            o = c.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
            self.require(o, '订单不存在', 404)
            self.require(u == o['seller_id'], '仅卖家可向自提柜存件', 403)
            self.require(o['status'] in ('paid', 'awaiting_handover'), '当前订单状态不可存件')
            payload = {
                'order_id': oid, 'station_id': st['id'], 'station_name': st['name'],
                'cell_no': cell_no, 'pickup_code': code, 'status': 'deposited',
                'deposited_at': now, 'picked_at': 0,
            }
            self._set_setting_json(c, f'lko:{oid}', payload)
            c.execute("UPDATE orders SET status='awaiting_handover',schedule_confirmed=1,delivered_at=COALESCE(delivered_at,?) WHERE id=?", (now, oid))
            c.execute('INSERT INTO order_notes(order_id,user_id,body,created) VALUES(?,?,?,?)', (oid, u, f'卖家已将物品存入「{st["name"]}」{cell_no}，等待买家凭 6 位取件码免见面开柜', now))
            self.notify(c, o['buyer_id'], 'order_delivered', f'订单 #{oid} 卖家已存入「{st["name"]}」{cell_no}！取件码：{code}，下课随时去开柜验货吧。', order_id=oid)
        return {'ok': True, 'station_name': st['name'], 'cell_no': cell_no}

    def locker_pickup(self, u, oid, code):
        oid = int(oid)
        code_clean = re.sub(r'\s+', '', str(code or ''))
        self.require(bool(re.fullmatch(r'\d{6}', code_clean)), '请输入 6 位数字取件码')
        now = time.time()
        with self.tx() as c:
            o = c.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
            self.require(o, '订单不存在', 404)
            self.require(u == o['buyer_id'], '仅买家可凭取件码开柜取件', 403)
            info = self._setting_json(f'lko:{oid}', None)
            self.require(isinstance(info, dict) and info.get('status') == 'deposited', '当前没有待取的共享自提柜包裹')
            self.require(code_clean == info.get('pickup_code'), '6 位取件码不正确，请核对通知或订单页中的取件码')
            info['status'] = 'picked'
            info['picked_at'] = now
            self._set_setting_json(c, f'lko:{oid}', info)
            c.execute("UPDATE orders SET status='awaiting_receipt',handover_at=? WHERE id=?", (now, oid))
            c.execute('INSERT INTO order_notes(order_id,user_id,body,created) VALUES(?,?,?,?)', (oid, u, f'买家已凭 6 位取件码从「{info["station_name"]}」{info["cell_no"]}取件并开始 24 小时验收期', now))
            self.notify(c, o['seller_id'], 'order_handover', f'订单 #{oid} 买家已从「{info["station_name"]}」开柜取走物品，24 小时后自动完成收货。', order_id=oid)
        return self.order(u, oid)

    # --- 4. 校园高频生态四大频道（短租 / 技能 / 资料 / 拼团）(#5–#8) -------
    def _eco_items(self, kind):
        self.require(kind in ('rental', 'skill', 'note', 'group'), '生态频道类型无效')
        saved = self._setting_json(f'eco:{kind}', None)
        if not isinstance(saved, list):
            return list(_DEFAULT_ECO_SEED[kind])
        return saved

    def eco_feed(self, u=None, kind='', campus='', q=''):
        kinds = [kind] if kind in ('rental', 'skill', 'note', 'group') else ['rental', 'skill', 'note', 'group']
        kw = str(q or '').strip().lower()
        out = {}
        for k in kinds:
            items = [it for it in self._eco_items(k) if it.get('status') != 'closed']
            if campus:
                items = [it for it in items if not it.get('campus') or it.get('campus') == campus or it.get('campus') == 'zc-union']
            if kw:
                items = [it for it in items if kw in ' '.join(str(it.get(x, '')) for x in ('title', 'desc', 'course', 'region')).lower()]
            items.sort(key=lambda x: float(x.get('created') or 0), reverse=True)
            out[k] = items[:60]
        return out[kind] if kind else out

    def eco_create(self, u, d):
        kind = str(d.get('kind') or '')
        self.require(kind in ('rental', 'skill', 'note', 'group'), '请选择正确的生态频道')
        title = self.text(d.get('title'), 60, '标题')
        desc = self.text(d.get('desc'), 600, '详细说明')
        rep = scan_text(title + ' ' + desc)
        self.require(not rep['blocked'], '发布内容含违规或引流信息：' + message_for(rep), 422)
        region = str(d.get('region') or '校内公共区域').strip()[:50]
        campus = str(d.get('campus') or 'gz-huali').strip()[:20]
        prof = self.profile(u)
        now = time.time()
        item = {
            'id': f'ec_{kind[0]}_{secrets.token_hex(5)}',
            'user_id': int(u), 'nickname': prof['nickname'], 'campus': campus,
            'title': title, 'desc': desc, 'region': region, 'status': 'open', 'created': now,
        }
        if kind == 'rental':
            item['price'] = self.cents(int(d.get('price') or 0), '日租金')
            item['deposit'] = self.cents(int(d.get('deposit') or 0), '押金')
            item['unit'] = str(d.get('unit') or '天')[:8]
            item['bookings'] = []
        elif kind == 'skill':
            item['price'] = self.cents(int(d.get('price') or 0), '服务费用')
            item['eta'] = str(d.get('eta') or '协商交付')[:20]
            item['bookings'] = []
        elif kind == 'note':
            item['course'] = str(d.get('course') or '公共课')[:30]
            item['points'] = max(0, min(int(d.get('points') or 10), 200))
            item['price'] = self.cents(int(d.get('price') or 0), '价格')
            item['content_hint'] = str(d.get('content_hint') or '领取后站内联系作者获取高清文档')[:120]
            item['downloads'] = 0
            item['claimed_by'] = []
        elif kind == 'group':
            item['target'] = max(2, min(int(d.get('target') or 4), 20))
            item['price'] = self.cents(int(d.get('price') or 0), '人均费用')
            item['members'] = [{'user_id': int(u), 'nickname': prof['nickname']}]
        with self.tx() as c:
            items = self._eco_items(kind)
            items.insert(0, item)
            self._set_setting_json(c, f'eco:{kind}', items[:200])
            if kind == 'note':
                self._add_carbon_bonus(c, u, 15, '分享原创高分学习资料')
        return item

    def eco_join(self, u, kind, item_id, note=''):
        self.require(kind in ('rental', 'skill', 'note', 'group'), '频道无效')
        prof = self.profile(u)
        note_txt = str(note or '').strip()[:120]
        now = time.time()
        with self.tx() as c:
            items = self._eco_items(kind)
            it = next((x for x in items if x.get('id') == item_id), None)
            self.require(it and it.get('status') == 'open', '该条目不存在或已结束', 404)
            owner_id = int(it.get('user_id') or 0)
            if kind in ('rental', 'skill'):
                self.require(owner_id != u, '不能预约自己发布的条目')
                bks = it.setdefault('bookings', [])
                self.require(not any(b.get('user_id') == u for b in bks), '你已预约过该项目，请等待对方联系')
                bks.append({'user_id': int(u), 'nickname': prof['nickname'], 'note': note_txt, 'created': now})
                if owner_id:
                    label = '短租借用' if kind == 'rental' else '校园技能服务'
                    self.notify(c, owner_id, 'eco_booking', f"同学「{prof['nickname']}」预约了你的{label}「{it['title'][:20]}」{('：'+note_txt) if note_txt else ''}")
            elif kind == 'note':
                claimed = it.setdefault('claimed_by', [])
                if int(u) not in claimed:
                    pts = int(it.get('points') or 0)
                    if pts > 0:
                        bal = self.carbon_profile(u)['points']
                        self.require(bal >= pts, f'绿色积分不足（需要 {pts} 分，当前 {bal} 分；发布闲置、免费赠物或邀请同学即可赚取）')
                        self._add_carbon_bonus(c, u, -pts, f"兑换学习资料「{it['title'][:16]}」")
                    claimed.append(int(u))
                    it['downloads'] = int(it.get('downloads') or 0) + 1
                    if owner_id and owner_id != u:
                        self._add_carbon_bonus(c, owner_id, 5, f"学习资料被同学领取奖励")
                        self.notify(c, owner_id, 'eco_note', f"同学「{prof['nickname']}」领取了你分享的「{it['title'][:20]}」，你获得 +5 绿色积分！")
            elif kind == 'group':
                members = it.setdefault('members', [])
                self.require(not any(m.get('user_id') == u for m in members), '你已经在这个拼团里啦')
                self.require(len(members) < int(it.get('target') or 4), '该拼团已经满员啦')
                members.append({'user_id': int(u), 'nickname': prof['nickname']})
                full = len(members) >= int(it.get('target') or 4)
                if full:
                    it['status'] = 'formed'
                for m in members:
                    mid = int(m.get('user_id') or 0)
                    if mid and mid != u:
                        msg = f"拼团「{it['title'][:20]}」已满员成团啦！请尽快联系团员出发/下单。" if full else f"同学「{prof['nickname']}」加入了拼团「{it['title'][:20]}」（当前 {len(members)}/{it['target']} 人）"
                        self.notify(c, mid, 'eco_group', msg)
            self._set_setting_json(c, f'eco:{kind}', items)
        return {'ok': True, 'item': it}

    def eco_close(self, u, kind, item_id):
        self.require(kind in ('rental', 'skill', 'note', 'group'), '频道无效')
        with self.tx() as c:
            items = self._eco_items(kind)
            it = next((x for x in items if x.get('id') == item_id), None)
            self.require(it, '条目不存在', 404)
            self.require(int(it.get('user_id') or 0) == u or self.is_staff(u), '仅发布者或管理员可关闭', 403)
            it['status'] = 'closed'
            self._set_setting_json(c, f'eco:{kind}', items)
        return {'ok': True}

    # --- 5. 绿色碳积分、学院循环榜、权益兑换与邀请裂变（#15、#17） ---------
    def _carbon_ledger(self, u):
        raw = self._setting_json(f'carb:{int(u)}', {'bonus': 0, 'vouchers': 0, 'rewards': [], 'invited_by': 0, 'invite_count': 0})
        return raw if isinstance(raw, dict) else {'bonus': 0, 'vouchers': 0, 'rewards': [], 'invited_by': 0, 'invite_count': 0}

    def _add_carbon_bonus(self, c, u, delta, reason, voucher_delta=0):
        st = self._carbon_ledger(u)
        st['bonus'] = int(st.get('bonus') or 0) + int(delta)
        st['vouchers'] = max(0, int(st.get('vouchers') or 0) + int(voucher_delta))
        self._set_setting_json(c, f'carb:{int(u)}', st)
        c.execute('INSERT INTO audit(actor,target,type,delta,reason,created) VALUES(?,?,?,?,?,?)', (int(u), int(u), 'carbon_points', int(delta), reason[:200], time.time()))

    @staticmethod
    def _invite_code_for(uid):
        tag = hashlib.sha256(f'huali-inv-{uid}'.encode()).hexdigest()[:4].upper()
        return f'HL{int(uid)}-{tag}'

    def carbon_profile(self, u):
        uid = int(u)
        sold = self.row("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='sold'", (uid,))['n']
        free_sold = self.row("SELECT COUNT(*) n FROM products WHERE seller_id=? AND status='sold' AND price=0", (uid,))['n']
        bought = self.row("SELECT COUNT(*) n FROM orders WHERE buyer_id=? AND status='completed'", (uid,))['n']
        ledger = self._carbon_ledger(uid)
        # 每次二手流转平均减碳约 1850 克，免费赠书额外奖励积分
        base_pts = int(sold) * 20 + int(free_sold) * 15 + int(bought) * 10 + 20
        points = max(0, base_pts + int(ledger.get('bonus') or 0))
        carbon_g = (int(sold) + int(bought)) * 1850 + int(free_sold) * 600
        return {
            'points': points,
            'carbon_grams': carbon_g,
            'sold_count': int(sold),
            'free_gifted': int(free_sold),
            'bought_count': int(bought),
            'vouchers': int(ledger.get('vouchers') or 0),
            'rewards': ledger.get('rewards') or [],
            'invite_code': self._invite_code_for(uid),
            'invited_by': int(ledger.get('invited_by') or 0),
            'invite_count': int(ledger.get('invite_count') or 0),
        }

    def carbon_leaderboard(self):
        rows = self.rows(
            "SELECT u.id,u.nickname,u.college,COUNT(p.id) sold_cnt "
            "FROM users u LEFT JOIN products p ON p.seller_id=u.id AND p.status='sold' "
            "WHERE u.status='active' GROUP BY u.id,u.nickname,u.college ORDER BY sold_cnt DESC, u.id ASC LIMIT 100"
        )
        colleges = {}
        leaders = []
        for r in rows:
            col = r['college'] or '计算机工程学院'
            sc = int(r['sold_cnt'] or 0)
            colleges[col] = colleges.get(col, 0) + sc
            if sc > 0 or len(leaders) < 8:
                leaders.append({'user_id': r['id'], 'nickname': r['nickname'], 'college': col, 'sold_count': sc, 'carbon_grams': sc * 1850})
        col_rank = sorted([{'college': k, 'items': v, 'carbon_kg': round(v * 1.85, 2)} for k, v in colleges.items()], key=lambda x: x['items'], reverse=True)
        return {'colleges': col_rank[:10], 'users': leaders[:10]}

    def redeem_carbon_reward(self, u, reward_key):
        catalog = {
            'promote_1d': ('商品免费置顶券（1天）', 50, 1),
            'print_10': ('宿舍区自助打印 10 页券', 30, 0),
            'green_star': ('「校园绿色循环之星」荣誉勋章', 80, 0),
        }
        self.require(reward_key in catalog, '请选择有效的积分兑换项')
        name, cost, vdelta = catalog[reward_key]
        prof = self.carbon_profile(u)
        self.require(prof['points'] >= cost, f'绿色积分不足（需要 {cost} 分，当前 {prof["points"]} 分）')
        with self.tx() as c:
            st = self._carbon_ledger(u)
            st['bonus'] = int(st.get('bonus') or 0) - cost
            st['vouchers'] = int(st.get('vouchers') or 0) + vdelta
            rews = st.setdefault('rewards', [])
            rews.insert(0, {'key': reward_key, 'name': name, 'code': 'GC-' + secrets.token_hex(3).upper(), 'created': time.time()})
            st['rewards'] = rews[:30]
            self._set_setting_json(c, f'carb:{int(u)}', st)
        return self.carbon_profile(u)

    def claim_invite_code(self, u, code):
        raw = str(code or '').strip().upper()
        m = re.fullmatch(r'HL(\d+)-([A-F0-9]{4})', raw)
        self.require(bool(m), '邀请码格式不正确（示例：HL1-A2B3）')
        inviter = int(m.group(1))
        self.require(inviter != int(u), '不能填写自己的邀请码')
        self.require(raw == self._invite_code_for(inviter), '邀请码校验未通过，请核对是否输错')
        self.require(self.row("SELECT 1 FROM users WHERE id=? AND status='active'", (inviter,)), '邀请人账号不存在', 404)
        st = self._carbon_ledger(u)
        self.require(not int(st.get('invited_by') or 0), '你已经绑定过邀请码，每位同学限领一次邀请奖励')
        with self.tx() as c:
            st['invited_by'] = inviter
            st['bonus'] = int(st.get('bonus') or 0) + 30
            st['vouchers'] = int(st.get('vouchers') or 0) + 1
            self._set_setting_json(c, f'carb:{int(u)}', st)
            inv_st = self._carbon_ledger(inviter)
            inv_st['invite_count'] = int(inv_st.get('invite_count') or 0) + 1
            inv_st['bonus'] = int(inv_st.get('bonus') or 0) + 30
            inv_st['vouchers'] = int(inv_st.get('vouchers') or 0) + 1
            self._set_setting_json(c, f'carb:{inviter}', inv_st)
            self.notify(c, inviter, 'carbon_invite', f"同学「{self.profile(u)['nickname']}」通过你的邀请码加入转角！你获得 +30 绿色积分与 1 张置顶券！")
        return {'ok': True, 'bonus': 30, 'vouchers': 1}

    # --- 6. 毕业季爱心回收与新生开学盲盒预约（#16） ------------------------
    def charity_summary(self, u=None):
        items = self._setting_json('charity_orders', [])
        if not isinstance(items, list):
            items = []
        mine = [x for x in items if u and int(x.get('user_id') or 0) == int(u)]
        return {
            'recycle_total': sum(1 for x in items if x.get('kind') == 'recycle'),
            'blindbox_total': sum(1 for x in items if x.get('kind') == 'blindbox'),
            'mine': mine[:20],
        }

    def charity_apply(self, u, d):
        kind = str(d.get('kind') or '')
        self.require(kind in ('recycle', 'blindbox'), '请选择毕业爱心回收或新生开学盲盒')
        building = self.text(d.get('building'), 50, '宿舍楼栋/校内片区')
        note = self.text(d.get('note'), 200, '物品清单或盲盒偏好')
        now = time.time()
        entry = {
            'id': 'ch_' + secrets.token_hex(5), 'user_id': int(u), 'nickname': self.profile(u)['nickname'],
            'kind': kind, 'building': building, 'note': note, 'status': 'pending', 'created': now,
        }
        with self.tx() as c:
            items = self._setting_json('charity_orders', [])
            if not isinstance(items, list):
                items = []
            items.insert(0, entry)
            self._set_setting_json(c, 'charity_orders', items[:300])
            if kind == 'recycle':
                self._add_carbon_bonus(c, u, 25, '预约毕业季公益爱心回收')
        return {'ok': True, 'entry': entry}

    # --- 7. 多校区联盟与校园严选合规生活服务（#18、#19） -------------------
    def campuses_config(self):
        return list(_CAMPUSES)

    def verified_services(self):
        saved = self._setting_json('verified_services', None)
        return saved if isinstance(saved, list) and saved else list(_DEFAULT_VERIFIED_SERVICES)

    def review_verified_service(self, u, sid, rating, comment):
        rating = int(rating)
        self.require(1 <= rating <= 5, '评分须为 1 至 5 星')
        body = self.text(comment, 200, '真实体验评价')
        rep = scan_text(body)
        self.require(not rep['blocked'], '评价内容含违规信息：' + message_for(rep), 422)
        nick = self.profile(u)['nickname']
        masked = nick[0] + '***' if len(nick) > 1 else nick + '*'
        with self.tx() as c:
            svcs = self.verified_services()
            target = next((x for x in svcs if x.get('id') == sid), None)
            self.require(target, '未找到对应严选服务', 404)
            revs = target.setdefault('reviews', [])
            revs.insert(0, {'nick': masked, 'rating': rating, 'body': body, 'created': time.time()})
            target['reviews'] = revs[:40]
            self._set_setting_json(c, 'verified_services', svcs)
        return {'ok': True, 'service': target}

    # --- 8. 反欺诈风控雷达 + 经营可视化大屏 + 节日自动排期（#14、#20） -----
    def risk_radar(self, staff_u):
        self.admin(staff_u)
        now = time.time()
        day1 = now - 86400
        day30 = now - 30 * 86400
        scores = {}
        reasons = {}

        def add_risk(uid, pts, msg):
            uid = int(uid)
            scores[uid] = scores.get(uid, 0) + pts
            reasons.setdefault(uid, []).append(msg)

        for r in self.rows("SELECT actor,COUNT(DISTINCT reason) n FROM audit WHERE type='contact_unlock' AND created>? GROUP BY actor HAVING COUNT(DISTINCT reason)>=5", (day1,)):
            add_risk(r['actor'], 35, f"24小时内高频解锁 {r['n']} 件商品联系方式")
        for r in self.rows("SELECT seller_id,COUNT(*) n FROM products WHERE created>? GROUP BY seller_id HAVING COUNT(*)>=5", (day1,)):
            add_risk(r['seller_id'], 30, f"24小时内高频上架 {r['n']} 件商品（核查是否职业倒爷）")
        for r in self.rows("SELECT target,COUNT(*) n FROM audit WHERE type='no_show_confirmed' AND created>? GROUP BY target", (day30,)):
            add_risk(r['target'], 40 * int(r['n']), f"近30天核实放鸽子爽约 {r['n']} 次")
        for r in self.rows("SELECT user_id,COUNT(*) n FROM posts WHERE moderation IS NOT NULL AND removed=0 GROUP BY user_id"):
            add_risk(r['user_id'], 25 * int(r['n']), f"有 {r['n']} 条待审敏感内容")

        alerts = []
        for uid, sc in sorted(scores.items(), key=lambda kv: kv[1], reverse=True)[:12]:
            u = self.row('SELECT id,nickname,college,score,status,role FROM users WHERE id=?', (uid,))
            if not u or u['role'] in ('admin', 'developer', 'owner', 'support'):
                continue
            alerts.append({
                'user_id': uid, 'nickname': u['nickname'], 'college': u['college'],
                'credit': u['score'], 'status': u['status'],
                'risk_score': min(100, sc), 'level': '高危' if sc >= 60 else '关注',
                'reasons': reasons.get(uid, []),
            })
        return alerts

    def get_campaign_schedules(self):
        saved = self._setting_json('campaign_schedules', None)
        if isinstance(saved, list):
            return saved
        return [
            {'id': 'sch-open', 'name': '开学季教材宿舍节', 'badge': '开学季', 'title': '开学必备！学长高数教材与宿舍神器低价出', 'subtitle': '按专业学期一键找书，同片区楼下自提省快递费', 'category': 'books', 'start': '08-25', 'end': '09-20', 'enabled': True},
            {'id': 'sch-exam', 'name': '期末换书与资料周', 'badge': '期末换书节', 'title': '考完不积灰！期末教材与高分笔记流转专场', 'subtitle': '带笔记教材、复习资料与静音风扇集中上新', 'category': 'books', 'start': '12-10', 'end': '01-20', 'enabled': False},
            {'id': 'sch-grad', 'name': '毕业季宿舍清仓节', 'badge': '毕业清仓', 'title': '学长学姐离校大甩卖 · 多件打包更划算', 'subtitle': '宿舍全套好物打包带走，支持毕业九宫格清单与爱心回收', 'category': '', 'bundle_only': True, 'start': '05-15', 'end': '07-05', 'enabled': True},
        ]

    def save_campaign_schedules(self, staff_u, schedules):
        self.staff(staff_u)
        self.require(isinstance(schedules, list) and len(schedules) <= 10, '节日排期格式不正确')
        clean = []
        for s in schedules:
            if not isinstance(s, dict):
                continue
            clean.append({
                'id': str(s.get('id') or ('sch-' + secrets.token_hex(3)))[:24],
                'name': str(s.get('name') or '校园节日专题')[:30],
                'badge': str(s.get('badge') or '校园专题')[:12],
                'title': str(s.get('title') or '')[:40],
                'subtitle': str(s.get('subtitle') or '')[:80],
                'category': str(s.get('category') or '') if s.get('category') in ('', 'books', 'living', 'sports', 'electronics') else '',
                'bundle_only': bool(s.get('bundle_only')),
                'start': str(s.get('start') or '01-01')[:5],
                'end': str(s.get('end') or '12-31')[:5],
                'enabled': bool(s.get('enabled')),
            })
        with self.tx() as c:
            self._set_setting_json(c, 'campaign_schedules', clean)
            enabled_cnt = sum(1 for item in clean if item.get('enabled'))
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (staff_u, staff_u, 'campaign_schedule_update', f'更新节日专题排期：共 {len(clean)} 条，启用 {enabled_cnt} 条', time.time()),
            )
        return clean

    def active_scheduled_campaign(self):
        mmdd = time.strftime('%m-%d', time.localtime())
        for s in self.get_campaign_schedules():
            if not s.get('enabled') or not s.get('title'):
                continue
            st, ed = str(s.get('start') or ''), str(s.get('end') or '')
            hit = (st <= mmdd <= ed) if st <= ed else (mmdd >= st or mmdd <= ed)
            if hit:
                return {
                    'enabled': True, 'badge': s['badge'], 'title': s['title'],
                    'subtitle': s.get('subtitle', ''), 'category': s.get('category', ''),
                    'bundle_only': bool(s.get('bundle_only')), 'keyword': '', 'scheduled': True,
                }
        return None

    def admin_dashboard_metrics(self, staff_u):
        self.require_cap(staff_u,'business_ops')
        now = time.time()
        # 近 7 天每日上架与互动趋势
        days = []
        for offset in range(6, -1, -1):
            t0 = now - (offset + 1) * 86400
            t1 = now - offset * 86400
            label = time.strftime('%m-%d', time.localtime(t1))
            p_cnt = self.row('SELECT COUNT(*) n FROM products WHERE created>=? AND created<?', (t0, t1))['n']
            o_cnt = self.row('SELECT COUNT(*) n FROM orders WHERE created>=? AND created<?', (t0, t1))['n']
            u_cnt = self.row("SELECT COUNT(*) n FROM audit WHERE type='contact_unlock' AND created>=? AND created<?", (t0, t1))['n']
            days.append({'day': label, 'products': int(p_cnt), 'orders': int(o_cnt), 'unlocks': int(u_cnt)})
        # 四大分类分布
        cat_names = {'books': '教材书籍', 'living': '宿舍生活', 'electronics': '电子数码', 'sports': '运动好物'}
        cats = []
        for k, label in cat_names.items():
            av = self.row("SELECT COUNT(*) n FROM products WHERE category=? AND status='available'", (k,))['n']
            sd = self.row("SELECT COUNT(*) n FROM products WHERE category=? AND status='sold'", (k,))['n']
            cats.append({'key': k, 'label': label, 'available': int(av), 'sold': int(sd)})
        eco_counts = {k: len([x for x in self._eco_items(k) if x.get('status') != 'closed']) for k in ('rental', 'skill', 'note', 'group')}
        return {
            'days': days,
            'categories': cats,
            'colleges': self.carbon_leaderboard()['colleges'],
            'eco_counts': eco_counts,
            'charity': self.charity_summary(),
            'risk_radar': self.risk_radar(staff_u),
            'schedules': self.get_campaign_schedules(),
        }
