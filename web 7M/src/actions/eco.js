'use strict';
// 事件层 · 校园超级生态中心交互（短租/技能/资料/拼团/回收盲盒/严选评价/碳积分兑换与裂变）
import { e, toast } from '../core/dom.js';
import { state } from '../core/state.js';
import { api } from '../core/http.js';
import { render } from '../core/nav.js';
import { modal, closeModal, confirmDialog } from '../core/shell.js';
import { field, selectField } from '../components/forms.js';
import { needLogin } from '../auth/login.js';

export const clicks = {
  'eco-compose': b => {
    if (!needLogin()) return;
    const kind = b.dataset.kind || 'rental';
    const titles = { rental: '发布闲置短租 / 临时借用', skill: '发布校园技能 / 时间服务', note: '分享原创高分笔记 / 复习资料', group: '发起校园拼团 / 顺路拼车' };
    const extra = kind === 'rental'
      ? `<div class="form-grid">${field('日租金（元）*', 'price', 'number', '10', 'required min="0" max="5000" step="0.01"')}${field('押金（元）', 'deposit', 'number', '50', 'min="0" max="10000" step="0.01"')}</div>`
      : kind === 'skill'
        ? `<div class="form-grid">${field('服务费用（元）*', 'price', 'number', '20', 'required min="0" max="5000" step="0.01"')}${field('预计交付时效', 'eta', 'text', '24小时内', 'maxlength="20"')}</div>`
        : kind === 'note'
          ? `<div class="form-grid">${field('对应课程名称 *', 'course', 'text', '', 'required maxlength="30" placeholder="如 高等数学 / 408"')}${field('兑换所需绿色积分', 'points', 'number', '10', 'min="0" max="200"')}</div>${field('领取方式说明', 'content_hint', 'text', '领取后站内私聊获取高清电子版', 'maxlength="120"')}`
          : `<div class="form-grid">${field('目标成团人数 *', 'target', 'number', '4', 'required min="2" max="20"')}${field('人均费用（元）', 'price', 'number', '15', 'min="0" max="5000" step="0.01"')}</div>`;
    modal(`<h2>${titles[kind]}</h2>
      <form id="eco-create-form" data-kind="${kind}">
        ${field('标题 *', 'title', 'text', '', 'required maxlength="60" placeholder="一句话说清楚你能提供什么或拼什么"')}
        ${extra}
        ${field('交接 / 集合地点', 'region', 'text', '图书馆正门口', 'maxlength="50"')}
        <label class="field"><span>详细说明 *</span><textarea name="desc" required maxlength="600" rows="4" placeholder="写明成色要求、时间安排、注意事项（请勿留手机号等隐私）"></textarea></label>
        <button class="btn primary full">立即发布</button>
      </form>`);
  },

  'eco-join': async b => {
    if (!needLogin()) return;
    const kind = b.dataset.kind || '';
    const eid = b.dataset.eid || '';
    const title = b.dataset.title || '';
    if (kind === 'note' || kind === 'group') {
      await api('/eco/join', { kind, id: eid, note: '' });
      toast(kind === 'note' ? '兑换领取成功！已通知作者并计入资料领取记录' : '参团成功！满员将第一时间站内通知全体团员');
      await render();
      return;
    }
    modal(`<h2>预约「${e(title)}」</h2>
      <form id="eco-join-form" data-kind="${e(kind)}" data-eid="${e(eid)}">
        <label class="field"><span>备注需求或期望时间 *</span><textarea name="note" required maxlength="120" placeholder="如：本周五下午用 2 天，图书馆门口拿"></textarea></label>
        <button class="btn primary full">确认预约并通知对方</button>
      </form>`);
  },

  'eco-close': async b => {
    if (!await confirmDialog('确认关闭这条生态信息？关闭后将不再对外展示。', { title: '确认关闭', okText: '确认关闭' })) return;
    await api('/eco/close', { kind: b.dataset.kind, id: b.dataset.eid });
    toast('已关闭该条目');
    await render();
  },

  'charity-apply': b => {
    if (!needLogin()) return;
    const kind = b.dataset.kind || 'recycle';
    modal(`<h2>${kind === 'recycle' ? '预约毕业季宿舍楼下爱心回收' : '预约新生开学惊喜盲盒 / 公益包'}</h2>
      <form id="charity-apply-form" data-kind="${e(kind)}">
        ${field('宿舍楼栋 / 校内片区 *', 'building', 'text', '', 'required maxlength="50" placeholder="如：A3 栋宿管大厅 / C2 楼下"')}
        <label class="field"><span>${kind === 'recycle' ? '待回收物品清单（如台灯、教材、衣架等）*' : '盲盒偏好（如需要台灯/文具/收纳盒）*'}</span><textarea name="note" required maxlength="200" rows="3"></textarea></label>
        <button class="btn primary full">提交预约</button>
      </form>`);
  },

  'review-service': b => {
    if (!needLogin()) return;
    modal(`<h2>评价「${e(b.dataset.name || '校园严选服务')}」</h2>
      <p class="muted">你的真实避坑反馈将以脱敏昵称展示，帮助更多学弟学妹做出选择。</p>
      <form id="service-review-form" data-sid="${e(b.dataset.sid || '')}">
        ${selectField('星级评分', 'rating', [['5','5 星 · 强烈推荐'],['4','4 星 · 体验不错'],['3','3 星 · 中规中矩'],['2','2 星 · 有坑慎选'],['1','1 星 · 严重避雷']])}
        <label class="field"><span>真实体验评价 *</span><textarea name="body" required maxlength="200" rows="3" placeholder="说说价格透明度、服务态度或踩过的坑…"></textarea></label>
        <button class="btn primary full">提交匿名评价</button>
      </form>`);
  },

  'redeem-carbon': async b => {
    if (!needLogin()) return;
    await api('/carbon/redeem', { reward: b.dataset.reward });
    toast('兑换成功！权益码已存入你的绿色碳积分账户');
    await render();
  },

  'copy-invite-code': async b => {
    const code = b.dataset.code || '';
    try { await navigator.clipboard.writeText(code); } catch {}
    toast(`已复制邀请码 ${code}，快发给室友双方同领 30 积分 + 置顶券！`);
  },

  'claim-invite': () => {
    if (!needLogin()) return;
    modal(`<h2>填写好友专属邀请码</h2>
      <p class="muted">绑定同学的邀请码后，你和邀请人立即各得 <b>30 绿色积分 + 1 张商品免费置顶券</b>！</p>
      <form id="invite-claim-form">
        ${field('好友邀请码 *', 'code', 'text', '', 'required maxlength="20" placeholder="如 HL1-A2B3"')}
        <button class="btn primary full">立即领取奖励</button>
      </form>`);
  },
};

export const submits = {
  'eco-create-form': async ({ form, d }) => {
    const kind = form.dataset.kind;
    await api('/eco/create', {
      kind,
      campus: state.campus || 'gz-huali',
      title: d.title,
      desc: d.desc,
      region: d.region || '校内公共区域',
      price: Math.round(Number(d.price || 0) * 100),
      deposit: Math.round(Number(d.deposit || 0) * 100),
      eta: d.eta || '',
      course: d.course || '',
      points: Number(d.points || 0),
      content_hint: d.content_hint || '',
      target: Number(d.target || 4),
    });
    closeModal();
    toast('发布成功！');
    await render();
  },

  'eco-join-form': async ({ form, d }) => {
    await api('/eco/join', { kind: form.dataset.kind, id: form.dataset.eid, note: d.note });
    closeModal();
    toast('预约已提交，已通知发布同学！');
    await render();
  },

  'charity-apply-form': async ({ form, d }) => {
    await api('/charity/apply', { kind: form.dataset.kind, building: d.building, note: d.note });
    closeModal();
    toast(form.dataset.kind === 'recycle' ? '毕业爱心回收预约成功，获得 +25 绿色积分！' : '新生开学惊喜盲盒预约已登记！');
    await render();
  },

  'service-review-form': async ({ form, d }) => {
    await api('/services/verified/review', { id: form.dataset.sid, rating: Number(d.rating), body: d.body });
    closeModal();
    toast('感谢你的真实反馈，已公开展示帮助更多同学！');
    await render();
  },

  'invite-claim-form': async ({ d }) => {
    await api('/invite/claim', { code: d.code });
    closeModal();
    toast('邀请码绑定成功！已到账 30 绿色积分与 1 张置顶券');
    await render();
  },
};
