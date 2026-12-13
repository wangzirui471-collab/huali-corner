'use strict';
// 基础设施层 · 金额与时间格式化
// 后端所有金额以「分」为单位存储，前端展示时才除以 100。

export const money = n => (Number(n)/100).toFixed(n%100?2:0);

export const date = t => new Date(t*1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});

/** 将秒级时间戳格式化为买家易读的相对活跃度提示。卡片列表传 recentOnly=true 时仅展示 3 天内正向活跃，避免展示「30天前」劝退买家。 */
export function activeAgo(ts, { recentOnly = false } = {}){
  const t = Number(ts) || 0;
  if (!t) return '';
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - t));
  if (diff < 120) return '刚刚活跃';
  if (diff < 3600) return `${Math.floor(diff / 60)}分钟前活跃`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}小时前活跃`;
  const days = Math.floor(diff / 86400);
  if (recentOnly && days > 3) return '';
  return days > 30 ? '30天前活跃' : `${days}天前活跃`;
}

// 把后端秒级时间戳转成 <input type="datetime-local"> 需要的本地字符串。
export function toLocalInput(ts){
  const d = new Date((ts||Date.now()/1000)*1000), p = n => String(n).padStart(2,'0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes());
}
