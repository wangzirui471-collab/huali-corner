import { e, icon } from '../core/dom.js';
import { date, money, toLocalInput } from '../core/format.js';
import { state, statusNames } from '../core/state.js';
import { api } from '../core/http.js';

const scopes={all:'全部待处理',disputed:'交易争议',late:'超过交付时间',unclaimed:'待认领',mine:'我在跟进'};
const orderTabs=[
  ['all','全部订单','total'],
  ['pending','待付款','pending'],
  ['paid','待交付','paid'],
  ['awaiting_handover','待核对交接','awaiting_handover'],
  ['completed','已完成','completed'],
  ['disputed','售后争议','disputed'],
  ['cancelled','已取消','cancelled'],
  ['refunded','已退款','refunded'],
];
const campusNames={all:'全站','gz-huali':'广州校区','jm-huali':'江门校区','zc-union':'增城高校联盟'};
const links={none:'无入口',night:'转角夜市',publish:'发布闲置',free:'免费送',support:'帮助与售后'};
const options=obj=>Object.entries(obj).map(([key,value])=>`<option value="${key}">${value}</option>`).join('');

export function announcement(item,preview=false){
  const action = item.link==='night' ? '<a href="/assets/night-market/index.html">逛夜市 ↗</a>' :
    item.link!=='none' && links[item.link] ? `<button data-go="${item.link==='free'?'home/free':item.link}">${links[item.link]} →</button>` : '';
  return `<article class="campus-bulletin"><div><small>${campusNames[item.campus]} · ${date(item.end)} 截止</small>
    <strong>${e(item.title)}</strong><p>${e(item.body)}</p></div>
    ${preview ? `<span>${links[item.link]}</span>` : action}
    ${preview?'':`<button class="notice-x" data-action="dismiss-bulletin" data-key="${e(item.id)}" aria-label="关闭公告">×</button>`}</article>`;
}

export async function fillBulletins(box){
  try{
    const {items}=await api('/bulletins?campus='+encodeURIComponent(state.campus||'gz-huali'));
    if(!box.isConnected)return;
    box.innerHTML=items.filter(x=>{
      try{return !sessionStorage.getItem('dismiss-'+x.id);}catch{return true;}
    }).map(x=>announcement(x)).join('');
  }catch{ /* 公告不可用时仍可浏览商品 */ }
}

export function bulletinDesk(board){
  const now=Date.now()/1000;
  return `<section class="desk-panel">
    <h2>首页公告</h2><p class="muted">校区公告跟随首页所选校区。全站公告始终可见。同一范围的展示时间不可重叠。</p>
    <form id="bulletin-form" class="ops-form" data-rev="${board.revision}">
      <label>展示范围<select name="campus">${options(campusNames)}</select></label>
      <label>关联入口<select name="link">${options(links)}</select></label>
      <label class="wide">标题<input name="title" maxlength="32" placeholder="本周五，旧书换新读" required></label>
      <label class="wide">正文<textarea name="body" maxlength="180" rows="3" placeholder="写清时间、地点和参与方式" required></textarea></label>
      <label>开始时间（留空立即展示）<input type="datetime-local" name="start"></label>
      <label>结束时间（本地时间）<input type="datetime-local" name="end" value="${toLocalInput(now+86400)}" required></label>
      <div class="ops-line wide"><button type="button" class="btn secondary" data-action="bulletin-preview">预览公告</button>
      <a href="/assets/night-market/index.html" target="_blank" rel="noopener">试玩夜市 ↗</a>
      <button type="submit" class="btn primary">确认排期</button></div>
    </form></section>
    <section class="desk-panel"><h2>排期与近期记录</h2>
    ${board.items.map(x=>`<div class="ops-case"><div class="ops-line">
      <b>${x.end<=now?'已结束':x.start>now?'待展示':'展示中'} · ${campusNames[x.campus]}</b>
      <small>${date(x.start)} 至 ${date(x.end)}</small>
      ${x.end>now?`<button class="btn secondary sm" data-action="bulletin-revoke" data-rev="${board.revision}" data-key="${x.id}">撤回</button>`:''}</div>
      <strong>${e(x.title)}</strong> · ${links[x.link]}<p>${e(x.body)}</p></div>`).join('')||'<p>还没有公告。排期后会在这里显示。</p>'}</section>`;
}

export function orderCenterTabs(mode){
  return `<div class="desk-view-switch" role="tablist" aria-label="订单中心视图">
    <button type="button" class="desk-tab ${mode==='orders'?'active':''}" data-go="admin/orders">全站订单查询</button>
    <button type="button" class="desk-tab ${mode==='follow'?'active':''}" data-go="admin/follow">逾期与争议跟进</button>
  </div>`;
}

export function followDesk(queue){
  const {items,counts,scope,page,total,now}=queue;
  const dest=(s,p)=>`admin/follow?scope=${s}&amp;page=${p}`;
  const pager=(label,n)=>`<button class="btn secondary sm" data-go="${dest(scope,n)}">${label}</button>`;
  return `${orderCenterTabs('follow')}<section class="desk-panel"><div class="ops-line">
    ${Object.entries(scopes).map(([s,label])=>`<button class="btn sm ${scope===s?'primary':'secondary'}" data-go="${dest(s,1)}">${label} ${counts[s==='all'?'total':s]}</button>`).join('')}
    <button class="text-button" data-action="ops-refresh">刷新</button></div>
    <p class="muted">争议优先。其他订单在超过约定时间且尚未完成交接时列入。24 小时没有跟进可由其他管理员接手。</p>
    ${items.map(x=>{
      const mine=x.owner===state.me.id;
      const btn=(label,act)=>`<button class="btn sm ${act==='claim'?'primary':'secondary'}" data-action="follow-action" data-value="${act}" data-id="${x.id}" data-rev="${x.revision||0}">${label}</button>`;
      const disputed=x.status==='disputed';
      return `<article class="ops-case">
        <div class="ops-line"><strong>订单 #${x.id} · ${disputed?'交易争议':x.status==='paid'?'等待卖家交付':'等待买家确认交接'}</strong>
        <span>¥${money(x.total)} · 约定 ${date(x.appointment)}</span><b>${mine?'由我跟进':e(x.handler||'待认领')}</b></div>
        <div class="ops-line">${x.ticket?`<button class="btn secondary sm" data-go="ticket/${x.ticket}">查看工单 #${x.ticket}</button>`:''}
        ${mine?btn('写跟进记录','note')+(!disputed?(now-(x.reminded||0)>=86400?btn('提醒双方','remind'):'<small>24 小时内已提醒</small>'):'')+btn('交回队列','release'):
        !x.owner||now-x.updated>=86400?btn(x.owner?'接手':'认领','claim'):''}</div>
        ${x.events?.length?`<details><summary>${e(x.events[0].text)} · ${date(x.updated)}</summary>
          ${x.events.map(v=>`<p>${date(v.at)} · 管理员 #${v.actor}　${e(v.text)}</p>`).join('')}</details>`:''}
      </article>`;
    }).join('')||'<p class="ops-case">这个队列暂时没有待处理的订单。</p>'}
    <div class="ops-line">${page>1?pager('上一页',page-1):''}共 ${total} 笔 · 第 ${page} 页${page*12<total?pager('下一页',page+1):''}</div></section>`;
}

export function ordersDesk(data){
  const {items=[],counts={},total=0,page=1,status='all',q=''}=data||{};
  const dest=(s,p,kw=q)=>`admin/orders?status=${encodeURIComponent(s)}&amp;q=${encodeURIComponent(kw)}&amp;page=${p}`;
  const pager=(label,n)=>`<button class="btn secondary sm" data-go="${dest(status,n)}">${label}</button>`;
  const toneOf=st=>st==='completed'?'ok':st==='disputed'?'danger':['cancelled','refunded','partial_refunded'].includes(st)?'mute':'info';
  return `${orderCenterTabs('orders')}<section class="desk-panel">
    <div class="ops-line">
      ${orderTabs.map(([k,label,cntKey])=>`<button class="btn sm ${status===k?'primary':'secondary'}" data-go="${dest(k,1)}">${label} ${counts[cntKey]||0}</button>`).join('')}
      <button type="button" class="text-button" data-action="ops-refresh">刷新</button>
    </div>
    <form id="admin-orders-search" class="desk-search" data-status="${e(status)}">
      ${icon('search')}<input type="search" name="q" value="${e(q)}" maxlength="40" placeholder="搜订单号、买家或卖家昵称" aria-label="搜索订单">
      <button type="submit" class="btn secondary sm">搜索</button>
      ${q?`<button type="button" class="btn ghost sm" data-go="${dest(status,1,'')}">清空</button>`:''}
    </form>
    ${items.map(x=>`<article class="ops-case">
      <div class="ops-line">
        <strong>订单 #${x.id} · ${e(x.item_summary||'校园商品')}</strong>
        <span class="state-pill" data-tone="${toneOf(x.status)}"><i aria-hidden="true"></i>${e(statusNames[x.status]||x.status)}</span>
        <b>¥${money(x.total)}</b>
      </div>
      <div class="ops-line">
        <small>买家 ${e(x.buyer)}（#${x.buyer_id}） → 卖家 ${e(x.seller)}（#${x.seller_id}）</small>
        <small>${x.delivery==='pickup'?'校内自提':'卖家送货'} · ${e(x.address||'约定自提点')} · 约定 ${date(x.appointment)}</small>
        <small>下单 ${date(x.created)}</small>
      </div>
      <div class="ops-line">
        ${x.ticket?`<button type="button" class="btn secondary sm" data-go="ticket/${x.ticket}">查看工单 #${x.ticket}</button>`:''}
        <button type="button" class="btn primary sm" data-action="admin-order-detail" data-id="${x.id}">查看明细</button>
      </div>
    </article>`).join('')||'<p class="ops-case">当前筛选条件下没有找到订单。</p>'}
    <div class="ops-line">${page>1?pager('上一页',page-1):''}共 ${total} 笔 · 第 ${page} 页${page*15<total?pager('下一页',page+1):''}</div>
  </section>`;
}

export function opsCenterDesk(data){
  const {settings={},health={},backups=[]}=data||{};
  const kpi=(label,value,hint,tone)=>`<div class="kpi" data-tone="${tone}">
    <span class="kpi-body"><span class="kpi-label">${label}</span><b class="kpi-value">${e(String(value))}</b><small class="kpi-hint">${e(hint)}</small></span>
  </div>`;
  const kpis=[
    kpi('磁盘已用',`${health.disk_percent??0}%`,`剩余 ${health.disk_free_gb??0} 千兆字节 / 共 ${health.disk_total_gb??0} 千兆字节`,(health.disk_percent||0)>=85?'warn':'ok'),
    kpi('媒体与残留',`${health.media_files??0} 个`,`共占 ${health.media_mb??0} 兆字节 · 未登记 ${health.orphan_files??0} 张`,(health.orphan_files||0)>0?'warn':'info'),
    kpi('待处理工单',`${health.open_tickets??0} 件`,health.smtp_ready?'站外邮件提醒已启用':'站内通知正常运行',(health.open_tickets||0)>0?'warn':'ok'),
    kpi('已有归档',`${backups.length} 份`,health.last_backup?`最近备份 ${date(health.last_backup)}`:'尚未生成备份','violet'),
  ].join('');
  return `<div class="kpi-grid">${kpis}</div>
    <section class="desk-panel">
      <h2>平台运行参数</h2>
      <p class="muted">这里调整客服值班时段、首页安全面交提示语和“转角夜市”盲袋入口，保存后前台立即生效。</p>
      <form id="platform-settings-form" class="ops-form" data-rev="${Number(settings.revision)||0}">
        <label>客服值班时段<input name="support_hours" maxlength="30" required value="${e(settings.support_hours||'08:00–20:00')}" placeholder="例如 08:00–20:00"></label>
        <label>首页“转角夜市”入口
          <select name="night_market_enabled">
            <option value="1"${settings.night_market_enabled!==false?' selected':''}>开启展示</option>
            <option value="0"${settings.night_market_enabled===false?' selected':''}>暂时关闭</option>
          </select>
        </label>
        <label class="wide">夜市入口引导语<input name="night_market_slogan" maxlength="60" required value="${e(settings.night_market_slogan||'')}"></label>
        <label class="wide">默认安全面交提示语<textarea name="trade_notice" maxlength="120" rows="2" required>${e(settings.trade_notice||'')}</textarea></label>
        <div class="ops-line wide">
          <small>当前配置：第 ${Number(settings.revision)||0} 版${settings.updated_at?` · 最近修改 ${date(settings.updated_at)}`:''}</small>
          <button type="submit" class="btn primary">保存平台配置</button>
        </div>
      </form>
    </section>
    <section class="desk-panel">
      <h2>数据归档与运维工具</h2>
      <p class="muted">备份包会保存当前数据库与全部上传图片；清理操作只移除超过一天的未登记图片和过期会话。</p>
      <div class="ops-tools">
        <button type="button" class="btn primary" data-action="ops-backup-now">立即手动备份</button>
        <button type="button" class="btn secondary" data-action="ops-clean">清理过期数据</button>
        <button type="button" class="btn secondary" data-action="ops-alert">发送巡检提醒测试</button>
        <button type="button" class="btn secondary" data-action="ops-refresh">刷新状态</button>
      </div>
    </section>
    <section class="desk-panel">
      <h2>最近数据归档清单</h2>
      ${backups.length?backups.map(b=>`<div class="ops-case">
        <div class="ops-line">
          <strong>${e(b.name)}</strong>
          <span class="state-pill" data-tone="${b.kind==='自动轮换'?'info':'ok'}"><i aria-hidden="true"></i>${e(b.kind)}</span>
          <small>${b.size_kb} 千字节 · ${date(b.created)}</small>
        </div>
      </div>`).join(''):'<p class="ops-case">还没有数据归档记录，可点击上方“立即手动备份”生成第一份快照。</p>'}
    </section>`;
}
