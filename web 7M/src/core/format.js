'use strict';
// 基础设施层 · 金额与时间格式化
// 后端所有金额以「分」为单位存储，前端展示时才除以 100。

export const money = n => (Number(n)/100).toFixed(n%100?2:0);

export const date = t => new Date(t*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

/** 将秒级时间戳格式化为买家易读的商品更新时间。仅在最近三天显示列表提示。 */
export function activeAgo(ts, { recentOnly = false } = {}){
  const t = Number(ts) || 0;
  if (!t) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - t));
  if (diff < 120) return '刚刚更新';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前更新`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前更新`;
  const days = Math.floor(diff / 86400);
  if (recentOnly && days > 3) return '';
  return days > 30 ? '30天前更新' : `${days}天前更新`;
}

// 把后端秒级时间戳转成 <input type="datetime-local"> 需要的本地字符串。
export function toLocalInput(ts){
  const d = new Date((ts||Date.now()/1000)*1000), p = n => String(n).padStart(2,'0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes());
}
