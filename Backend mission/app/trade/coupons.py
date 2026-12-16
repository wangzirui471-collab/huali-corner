"""优惠券/促销活动中心 MVP（模拟支付/账本语义，不接真实资金）。

- 模板：满减/折扣、总量、每人限领、有效期、启用开关；仅管理员/所有者可配置（business_ops）。
- 用户：领取（事务内原子扣库存+限领）、查看我的券；下单核销后按订单退款退回。
- 账本：订单 total 为抵扣后应付；ledger 记 coupon_discount（优惠金额）与原有 payment/refund 并行，
  reconcile 公式不改（held = payment - refund - net_settlement 不受 coupon_discount 影响）。
"""
import time
from ..core.errors import DomainError, ValidationMixin

KIND_FIXED = 'fixed'
KIND_PERCENT = 'percent'


class CouponService(ValidationMixin):

    @staticmethod
    def _template_view(r, now=None):
        now = time.time() if now is None else now
        until = float(r['valid_until'] or 0)
        active = bool(r['active'])
        if until and until < now:
            state = 'expired'
        elif active:
            state = 'active'
        else:
            state = 'inactive'
        total = int(r['total_stock'] or 0)
        claimed = int(r['claimed_count'] or 0)
        return {
            'id': r['id'], 'title': r['title'], 'description': r['description'] or '',
            'kind': r['kind'], 'discount_value': int(r['discount_value'] or 0),
            'min_spend': int(r['min_spend'] or 0), 'total_stock': total,
            'claimed_count': claimed, 'remaining': max(0, total - claimed),
            'used_count': int(r['used_count'] or 0), 'per_user_limit': int(r['per_user_limit'] or 1),
            'valid_from': float(r['valid_from'] or 0), 'valid_until': until,
            'active': active, 'state': state, 'created_by': r['created_by'], 'created_at': float(r['created_at'] or 0),
        }

    def _require_business(self, u):
        return self.require_cap(u, 'business_ops')

    def coupon_templates(self, u):
        """后台：券模板与活动位清单（含领取/核销统计）。"""
        self._require_business(u)
        now = time.time()
        return [self._template_view(r, now) for r in self.rows('SELECT * FROM coupon_templates ORDER BY id DESC LIMIT 200')]

    def _coupon_payload(self, d, existing=None):
        title = self.text(d.get('title'), 60, '优惠券标题')
        description = str(d.get('description') or '').strip()[:200]
        kind = str(d.get('kind') or '').strip()
        self.require(kind in (KIND_FIXED, KIND_PERCENT), '券类型只能是 fixed（立减）或 percent（按比例减免）')
        raw_value = d.get('discount_value', d.get('value'))
        self.require(str(raw_value).strip().lstrip('-').isdigit(), '优惠额度需为正整数')
        value = int(raw_value)
        if kind == KIND_FIXED:
            self.require(1 <= value <= 10000000, '立减金额需在 1 分至 10 万元之间')
        else:
            self.require(1 <= value <= 99, '百分比减免需在 1 到 99 之间（如 10 表示减免 10%）')
        min_spend = d.get('min_spend', 0)
        self.require(str(min_spend or 0).lstrip('-').isdigit(), '使用门槛需为非负整数（分）')
        min_spend = int(min_spend or 0)
        self.require(min_spend >= 0, '使用门槛不能为负')
        total_stock = int(d.get('total_stock') or 0)
        self.require(1 <= total_stock <= 100000, '发放总量需在 1 到 100000 之间')
        per_user = int(d.get('per_user_limit') or 1)
        self.require(1 <= per_user <= total_stock, '每人限领需在 1 到发放总量之间')
        now = time.time()
        valid_from = d.get('valid_from', now)
        valid_until = d.get('valid_until', now + 30 * 86400)
        try:
            valid_from = float(valid_from) if valid_from not in (None, '') else now
            valid_until = float(valid_until) if valid_until not in (None, '') else now + 30 * 86400
        except (TypeError, ValueError):
            raise DomainError('有效期格式无效（使用 Unix 秒时间戳）')
        if valid_from > 10 ** 12:  # 可能传了毫秒时间戳，统一为秒
            valid_from /= 1000.0
        if valid_until > 10 ** 12:
            valid_until /= 1000.0
        self.require(valid_until > valid_from, '结束时间必须晚于开始时间')
        active = 1 if (d.get('active', True) if existing is None else d.get('active', bool(existing['active']))) else 0
        return title, description, kind, value, min_spend, total_stock, per_user, valid_from, valid_until, active

    def save_coupon_template(self, u, d):
        """后台：新建/更新券模板（同时作为活动位配置，active 控制上下架）。"""
        self._require_business(u)
        now = time.time()
        existing = None
        if d.get('id') not in (None, ''):
            existing = self.row('SELECT * FROM coupon_templates WHERE id=?', (int(d['id']),))
            self.require(existing, '优惠券模板不存在', 404)
        vals = self._coupon_payload(d, existing)
        title, description, kind, value, min_spend, total_stock, per_user, valid_from, valid_until, active = vals
        with self.tx() as c:
            if existing:
                self.require(total_stock >= int(existing['claimed_count'] or 0) and total_stock >= int(existing['used_count'] or 0),
                             '发放总量不能低于已领取/已核销数量', 409)
                c.execute('UPDATE coupon_templates SET title=?,description=?,kind=?,discount_value=?,min_spend=?,total_stock=?,per_user_limit=?,valid_from=?,valid_until=?,active=? WHERE id=?',
                          (title, description, kind, value, min_spend, total_stock, per_user, valid_from, valid_until, active, existing['id']))
                cid = existing['id']
                c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                          (u, cid, 'coupon_template_update', f'更新优惠券模板「{title}」({kind} {value} 总量 {total_stock} 启用={active})', now))
            else:
                cid = c.execute('INSERT INTO coupon_templates(title,description,kind,discount_value,min_spend,total_stock,per_user_limit,valid_from,valid_until,active,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                                (title, description, kind, value, min_spend, total_stock, per_user, valid_from, valid_until, active, u, now)).lastrowid
                c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                          (u, cid, 'coupon_template_create', f'创建优惠券模板「{title}」({kind} {value} 总量 {total_stock})', now))
        return self._template_view(self.row('SELECT * FROM coupon_templates WHERE id=?', (cid,)), now)

    def toggle_coupon_template(self, u, tid, active):
        self._require_business(u)
        row = self.row('SELECT * FROM coupon_templates WHERE id=?', (int(tid),))
        self.require(row, '优惠券模板不存在', 404)
        with self.tx() as c:
            c.execute('UPDATE coupon_templates SET active=? WHERE id=?', (1 if active else 0, row['id']))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, row['id'], 'coupon_template_toggle', f"{'启用' if active else '停用'}优惠券模板「{row['title']}」", time.time()))
        return self._template_view(self.row('SELECT * FROM coupon_templates WHERE id=?', (row['id'],)))

    def list_coupons(self, u):
        """用户：可领取的活动券列表 + 当前用户领取情况。"""
        now = time.time()
        rows = self.rows('SELECT * FROM coupon_templates WHERE active=1 AND valid_until>=? AND valid_from<=? ORDER BY id DESC LIMIT 100', (now, now))
        mine = self.rows('SELECT template_id, COUNT(*) n FROM coupon_grants WHERE user_id=? GROUP BY template_id', (u,))
        counts = {int(r['template_id']): int(r['n']) for r in mine}
        items = []
        for r in rows:
            v = self._template_view(r, now)
            claimed = counts.get(int(r['id']), 0)
            v['claimed_by_me'] = claimed
            v['can_claim'] = claimed < v['per_user_limit'] and v['remaining'] > 0
            items.append(v)
        return {'items': items, 'now': now}

    def claim_coupon(self, u, template_id):
        """用户领券：事务内复核限领与库存，条件 UPDATE 防超发。"""
        tid = int(template_id or 0)
        now = time.time()
        with self.tx() as c:
            t = c.execute('SELECT * FROM coupon_templates WHERE id=?', (tid,)).fetchone()
            self.require(t, '优惠券不存在', 404)
            self.require(bool(t['active']), '优惠券活动已停用', 409)
            self.require(float(t['valid_from'] or 0) <= now <= float(t['valid_until'] or 0), '优惠券不在领取有效期内', 409)
            used = c.execute('SELECT COUNT(*) n FROM coupon_grants WHERE template_id=? AND user_id=?', (tid, u)).fetchone()['n']
            self.require(int(used) < int(t['per_user_limit'] or 1), '已达到每人限领数量', 409)
            cur = c.execute('UPDATE coupon_templates SET claimed_count=claimed_count+1 WHERE id=? AND active=1 AND claimed_count < total_stock', (tid,))
            self.require(cur.rowcount == 1, '优惠券已领完', 409)
            gid = c.execute("INSERT INTO coupon_grants(template_id,user_id,status,claimed_at) VALUES(?,?,'unused',?)", (tid, u, now)).lastrowid
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, gid, 'coupon_claim', f'领取优惠券「{t["title"]}」', now))
        return {'ok': True, 'grant_id': gid, 'title': t['title'], 'kind': t['kind'], 'discount_value': int(t['discount_value'])}

    def my_coupons(self, u):
        now = time.time()
        rows = self.rows('SELECT g.id grant_id,g.template_id,g.status,g.claimed_at,g.used_at,g.order_id,t.title,t.description,t.kind,t.discount_value,t.min_spend,t.valid_from,t.valid_until,t.active FROM coupon_grants g JOIN coupon_templates t ON t.id=g.template_id WHERE g.user_id=? ORDER BY g.id DESC LIMIT 200', (u,))
        out = []
        for r in rows:
            st = r['status']
            if st == 'unused' and float(r['valid_until'] or 0) < now:
                st = 'expired'
            out.append({'grant_id': r['grant_id'], 'template_id': r['template_id'], 'title': r['title'], 'description': r['description'] or '',
                        'kind': r['kind'], 'discount_value': int(r['discount_value']), 'min_spend': int(r['min_spend'] or 0),
                        'valid_from': float(r['valid_from'] or 0), 'valid_until': float(r['valid_until'] or 0),
                        'status': st, 'claimed_at': r['claimed_at'], 'used_at': r['used_at'], 'order_id': r['order_id'] or 0})
        return {'items': out, 'now': now}

    def coupon_stats(self, u):
        """后台：核销统计与领取/使用明细（支撑运营查看）。"""
        self._require_business(u)
        now = time.time()
        templates = [self._template_view(r, now) for r in self.rows('SELECT * FROM coupon_templates ORDER BY id DESC LIMIT 200')]
        grants = self.rows('SELECT g.id grant_id,g.template_id,g.user_id,u.nickname,g.status,g.claimed_at,g.used_at,g.order_id,t.title FROM coupon_grants g JOIN users u ON u.id=g.user_id JOIN coupon_templates t ON t.id=g.template_id ORDER BY g.id DESC LIMIT 100')
        summary = {'templates': len(templates), 'claimed': sum(t['claimed_count'] for t in templates),
                   'used': sum(t['used_count'] for t in templates),
                   'claimed_total': int(self.row('SELECT COUNT(*) n FROM coupon_grants')['n'])}
        return {'summary': summary, 'templates': templates, 'grants': grants}

    # ---- 结算核销 / 退款退回（供 TradeService.checkout 与 AfterSales/Cancel 调用） --------
    def coupon_discount_for_checkout(self, c, u, grant_id, subtotal):
        """在 checkout 事务内计算优惠并返回 (discount, grant_row)；未传 coupon_id 返回 (0, None)。"""
        if grant_id in (None, '', 0):
            return 0, None
        try:
            gid = int(grant_id)
        except (TypeError, ValueError):
            raise DomainError('优惠券编号无效')
        grow = c.execute('SELECT g.*,t.title,t.kind,t.discount_value,t.min_spend,t.valid_from,t.valid_until,t.active FROM coupon_grants g JOIN coupon_templates t ON t.id=g.template_id WHERE g.id=? AND g.user_id=?', (gid, u)).fetchone()
        self.require(grow, '优惠券不存在或不属于当前账号', 404)
        self.require(grow['status'] == 'unused', '该优惠券已使用或已退回不可用', 409)
        now = time.time()
        self.require(bool(grow['active']) and float(grow['valid_until'] or 0) >= now and float(grow['valid_from'] or 0) <= now, '优惠券不在有效期内', 409)
        self.require(subtotal >= int(grow['min_spend'] or 0), '订单金额未达到优惠券使用门槛', 400)
        if grow['kind'] == KIND_FIXED:
            discount = min(int(grow['discount_value']), subtotal)
        else:
            discount = min(subtotal, subtotal * int(grow['discount_value']) // 100)
        self.require(discount > 0, '该优惠券在当前订单不可抵扣', 409)
        return discount, grow

    def consume_coupon_for_order(self, c, u, oid, grant_id, discount, grow, now):
        cur = c.execute("UPDATE coupon_grants SET status='used', used_at=?, order_id=? WHERE id=? AND user_id=? AND status='unused'", (now, oid, grant_id, u))
        self.require(cur.rowcount == 1, '优惠券状态已变化，请重新下单', 409)
        c.execute('UPDATE coupon_templates SET used_count=used_count+1 WHERE id=?', (grow['template_id'],))
        c.execute('INSERT INTO order_coupons(order_id,grant_id,template_id,user_id,discount,created) VALUES(?,?,?,?,?,?)', (oid, grant_id, grow['template_id'], u, discount, now))
        self.journal(c, oid, 'coupon_discount', discount)
        c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                  (u, oid, 'coupon_redeem', f'订单 #{oid} 核销优惠券「{grow["title"]}」抵扣 {discount} 分', now))

    def return_coupon_for_order(self, c, oid, now=None):
        """订单取消/退款时退回优惠券（一次），并恢复模板已核销计数；无券订单静默跳过。"""
        now = time.time() if now is None else now
        row = c.execute('SELECT * FROM order_coupons WHERE order_id=?', (oid,)).fetchone()
        if not row:
            return None
        cur = c.execute("UPDATE coupon_grants SET status='unused', used_at=NULL, order_id=0 WHERE id=? AND status='used' AND order_id=?", (row['grant_id'], oid))
        if cur.rowcount:
            c.execute('UPDATE coupon_templates SET used_count=CASE WHEN used_count>0 THEN used_count-1 ELSE 0 END WHERE id=?', (row['template_id'],))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (row['user_id'], oid, 'coupon_return', f'订单 #{oid} 取消/退款，退回优惠券 #{row["grant_id"]}', now))
        return row
