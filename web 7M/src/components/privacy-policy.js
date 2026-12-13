'use strict';
// 组件层 · 隐私政策、校园交易规范与个人敏感信息防呆检测

import { modal } from '../core/shell.js';

const PHONE_LIKE_RE = /(?:^|[^\d])1[3-9]\d{9}(?:$|[^\d])/;
const DORM_ROOM_RE = /(?:[A-Za-z]\d{1,2}\s*[-—#栋楼]?\s*\d{3,4}(?:室|寝|宿|房)?|\d{1,2}号?楼\s*\d{3,4}(?:室|房)?|(?:宿舍|寝室|房号|门牌)\s*[:：]?\s*[A-Za-z]?\d{2,4}|\b\d{3,4}\s*(?:室|寝室|宿舍))/;

/** 检测用户输入文本中是否疑似包含手机号或具体宿舍门牌号，返回温和提醒文案。 */
export function detectPrivacyRisk(text){
  const s = String(text || '').trim();
  if (!s) return '';
  const hits = [];
  if (PHONE_LIKE_RE.test(s)) hits.push('11位手机号');
  if (DORM_ROOM_RE.test(s)) hits.push('具体宿舍门牌号');
  if (!hits.length) return '';
  return `检测到疑似包含${hits.join('和')}，建议改为「宿舍楼下入口 / 图书馆门口」等校内公共地点，避免公开暴露个人隐私。`;
}

/** 打开《隐私保护与校园交易规范》弹窗（注册页、页脚、个人中心通用）。 */
export function openPrivacyPolicy(){
  modal(`<div class="privacy-doc">
    <span class="eyebrow">华立转角 · 合规与安全</span>
    <h2>隐私保护与校园交易规范</h2>
    <p class="muted">生效日期：2026 年 12 月 · 适用范围：华立转角校园二手平台</p>
    <section class="privacy-block">
      <h3>1. 我们收集哪些信息，只用于什么</h3>
      <ul>
        <li><b>账号信息</b>：注册时填写的手机号或邮箱、昵称、学院、年级与可选专业，仅用于登录验证和校园交流展示；未登录访客无法查看你的专业、学历与个人简介。</li>
        <li><b>交易与发布内容</b>：你发布的商品文字、实拍图（上传时自动压缩并清除原始拍摄定位信息）、自提公共区域和订单记录。</li>
        <li><b>可选微信号</b>：完全选填，绝不公开在网页列表或源码中；仅商品处于「在售」且你的账号正常时，才允许已登录同学点击解锁（每人每天最多解锁 10 件不同商品，且每次有人查看都会给你发站内通知）。</li>
      </ul>
    </section>
    <section class="privacy-block">
      <h3>2. 本地存储与公用电脑安全</h3>
      <p>为保持登录体验与防丢稿，浏览器会保存会话令牌、界面偏好及未发布草稿。<b>当你点击退出登录或注销账号时，系统会自动清空本地保存的微信号记录、发布草稿与取货清单</b>，保护在机房或共用电脑上的隐私。</p>
    </section>
    <section class="privacy-block">
      <h3>3. 账号注销与数据权利</h3>
      <p>你可以随时在「个人中心」修改资料、删除或隐藏微信号，或申请主动注销账号。注销后将立即下线全部设备、下架在售商品、清空个人简介与专业，并同步抹除名下所有商品（含已售记录）中的微信号。</p>
    </section>
    <section class="privacy-block">
      <h3>4. 校园当面交易安全提醒</h3>
      <ul>
        <li>请始终选择教学楼门口、宿舍楼下大厅、图书馆门口等<b>校内公共区域</b>当面核对实物，切勿填写具体宿舍门牌号。</li>
        <li>本平台当前为校园模拟交易试点，请勿在站内或私聊中填写身份证号、银行卡或支付密码；如遇异常或骚扰，可随时点击「举报」或前往「帮助与客服」。</li>
      </ul>
    </section>
    <div class="dialog-actions">
      <button type="button" class="btn primary full" data-action="close">我已了解</button>
    </div>
  </div>`);
}
