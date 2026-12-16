"""客服模块：工单受理与处理、信誉调整、订单评价。"""
import asyncio, json, os, time
from pathlib import Path
from ..core.errors import ValidationMixin, DomainError

# AI 客服权限矩阵：前端展示与后端校验共用同一份口径。
AI_PERMISSIONS = [
    {'cap': '客服页 AI 宠物（提问）', 'user': True, 'support': True, 'admin': True, 'developer': True, 'owner': True},
    {'cap': '工单页 AI 建议回复', 'user': False, 'support': True, 'admin': True, 'developer': True, 'owner': True},
    {'cap': '查看自己的今日额度', 'user': True, 'support': True, 'admin': True, 'developer': True, 'owner': True},
    {'cap': '查看全部用量与来源统计', 'user': False, 'support': False, 'admin': True, 'developer': True, 'owner': True},
    {'cap': '开启/关闭 AI、调整每日额度', 'user': False, 'support': False, 'admin': True, 'developer': True, 'owner': True},
    {'cap': '重载知识库（本地）', 'user': False, 'support': False, 'admin': True, 'developer': True, 'owner': True},
    {'cap': '修改模型/接口地址/API Key', 'user': False, 'support': False, 'admin': False, 'developer': True, 'owner': True},
]

from ..account.credit import GOOD_REVIEW, AWARD_PER_REVIEW, AWARD_DAILY_CAP, AWARD_MONTHLY_CAP, AWARD_REASON_PREFIX, day_start, month_start, suggest_penalty, VIOLATION_BASE, VIOLATION_LABEL
from .sla import NOTICE_KIND, NOTICE_WINDOW_SECONDS, ticket_sla


class _LocalDb:
    """把本地同步 SQLite（Database.row/rows/execute）包成 Worker D1 的
    async 接口（first/all/run/scalar），让 cloudflare/ai_support.py 的
    ai_answer 能原样跑在本地试用版上。ai_answer 的规则路径只读不写。"""

    def __init__(self, svc):
        self._svc = svc

    async def first(self, sql, params=()):
        return self._svc.row(sql, params)

    async def all(self, sql, params=()):
        return self._svc.rows(sql, params)

    async def scalar(self, sql, params=()):
        row = self._svc.row(sql, params)
        return next(iter(row.values()), None) if row else None

    async def run(self, sql, params=()):
        return self._svc.execute(sql, params)


class SupportService(ValidationMixin):
    def create_ticket(self,u,d):
        typ=d.get('type','other');self.require(typ in ['refund','report','appeal','reschedule','other'],'工单类型错误')
        subject=self.text(d.get('subject'),80,'问题标题');body=self.text(d.get('body'),3000,'问题说明');oid=d.get('order_id') or None;pid=d.get('product_id') or None
        with self.tx() as c:
            if pid:
                pid=int(pid);self.product(pid)
            # 举报/申诉通常从商品页发起，用户不会主动再去翻订单号。
            # 只有一句「假货」而没有订单，处理人看不到金额、买卖双方和交付记录，
            # 这张工单实际上没法判。所以这里按「提交人 + 该商品」把最近一笔订单
            # 自动补上；找不到（比如举报别人的商品、自己没交易过）就保持无订单，
            # 不拦截提交，但页面上会明确提示该工单缺交易凭证。
            if not oid and pid and typ in ('report','appeal'):
                oid=self._match_order(c,u,pid)
            if oid:
                oid=int(oid)
                r=c.execute('SELECT * FROM orders WHERE id=?',(oid,)).fetchone()
                self.require(r and u in [r['buyer_id'],r['seller_id']],'不能关联他人订单',403)
                # 订单和商品同时给出时必须真的对得上，否则工单会挂着「订单 #x」
                # 却指向另一件商品，比不关联更误导处理人。
                if pid:
                    self.require(any(int(p.get('id') or 0)==pid for p in json.loads(r['items'] or '[]')),'该订单不包含所选商品，请核对订单号')
                if typ=='refund':
                    self.require(u==r['buyer_id'] and r['status'] in ['paid','awaiting_handover','awaiting_receipt','completed','disputed'],'订单当前不能申请退款')
                    self.require(not c.execute("SELECT 1 FROM tickets WHERE order_id=? AND type='refund' AND status NOT IN ('resolved','rejected')",(oid,)).fetchone(),'已有待处理退款')
                    c.execute("UPDATE orders SET status='disputed' WHERE id=?",(oid,))
            else:self.require(typ!='refund','退款必须关联订单')
            tid=c.execute('INSERT INTO tickets(user_id,order_id,product_id,type,subject,body,created) VALUES(?,?,?,?,?,?,?)',(u,oid,pid,typ,subject,body,time.time())).lastrowid
            if oid and typ=='refund':
                self.notify(c,r['seller_id'],'ticket_refund', f'订单 #{oid} 买家已申请售后并暂停结算，请到客服中心查看进展。',oid,tid)
            elif oid:
                other=r['seller_id'] if u==r['buyer_id'] else r['buyer_id']
                self.notify(c,other,'ticket_filed',f'订单 #{oid} 的对方提交了工单 #{tid}（{subject}）。',oid,tid)
        return self.ticket(u,tid)

    def _match_order(self,c,u,pid):
        """找提交人与该商品最近的一笔订单。

        按订单号倒序：同一件商品可能退货后重新上架、被第二个人买走，
        处理人要核的是最近这一次。只匹配提交人本人参与的订单，
        不会把别人的交易挂到这张工单上。
        """
        for r in c.execute('SELECT id,items FROM orders WHERE buyer_id=? OR seller_id=? ORDER BY id DESC',(u,u)):
            if any(int(p.get('id') or 0)==pid for p in json.loads(r['items'] or '[]')):
                return r['id']
        return None

    def link_ticket_order(self,u,tid,oid):
        """给历史工单补关联订单（客服/管理员）。

        早期工单允许不填订单，留了一批「只有一句描述、没有交易」的工单，
        处理人看不到金额和双方记录，等于无法判断。让客服从当事人订单里
        挑一笔补上，比要求用户删了重提现实。已有关联的允许改绑（纠正错绑），
        每次操作都写审计，事后能回答「谁在什么时候把哪张工单改到了哪笔订单」。
        """
        self.staff(u);t=self.ticket(u,tid);oid=int(oid)
        with self.tx() as c:
            o=c.execute('SELECT * FROM orders WHERE id=?',(oid,)).fetchone()
            self.require(o,'订单不存在',404)
            parties={t['user_id']}
            if t.get('product_id'):
                p=c.execute('SELECT seller_id FROM products WHERE id=?',(t['product_id'],)).fetchone()
                if p:parties.add(p['seller_id'])
            self.require(parties & {o['buyer_id'],o['seller_id']},'该订单与工单当事人无关，不能关联')
            if t.get('product_id'):
                self.require(any(int(x.get('id') or 0)==t['product_id'] for x in json.loads(o['items'] or '[]')),'该订单不包含工单涉及的商品')
            old=t['order_id']
            c.execute('UPDATE tickets SET order_id=? WHERE id=?',(oid,tid))
            reason=f'工单关联订单 #{oid}'+(f'（原关联 #{old}，已改绑）' if old else '')
            c.execute('INSERT INTO audit(actor,type,reason,ticket_id,created) VALUES(?,?,?,?,?)',(u,'ticket_link_order',reason,tid,time.time()))
        return self.ticket(u,tid)

    def ticket_order_candidates(self,u,tid):
        """补关联时的候选订单：工单涉及商品的，只列真的包含该商品的订单。

        不能按「当事人参与的订单」宽口径列：工单商品卖家的其它交易会被
        一并端出来，既泄露无关买家的交易，也让客服在一堆噪音里挑。
        没有关联商品的工单（纯咨询/信誉申诉）才回退到当事人订单。
        """
        self.staff(u);t=self.ticket(u,tid)
        pid=t.get('product_id')
        parties={t['user_id']}
        if not pid:
            if t.get('order_id'):
                o=self.row('SELECT buyer_id,seller_id FROM orders WHERE id=?',(t['order_id'],))
                if o:parties.update([o['buyer_id'],o['seller_id']])
        out=[]
        for r in self.rows('SELECT id,buyer_id,seller_id,items,total,status,created FROM orders ORDER BY id DESC'):
            items=json.loads(r['items'] or '[]')
            matched=bool(pid and any(int(x.get('id') or 0)==pid for x in items))
            related=bool(parties & {r['buyer_id'],r['seller_id']})
            if pid and not matched:continue
            if not pid and not related:continue
            out.append({'id':r['id'],'total':r['total'],'status':r['status'],'created':r['created'],
                        'buyer':self.profile(r['buyer_id'])['nickname'],
                        'seller':self.profile(r['seller_id'])['nickname'],
                        'titles':[x.get('title','') for x in items],'matched_product':matched})
            if len(out)>=30:break
        return out

    def ticket(self,u,tid):
        r=self.row('SELECT t.*,u.nickname FROM tickets t JOIN users u ON u.id=t.user_id WHERE t.id=?',(tid,));self.require(r,'工单不存在',404)
        staff=self.profile(u)['role'] in ['support','admin','developer'];allowed=r['user_id']==u
        if r['order_id']:
            o=self.row('SELECT buyer_id,seller_id FROM orders WHERE id=?',(r['order_id'],));allowed=allowed or u in [o['buyer_id'],o['seller_id']]
        self.require(allowed or staff,'不能查看他人工单',403)
        r['messages']=self.rows('SELECT m.*,u.nickname FROM ticket_messages m JOIN users u ON u.id=m.user_id WHERE ticket_id=? AND (?=1 OR internal=0) ORDER BY m.id',(tid,int(staff)))
        r['sla']=ticket_sla(r['status'],r['created'],self.ticket_last_staff(tid))
        return r

    def ticket_last_staff(self,tid):
        """最近一次客服侧动作时间，SLA 的停滞计时以它为准。"""
        r=self.row("SELECT MAX(m.created) t FROM ticket_messages m JOIN users u ON u.id=m.user_id "
                   "WHERE m.ticket_id=? AND u.role IN ('support','admin','developer','owner')",(tid,))
        return r['t'] if r else None

    def ticket_sla_notices(self,c,now=None):
        """给超时工单补一条站内提醒，同一张单同一阶段只发一次。

        去重不另建表：通知本身就带 ticket_id 与 kind，存在同 kind 就不再发，
        因此脚本和定时任务重复执行也不会刷屏。
        """
        now=now or time.time()
        staff=[r['id'] for r in c.execute("SELECT id FROM users WHERE status='active' AND role IN ('support','admin','developer','owner')").fetchall()]
        if not staff:return 0
        sent=0
        for r in c.execute("SELECT id,status,assignee,created FROM tickets WHERE status IN ('open','processing','review')").fetchall():
            if now-(r['created'] or now)>NOTICE_WINDOW_SECONDS:continue
            last=c.execute("SELECT MAX(m.created) t FROM ticket_messages m JOIN users u ON u.id=m.user_id "
                           "WHERE m.ticket_id=? AND u.role IN ('support','admin','developer','owner')",(r['id'],)).fetchone()['t']
            sla=ticket_sla(r['status'],r['created'],last,now)
            if not sla or not sla['overdue']:continue
            kind=NOTICE_KIND[sla['stage']]
            if c.execute('SELECT 1 FROM notifications WHERE ticket_id=? AND kind=?',(r['id'],kind)).fetchone():continue
            hours=max(1,int(sla['overdue_seconds']//3600))
            body=(f'工单 #{r["id"]} 待处理超过 2 小时（已超 {hours} 小时）仍无人认领，请尽快受理。'
                  if sla['stage']=='first_reply'
                  else f'工单 #{r["id"]} 处理中已停滞超过 12 小时（已超 {hours} 小时），请推进或转派。')
            for uid in ([r['assignee']] if r['assignee'] in staff else staff):
                self.notify(c,uid,kind,body,None,r['id'])
            sent+=1
        return sent

    def tickets(self,u):
        """工单列表：一条查询搞定，不再逐张查消息。

        这页每次切页都要拉，原来按工单逐条 ticket() 会变成 4N 次查询
        （工单、消息、账号角色、SLA），线上 D1 每跳几十毫秒，几十张单就是几秒。
        列表本来也不展示消息正文，正文由工单详情接口单独取。
        """
        staff=self.profile(u)['role'] in ['support','admin','developer','owner']
        last="(SELECT MAX(m.created) FROM ticket_messages m JOIN users mu ON mu.id=m.user_id "\
             "WHERE m.ticket_id=t.id AND mu.role IN ('support','admin','developer','owner')) last_staff_at"
        if staff:
            rows=self.rows('SELECT t.*,u.nickname,'+last+' FROM tickets t JOIN users u ON u.id=t.user_id ORDER BY t.id DESC')
        else:
            rows=self.rows('SELECT t.*,u.nickname,'+last+' FROM tickets t JOIN users u ON u.id=t.user_id '
                           'LEFT JOIN orders o ON o.id=t.order_id WHERE t.user_id=? OR o.seller_id=? OR o.buyer_id=? '
                           'ORDER BY t.id DESC',(u,u,u))
        for r in rows:
            r['sla']=ticket_sla(r['status'],r['created'],r.pop('last_staff_at',None))
        return rows

    def reply_ticket(self,u,tid,d):
        self.ticket(u,tid);internal=bool(d.get('internal',False))
        if internal:self.staff(u)
        with self.tx() as c:
            c.execute('INSERT INTO ticket_messages(ticket_id,user_id,body,internal,created) VALUES(?,?,?,?,?)',(tid,u,self.text(d.get('body'),2000,'回复'),int(internal),time.time()))
            # 客服/管理员的公开回复要能通知到相关用户；用户自己的补充留给工作台队列。
            if not internal and self.profile(u)['role'] in ['support','admin','developer']:
                t=c.execute('SELECT user_id,order_id FROM tickets WHERE id=?',(tid,)).fetchone()
                targets={t['user_id']}
                if t['order_id']:
                    o=c.execute('SELECT buyer_id,seller_id FROM orders WHERE id=?',(t['order_id'],)).fetchone()
                    if o:targets.update([o['buyer_id'],o['seller_id']])
                for target in targets-{u}:
                    self.notify(c,target,'ticket_reply',f'工单 #{tid} 客服已回复，请到客服中心查看。',t['order_id'],tid)
        return self.ticket(u,tid)

    # --- AI 客服：开关、额度、配置与权限 ---------------------------------
    def ai_settings(self):
        with self.tx() as c:
            c.execute('INSERT OR IGNORE INTO ai_settings(id,enabled,daily_limit,staff_daily_limit) VALUES(1,1,30,100)')
        return self.row('SELECT * FROM ai_settings WHERE id=1')

    def ai_enabled(self):
        return bool(self.ai_settings()['enabled']) and os.environ.get('HC_AI_ENABLED', '1') == '1'

    def ai_local(self):
        """AI 是否跑在本机开源模型上；前端据此把「发送给第三方」换成「不出本机」。"""
        from .ai import local
        return local()

    @staticmethod
    def _ai_day():
        return time.strftime('%Y-%m-%d', time.gmtime(time.time() + 8 * 3600))

    def ai_quota(self,u,role=None):
        s=self.ai_settings();role=role or self.profile(u)['role']
        limit=int(s['staff_daily_limit'] if role in ('support','admin','developer') else s['daily_limit'])
        row=self.row('SELECT count,last_at FROM ai_usage WHERE user_id=? AND day=?',(u,self._ai_day()))
        if row:
            self.require(int(row['count'] or 0)<limit,f'今天的 AI 提问次数已用完（{limit} 次），请转人工',429)
            self.require(time.time()-float(row['last_at'] or 0)>=2,'问得太快了，请稍等两秒',429)
        return limit

    def ai_count(self,u):
        day=self._ai_day();now=time.time()
        with self.tx() as c:
            row=c.execute('SELECT count FROM ai_usage WHERE user_id=? AND day=?',(u,day)).fetchone()
            if row:
                c.execute('UPDATE ai_usage SET count=count+1,last_at=? WHERE user_id=? AND day=?',(now,u,day))
            else:
                c.execute('INSERT INTO ai_usage(user_id,day,count,last_at) VALUES(?,?,1,?)',(u,day,now))

    def _ai_log(self,u,channel,result,ticket_id=None):
        try:
            line={'time':time.time(),'actor':u,'channel':channel,'ticket_id':ticket_id,
                  'action':result.get('action'),'mode':result.get('mode'),
                  'sources':[s.get('title') for s in (result.get('sources') or [])],
                  'latency_ms':result.get('latency_ms')}
            with open(self.root/'ai-usage.jsonl','a',encoding='utf-8') as f:
                f.write(json.dumps(line,ensure_ascii=False)+'\n')
        except OSError:
            pass

    def ai_reply(self,u,tid):
        """给客服生成建议回复；只有客服/管理员/开发者可用，且计入客服额度。"""
        self.require(self.ai_enabled(),'AI 客服已关闭，请转人工客服',503)
        self.staff(u)
        self.ai_quota(u)
        t=self.ticket(u,int(tid))
        parts=[str(t['subject']),str(t['body'])]
        recent=[m for m in (t.get('messages') or []) if not m.get('internal')][-6:]
        if recent:
            parts.append('\n'.join(str(m['body']) for m in recent))
        question='\n'.join(parts)[:2000]
        from .ai import suggest
        result=suggest(question)
        self.ai_count(u)
        self._ai_log(u,'staff',result,t['id'])
        return result

    def ai_chat(self,u,q):
        """客户侧 AI 小助手：登录用户可用，按普通用户额度限流。

        规则层（问候 / 转人工 / 违规拦截 / 导购四连 / 购买意图 / 售后选单 /
        知识库检索）走 Worker 同一份 ai_answer：确定、快、不烧额度——本地
        试用版和线上从此一个脑子。只有规则没接住的开放问题，才通过 fallback
        回落本机 LLM（support/ai.py 的 suggest）。db 是同步 SQLite，包一层
        async 接口即可；ai_answer 这条路径只读（first/all），不写库。
        """
        self.require(self.ai_enabled(),'AI 客服已关闭，请转人工客服',503)
        question=self.text(q,300,'问题')
        self.ai_quota(u)
        from ..cloudflare.ai_support import ai_answer
        from .ai import suggest
        def fallback(text):
            r=suggest(text) or {}
            return str(r.get('answer') or '')
        result=asyncio.run(ai_answer(question,None,[],_LocalDb(self),u,None,fallback=fallback))
        # 只有真正调用模型才计入额度；问候、导购、售后选单等规则回答不扣次数。
        if result.get('mode')=='llm':
            self.ai_count(u)
        self._ai_log(u,'customer',result)
        return result

    def ai_describe(self,u,d):
        """发布页「AI 帮我写」：登录用户可用，按普通用户额度限流。"""
        self.require(self.ai_enabled(),'AI 客服已关闭',503)
        title=self.text(d.get('title'),80,'标题')
        self.ai_quota(u)
        from .ai import describe
        result=describe({'title':title,
                         'category':str(d.get('category') or '')[:20],
                         'condition':str(d.get('condition') or '')[:20],
                         'extra':str(d.get('extra') or '')[:300]})
        if result.get('mode')=='llm':
            self.ai_count(u)
            self._ai_log(u,'describe',result)
        return result

    def ai_price(self,u,d):
        """发布页「AI 估价」：同类在售价 + 成色给区间。"""
        self.require(self.ai_enabled(),'AI 客服已关闭',503)
        title=self.text(d.get('title'),80,'标题')
        category=str(d.get('category') or '')[:20]
        raw=str(d.get('original_price') or '').strip()
        original=int(raw) if raw.isdigit() else 0
        self.ai_quota(u)
        like='%'+title[:12]+'%'
        rows=self.rows('SELECT p.price FROM products p JOIN users u ON u.id=p.seller_id '
                       "WHERE p.status='available' AND (p.category=? OR p.title LIKE ?) LIMIT 60",
                       (category,like))
        samples=[int(r['price'] or 0) for r in rows if int(r['price'] or 0)>0]
        from .ai import price
        result=price({'title':title,'category':category,
                      'condition':str(d.get('condition') or '')[:20],
                      'original_price':original,'samples':samples})
        if result.get('mode')=='llm':
            self.ai_count(u)
            self._ai_log(u,'price',result)
        return result

    def ai_usage_summary(self,days=7):
        days=max(1,min(int(days or 7),90))
        since=time.strftime('%Y-%m-%d', time.gmtime(time.time()-(days-1)*86400+8*3600))
        rows=self.rows('SELECT day,SUM(count) count FROM ai_usage WHERE day>=? GROUP BY day ORDER BY day',(since,))
        top=self.rows('SELECT a.user_id,u.nickname,SUM(a.count) count FROM ai_usage a LEFT JOIN users u ON u.id=a.user_id WHERE a.day>=? GROUP BY a.user_id ORDER BY count DESC LIMIT 5',(since,))
        return {'since':since,
                'days':[{'day':r['day'],'count':int(r['count'] or 0)} for r in rows],
                'top':[{'user_id':r['user_id'],'nickname':r['nickname'],'count':int(r['count'] or 0)} for r in top],
                'total':sum(int(r['count'] or 0) for r in rows)}

    # —— R-04 受控 AI 运行配置：非仓库受限权限文件，api_key 仅写不读 ——
    AI_PROVIDERS = ('api', 'mock', 'ollama', 'local', 'selfhost', 'self-hosted', 'openai_local',
                    'llamacpp', 'llama.cpp', 'vllm', 'lmstudio', 'openai_compatible')
    AI_MODEL_SLUG_DEFAULT = 'deepseek-v4.1-flash-1214'
    AI_KEY_ENV_ALLOWLIST = ('HC_AI_API_KEY', 'DEEPSEEK_API_KEY', 'HC_AI_API_KEY_OWNER')
    AI_BASE_URL_ALLOWLIST = ('https://api.deepseek.com/chat/completions', 'https://api.deepseek.com/v1/chat/completions')
    AI_BASE_URL_DEFAULT = 'https://api.deepseek.com/chat/completions'

    def _ai_runtime_path(self):
        explicit = (os.environ.get('HC_AI_CONTROL_FILE') or '').strip()
        if explicit:
            return Path(explicit)
        return Path(self.root) / 'private' / 'ai-provider.json'

    def _ai_runtime_read(self):
        p = self._ai_runtime_path()
        try:
            if not p.exists():
                return {}
            data = json.loads(p.read_text(encoding='utf-8'))
            if not isinstance(data, dict):
                return {}
            # 凭据引用方案：旧版/意外写入的明文 api_key 一律忽略并在下次读取时清洗掉
            if 'api_key' in data:
                data.pop('api_key', None)
                try:
                    self._ai_runtime_write(data)
                except OSError:
                    pass
            return data
        except (OSError, ValueError):
            return {}

    def _ai_runtime_write(self, data):
        p = self._ai_runtime_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(p.parent, 0o700)
        except OSError:
            pass
        tmp = p.with_name(p.name + '.tmp') if p.name.endswith('.json') else p.with_suffix('.tmp')
        clean = {k: v for k, v in dict(data).items() if k != 'api_key'}
        raw = json.dumps(clean, ensure_ascii=False)
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(raw)
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, p)
        try:
            os.chmod(p, 0o600)
        except OSError:
            pass
        return p

    def _ai_effective(self):
        """合并环境默认值、凭据引用与当前进程内存密钥；返回可公开展示字段（不含明文密钥）。"""
        rt = self._ai_runtime_read()
        provider = str(rt.get('provider') or os.environ.get('HC_AI_PROVIDER') or 'api').strip().lower()
        env_model = os.environ.get('HC_AI_MODEL') or os.environ.get('HC_AI_MODEL_SLUG') or ''
        model = str(rt.get('model') or env_model or self.AI_MODEL_SLUG_DEFAULT).strip()
        raw_rt_url = rt.get('base_url') if 'base_url' in rt else None
        if raw_rt_url is None:
            base_url = str(os.environ.get('HC_AI_API_URL', self.AI_BASE_URL_DEFAULT)).strip()
        else:
            try:
                base_url = self._ai_validate_base_url(raw_rt_url, provider)
            except DomainError:
                # 配置文件被篡改/历史遗留的非白名单端点一律忽略，回落受控默认值
                base_url = str(os.environ.get('HC_AI_API_URL', self.AI_BASE_URL_DEFAULT)).strip()
        env_ref = str(rt.get('api_key_env') or '').strip()
        if env_ref not in self.AI_KEY_ENV_ALLOWLIST:
            env_ref = ''
        env_ref_key = str(os.environ.get(env_ref) or '').strip() if env_ref else ''
        env_key = os.environ.get('HC_AI_API_KEY') or os.environ.get('DEEPSEEK_API_KEY') or ''
        mem_key = str(getattr(self, '_ai_memory_key', '') or '')
        if mem_key:
            key, key_source, key_storage, key_persisted = mem_key, 'memory', 'memory', False
        elif env_ref:
            key, key_source, key_storage, key_persisted = env_ref_key, 'env-ref:' + env_ref, 'env-ref', bool(env_ref_key)
        elif env_key:
            key, key_source, key_storage, key_persisted = str(env_key).strip(), 'env', 'env', True
        else:
            key, key_source, key_storage, key_persisted = '', '', 'none', False
        if model == self.AI_MODEL_SLUG_DEFAULT:
            slug_source = 'placeholder-default'
        else:
            # 任何自定义/环境指定的模型标识都只标记为可配置，不假称已核实
            slug_source = 'configurable'
        mock = os.environ.get('HC_AI_MOCK', '0') == '1' or provider == 'mock'
        return {'provider': provider, 'model': model, 'base_url': base_url, 'key': key,
                'key_configured': bool(key), 'key_source': key_source, 'key_storage': key_storage,
                'key_persisted': key_persisted, 'api_key_env': env_ref, 'mock_mode': mock,
                'model_slug_source': slug_source, 'runtime_config': bool(rt),
                'placeholder': model == self.AI_MODEL_SLUG_DEFAULT,
                'slug_verified': False}

    def ai_admin_get(self,u):
        self.require_cap(u,'ai_config')
        s=self.ai_settings()
        index=Path(__file__).resolve().parents[3]/'ai_service'/'index.json'
        chunks=0;created=None;vector=False
        if index.exists():
            try:
                data=json.loads(index.read_text(encoding='utf-8'))
                chunks=len(data.get('chunks') or []);created=data.get('created');vector=bool(data.get('embed_ok'))
            except (OSError,ValueError):
                pass
        eff=self._ai_effective()
        return {'settings':{'enabled':bool(s['enabled']),'daily_limit':int(s['daily_limit']),
                            'staff_daily_limit':int(s['staff_daily_limit']),'updated_at':s['updated_at']},
                'usage':self.ai_usage_summary(7),
                'knowledge':{'chunks':chunks,'created':created,'vector':vector,'source':'ai_service/index.json'},
                'provider':eff['provider'],
                'model':eff['model'],
                'model_display':('DeepSeek V4.1 Flash 1214' if eff['placeholder'] else eff['model']),
                'model_slug':eff['model'],
                'model_slug_source':eff['model_slug_source'],
                'model_slug_placeholder':eff['placeholder'],
                'model_slug_verified':False,
                'model_slug_note':'模型标识可配置；正式 slug 待主人确认，未经核实不宣称已核实',
                'base_url':eff['base_url'],
                'key_configured':eff['key_configured'],
                'key_source':eff['key_source'],
                'api_key_env':eff['api_key_env'],
                'api_key_storage':eff['key_storage'],
                'api_key_persisted':eff['key_persisted'],
                'api_key_masked':self._mask_secret(eff['key']),
                'api_key_write_only':True,
                'api_key_note':'后台直接写入的 api_key 仅保存在当前进程内存、不写入磁盘；持久化请通过 api_key_env 环境变量引用（如 HC_AI_API_KEY）或服务器级密钥配置提供。',
                'mock_mode':eff['mock_mode'],
                'runtime_config_active':eff['runtime_config'],
                'runtime_config_file':'private/ai-provider.json',
                'reload_supported':True,
                'permissions':AI_PERMISSIONS,
                'permission_matrix':__import__('app.account.permissions',fromlist=['permission_matrix']).permission_matrix()}

    @staticmethod
    def _mask_secret(value):
        # 固定掩码：不暴露任何前后缀字符
        return '****' if str(value or '') else ''

    @staticmethod
    def _ai_allowed_base_hosts():
        """官方 api.deepseek.com + 服务器级 HC_AI_ALLOWED_BASE_HOSTS 精确主机名白名单（拒绝通配/IP 字面量/本地名）。"""
        import ipaddress, re as _re
        hosts = {'api.deepseek.com'}
        raw = os.environ.get('HC_AI_ALLOWED_BASE_HOSTS', '')
        for part in str(raw or '').split(','):
            h = part.strip().lower()
            if not h or h == '*' or any(ch in h for ch in '/:@[]*'):
                continue
            try:
                ipaddress.ip_address(h)
                continue
            except ValueError:
                pass
            if h == 'localhost' or h.endswith(('.localhost', '.local')):
                continue
            if not _re.fullmatch(r'(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+', h):
                continue
            hosts.add(h)
        return hosts

    def _ai_validate_base_url(self, value, provider):
        """base_url 强校验：默认仅官方 api.deepseek.com（/chat/completions 或 /v1/chat/completions）；
        provider=mock 时额外允许本机回环 http 地址；服务器级 HC_AI_ALLOWED_BASE_HOSTS 精确主机名白名单仅 HTTPS/443。
        拒绝任意其它域名、IP 字面量、私网/链路本地/回环（非 mock）、带账号密码/query/fragment/重定向路径、非 443 端口。"""
        import ipaddress, re as _re, urllib.parse
        raw = str(value or '').strip()
        if not raw:
            self.require(provider in ('mock', 'ollama', 'local', 'selfhost', 'self-hosted'), '该提供方需要填写受控接口地址白名单中的 https 端点或本地 mock 回环地址', 400)
            return ''
        self.require(len(raw) <= 300 and not any(ch.isspace() for ch in raw), '接口地址格式无效', 400)
        parsed = urllib.parse.urlparse(raw)
        if parsed.username is not None or parsed.password is not None:
            raise DomainError('接口地址不能包含账号密码', 400)
        if parsed.query or parsed.fragment:
            raise DomainError('接口地址不能包含查询参数或片段（防止重定向/外发）', 400)
        try:
            port = parsed.port
        except ValueError:
            raise DomainError('接口地址端口无效', 400)
        host = (parsed.hostname or '').lower()
        path = parsed.path or ''
        if '\\' in path or '//' in path or '..' in path or '%' in path or len(path) > 200:
            raise DomainError('接口地址路径不安全（禁止跳转/编码绕过）', 400)
        clean_path = bool(_re.fullmatch(r'/[A-Za-z0-9._~!$&\'()*+,;=:@/-]*', path)) if path else False
        # 显式 mock 模式：允许本机回环 http 地址（仅 http，拒绝 https 回环与 127/::1 外部伪装）
        if provider == 'mock' and parsed.scheme == 'http' and host in ('127.0.0.1', 'localhost', '::1'):
            self.require(port is None or 1 <= port <= 65535, '接口地址端口无效', 400)
            self.require(path == '' or clean_path, '接口地址路径格式无效', 400)
            host_fmt = '[::1]' if host == '::1' else host
            return 'http://' + host_fmt + ((':' + str(port)) if port else '') + path
        self.require(parsed.scheme == 'https', '接口地址必须使用 HTTPS（外部端点仅允许官方/服务器白名单）', 400)
        self.require(port in (None, 443), '接口地址仅允许默认 HTTPS 443 端口', 400)
        try:
            ipaddress.ip_address(host)
            is_ip_literal = True
        except ValueError:
            is_ip_literal = False
        self.require(not is_ip_literal and host in self._ai_allowed_base_hosts(), '接口地址主机不在官方/服务器白名单内（拒绝任意域名、IP 字面量、私网/回环/链路本地地址）', 400)
        self.require(clean_path, '接口地址路径格式无效', 400)
        if host == 'api.deepseek.com':
            self.require(path in ('/chat/completions', '/v1/chat/completions'), '官方 api.deepseek.com 仅允许 /chat/completions 或 /v1/chat/completions', 400)
        return 'https://' + host + path

    def ai_config_update(self, u, d):
        """受控写接口：仅 developer/owner。
        凭据引用方案：api_key 明文绝不写盘/入业务库/审计/日志/响应/前端：
        - api_key 字段仅保存在当前进程内存（self._ai_memory_key），重启即失效并返回明确提示；
        - 需要跨重启持久时写入 api_key_env（环境变量引用名，存于非仓库受限配置文件）。
        """
        import re
        self.require_cap(u, 'ai_config')
        self.require(isinstance(d, dict), '请求体格式无效', 400)
        rt = self._ai_runtime_read()
        changed = []
        provider = str(rt.get('provider') or os.environ.get('HC_AI_PROVIDER') or 'api').strip().lower()
        if 'provider' in d:
            p = str(d.get('provider') or '').strip().lower()
            self.require(p in self.AI_PROVIDERS, '不支持的 AI 提供方', 400)
            rt['provider'] = p
            provider = p
            changed.append(f'provider={p}')
        if 'base_url' in d:
            bu = self._ai_validate_base_url(d.get('base_url'), provider)
            rt['base_url'] = bu
            changed.append('base_url=' + bu)
        if 'model' in d:
            m = str(d.get('model') or '').strip()
            self.require(bool(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}', m)), '模型 slug 格式无效（仅字母数字与 . _ : / -，1-120 位）', 400)
            rt['model'] = m
            changed.append('model=' + m)
        raw_key_present = ('api_key' in d) and bool(str(d.get('api_key') or '').strip())
        raw_key = str(d.get('api_key') or '').strip() if raw_key_present else ''
        ref_provided = ('api_key_env' in d) or ('api_key_ref' in d)
        ref_val = str((d.get('api_key_env') if 'api_key_env' in d else d.get('api_key_ref')) or '').strip()
        self.require(not (raw_key_present and d.get('clear_api_key') is True), 'api_key 与 clear_api_key 不能同时提交', 400)
        self.require(not (raw_key_present and ref_provided and ref_val), 'api_key 与 api_key_env 请二选一：直接写入仅存当前进程内存（不落盘），持久化请使用 api_key_env 环境变量引用', 400)
        if ref_provided and ref_val:
            self.require(ref_val in self.AI_KEY_ENV_ALLOWLIST, 'api_key_env 仅支持受控环境变量引用：' + ' / '.join(self.AI_KEY_ENV_ALLOWLIST), 400)
            rt['api_key_env'] = ref_val
            self._ai_memory_key = ''
            changed.append('api_key_env=' + ref_val + '（凭据引用，无明文）')
        elif ref_provided and 'api_key_env' in d and not ref_val:
            if rt.pop('api_key_env', None) is not None:
                changed.append('api_key_env=已清除')
        if raw_key_present:
            self.require(4 <= len(raw_key) <= 512 and not any(ch.isspace() for ch in raw_key), 'API Key 格式无效', 400)
            self._ai_memory_key = raw_key
            changed.append('api_key=仅写入当前进程内存（不落盘；重启需用 api_key_env 环境变量引用或服务器级配置）')
        if d.get('clear_api_key') is True:
            self._ai_memory_key = ''
            ref_removed = rt.pop('api_key_env', None) is not None
            rt.pop('api_key', None)
            changed.append('api_key=已清除' + ('（含环境变量引用）' if ref_removed else ''))
        self.require(changed, '没有需要更新的 AI 配置项', 400)
        rt.pop('api_key', None)
        rt['updated_at'] = time.time()
        rt['updated_by'] = u
        self._ai_runtime_write(rt)
        with self.tx() as c:
            c.execute('INSERT INTO audit(actor,target,type,delta,reason,ticket_id,created) VALUES(?,?,?,?,?,?,?)',
                      (u, 0, 'ai_config', None, 'AI 受控运行配置更新：' + '；'.join(changed), None, time.time()))
        self._ai_notify_reload()
        return self.ai_admin_get(u)

    @staticmethod
    def _ai_local_http_opener():
        """主后端调用本地 ai_service 的 HTTP 客户端：显式禁用代理、禁止跟随 3xx 重定向；
        connect() 内仅解析回环并校验全部解析结果，再直连已验证 IP（保留 Host/SNI，连接阶段不二次解析 DNS）。"""
        import http.client, ipaddress, socket, urllib.error, urllib.request
        class _NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                raise urllib.error.HTTPError(req.full_url, code, '重定向已禁止：AI 客户端不跟随 3xx 重定向', headers, fp)

        def _resolve_loopback(host, port):
            try:
                infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
            except OSError as exc:
                raise urllib.error.URLError('本地 ai_service 主机解析失败：%s' % type(exc).__name__)
            ips = []
            for info in infos:
                raw = str(info[4][0]).split('%')[0]
                try:
                    ip = ipaddress.ip_address(raw)
                except ValueError:
                    raise urllib.error.URLError('本地 ai_service 解析到非法 IP')
                if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
                    ip = ip.ipv4_mapped
                if not ip.is_loopback:
                    raise urllib.error.URLError('本地 ai_service 仅允许回环地址')
                ips.append(str(ip))
            if not ips:
                raise urllib.error.URLError('本地 ai_service 无可用回环地址')
            return list(dict.fromkeys(ips))

        def _connect_pinned(ip, port, timeout):
            addr = ipaddress.ip_address(ip)
            family = socket.AF_INET6 if addr.version == 6 else socket.AF_INET
            target = (str(addr), int(port)) if addr.version == 4 else (str(addr), int(port), 0, 0)
            sock = socket.socket(family, socket.SOCK_STREAM)
            try:
                if timeout is not None:
                    sock.settimeout(timeout)
                sock.connect(target)
                return sock
            except Exception:
                sock.close()
                raise

        class _LocalPinnedHTTPConnection(http.client.HTTPConnection):
            def connect(self):
                ips = _resolve_loopback(self.host, self.port)
                last_exc = None
                for ip in ips:
                    try:
                        self.sock = _connect_pinned(ip, self.port, self.timeout)
                        return
                    except OSError as exc:
                        last_exc = exc
                        self.sock = None
                if last_exc is not None:
                    raise last_exc
                raise urllib.error.URLError('本地 ai_service 无可用回环连接地址')

        class _LocalPinnedHTTPSConnection(http.client.HTTPSConnection):
            def connect(self):
                ips = _resolve_loopback(self.host, self.port)
                server_hostname = self._tunnel_host or self.host
                last_exc = None
                for ip in ips:
                    sock = None
                    try:
                        sock = _connect_pinned(ip, self.port, self.timeout)
                        self.sock = self._context.wrap_socket(sock, server_hostname=server_hostname)
                        return
                    except Exception as exc:
                        last_exc = exc
                        if sock is not None:
                            try:
                                sock.close()
                            except Exception:
                                pass
                        self.sock = None
                if last_exc is not None:
                    raise last_exc
                raise urllib.error.URLError('本地 ai_service 无可用回环连接地址')

        class _LocalHTTPHandler(urllib.request.HTTPHandler):
            def http_open(self, req):
                return self.do_open(_LocalPinnedHTTPConnection, req)

        class _LocalHTTPSHandler(urllib.request.HTTPSHandler):
            def https_open(self, req):
                return self.do_open(_LocalPinnedHTTPSConnection, req, context=self._context)

        return urllib.request.build_opener(
            urllib.request.ProxyHandler({}), _NoRedirect(),
            _LocalHTTPHandler(), _LocalHTTPSHandler(),
        )

    def _ai_notify_reload(self):
        """通知本地 ai_service 重新加载运行时配置；不可达不阻塞（下次启动仍读取文件）。"""
        import urllib.request
        url = os.environ.get('HC_AI_URL', 'http://127.0.0.1:8093').rstrip('/') + '/reload'
        try:
            opener = self._ai_local_http_opener()
            req = urllib.request.Request(url, method='POST', data=b'{}', headers={'Content-Type': 'application/json'})
            token = os.environ.get('HC_AI_TOKEN', '')
            if token:
                req.add_header('Authorization', 'Bearer ' + token)
            with opener.open(req, timeout=1.0) as resp:
                return bool(resp.status == 200)
        except Exception:
            return False

    def ai_admin_probe(self,u):
        """只读健康探测：不暴露密钥、不发起未经授权的收费调用；本地 ai_service 可连通则记录响应。"""
        self.require_cap(u,'ai_config')
        import urllib.request
        eff=self._ai_effective()
        info=self.ai_admin_get(u)
        out={'provider':eff['provider'],'model':eff['model'],'model_display':info['model_display'],
             'model_slug_source':eff['model_slug_source'],'model_slug_placeholder':eff['placeholder'],
             'model_slug_verified':False,
             'model_slug_note':'模型标识可配置；正式 slug 待主人确认，未经核实不宣称已核实',
             'base_url':eff['base_url'],'key_configured':eff['key_configured'],'mock_mode':bool(eff['mock_mode']),
             'api_key_storage':eff['key_storage'],'api_key_persisted':eff['key_persisted'],'api_key_env':eff['api_key_env'],
             'runtime_config_active':eff['runtime_config'],
             'quota':{'daily_limit':info['settings']['daily_limit'],'staff_daily_limit':info['settings']['staff_daily_limit'],
                      'enabled':info['settings']['enabled']},
             'service':{'reachable':False,'provider':'','model':'','detail':'未启用或不提供本地 ai_service'}}
        url=os.environ.get('HC_AI_URL','http://127.0.0.1:8093').rstrip('/')+'/health'
        try:
            opener=self._ai_local_http_opener()
            req=urllib.request.Request(url,method='GET')
            token=os.environ.get('HC_AI_TOKEN','')
            if token:req.add_header('Authorization','Bearer '+token)
            with opener.open(req,timeout=1.5) as resp:
                data=json.loads(resp.read().decode('utf-8'))
            out['service']={'reachable':True,'provider':str(data.get('provider') or ''),'model':str(data.get('model') or ''),
                            'local':bool(data.get('local')),'detail':'本地 ai_service 健康检查响应正常'}
        except Exception as exc:
            out['service']['detail']=f'本地 ai_service 不可达（{type(exc).__name__}），将按现有规则/降级回答'
        if out['mock_mode']:
            out['mode']='mock'
            out['detail']='当前为 mock/规则降级模式，可离线演示'
        elif out['key_configured']:
            out['mode']='configured_provider_key_present'
            if eff['key_storage']=='memory':
                out['detail']='当前进程内存已配置 Key（未写入磁盘）；未在探测中发起收费推理请求；重启后请通过 api_key_env 环境变量引用或服务器级密钥配置持久提供'
            else:
                out['detail']='已配置云端模型 Key 与兼容端点（凭据来自环境变量/引用，磁盘无明文）；未在探测中发起收费推理请求，避免未授权消耗额度'
        else:
            out['mode']='rule_fallback_unconfigured'
            out['detail']='未配置云端 API Key，保留 mock/规则降级可用；可通过受控配置接口或 HC_AI_API_KEY 配置'
        out['configured_slug_pending']=eff['placeholder']
        return out

    # --- 统一 Tool Registry（新 /api/ai/tools*；原 /api/ai/work/* 保持 owner-only 兼容） ---
    def ai_tools(self,u):
        self.require_cap(u,'self_service')
        from . import tool_registry
        return {'tools':tool_registry.catalog(self,u),'role':self.role_of(u),
                'work_mode_legacy_owner_only':True,'confirmation':'写操作需人工确认 token；危险动作仅 owner'}

    def ai_tool_call(self,u,tool,args=None,token=None,idempotency_key=''):
        self.require_cap(u,'self_service')
        from . import tool_registry
        return tool_registry.call(self,u,str(tool or ''),args if isinstance(args,dict) else {},token if isinstance(token,str) else '',idempotency_key)

    def ai_tool_logs(self,u,limit=100):
        self.require_cap(u,'ai_config')
        limit=min(max(int(limit or 100),1),300)
        return {'items':self.rows('SELECT id,actor,tool,module,risk,args_summary,status,idempotency_key,result_summary,created,confirmed_at,executed_at FROM ai_tool_calls ORDER BY id DESC LIMIT ?',(limit,))}

    def ai_admin_update(self,u,d):
        self.require_cap(u,'ai_config')
        if isinstance(d,dict) and any(k in d for k in ('provider','base_url','model','api_key','api_key_env','api_key_ref','clear_api_key')):
            last=self.ai_config_update(u,d)
            if not any(k in d for k in ('enabled','daily_limit','staff_daily_limit')):
                return last
        enabled=1 if d.get('enabled') else 0
        daily=self._ai_limit(d.get('daily_limit'),30)
        staff=self._ai_limit(d.get('staff_daily_limit'),100)
        with self.tx() as c:
            c.execute('INSERT OR IGNORE INTO ai_settings(id,enabled,daily_limit,staff_daily_limit) VALUES(1,1,30,100)')
            c.execute('UPDATE ai_settings SET enabled=?,daily_limit=?,staff_daily_limit=?,updated_by=?,updated_at=? WHERE id=1',
                      (enabled,daily,staff,u,time.time()))
            c.execute('INSERT INTO audit(actor,target,type,delta,reason,ticket_id,created) VALUES(?,?,?,?,?,?,?)',
                      (u,0,'ai_config',None,f"AI 客服：{'开启' if enabled else '关闭'}；普通用户 {daily}/天，客服 {staff}/天",None,time.time()))
        return self.ai_admin_get(u)

    @staticmethod
    def _ai_limit(value,default):
        try:
            n=int(value)
        except (TypeError,ValueError):
            n=default
        return max(1,min(n,500))

    def ai_reload(self,u):
        self.require_cap(u,'ai_config')
        from .ai import reload_index
        reload_index()
        service_reloaded = self._ai_notify_reload()
        return {'ok':True,'service_reloaded':service_reloaded}

    # --- 所有者办公助手（本地版） -----------------------------------------
    def ai_office(self,u,q,mode='query'):
        self.require(self.is_owner(u),'仅平台所有者可使用办公助手',403)
        from . import office
        return office.answer(self,self.text(q,300,'问题'),'draft' if mode=='draft' else 'query')

    def ai_office_confirm(self,u,kind,target,role=None):
        self.require(self.is_owner(u),'仅平台所有者可执行',403)
        from . import office
        kind=str(kind or ''); target=int(target or 0); role=str(role or '')
        self.require(kind in ('role','disable','ban','revoke'),'未知操作')
        t=self.row('SELECT id,nickname,role,status FROM users WHERE id=?',(target,))
        self.require(t,'账号不存在',404)
        self.require(t['role']!='owner','所有者账号不能通过助手调整',403)
        self.require(target!=u,'不能对自己执行此操作',403)
        if kind=='ban':
            self.ban_user(u,target,True,'工作模式封禁')
            return {'ok':True,'message':'已封禁「%s」' % t['nickname']}
        now=time.time()
        with self.tx() as c:
            if kind=='role':
                self.require(role in ('user','support','admin','developer'),'目标角色无效')
                self.require(t['role']!=role,'角色没有变化')
                c.execute('UPDATE users SET role=? WHERE id=?',(role,target))
                c.execute('DELETE FROM sessions WHERE user_id=?',(target,))
                msg='已将「%s」调整为%s' % (t['nickname'],office.ROLE_LABELS.get(role,role))
            elif kind=='disable':
                c.execute("UPDATE users SET status='disabled' WHERE id=?",(target,))
                c.execute('DELETE FROM sessions WHERE user_id=?',(target,))
                c.execute("UPDATE products SET status='removed' WHERE seller_id=? AND status='available'",(target,))
                msg='已注销「%s」并撤销其所有会话' % t['nickname']
            else:
                c.execute('DELETE FROM sessions WHERE user_id=?',(target,))
                msg='已强制「%s」下线' % t['nickname']
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u,target,'ai_office_'+kind,msg,now))
        return {'ok':True,'message':msg}

    def ai_office_generate(self,u,prompt,count=5):
        self.require(self.is_owner(u),'仅平台所有者可生成演示商品',403)
        from . import office
        return {'items':office.generate(prompt,count),'mode':'rule'}

    def ai_office_publish(self,u,items):
        self.require(self.is_owner(u),'仅平台所有者可发布演示商品',403)
        from . import office
        clean=office.clean_items(items)
        self.require(clean,'商品数据不合法')
        now=time.time();ids=[]
        with self.tx() as c:
            for idx,item in enumerate(clean):
                data={'description':item['description'],'condition':item['condition'],'virtual':True,
                      'photos':[{'url':office.photo_for(item['category'],idx),'angle':'front'}]}
                pid=c.execute(
                    'INSERT INTO products(seller_id,title,category,price,delivery_fee,delivery,region,status,data,created) '
                    'VALUES(?,?,?,?,?,?,?,?,?,?)',
                    (u,item['title'],item['category'],item['price'],0,'pickup','校内面交','available',
                     json.dumps(data,ensure_ascii=False),now)).lastrowid
                ids.append(pid)
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u,None,'ai_office_publish','生成演示商品 %d 件' % len(ids),now))
        return {'ok':True,'count':len(ids),'ids':ids}

    # --- 工作模式：owner 工具注册表 ---------------------------------------
    def work_tools(self,u):
        self.require(self.is_owner(u),'仅平台所有者可使用工作模式',403)
        from . import work
        return {'tools':work.catalog()}

    def work_call(self,u,tool,args=None,token=None):
        self.require(self.is_owner(u),'仅平台所有者可使用工作模式',403)
        from . import work
        return work.call(self,u,str(tool or ''),args if isinstance(args,dict) else {},token)

    def work_chat(self,u,q):
        self.require(self.is_owner(u),'仅平台所有者可使用工作模式',403)
        from . import work
        return work.agent(self,u,self.text(q,500,'问题'))

    def work_confirm(self,u,token):
        self.require(self.is_owner(u),'仅平台所有者可使用工作模式',403)
        from . import work
        return work.confirm(self,u,str(token or ''))

    def check_conflict(self,u,t):
        if t.get('product_id'):
            pid=t['product_id']
            # 用 row 而不是 product()：商品可能已被硬删除，product() 会抛 404，
            # 让「审核这张工单」直接失败。商品没了不等于冲突消失，后面按
            # 订单 items 的 pid 继续查利益冲突。
            seller=self.row('SELECT seller_id FROM products WHERE id=?',(pid,))
            self.require(not seller or seller['seller_id']!=u,'不能审核自己发布商品的投诉',403)
            for order in self.rows('SELECT items FROM orders WHERE buyer_id=? OR seller_id=?',(u,u)):
                self.require(not any(p['id']==pid for p in json.loads(order['items'])),'该商品交易与你存在利益冲突，请交其他人员审核',403)
        if t.get('order_id'):
            order=self.row('SELECT buyer_id,seller_id FROM orders WHERE id=?',(t['order_id'],))
            self.require(u not in [order['buyer_id'],order['seller_id']],'不能审核自己的交易',403)

    def resolve_ticket(self,u,tid,d):
        self.staff(u);outcome=str(d.get('outcome','resolved'))
        if outcome=='refund':self.require_cap(u,'business_ops')
        t=self.ticket(u,tid);reason=self.text(d.get('reason'),1000,'处理依据')
        self.require(t['user_id']!=u,'不能审核自己提交的工单',403)
        self.check_conflict(u,t)
        with self.tx() as c:
            t=c.execute('SELECT * FROM tickets WHERE id=?',(tid,)).fetchone()
            if t['status']=='resolved':return {'ok':True}
            outcome=d.get('outcome','resolved');self.require(outcome in ['refund','reject','resolved','review','claim'],'处理方式无效')
            if outcome=='claim':c.execute("UPDATE tickets SET assignee=?,status='processing' WHERE id=?",(u,tid))
            elif outcome=='review':c.execute("UPDATE tickets SET assignee=?,status='review',reason=? WHERE id=?",(u,reason,tid))
            else:
                if t['order_id']:
                    r=c.execute('SELECT * FROM orders WHERE id=?',(t['order_id'],)).fetchone()
                    self.require(u not in [r['buyer_id'],r['seller_id']],'不能审核自己的交易',403)
                    if outcome=='refund':
                        self.require(t['type']=='refund' and r['status']=='disputed','只有争议退款工单可以退款')
                        amount=self.cents(d.get('amount',r['total']));self.require(0<amount<=r['total'],'退款不能超过订单金额')
                        self.journal(c,r['id'],'refund',amount)
                        settled=c.execute("SELECT amount FROM ledger WHERE order_id=? AND kind='settlement'",(r['id'],)).fetchone()
                        if settled:self.journal(c,r['id'],'settlement_reversal',min(amount,settled['amount']))
                        elif amount<r['total']:self.journal(c,r['id'],'settlement',r['total']-amount)
                        # 全额退款 = refunded；部分退款 = partial_refunded。老实现一律置 refunded，
                        # 于是「已退款」的订单账本上又挂着一笔「结算」，客户读账本一头雾水。
                        c.execute("UPDATE orders SET status=? WHERE id=?",('refunded' if amount>=r['total'] else 'partial_refunded',r['id']))
                        # Refunded physical items are NOT automatically offered again.
                        # 但求购撮合必须回滚，否则那条求购会永远停在「已成交」。
                        self.restore_want(c,r)
                        self.notify(c,r['buyer_id'],'refund_done',f'订单 #{r["id"]} 的退款工单已处理，模拟退款 ¥{amount/100:.2f}。',r['id'])
                        self.notify(c,r['seller_id'],'refund_done',f'订单 #{r["id"]} 已按工单结论处理并模拟退款 ¥{amount/100:.2f}。',r['id'])
                        for p in json.loads(r['items']):c.execute("UPDATE products SET status='removed' WHERE id=?",(p['id'],))
                    elif r['status']=='disputed' and t['type']=='refund':
                        prior='completed' if r['completed_at'] else 'awaiting_receipt' if r['handover_at'] else 'awaiting_handover' if r['delivered_at'] else 'paid'
                        c.execute('UPDATE orders SET status=? WHERE id=?',(prior,r['id']))
                c.execute("UPDATE tickets SET status='resolved',assignee=?,outcome=?,reason=? WHERE id=?",(u,outcome,reason,tid))
            c.execute('INSERT INTO audit(actor,type,reason,ticket_id,created) VALUES(?,?,?,?,?)',(u,'ticket_'+outcome,reason,tid,time.time()))
            if outcome not in ('claim','review'):
                # 工单结案/驳回后，绑定的在线客服会话一并结束：事情已有结论，
                # 会话继续挂着只会让用户在已处理完的事项上反复追问。
                room=c.execute("SELECT * FROM rooms WHERE support=1 AND ticket_id=? AND COALESCE(support_status,'open')='open'",(tid,)).fetchone()
                if room:self._close_support(c,dict(room),'ticket')
                self.notify(c,t['user_id'],'ticket_resolved',f'工单 #{tid} 已处理完成（{"退款" if outcome=="refund" else "结案" if outcome=="resolved" else "驳回"}），可到客服中心查看处理依据并申请复核。',t['order_id'],tid)
        return {'ok':True}

    def credit_action(self,u,target,delta,reason,tid,violation=None,dry_run=False):
        self.require_cap(u,'business_ops')
        self.require(u!=target,'不能处理自己的信誉');t=self.ticket(u,tid)
        # 方案 A：选了违规类型就按「基础分 + 金额阶梯」自动算建议扣分。
        # dry_run 只算不写（工单页「计算建议分」预览用）；正式提交若没手填 delta
        # 就用建议值。金额取工单关联订单的总额，没有订单则金额记 0。
        if violation:
            self.require(violation in VIOLATION_BASE,'违规类型无效')
            amount=self._ticket_amount(t)
            suggested=suggest_penalty(violation,amount)
            if dry_run:
                return {'suggested':suggested,'base':VIOLATION_BASE[violation],
                        'extra':suggested-VIOLATION_BASE[violation],'amount':amount,
                        'label':VIOLATION_LABEL[violation]}
            if delta is None:
                delta=-suggested
        self.text(reason,1000,'处罚/复核理由')
        self.require(type(delta) is int and -100<=delta<=100 and delta!=0,'分值变动无效')
        self.require(t['status']=='resolved','请先核实工单并记录处理结论')
        self.check_conflict(u,t)
        related=set()
        # 商品可能已下架甚至被删；不能因为查不到商品就让扣分整条失败。
        # 工单的 order_id 与提交人仍然能定位到处置对象。
        if t['product_id']:
            p=self.row('SELECT seller_id FROM products WHERE id=?',(t['product_id'],))
            if p:related.add(p['seller_id'])
        if t['order_id']:
            order=self.order(u,t['order_id']);related.update([order['buyer_id'],order['seller_id']])
            self.require(u not in related,'不能处理自己交易的信誉')
        if t['type']=='appeal' and delta>0:related.add(t['user_id'])
        self.require(target in related,'工单与该用户无处罚或复核关联')
        with self.tx() as c:
            self.require(c.execute('SELECT 1 FROM users WHERE id=?',(target,)).fetchone(),'用户不存在')
            self.require(not c.execute("SELECT 1 FROM audit WHERE target=? AND ticket_id=? AND type='credit'",(target,tid)).fetchone(),'该工单已处理过此用户信誉，请另行复核')
            c.execute('UPDATE users SET score=MAX(0,MIN(100,score+?)) WHERE id=?',(delta,target))
            c.execute('INSERT INTO audit(actor,target,type,delta,reason,ticket_id,created) VALUES(?,?,?,?,?,?,?)',(u,target,'credit',delta,reason,tid,time.time()))
            self.notify(c,target,'credit',f'你的信誉分有变动（{delta:+d} 分），可到客服中心查看处理依据并申诉。',None,tid)
        return self.profile(target)

    def _ticket_amount(self,t):
        if not t.get('order_id'):return 0
        o=self.row('SELECT total FROM orders WHERE id=?',(t['order_id'],))
        return o['total'] if o else 0

    def ban_user(self,u,target,banned,reason):
        """封禁 / 解封账号：比扣信誉分更硬的约束。封禁后账号立即下线、
        在售商品下架、无法登录或发起任何操作（鉴权层会拦）。
        仅平台管理员可操作，且不能封禁管理员或自己。

        封禁还必须处理在途订单：卖家被封后不可能再登录推进交付，
        原实现只下架商品，订单会永远卡在 paid / awaiting_handover，
        买家只能自己慢慢摸索售后入口。"""
        self.require_cap(u,'business_ops')
        self.require(u!=target,'不能封禁自己')
        self.text(reason,500,'封禁/解封理由')
        with self.tx() as c:
            user=c.execute('SELECT role,status FROM users WHERE id=?',(target,)).fetchone()
            self.require(user,'用户不存在',404)
            self.require(user['role'] != 'owner','所有者账号不能被封禁',403)
            self.require(user['role'] not in ('admin','developer'),'不能封禁管理员或开发者',403)
            now=time.time()
            if not banned:
                # 解封只针对「被封禁」的账号；注销过的账号不应被顺手复活。
                self.require(user['status']=='banned','该账号当前不是封禁状态，无法解封')
                c.execute("UPDATE users SET status='active' WHERE id=?",(target,))
            else:
                c.execute("UPDATE users SET status='banned' WHERE id=?",(target,))
                c.execute('DELETE FROM sessions WHERE user_id=?',(target,))
                c.execute("UPDATE products SET status='removed' WHERE seller_id=? AND status='available'",(target,))
                self._settle_banned_orders(c,target,now)
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',(u,target,'ban' if banned else 'unban',reason,now))
        return self.profile(target)

    def _settle_banned_orders(self,c,target,now):
        """封禁账号的在途订单：未付款的直接关闭，已付款但无法交付的转争议并替买家开工单。"""
        for r in c.execute("SELECT * FROM orders WHERE (buyer_id=? OR seller_id=?) AND status='awaiting_payment'",(target,target)).fetchall():
            c.execute("UPDATE orders SET status='cancelled' WHERE id=?",(r['id'],))
            restored=self.release(c,r);self.restore_want(c,r)
            # 被封禁的一方是卖家时商品不会再回在售，文案不能还说「释放回在售」（F-01）。
            self.notify(c,r['buyer_id'],'order_cancelled',f'订单 #{r["id"]} 因账号被处置已关闭，{self.stock_note(restored,len(json.loads(r["items"])))}',r['id'])
        for r in c.execute("SELECT * FROM orders WHERE seller_id=? AND status IN ('paid','awaiting_handover','awaiting_receipt')",(target,)).fetchall():
            c.execute("UPDATE orders SET status='disputed' WHERE id=?",(r['id'],))
            if not c.execute("SELECT 1 FROM tickets WHERE order_id=? AND type='refund' AND status NOT IN ('resolved','rejected')",(r['id'],)).fetchone():
                c.execute("INSERT INTO tickets(user_id,order_id,type,subject,body,status,created) VALUES(?,?,?,?,?,'open',?)",
                          (r['buyer_id'],r['id'],'refund',f'卖家账号被处置，订单 #{r["id"]} 待退款',
                           '该订单卖家账号已被平台处置，无法继续交付。系统已自动转争议，等待客服核实后处理退款。',now))
            self.notify(c,r['buyer_id'],'ticket_refund',f'订单 #{r["id"]} 卖家账号已被处置，已自动转入争议处理，客服会联系你核实退款。',r['id'])
        for r in c.execute("SELECT * FROM orders WHERE buyer_id=? AND status IN ('paid','awaiting_handover')",(target,)).fetchall():
            c.execute("UPDATE orders SET status='cancelled' WHERE id=?",(r['id'],));self.journal(c,r['id'],'refund',r['total'])
            restored=self.release(c,r);self.restore_want(c,r)
            self.notify(c,r['seller_id'],'order_cancelled',f'订单 #{r["id"]} 因买家账号被处置已取消，{self.stock_note(restored,len(json.loads(r["items"])))}',r['id'])

    def credit_history(self,u):
        # kind 区分「分」与「星」：前端按单位展示，避免把 +1 星读成 +1 分。
        return self.rows("SELECT type kind,delta,reason,ticket_id,created FROM audit WHERE target=? AND type IN ('credit','stars') ORDER BY id DESC",(u,))

    def adjust_stars(self,u,target,delta,reason):
        """管理员直接调整用户星级（±1 / ±2）。星级 = 好评成长 + 管理员调整累计，
        每次调整写入 audit 并在用户「信誉与申诉」页可见；分数红线仍独立决定能否发布。

        审计里记的是**实际生效的星级变化**：已到 7 星时 +2 只记 +1，
        这样「+2 再 -2」能准确回到原值，不会因为封顶丢掉溢出量。"""
        self.require_cap(u,'business_ops')
        self.require(u!=target,'不能调整自己的星级')
        self.require(type(delta) is int and delta in (-2,-1,1,2),'星级调整需为 -2、-1、+1 或 +2')
        self.text(reason,500,'调整理由')
        cur=self.credit_badge(target)['stars']
        applied=max(1,min(7,cur+delta))-cur
        self.require(applied!=0,f'当前已 {cur} 星，{"不能再升" if delta>0 else "不能再降"}')
        with self.tx() as c:
            t=c.execute('SELECT role FROM users WHERE id=?',(target,)).fetchone()
            self.require(t,'用户不存在',404)
            self.require(t['role'] not in ('admin','developer'),'不能调整管理员或开发者的星级',403)
            c.execute("INSERT INTO audit(actor,target,type,delta,reason,created) VALUES(?,?,?,?,?,?)",(u,target,'stars',applied,reason,time.time()))
            self.notify(c,target,'credit',f'管理员将你的信誉星级调整 {applied:+d} 星：{reason}')
        return self.credit_badge(target)

    def audit_log(self,u,kind='',actor=None,since=None,until=None,limit=200):
        """操作审计查询：严格限定管理员、开发者与平台所有者访问，严禁客服与普通用户越权调用。"""
        self.require_cap(u,'audit_view')
        limit=max(1,min(int(limit or 200),1000))
        where,args=[],[]
        if actor:
            where.append('a.actor=?');args.append(int(actor))
        if kind:
            where.append('a.type=?');args.append(str(kind))
        if since:
            where.append('a.created>=?');args.append(float(since))
        if until:
            where.append('a.created<=?');args.append(float(until))
        sql=('SELECT a.id,a.actor,a.target,a.type,a.delta,a.reason,a.ticket_id,a.created,'
             'u.nickname actor_name FROM audit a LEFT JOIN users u ON u.id=a.actor')
        if where:sql+=' WHERE '+' AND '.join(where)
        sql+=' ORDER BY a.id DESC LIMIT ?';args.append(limit)
        return self.rows(sql,tuple(args))

    @classmethod
    def redact_pii(cls,value):
        """对导出文本中的 11 位大陆手机号与邮箱做二次正则脱敏兜底。"""
        import re
        text='' if value is None else str(value)
        text=re.sub(r'(?<!\d)(1[3-9]\d{9})(?!\d)',lambda m:cls.mask_phone(m.group(1)),text)
        text=re.sub(r'([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,})',lambda m:cls.mask_phone(m.group(1)),text)
        return text

    @staticmethod
    def _csv_cell(value):
        """CSV 单元格转义。

        加 BOM 只解决中文乱码；理由/昵称里以 = + - @ 或前导制表符/回车开头的文本会被 Excel/WPS
        当成公式执行（CSV 注入）。这里统一前置单引号，同时防御前导空白绕过。
        """
        if type(value) in (int,float):return value
        text='' if value is None else str(value)
        return "'"+text if (text.startswith(('=','+','-','@','\t','\r')) or text.lstrip().startswith(('=','+','-','@'))) else text

    def audit_csv(self,u,**kw):
        """导出审计 CSV：仅管理员及以上可导，自动记录导出审计并对理由字段二次脱敏。"""
        import csv, io, datetime
        self.require_cap(u,'audit_view')
        rows=self.audit_log(u,limit=1000,**kw)
        summary_parts=[]
        if kw.get('kind'):summary_parts.append(f"类型={kw['kind']}")
        if kw.get('actor'):summary_parts.append(f"操作人={kw['actor']}")
        if kw.get('since'):summary_parts.append(f"起始={kw['since']}")
        if kw.get('until'):summary_parts.append(f"截止={kw['until']}")
        filter_note='、'.join(summary_parts) if summary_parts else '全量筛选'
        with self.tx() as c:
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u,u,'audit_export',f'导出审计流水（{filter_note}），共 {len(rows)} 条',time.time()))
        buffer=io.StringIO(newline='')
        writer=csv.writer(buffer)
        writer.writerow(['编号','时间','操作人','操作人昵称','类型','对象用户','分值','理由','工单'])
        for r in rows:
            stamp=datetime.datetime.fromtimestamp(r['created']).strftime('%Y-%m-%d %H:%M:%S') if r['created'] else ''
            safe_reason=self.redact_pii(r['reason'] or '')
            writer.writerow([self._csv_cell(r['id']),self._csv_cell(stamp),self._csv_cell(r['actor']),
                             self._csv_cell(r.get('actor_name') or ''),self._csv_cell(r['type']),
                             self._csv_cell(r['target'] or ''),self._csv_cell(r['delta'] if r['delta'] is not None else ''),
                             self._csv_cell(safe_reason),self._csv_cell(r['ticket_id'] or '')])
        return ('\ufeff'+buffer.getvalue()).encode('utf-8')

    @staticmethod
    def mask_phone(phone):
        """账号脱敏。工作台不需要完整账号就能干活；
        真需要联系当事人时再走单独的高敏流程。

        账号现在可能是手机号或邮箱，两者脱敏方式不同：
        手机号保留前 3 位与后 4 位；邮箱保留用户名前 2 位 + 完整域名
        （域名本身不指向个人，保留它才能判断是不是校内邮箱）。"""
        phone=str(phone or '')
        if '@' in phone:
            name,_,domain=phone.partition('@')
            if not domain:return ''
            return (name[:2] if len(name)>2 else name[:1])+'***@'+domain
        return phone[:3]+'****'+phone[-4:] if len(phone)>=7 else ''

    def dossier(self,u,target):
        """用户档案：把「这个人是谁、有没有前科、现在什么状态」集中到一屏，
        不用在工单、商品、审计三处来回翻。

        仅平台管理员与开发者可查（2026-10-18 由「客服及以上」收窄：档案聚合了
        订单、评论、帖子、评价、求购等账号全部痕迹，属于最高敏的只读入口，
        客服的日常工作只需要工单队列与商品处置，用不到全量档案）。
        且**每次查阅都写一条审计**——查档案本身就是高敏操作，
        必须能回答「谁在什么时候看了谁」。

        与 /api/profile 的区别：那个是给所有人看的公开主页（已收敛掉 role/status），
        这个只在服务端开放，可以带 role、status、脱敏手机号和订单。

        聊天正文不在档案里：私聊是双向私密内容，管理端走 flagged_content
        的审核入口按需查看，不随档案整包带出。
        """
        self.require_cap(u,'business_ops');target=int(target)
        user=self.profile(target)
        now=time.time()
        with self.tx() as c:
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',(u,target,'dossier_view','查阅用户档案',now))
        phone=self.row('SELECT phone FROM users WHERE id=?',(target,))
        orders=self.rows('SELECT id,buyer_id,seller_id,status,total,created FROM orders WHERE buyer_id=? OR seller_id=? ORDER BY id DESC LIMIT 50',(target,target))
        for o in orders:o['role']='buyer' if o['buyer_id']==target else 'seller'
        return {
            'user':user,
            'phone':self.mask_phone(phone['phone'] if phone else ''),
            'orders':orders,
            'products':self.my_products(target),
            'tickets':self.rows('SELECT id,type,subject,status,order_id,product_id,created FROM tickets WHERE user_id=? ORDER BY id DESC LIMIT 50',(target,)),
            # 账号的社区与交易痕迹：评论、帖子、发出的评价、发布的求购。
            # 评论连帖子一起取，前端才能点回原帖；金额类字段保持整数分。
            'comments':self.rows('SELECT c.id,c.post_id,c.body,c.created,p.topic FROM comments c JOIN posts p ON p.id=c.post_id WHERE c.user_id=? ORDER BY c.id DESC LIMIT 50',(target,)),
            'posts':self.rows('SELECT id,topic,body,created,removed FROM posts WHERE user_id=? ORDER BY id DESC LIMIT 50',(target,)),
            'reviews':self.rows('SELECT id,order_id,rating,body,created FROM reviews WHERE user_id=? ORDER BY id DESC LIMIT 50',(target,)),
            'wants':self.rows('SELECT id,keyword,budget,status,created FROM wants WHERE user_id=? ORDER BY id DESC LIMIT 50',(target,)),
            'audit':self.rows('SELECT id,actor,target,type,delta,reason,ticket_id,created FROM audit WHERE target=? ORDER BY id DESC LIMIT 100',(target,)),
            'served_by':u,
        }

    def review(self,u,oid,rating,body):
        o=self.order(u,oid);self.require(o['status']=='completed' and u in [o['buyer_id'],o['seller_id']],'完成真实有效订单后才能评价')
        self.require(type(rating) is int and 1<=rating<=5,'评分需1至5分')
        with self.tx() as c:
            existing=c.execute('SELECT rating FROM reviews WHERE order_id=? AND user_id=?',(oid,u)).fetchone()
            c.execute('INSERT INTO reviews(order_id,user_id,rating,body,created) VALUES(?,?,?,?,?) ON CONFLICT(order_id,user_id) DO UPDATE SET rating=excluded.rating,body=excluded.body',(oid,u,rating,self.text(body,500,'评价'),time.time()))
            # 好评成交自动加分（方案 A）：4–5 星给「被评价方」+1。
            # 只有「从没评过」或「从差评改成好评」时加——重复好评、好评改好评
            # 都不重复加；好评改差评不回扣（已发的分不追回，规则从简）。
            if rating>=GOOD_REVIEW and (not existing or existing['rating']<GOOD_REVIEW):
                ratee=o['seller_id'] if u==o['buyer_id'] else o['buyer_id']
                self._award_good_review(c,ratee,oid,rating)
        return {'ok':True,'simulation':True}

    def _award_good_review(self,c,target,oid,rating):
        """好评加分的落库：查日/月上限 → 加分 → 写审计（actor=0 表示系统）→ 通知。

        上限是按「自动好评加分」单独计的（reason 前缀区分），不把管理员
        手工加分算进来——申诉成功那种 +分 不该占用好评的名额。
        """
        now=time.time()
        day=day_start(now);month=month_start(now)
        q=c.execute("SELECT COUNT(*) n FROM audit WHERE target=? AND type='credit' AND delta>0 AND reason LIKE ? AND created>=?",(target,AWARD_REASON_PREFIX+'%',day)).fetchone()['n']
        if q>=AWARD_DAILY_CAP:return
        m=c.execute("SELECT COUNT(*) n FROM audit WHERE target=? AND type='credit' AND delta>0 AND reason LIKE ? AND created>=?",(target,AWARD_REASON_PREFIX+'%',month)).fetchone()['n']
        if m>=AWARD_MONTHLY_CAP:return
        reason=f'{AWARD_REASON_PREFIX}（订单 #{oid} · {rating} 星）'
        c.execute('UPDATE users SET score=MIN(100,score+?) WHERE id=?',(AWARD_PER_REVIEW,target))
        c.execute("INSERT INTO audit(actor,target,type,delta,reason,created) VALUES(?,?,?,?,?,?)",(0,target,'credit',AWARD_PER_REVIEW,reason,now))
        self.notify(c,target,'credit',f'你因订单 #{oid} 获得好评，信誉分 +{AWARD_PER_REVIEW}。')

