'use strict';
// 事件层 · 登录、注册、恢复码、改密码、退出、个人资料
//
// 派生路径（按 `state.config.auth_mode` 决定）
// -----------------------------------------
//   'demo'        — 公开演示版，无登录态；本文件不参与。
//   'password'    — 旧路径：把 password 直接 POST 给服务端，服务端
//                   用 CPython 的 hashlib.pbkdf2_hmac 派生。
//                   仅本地 8081（server.py）使用。
//   'client_kdf'  — 浏览器先用 SubtleCrypto 算出 600k 轮 PBKDF2
//                   digest，再把 {phone, salt, rounds, digest} 提交；
//                   让 Workers 免费计划 10ms CPU 也能扛。
//                   何时走这条：state.config.auth_mode === 'client_kdf'。
// 详见 `core/pbkdf2.js` 顶部注释。

import { $, e, toast } from '../core/dom.js';
import { state } from '../core/state.js';
import { api } from '../core/http.js';
import { go, render } from '../core/nav.js';
import { confirmDialog, modal, closeModal } from '../core/shell.js';
import { field } from '../components/forms.js';
import { compressImage } from '../core/image-compress.js';
import { money } from '../core/format.js';
import { loginModal, trialLoginModal, changePasswordModal, recoveryNotice, setLogin, clearAccount } from '../auth/login.js';
import { pbkdf2Hex, randomSaltHex } from '../core/pbkdf2.js';

async function digestWith(password, saltHex, rounds){
  // 把派生失败（浏览器不支持 / 轮数超限等）翻译成中文，避免堆栈吓到试用用户。
  try {
    return await pbkdf2Hex(password, saltHex, rounds);
  } catch (err) {
    throw new Error('口令派生失败：' + (err && err.message ? err.message : '请刷新页面或换浏览器重试'));
  }
}

export const clicks = {
  login: () => loginModal(),
  'trial-auth-mode': b => trialLoginModal(b.dataset.value),
  'change-password': () => changePasswordModal(),

  // 本地模拟验证码：直接回填到输入框，不发送短信。
  // 仅 'password' 模式用得到；'client_kdf' 模式没有验证码流程。
  code: async () => {
    const phone = $('[name=phone]').value, c = await api('/auth/code', {phone});
    $('[name=code]').value = c.demo_code;
    $('#code-hint').textContent = '本地测试验证码：'+c.demo_code+'（不会发短信）';
  },

  'demo-login': async b => {
    b.disabled = true;
    const phone = b.dataset.value, c = await api('/auth/code', {phone});
    await setLogin(await api('/auth/login', {phone, code:c.demo_code}));
  },

  // 管理员/客服账号由运营者单独建立（manage_trial.py 或 HUALI_ADMIN_* 环境变量），
  // 登录页不再提供固定号码 + 固定口令的一键入口——仓库是公开的，
  // 那等于对外发布一个可用的管理员密码。

  logout: async () => {
    try { await api('/auth/logout', {}); }
    finally { clearAccount(); go('home'); }
  },

  deactivate: async () => {
    if (!await confirmDialog('注销后账号立即下线、在售商品全部下架、无法再登录；订单、工单与信誉记录会保留以便追溯。有未完成订单或未结案工单时无法注销。确认注销账号？', {title:'确认注销账号', okText:'确认注销', danger:true})) return;
    await api('/auth/deactivate', {});
    clearAccount();
    toast('账号已注销');
    go('home');
  },

  'copy-recovery': async () => {
    await navigator.clipboard.writeText($('#recovery-code').textContent);
    toast('已复制，请私下保存');
  },

  'campus-verify': async () => {
    const st = await api('/verify/campus');
    if (st.verified) {
      modal(`<h2>在校生身份已核验</h2><p class="muted">你的主页与发布的全部商品均已点亮「已认证在校生」徽章，交易可信度更高。</p><div class="dialog-actions"><button type="button" class="btn primary" data-action="close-modal">我知道了</button></div>`);
      return;
    }
    if (st.pending) {
      modal(`<h2>认证申请审核中</h2><p class="muted">你的在校生认证工单 #${st.ticket?.id || ''} 正在等待客服核验，结果会通过站内通知发送给你。</p><div class="dialog-actions"><button type="button" class="btn primary" data-action="close-modal">好的</button></div>`);
      return;
    }
    modal(`<h2>申请在校生身份核验</h2>
      <p class="muted">通过审核后点亮「已认证在校生」专属徽章。仅用于校内身份核验，上传证件照片时请遮盖身份证号等敏感信息。</p>
      ${state.config?.platform_pro ? `<form id="email-verify">
        <label class="field">校园邮箱<input name="email" type="email" placeholder="请输入高校邮箱" required maxlength="254"></label>
        <div class="ops-tools"><input name="code" inputmode="numeric" aria-label="邮箱验证码" placeholder="6 位验证码" autocomplete="one-time-code" required pattern="[0-9]{6}">
        <button type="button" class="btn secondary" data-action="email-send">发送验证码</button></div>
        <p role="status"></p><button class="btn primary full">验证校园邮箱</button>
      </form><h3>或申请人工审核</h3>` : ''}
      <form id="campus-verify-form">
        ${field('学院、班级或学号后四位说明 *', 'student_hint', 'text', '', 'required maxlength="80" placeholder="例如：计算机工程学院 23计科2班 学号尾号 0418"')}
        ${field('校园邮箱（选填）', 'campus_email', 'email', '', 'maxlength="80" placeholder="可选填写学校邮箱加速审核"')}
        <label class="field"><span>打码学生证 / 校园卡 / 教务截图（选填，仅审核客服可见）</span><input type="file" name="proof_file" accept="image/jpeg,image/png,image/webp"><small>图片仅用于人工核验。</small></label>
        <button class="btn primary full">提交核验申请</button>
      </form>`);
  },

  'my-follows': async () => {
    const list = await api('/follows');
    modal(`<h2>我关注的校园卖家 <small>${list.length} 人</small></h2>
      <p class="muted">对方上架新闲置时，系统会自动在消息通知里提醒你。</p>
      ${list.length ? `<div class="follows-list">${list.map(s => `<div class="follow-row">
        <a href="/profile/${s.seller_id}" data-go="profile/${s.seller_id}" class="follow-main">
          <b>${e(s.nickname)}${s.campus_verified?'<span class="campus-badge is-verified">已认证</span>':''}</b>
          <small>${e(s.college)} · 在售 ${s.available_count} 件${s.latest_product?` · 最新：${e(s.latest_product.title)}`:''}</small>
        </a>
        <button type="button" class="btn ghost sm" data-action="toggle-follow" data-id="${s.seller_id}" data-on="false">取关</button>
      </div>`).join('')}</div>` : '<p class="muted">还没有关注任何同学。在商品详情或同学主页点「+ 关注」即可追踪毕业清仓与教材上新。</p>'}`);
  },

  'my-blocks': async () => {
    const list = await api('/blocks');
    modal(`<h2>黑名单管理 <small>${list.length} 人</small></h2>
      <p class="muted">被拉黑同学的商品、社区帖子、评论都会自动隐藏，且双方无法互发私信。随时可以解除拉黑。</p>
      ${list.length ? `<div class="follows-list">${list.map(b => `<div class="follow-row">
        <div class="follow-main"><b>${e(b.nickname)}</b><small>${e(b.college || '华立学院')}</small></div>
        <button type="button" class="btn secondary sm" data-action="unblock-user" data-id="${b.id}">解除拉黑</button>
      </div>`).join('')}</div>` : '<p class="muted">当前黑名单为空。</p>'}`);
  },

  'unblock-user': async (b, id) => {
    await api('/block', { target: id, enabled: false });
    toast('已解除拉黑，对方内容现已恢复可见');
    clicks['my-blocks']();
  },

  'my-wants': async () => {
    const list = await api('/my-wants');
    modal(`<h2>我的求购清单 <small>${list.length} 条</small></h2>
      <p class="muted">如果已经买到想要的物品，请点击「已买到 · 关闭」停止继续推送新品匹配通知。</p>
      ${list.length ? `<div class="follows-list">${list.map(w => `<div class="follow-row">
        <div class="follow-main">
          <b>求购「${e(w.keyword)}」 · 预算 ¥${money(w.budget)}</b>
          <small>状态：${w.status === 'open' ? '寻找中（有新品自动提醒）' : (w.status === 'matched' ? '已撮合成交' : '已关闭')}</small>
        </div>
        ${w.status === 'open' ? `<button type="button" class="btn secondary sm" data-action="close-my-want" data-id="${w.id}">已买到 · 关闭</button>` : ''}
      </div>`).join('')}</div>` : '<p class="muted">你还没有发布过求购单。</p>'}`);
  },

  'close-my-want': async (b, id) => {
    await api('/want/close', { id });
    toast('求购单已关闭，不再推送新品提醒');
    clicks['my-wants']();
  },

  'notify-prefs': async () => {
    const p = await api('/notify/prefs');
    modal(`<h2>消息与站外提醒偏好</h2>
      <p class="muted">配置你的提醒偏好与常用校园邮箱；站内通知实时推送，站外邮件/订阅推送将在校园服务通道启用后自动生效。</p>
      <form id="notify-prefs-form">
        ${field('常用校园邮箱（选填）', 'email', 'email', p.email || '', 'maxlength="80" placeholder="例如：yourname@huali.edu.cn"')}
        <div class="bundle-box">
          <label class="bundle-check"><input type="checkbox" name="email_enabled" value="1"${p.email_enabled ? ' checked' : ''}><span>允许向上述邮箱发送重要交易与降价提醒</span></label>
          <label class="bundle-check"><input type="checkbox" name="price_drop" value="1"${p.price_drop ? ' checked' : ''}><span>收藏商品降价提醒</span></label>
          <label class="bundle-check"><input type="checkbox" name="qa_reply" value="1"${p.qa_reply ? ' checked' : ''}><span>公开提问与卖家回复提醒</span></label>
          <label class="bundle-check"><input type="checkbox" name="handover" value="1"${p.handover ? ' checked' : ''}><span>面交前 30 分钟准时赴约提醒</span></label>
        </div>
        <button class="btn primary full">保存提醒偏好</button>
      </form>`);
  }
};

function roundsFromConfig(){
  // 新凭据固定使用平台规范；旧凭据登录仍使用服务端返回的历史轮数。
  return 600000;
}

export const submits = {
  'login-form': async ({ d }) => {
    if (state.config.auth_mode === 'client_kdf'){
      const { salt, rounds } = await api('/auth/salt?phone=' + encodeURIComponent(d.phone));
      const digest = await digestWith(d.password, salt, rounds);
      await setLogin(await api('/auth/login', { phone: d.phone, digest }));
      return;
    }
    await setLogin(await api('/auth/login', d));
  },

  'register-form': async ({ d, fd }) => {
    if (!fd.has('agree')) throw new Error('请先阅读并确认试用说明');
    if (d.password !== d.password_confirm) throw new Error('两次输入的密码不一致');
    if (state.config.auth_mode === 'client_kdf'){
      const salt = randomSaltHex();
      const rounds = roundsFromConfig();
      const digest = await digestWith(d.password, salt, rounds);
      const r = await api('/auth/register', { phone: d.phone, nickname: d.nickname, college: d.college, grade: d.grade, major: d.major || '', salt, rounds, digest });
      await setLogin(r);
      recoveryNotice(r.recovery_code);
      return;
    }
    const r = await api('/auth/register', { phone: d.phone, password: d.password, nickname: d.nickname, college: d.college, grade: d.grade, major: d.major || '' });
    await setLogin(r);
    recoveryNotice(r.recovery_code);
  },

  // 找回密码与主动改密码共用一段：都是「改完就全部下线，并发一张新恢复码」。
  'recover-form': ({ form, d }) => resetPassword('recover-form', form, d),
  'change-password-form': ({ form, d }) => resetPassword('change-password-form', form, d),

  'profile-form': async ({ d }) => {
    state.me = await api('/me', d);
    toast('资料已保存');
    await render();
  },

  'campus-verify-form': async ({ d, fd }) => {
    let proof_upload_id = '';
    const file = fd.get('proof_file');
    if (file && file.size > 0) {
      const compressed = await compressImage(file, { maxWidth: 1280, quality: 0.8 });
      let content = compressed.base64;
      if (!content) {
        content = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
          reader.onerror = reject;
          reader.readAsDataURL(compressed.file);
        });
      }
      const up = await api('/upload', { content, angle: 'proof', private: true });
      proof_upload_id = up.id || '';
    }
    const r = await api('/verify/campus', { student_hint: d.student_hint, campus_email: d.campus_email || '', proof_upload_id });
    closeModal();
    toast(`认证申请已提交（工单 #${r.ticket_id}），审核结果将站内通知你`);
    await render();
  },

  'notify-prefs-form': async ({ d, fd }) => {
    await api('/notify/prefs', {
      email: d.email || '',
      email_enabled: fd.has('email_enabled'),
      price_drop: fd.has('price_drop'),
      qa_reply: fd.has('qa_reply'),
      handover: fd.has('handover'),
    });
    closeModal();
    toast('提醒偏好已保存');
  }
};

async function resetPassword(formId, form, d){
  if (d.new_password !== d.password_confirm) throw new Error('两次输入的密码不一致');
  if (state.config.auth_mode === 'client_kdf'){
    const salt = randomSaltHex();
    const rounds = roundsFromConfig();
    const new_digest = await digestWith(d.new_password, salt, rounds);
    let body;
    if (formId === 'recover-form'){
      body = { phone: d.phone, salt, rounds, digest: new_digest, recovery_code: d.recovery_code };
    } else {
      const current = await api('/auth/salt');
      const old_digest = await digestWith(d.old_password, current.salt, current.rounds);
      body = { salt, rounds, digest: new_digest, old_digest };
    }
    const r = await api(formId === 'recover-form' ? '/auth/recover' : '/auth/password', body);
    clearAccount();
    go('home');
    await render();
    recoveryNotice(r.recovery_code);
    return;
  }
  const r = await api(formId === 'recover-form' ? '/auth/recover' : '/auth/password', {
    phone: d.phone,
    recovery_code: d.recovery_code,
    old_password: d.old_password,
    new_password: d.new_password
  });
  clearAccount();
  go('home');
  await render();
  recoveryNotice(r.recovery_code);
}
