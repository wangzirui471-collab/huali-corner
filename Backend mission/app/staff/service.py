"""人员与权限：平台侧账号（客服 / 管理员）的创建、停用、重置与下线。

与 support/service.py 的分工：
    support  —— 面向**普通用户**的处置（封禁、信誉、工单）；
    staff    —— 面向**平台自己人**的授权（建号、停用、重置、踢会话）。

这个区分是必要的：封禁（ban）是「这个人违规了」，停用（disabled）是
「这个客服不在岗了 / 离职了」。用封禁去处理离职是一种语义污染——
它会触发下架全部商品、关闭在途订单那一整套买家保护流程，
而离职客服的账号里根本没有商品和订单。
"""
import secrets
import time

from ..core.errors import ValidationMixin

ROLE_NAMES = {'user': '普通用户', 'support': '客服', 'admin': '平台管理员', 'developer': '开发者', 'owner': '平台所有者'}
STAFF_ROLES = ('support', 'admin', 'developer', 'owner')


class StaffService(ValidationMixin):

    def _require_manageable_staff_target(self, u, target_role, actor_role=None):
        """管理层级保护：所有者账号只能由运维在数据库调整；不得操作同级或更高等级运营账号。"""
        self.require(target_role != 'owner', '所有者账号只能由运维在数据库调整，后台不可停用或重置', 403)
        actor_role = actor_role if actor_role is not None else self.role_of(u)
        self.require(self.ROLE_RANK.get(target_role, 99) < self.ROLE_RANK.get(actor_role, -1),
                     '不能操作同级或更高等级运营账号', 403)

    def staff_accounts(self, u):
        """运营账号清单。仅管理员及以上可看，手机号默认在服务端脱敏，绝不直发 11 位明文。"""
        self.require_cap(u,'staff_manage')
        now = time.time()
        rows = self.rows(
            """SELECT u.id,u.phone,u.nickname,u.role,u.status,u.last_login,
                      (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires>?) sessions
               FROM users u WHERE u.role IN ('support','admin','developer','owner') ORDER BY u.role DESC, u.id""",
            (now,))
        for r in rows:
            r['phone'] = self.mask_phone(r['phone'])
            r['phone_masked'] = True
            r['role_name'] = ROLE_NAMES.get(r['role'], r['role'])
            r['online'] = bool(r['sessions'])
        return rows

    def all_accounts(self, u, q=''):
        """全量账号清单：所有注册用户，支持按昵称检索（手机号不参与模糊匹配，避免借检索旁路探测号码），
        返回结果服务端默认脱敏手机号；查看完整手机号走显式审计接口。"""
        self.require_cap(u,'staff_manage')
        now = time.time()
        needle = str(q or '').strip()
        # 转义 LIKE 通配符（! 作 ESCAPE 字符，SQLite / MySQL 通用），避免 q=% 或 q=_ 扩大结果集。
        kw = '%' + needle.replace('!', '!!').replace('%', '!%').replace('_', '!_') + '%'
        rows = self.rows(
            """SELECT u.id,u.phone,u.nickname,u.college,u.score,u.role,u.status,u.last_login,
                      (SELECT COUNT(*) FROM sessions s WHERE s.user_id=u.id AND s.expires>?) sessions
               FROM users u
               WHERE (?='' OR u.nickname LIKE ? ESCAPE '!')
               ORDER BY u.id DESC LIMIT 300""",
            (now, needle, kw))
        for r in rows:
            r['phone'] = self.mask_phone(r['phone'])
            r['phone_masked'] = True
            r['role_name'] = ROLE_NAMES.get(r['role'], r['role'])
            r['online'] = bool(r['sessions'])
        return rows

    def reveal_account_phone(self, u, target, reason=''):
        """显式查看完整手机号（高敏操作）：仅管理员及以上可调用，强制落库敏感查看审计日志。"""
        self.require_cap(u,'sensitive_phone_view')
        target = int(target)
        row = self.row('SELECT id,phone,nickname,role FROM users WHERE id=?', (target,))
        self.require(row, '账号不存在', 404)
        note = str(reason or '').strip()[:120] or '后台核验查看完整联系方式'
        masked = self.mask_phone(row['phone'])
        with self.tx() as c:
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (u, target, 'sensitive_phone_view', f'查看完整手机号（{masked}）：{note}', time.time()),
            )
        return {
            'id': row['id'],
            'nickname': row['nickname'],
            'phone': row['phone'],
            'masked_phone': masked,
            'audited': True,
        }

    def create_staff(self, u, d):
        """新建客服或管理员账号。

        口令由管理员当场设定（不用随机生成再想办法传出去——那样只能贴在聊天里）。
        恢复码仍然返回一次，让当事人自己保存：否则忘了密码又得找管理员重置。
        """
        self.require_cap(u,'staff_manage')
        role = d.get('role') or 'support'
        self.require(role in ('support', 'admin', 'developer'), '角色只能是客服（support）、管理员（admin）或开发者（developer）；所有者只能由运维在数据库设置')
        if self.role_of(u) not in ('developer', 'owner'):
            self.require(role == 'support', '只有开发者可以创建管理员或开发者账号', 403)
        phone = self._phone(d.get('phone'))
        password = self._password(d.get('password'))
        nickname = self.text(d.get('nickname'), 24, '昵称')
        salt, digest, rounds, recovery_digest, recovery = self._new_credential(password)
        with self.tx() as c:
            self.require(not c.execute('SELECT 1 FROM users WHERE phone=?', (phone,)).fetchone(),
                         '此账号已注册，请直接调整其角色', 409)
            uid = c.execute(
                "INSERT INTO users(phone,nickname,role,college,status) VALUES(?,?,?,'计算机工程学院','active')",
                (phone, nickname, role)).lastrowid
            c.execute('INSERT INTO password_credentials VALUES(?,?,?,?,?)',
                      (uid, salt, digest, rounds, recovery_digest))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, uid, 'staff_create', f'创建{ROLE_NAMES[role]}账号「{nickname}」', time.time()))
        return {'id': uid, 'phone': phone, 'role': role, 'recovery_code': recovery}

    def set_staff_status(self, u, target, status):
        """停用 / 启用运营账号。

        停用而不是封禁：账号不再能登录，但不动它在其他表里的痕迹（审计、工单记录）。
        停用会立刻删除它的全部会话——「你被停用了」这句话必须当场生效，
        否则对方还能拿着现有令牌继续操作到令牌过期（最长 7 天）。
        """
        self.require_cap(u,'staff_manage')
        target = int(target)
        self.require(status in ('active', 'disabled'), '状态只能是 active（启用）或 disabled（停用）')
        self.require(target != u, '不能停用自己的账号；需要交出权限请让另一位管理员操作')
        actor_role = self.role_of(u)
        with self.tx() as c:
            user = c.execute('SELECT id,role,nickname,status FROM users WHERE id=?', (target,)).fetchone()
            self.require(user, '账号不存在', 404)
            self.require(user['role'] in STAFF_ROLES, '这里只管理客服与管理员账号；普通用户请到用户分区处理', 400)
            self._require_manageable_staff_target(u, user['role'], actor_role)
            # 不需要额外的「最后一个管理员」保护：操作者自己必须是在岗管理员，
            # 且不能停用自己，所以「停用之后一个管理员都不剩」只可能发生在
            # 停用自己时——那条上面已经拦掉了。写一个永远为真的检查只会误导后人。
            now = time.time()
            c.execute('UPDATE users SET status=? WHERE id=?', (status, target))
            if status == 'disabled':
                c.execute('DELETE FROM sessions WHERE user_id=?', (target,))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, target, 'staff_disable' if status == 'disabled' else 'staff_enable',
                       f'{"停用" if status == "disabled" else "启用"}{ROLE_NAMES[user["role"]]}账号「{user["nickname"]}」', now))
        return self.profile(target)

    def reset_staff_password(self, u, target):
        """重置运营账号口令，并踢掉它的全部会话。

        返回的临时口令只在这里出现一次，服务端不存明文——存了就等于
        「管理员随时能看到别人的密码」，那是比忘记密码更严重的问题。
        """
        self.require_cap(u,'staff_manage')
        target = int(target)
        self.require(target != u, '重置自己的密码请走「我的 → 修改密码」，那里需要验证原密码')
        actor_role = self.role_of(u)
        user = self.profile(target)
        self.require(user['role'] in STAFF_ROLES, '这里只重置客服与管理员账号；普通用户请用恢复码自助找回', 400)
        self._require_manageable_staff_target(u, user['role'], actor_role)
        temp = secrets.token_urlsafe(9)          # 12 个字符，满足 6 位下限
        self._password(temp)
        salt, digest, rounds, recovery_digest, recovery = self._new_credential(temp)
        with self.tx() as c:
            row = c.execute('SELECT role,phone,nickname FROM users WHERE id=?', (target,)).fetchone()
            self.require(row, '账号不存在', 404)
            self.require(row['role'] in STAFF_ROLES, '这里只重置客服与管理员账号；普通用户请用恢复码自助找回', 400)
            self._require_manageable_staff_target(u, row['role'], actor_role)
            c.execute('UPDATE password_credentials SET salt=?,digest=?,rounds=?,recovery_digest=? WHERE user_id=?',
                      (salt, digest, rounds, recovery_digest, target))
            c.execute('DELETE FROM sessions WHERE user_id=?', (target,))
            c.execute('DELETE FROM auth_attempts WHERE phone=?', (row['phone'],))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, target, 'staff_password_reset',
                       f'重置{ROLE_NAMES[row["role"]]}账号「{row["nickname"]}」的密码', time.time()))
        return {'password': temp, 'recovery_code': recovery}

    def revoke_sessions(self, u, target):
        """强制下线：删掉该账号的全部会话，它在任何设备上都需要重新登录。

        这是「封禁」之外缺的那一档：盗号、手机丢在教室、正在群里刷广告——
        封号会下架他全部商品、关掉在途订单，太重；踢下线刚好。
        """
        self.staff(u)
        target = int(target)
        self.require(target != u, '要退出自己的登录请使用「退出」按钮')
        actor_role = self.role_of(u)
        user = self.profile(target)
        if user['role'] in STAFF_ROLES:
            # 踢同事下线等于中断他正在做的处置，必须管理员及以上决定，且同样遵守层级保护。
            self.require(self.is_admin(u), '只有平台管理员或开发者可以强制下线客服/管理员账号', 403)
            self._require_manageable_staff_target(u, user['role'], actor_role)
        with self.tx() as c:
            row = c.execute('SELECT role,nickname FROM users WHERE id=?', (target,)).fetchone()
            self.require(row, '账号不存在', 404)
            if row['role'] in STAFF_ROLES:
                self.require(self.is_admin(u), '只有平台管理员或开发者可以强制下线客服/管理员账号', 403)
                self._require_manageable_staff_target(u, row['role'], actor_role)
            count = c.execute('SELECT COUNT(*) n FROM sessions WHERE user_id=?', (target,)).fetchone()['n']
            c.execute('DELETE FROM sessions WHERE user_id=?', (target,))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, target, 'session_revoke', f'强制下线「{row["nickname"]}」，注销 {count} 个会话', time.time()))
        return {'revoked': count}

    def change_role(self, u, d):
        """调整某个账号的角色等级。四级权限的分权核心。

        规则（与 AccountService.ROLE_RANK 对齐，rank 越小权限越低）：
          - 只有管理员(2)或开发者(3)能调角色；
          - 只能授予**严格低于自己**的角色：管理员只能设/废客服、把客服降回普通用户，
            开发者可以任命/降级管理员（以及客服、用户）；
          - 开发者额外可以晋升他人为开发者（交付最高权限）；
          - 不能调整自己，也不能调整同级或更高级的账号；
          - 降级一名开发者前，必须保证还剩至少一名开发者在岗，避免锁死最高权限。
        改权立即生效：踢掉目标全部会话，避免对方拿着旧令牌继续以旧身份操作。
        """
        self.require_cap(u,'staff_manage')
        target = int(d['target'])
        new_role = d.get('role')
        self.require(new_role in self.ROLE_RANK, '未知角色', 400)
        self.require(new_role != 'owner', '所有者只能由运维在数据库设置，不能通过后台任命', 403)
        self.require(target != u, '不能调整自己的角色；请让另一位开发者操作', 403)
        actor = self.profile(u); a_rank = self.ROLE_RANK[actor['role']]
        t = self.profile(target); t_rank = self.ROLE_RANK[t['role']]
        self.require(t['role'] != 'owner', '所有者账号不能被后台降级', 403)
        n_rank = self.ROLE_RANK[new_role]
        if a_rank == 2:
            self.require(new_role in ('user', 'support'), '管理员只能设置或废除客服', 403)
        else:
            self.require(n_rank < a_rank or new_role == 'developer', '只能授予低于自己的角色', 403)
        self.require(t_rank < a_rank or (a_rank == 3 and t_rank == 3), '不能调整同级或更高等级的账号', 403)
        with self.tx() as c:
            if t['role'] == 'developer' and new_role != 'developer':
                devs = c.execute("SELECT COUNT(*) n FROM users WHERE role='developer' AND status='active'", ()).fetchone()['n']
                self.require(devs > 1, '至少保留一名开发者在岗', 403)
            c.execute('UPDATE users SET role=? WHERE id=?', (new_role, target))
            c.execute('DELETE FROM sessions WHERE user_id=?', (target,))
            c.execute('INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                      (u, target, 'role_change',
                       f'将「{t["nickname"]}」从{ROLE_NAMES.get(t["role"], t["role"])}调整为{ROLE_NAMES.get(new_role, new_role)}',
                       time.time()))
        return {'ok': True}
