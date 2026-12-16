"""售后 / 退款 / 退货工作流（独立售后单，不动旧工单/订单接口，不删旧表）。

状态机：
    refund_only（仅退款）   : pending(申请) -> approved(审核通过) -> refunded(退款完成)
    return_refund（退货退款）: pending -> approved -> returning(待退货/已寄回) -> received(已验收) -> refunded
    任意未完结态可 cancelled（用户撤销）；pending 可 rejected（驳回）。
资金：只在模拟账本记账（refund / settlement_reversal），不接真实支付；退款成功同步退回优惠券。
权限：用户仅本人订单可申请/查看/撤销/寄回；客服及以上可查看/审核/验收（after_sales_handle，不含开发者）；
      实际退款入账仅管理员/所有者（business_ops），开发者不默认接触资金与批量处置。
"""
import json
import time
from ..core.errors import DomainError, ValidationMixin

CASE_KINDS = ('refund_only', 'return_refund')
CASE_STATUS = ('pending', 'approved', 'returning', 'received', 'refunded', 'rejected', 'cancelled')
ACTIVE_STATUS = ('pending', 'approved', 'returning', 'received')
STATUS_LABELS = {
    'pending': '待审核', 'approved': '已通过待退货/待退款', 'returning': '退货运输中',
    'received': '已验收待退款', 'refunded': '已退款', 'rejected': '已驳回', 'cancelled': '已撤销',
}


class AfterSalesService(ValidationMixin):

    def _case_view(self, r, with_events=False):
        ev = json.loads(r['evidence'] or '[]')
        view = {
            'id': r['id'], 'order_id': r['order_id'], 'user_id': r['user_id'], 'kind': r['kind'],
            'reason': r['reason'], 'description': r['description'] or '', 'evidence': ev,
            'status': r['status'], 'status_label': STATUS_LABELS.get(r['status'], r['status']),
            'amount': int(r['amount']), 'return_tracking': r['return_tracking'] or '',
            'return_note': r['return_note'] or '', 'review_note': r['review_note'] or '',
            'refund_ref': r['refund_ref'] or '', 'created': r['created'], 'updated': r['updated'],
        }
        for key in ('buyer_id', 'seller_id', 'buyer', 'seller', 'order_total', 'order_status'):
            if key in r.keys():
                view[key] = r[key]
        if with_events:
            view['events'] = self.rows('SELECT id,actor,actor_role,verb,note,created FROM after_sales_events WHERE case_id=? ORDER BY id ASC', (r['id'],))
        return view

    def _event(self, c, cid, actor, actor_role, verb, note=''):
        c.execute('INSERT INTO after_sales_events(case_id,actor,actor_role,verb,note,created) VALUES(?,?,?,?,?,?)',
                  (cid, actor, actor_role or '', verb, str(note or '')[:255], time.time()))

    def _as_audit(self, c, actor, target, kind, reason, now=None):
        c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                  (actor, target, kind, str(reason or '')[:500], time.time() if now is None else now))

    def create_after_sale(self, u, d):
        """买家对本人已支付订单发起售后申请（仅退款/退货退款），关联原订单不建重复单。"""
        self.require_cap(u, 'self_service')
        try:
            oid = int(d.get('order_id') or 0)
        except (TypeError, ValueError):
            raise DomainError('订单编号无效')
        kind = str(d.get('kind') or '')
        self.require(kind in CASE_KINDS, '售后类型只能是 refund_only（仅退款）或 return_refund（退货退款）')
        reason = self.text(d.get('reason'), 60, '售后原因')
        description = str(d.get('description') or '').strip()[:500]
        raw_ev = d.get('evidence') or []
        self.require(isinstance(raw_ev, list) and len(raw_ev) <= 6, '凭证图片最多 6 张')
        evidence = [str(x) for x in raw_ev]
        now = time.time()
        with self.tx() as c:
            o = c.execute('SELECT * FROM orders WHERE id=?', (oid,)).fetchone()
            self.require(o, '订单不存在', 404)
            self.require(o['buyer_id'] == u, '只能对本人购买的订单申请售后', 403)
            self.require(o['status'] not in ('awaiting_payment', 'cancelled', 'refunded', 'partial_refunded'), '当前订单状态不可申请售后', 409)
            self.require(o['paid_at'] is not None or o['status'] in ('paid', 'awaiting_handover', 'awaiting_receipt', 'completed', 'disputed'), '订单尚未支付，无需申请售后', 409)
            self.require(not c.execute("SELECT 1 FROM after_sales_cases WHERE order_id=? AND status IN ('pending','approved','returning','received')", (oid,)).fetchone(),
                         '该订单已有进行中的售后单，请在原售后单查看进度', 409)
            for fid in evidence:
                up = c.execute('SELECT id FROM uploads WHERE id=? AND user_id=?', (fid, u)).fetchone()
                self.require(up, '售后凭证图片不存在或不属于当前账号', 400)
            amount = int(o['total'] or 0)
            self.require(amount > 0, '订单金额为 0 无需退款', 409)
            cid = c.execute("INSERT INTO after_sales_cases(order_id,user_id,kind,reason,description,evidence,status,amount,created,updated) VALUES(?,?,?,?,?,?, 'pending', ?,?,?)",
                            (oid, u, kind, reason, description, json.dumps(evidence, ensure_ascii=False), amount, now, now)).lastrowid
            self._event(c, cid, u, self.role_of(u), 'apply', f'{kind}：{reason}')
            self._as_audit(c, u, cid, 'after_sale_create', f'订单 #{oid} 发起售后（{kind}，申请退款 {amount} 分）', now)
            self.notify(c, o['seller_id'], 'after_sale_created', f'订单 #{oid} 买家发起了售后申请 #{cid}，请关注处理进度。', oid)
        return self.after_sale_detail(u, cid)

    def my_after_sales(self, u):
        rows = self.rows('SELECT c.*,o.status order_status,o.total order_total FROM after_sales_cases c JOIN orders o ON o.id=c.order_id WHERE c.user_id=? ORDER BY c.id DESC LIMIT 100', (u,))
        return {'items': [self._case_view(r) for r in rows]}

    def after_sale_detail(self, u, cid):
        r = self.row('SELECT c.*,o.status order_status,o.total order_total,b.nickname buyer,s.nickname seller,o.buyer_id,o.seller_id FROM after_sales_cases c JOIN orders o ON o.id=c.order_id JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id WHERE c.id=?', (int(cid),))
        self.require(r, '售后单不存在', 404)
        role = self.role_of(u)
        self.require(u == r['user_id'] or role in ('support', 'admin', 'owner'), '无权查看该售后单', 403)
        return self._case_view(r, with_events=True)

    def cancel_after_sale(self, u, cid):
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM after_sales_cases WHERE id=?', (int(cid),)).fetchone()
            self.require(r, '售后单不存在', 404)
            self.require(r['user_id'] == u, '只能撤销本人发起的售后单', 403)
            self.require(r['status'] in ('pending', 'approved', 'returning'), '当前状态不可撤销售后申请', 409)
            c.execute("UPDATE after_sales_cases SET status='cancelled', updated=? WHERE id=? AND status=?", (now, r['id'], r['status']))
            self._event(c, r['id'], u, self.role_of(u), 'cancel', '用户撤销售后申请')
            self._as_audit(c, u, r['id'], 'after_sale_cancel', f'撤销售后单 #{r["id"]}', now)
        return self.after_sale_detail(u, int(cid))

    def submit_return(self, u, cid, d):
        tracking = self.text(d.get('tracking'), 64, '退货物流单号')
        note = str(d.get('note') or '').strip()[:255]
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM after_sales_cases WHERE id=?', (int(cid),)).fetchone()
            self.require(r, '售后单不存在', 404)
            self.require(r['user_id'] == u, '只能由申请人填写退货物流', 403)
            self.require(r['kind'] == 'return_refund' and r['status'] == 'approved', '当前售后单不需要或暂不可填写退货物流', 409)
            c.execute("UPDATE after_sales_cases SET status='returning', return_tracking=?, return_note=?, updated=? WHERE id=? AND status='approved'", (tracking, note, now, r['id']))
            self._event(c, r['id'], u, self.role_of(u), 'return', f'退货物流：{tracking}')
            self._as_audit(c, u, r['id'], 'after_sale_return', f'售后单 #{r["id"]} 填写退货物流 {tracking}', now)
        return self.after_sale_detail(u, int(cid))

    # ---- 后台处置台 -------------------------------------------------------
    def admin_after_sales(self, u, status=''):
        self.require_cap(u, 'after_sales_handle')
        status = str(status or '').strip()
        self.require(not status or status in CASE_STATUS, '未知售后状态')
        sql = ('SELECT c.*,o.status order_status,o.total order_total,o.buyer_id,o.seller_id,b.nickname buyer,s.nickname seller '
               'FROM after_sales_cases c JOIN orders o ON o.id=c.order_id JOIN users b ON b.id=o.buyer_id JOIN users s ON s.id=o.seller_id ')
        args = ()
        if status:
            sql += 'WHERE c.status=? '; args = (status,)
        rows = self.rows(sql + 'ORDER BY c.id DESC LIMIT 200', args)
        counts = {st: 0 for st in CASE_STATUS}
        for row in self.rows('SELECT status, COUNT(*) n FROM after_sales_cases GROUP BY status'):
            counts[row['status']] = int(row['n'])
        return {'items': [self._case_view(r) for r in rows], 'counts': counts, 'labels': STATUS_LABELS}

    def review_after_sale(self, u, cid, approve, note=''):
        self.require_cap(u, 'after_sales_handle')
        note = str(note or '').strip()[:255]
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM after_sales_cases WHERE id=?', (int(cid),)).fetchone()
            self.require(r, '售后单不存在', 404)
            self.require(r['status'] == 'pending', '只有待审核的售后单可以审核', 409)
            if not approve:
                self.require(note, '驳回售后必须填写原因', 400)
            new_status = 'approved' if approve else 'rejected'
            c.execute('UPDATE after_sales_cases SET status=?, review_note=?, updated=? WHERE id=? AND status=?', (new_status, note, now, r['id'], r['status']))
            self._event(c, r['id'], u, self.role_of(u), 'approve' if approve else 'reject', note or ('审核通过' if approve else '驳回'))
            self._as_audit(c, u, r['id'], 'after_sale_review', f'售后单 #{r["id"]} 审核{"通过" if approve else "驳回"}：{note or "无备注"}', now)
            self.notify(c, r['user_id'], 'after_sale_reviewed', f'你的售后申请 #{r["id"]} 已{"审核通过" if approve else "被驳回"}' + (f'：{note}' if note else ''), r['order_id'])
        return self.after_sale_detail(u, int(cid))

    def receive_after_sale(self, u, cid, note=''):
        self.require_cap(u, 'after_sales_handle')
        note = str(note or '').strip()[:255]
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM after_sales_cases WHERE id=?', (int(cid),)).fetchone()
            self.require(r, '售后单不存在', 404)
            self.require(r['kind'] == 'return_refund' and r['status'] == 'returning', '只有退货运输中的售后单可以验收', 409)
            c.execute("UPDATE after_sales_cases SET status='received', review_note=CASE WHEN ?<>'' THEN ? ELSE review_note END, updated=? WHERE id=? AND status='returning'", (note, note, now, r['id']))
            self._event(c, r['id'], u, self.role_of(u), 'receive', note or '退货已验收')
            self._as_audit(c, u, r['id'], 'after_sale_receive', f'售后单 #{r["id"]} 退货验收通过：{note or "无备注"}', now)
            self.notify(c, r['user_id'], 'after_sale_received', f'你的退货 #{r["id"]} 已验收，等待退款入账。', r['order_id'])
        return self.after_sale_detail(u, int(cid))

    def refund_after_sale(self, u, cid, refund_ref=''):
        self.require_cap(u, 'business_ops')
        now = time.time()
        with self.tx() as c:
            r = c.execute('SELECT * FROM after_sales_cases WHERE id=?', (int(cid),)).fetchone()
            self.require(r, '售后单不存在', 404)
            allowed = ('approved',) if r['kind'] == 'refund_only' else ('received',)
            self.require(r['status'] in allowed, '当前售后状态不可执行退款（仅退款需已审核；退货退款需已验收）', 409)
            o = c.execute('SELECT * FROM orders WHERE id=?', (r['order_id'],)).fetchone()
            self.require(o, '关联订单不存在', 404)
            self.require(o['status'] not in ('refunded', 'partial_refunded', 'cancelled'), '订单已退款/取消，不能重复退款', 409)
            amount = int(r['amount'] or 0)
            self.require(amount == int(o['total'] or 0), '退款金额与订单金额不一致，请重新核对', 409)
            # 模拟账本：已结算订单冲销结算并退款；仅付款订单直接退款；UNIQUE(order_id,kind) 与状态机双重防重。
            settled = c.execute("SELECT amount FROM ledger WHERE order_id=? AND kind='settlement'", (o['id'],)).fetchone()
            if settled:
                self.journal(c, o['id'], 'settlement_reversal', int(settled['amount']))
            self.journal(c, o['id'], 'refund', amount)
            self.return_coupon_for_order(c, o['id'], now)
            c.execute("UPDATE orders SET status='refunded' WHERE id=?", (o['id'],))
            ref = str(refund_ref or '').strip()[:64] or f'AS-{r["id"]}-{int(now)}'
            c.execute("UPDATE after_sales_cases SET status='refunded', refund_ref=?, updated=? WHERE id=? AND status=?", (ref, now, r['id'], r['status']))
            self._event(c, r['id'], u, self.role_of(u), 'refund', f'模拟退款 {amount} 分，凭证 {ref}')
            self._as_audit(c, u, r['id'], 'after_sale_refund', f'售后单 #{r["id"]} 模拟退款 {amount} 分（订单 #{o["id"]}，凭证 {ref}），优惠券已按规退回', now)
            self.notify(c, r['user_id'], 'after_sale_refunded', f'你的售后申请 #{r["id"]} 已退款 {amount} 分（模拟账本），凭证 {ref}。', o['id'])
        return self.after_sale_detail(u, int(cid))
