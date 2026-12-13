'use strict';
// 页面层 · 校园超级生态中心（闲置短租 / 技能超市 / 高分资料 / 拼团拼车 / 毕业回收盲盒 / 校园严选 / 碳积分与学院榜）
import { e, icon } from '../core/dom.js';
import { money, date } from '../core/format.js';
import { state } from '../core/state.js';
import { api } from '../core/http.js';
import { shell, heading, empty } from '../core/shell.js';

const ECO_TABS = [
  ['rental', '闲置短租', 'tag'],
  ['skill', '技能超市', 'edit'],
  ['note', '高分资料', 'book'],
  ['group', '校园拼团', 'community'],
  ['charity', '回收 / 盲盒', 'heart'],
  ['services', '校园严选', 'shield'],
  ['carbon', '绿色碳积分', 'chart'],
];

function ecoNav(active) {
  return `<nav class="eco-tabs" aria-label="校园生态频道">${ECO_TABS.map(([k, label, ic]) =>
    `<button type="button" class="eco-tab${active === k ? ' active' : ''}" data-go="eco/${k}">${icon(ic)}<span>${label}</span></button>`
  ).join('')}</nav>`;
}

function renderEcoCards(tab, items) {
  if (!items.length) return empty('这个频道还没有发布内容', '点击上方「发布一条」成为校园第一位分享者吧！');
  const meId = state.me?.id || 0;
  return `<div class="eco-grid">${items.map(it => {
    const mine = meId && Number(it.user_id) === meId;
    let meta = '', cta = '';
    if (tab === 'rental') {
      meta = `<div class="eco-price"><b>¥${money(it.price)}</b>/${e(it.unit || '天')} · 押金 ¥${money(it.deposit || 0)}</div>`;
      cta = mine ? `<button class="btn ghost sm" data-action="eco-close" data-kind="rental" data-eid="${e(it.id)}">关闭短租</button>`
        : `<button class="btn primary sm" data-action="eco-join" data-kind="rental" data-eid="${e(it.id)}" data-title="${e(it.title)}">一键预约借用（${(it.bookings||[]).length}人约过）</button>`;
    } else if (tab === 'skill') {
      meta = `<div class="eco-price"><b>¥${money(it.price)}</b> · ${e(it.eta || '协商交付')}</div>`;
      cta = mine ? `<button class="btn ghost sm" data-action="eco-close" data-kind="skill" data-eid="${e(it.id)}">下架服务</button>`
        : `<button class="btn primary sm" data-action="eco-join" data-kind="skill" data-eid="${e(it.id)}" data-title="${e(it.title)}">预约这项技能</button>`;
    } else if (tab === 'note') {
      meta = `<div class="eco-price"><b>${it.points ? it.points + ' 绿色积分' : (it.price ? '¥' + money(it.price) : '公益免费')}</b> · 课程：${e(it.course || '公共课')} · ${Number(it.downloads || 0)} 人已领</div>`;
      cta = mine ? `<button class="btn ghost sm" data-action="eco-close" data-kind="note" data-eid="${e(it.id)}">撤下资料</button>`
        : `<button class="btn primary sm" data-action="eco-join" data-kind="note" data-eid="${e(it.id)}" data-title="${e(it.title)}">立即兑换领取</button>`;
    } else if (tab === 'group') {
      const members = it.members || [];
      const target = Number(it.target || 4);
      const pct = Math.min(100, Math.round(members.length * 100 / target));
      const full = it.status === 'formed' || members.length >= target;
      meta = `<div class="eco-price"><b>人均 ¥${money(it.price)}</b> · 进度 ${members.length}/${target} 人${full ? '（已成团）' : ''}</div>
        <div class="eco-progress"><i style="width:${pct}%"></i></div>`;
      cta = full ? '<span class="tag">已满员成团</span>'
        : (mine ? `<button class="btn ghost sm" data-action="eco-close" data-kind="group" data-eid="${e(it.id)}">取消拼团</button>`
          : `<button class="btn primary sm" data-action="eco-join" data-kind="group" data-eid="${e(it.id)}" data-title="${e(it.title)}">立即参团（差 ${target - members.length} 人）</button>`);
    }
    return `<article class="panel eco-card">
      <div class="eco-card-top"><b>${e(it.nickname || '校园同学')}</b><small>${e(it.region || '校内公共区')} · ${date(it.created)}</small></div>
      <h3>${e(it.title)}</h3>
      <p class="muted">${e(it.desc)}</p>
      ${meta}
      <div class="eco-card-foot">${cta}</div>
    </article>`;
  }).join('')}</div>`;
}

function renderCharity(summary) {
  const mine = summary.mine || [];
  return `<div class="eco-charity-grid">
    <section class="panel eco-charity-card">
      <span class="eyebrow">毕业季公益计划</span>
      <h2>毕业宿舍楼下爱心回收</h2>
      <p class="muted">毕业带不走但成色良好的台灯、衣架、收纳箱和教材，一键预约学生团队楼下统一回收消毒，流转给下届新生并立刻获得 <b>+25 绿色积分</b>！</p>
      <p>全校累计回收预约：<b>${Number(summary.recycle_total || 0)}</b> 寝室</p>
      <button type="button" class="btn primary" data-action="charity-apply" data-kind="recycle">预约楼下爱心回收</button>
    </section>
    <section class="panel eco-charity-card">
      <span class="eyebrow">开学迎新惊喜</span>
      <h2>九块九新生宿舍惊喜盲盒 / 公益包</h2>
      <p class="muted">由毕业学长捐赠并经消毒整理的宿舍必备小物打包成盲盒或公益助学包，九月开学送到新生宿舍楼下，省钱又环保。</p>
      <p>全校新生预约数：<b>${Number(summary.blindbox_total || 0)}</b> 份</p>
      <button type="button" class="btn secondary" data-action="charity-apply" data-kind="blindbox">预约开学惊喜盲盒</button>
    </section>
  </div>
  ${mine.length ? `<section class="panel"><h3>我的回收 / 盲盒预约记录</h3><div class="follows-list">${mine.map(m => `<div class="follow-row"><div class="follow-main"><b>${m.kind === 'recycle' ? '毕业爱心回收' : '新生开学盲盒'} · ${e(m.building)}</b><small>${e(m.note)} · ${date(m.created)}</small></div><span class="tag">已登记</span></div>`).join('')}</div></section>` : ''}`;
}

function renderServices(list) {
  return `<div class="eco-grid">${list.map(s => {
    const revs = s.reviews || [];
    const avg = revs.length ? (revs.reduce((a, b) => a + Number(b.rating || 5), 0) / revs.length).toFixed(1) : '5.0';
    return `<article class="panel eco-card">
      <div class="eco-card-top"><span class="campaign-badge">${e(s.category)}</span><small>综合评分 ★ ${avg}（${revs.length} 条真实评价）</small></div>
      <h3>${e(s.name)}</h3>
      <p class="muted">${e(s.desc)}</p>
      <div class="eco-svc-meta"><span>地点：${e(s.location)}</span><span>费用：<b>${e(s.price_hint)}</b></span></div>
      ${revs.length ? `<div class="eco-svc-revs">${revs.slice(0, 2).map(r => `<p><b>${e(r.nick)}</b>（${'★'.repeat(Number(r.rating||5))}）：${e(r.body)}</p>`).join('')}</div>` : ''}
      <div class="eco-card-foot"><button type="button" class="btn secondary sm" data-action="review-service" data-sid="${e(s.id)}" data-name="${e(s.name)}">写一条真实避坑评价</button></div>
    </article>`;
  }).join('')}</div>`;
}

function renderCarbon(profile, board) {
  const colleges = board.colleges || [];
  const users = board.users || [];
  const maxItems = Math.max(1, ...colleges.map(c => Number(c.items || 0)));
  const myCard = profile ? `<section class="panel carbon-hero">
    <div class="carbon-stats">
      <div><small>可用绿色积分</small><b>${profile.points}</b></div>
      <div><small>累计减少碳排</small><b>${(Number(profile.carbon_grams || 0) / 1000).toFixed(2)} 千克</b></div>
      <div><small>免费商品置顶券</small><b>${profile.vouchers} 张</b></div>
      <div><small>已成功邀请同学</small><b>${profile.invite_count} 人</b></div>
    </div>
    <div class="carbon-invite-bar">
      <span>我的专属裂变邀请码：<b>${e(profile.invite_code)}</b>（同学绑定双方各得 30 积分 + 1 张置顶券）</span>
      <div class="listing-head-btns">
        <button type="button" class="btn secondary sm" data-action="copy-invite-code" data-code="${e(profile.invite_code)}">复制邀请码</button>
        ${!profile.invited_by ? '<button type="button" class="btn primary sm" data-action="claim-invite">填写好友邀请码领奖</button>' : '<span class="tag">已领取邀请奖励</span>'}
      </div>
    </div>
    <div class="carbon-redeem-row">
      <button type="button" class="btn secondary sm" data-action="redeem-carbon" data-reward="promote_1d">50 积分兑「1天置顶券」</button>
      <button type="button" class="btn secondary sm" data-action="redeem-carbon" data-reward="print_10">30 积分兑「自助打印10页券」</button>
      <button type="button" class="btn secondary sm" data-action="redeem-carbon" data-reward="green_star">80 积分兑「绿色循环之星勋章」</button>
    </div>
    ${(profile.rewards || []).length ? `<div class="carbon-rewards-list"><small>我的已兑权益：</small>${profile.rewards.slice(0, 6).map(rw => `<span class="gap-tag"><b>${e(rw.name)}</b><em>券码 ${e(rw.code)}</em></span>`).join('')}</div>` : ''}
  </section>` : `<section class="panel"><p class="muted">登录后即可查看你的绿色碳排放减少量、兑换置顶券和专属邀请码。</p><button type="button" class="btn primary" data-action="login">立即登录领 20 初始绿色积分</button></section>`;

  return `${myCard}
  <div class="eco-charity-grid">
    <section class="panel">
      <h3>🏆 各学院环保循环排行榜</h3>
      <div class="chart-bars">${colleges.map((c, idx) => `<div class="chart-bar-row"><span class="bar-label">${idx + 1}. ${e(c.college)}</span><div class="bar-track"><i style="width:${Math.max(8, Math.round((c.items || 0) * 100 / maxItems))}%"></i></div><b>${c.items} 件 · ${c.carbon_kg}kg</b></div>`).join('') || '<p class="muted">暂无排行数据</p>'}</div>
    </section>
    <section class="panel">
      <h3>🌿 校园循环达人榜</h3>
      <div class="follows-list">${users.map((u, idx) => `<div class="follow-row"><div class="follow-main"><b>#${idx + 1} ${e(u.nickname)}</b><small>${e(u.college)}</small></div><b>已流转 ${u.sold_count} 件</b></div>`).join('') || '<p class="muted">等待第一位循环达人</p>'}</div>
    </section>
  </div>`;
}

export async function ecoPage(raw = '') {
  const tab = ECO_TABS.some(([k]) => k === raw) ? raw : 'rental';
  const campus = state.campus || 'gz-huali';
  const canPublish = ['rental', 'skill', 'note', 'group'].includes(tab);
  const actionBtn = canPublish ? `<button type="button" class="btn primary" data-action="eco-compose" data-kind="${tab}">${icon('plus')}发布一条${ECO_TABS.find(([k]) => k === tab)[1]}</button>` : '';
  let body = '';
  if (canPublish) {
    const items = await api(`/eco?kind=${tab}&campus=${encodeURIComponent(campus)}`);
    body = renderEcoCards(tab, items);
  } else if (tab === 'charity') {
    const summary = state.me ? await api('/charity') : { recycle_total: 0, blindbox_total: 0, mine: [] };
    body = renderCharity(summary);
  } else if (tab === 'services') {
    const list = await api('/services/verified');
    body = renderServices(list);
  } else {
    const [profile, board] = await Promise.all([
      state.me ? api('/carbon/me').catch(() => null) : Promise.resolve(null),
      api('/carbon/leaderboard'),
    ]);
    body = renderCarbon(profile, board);
  }
  shell(`${heading('校园高频生态', '转角校园生态中心', '闲置短租、技能变现、考试周高分笔记、宿舍拼团拼车、毕业公益回收与绿色碳积分一站全搞定。', actionBtn)}
    ${ecoNav(tab)}
    <div class="eco-stage">${body}</div>`, 'eco');
}
