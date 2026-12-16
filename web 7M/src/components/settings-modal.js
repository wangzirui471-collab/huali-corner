'use strict';
// 组件层 · 全站设置中心弹窗（双主题切换、星空交互、礼花彩蛋、校区与固定底栏）

import { e, icon } from '../core/dom.js';
import { state } from '../core/state.js';
import { modal } from '../core/shell.js';
import { currentTheme, readMyZone, readUiPrefs } from '../core/theme.js';

const THEME_OPTIONS = [
  ['light', '纯净白天', '全站默认素雅浅灰白，极简深蓝灰克制点缀', 'light'],
  ['starry', '深邃星空', '纯粹深夜墨黑配银白星轨，磨砂层级护眼柔和', 'starry'],
];

const CAMPUS_OPTIONS = [
  ['gz-huali', '广州校区'],
  ['jm-huali', '江门校区'],
  ['zc-union', '增城高校联盟'],
  ['all', '全部校区'],
];

const ZONE_OPTIONS = [
  ['', '不限自提片区'],
  ['教学综合区', '教学综合区'],
  ['A', 'A区（教学楼周边）'],
  ['B', 'B区（宿舍片区）'],
  ['C', 'C区（生活广场）'],
  ['D', 'D区（东区公寓）'],
  ['G', 'G区（实验楼群）'],
  ['L', 'L区（礼堂图书馆）'],
];

export function openSettingsModal(){
  const mode = currentTheme();
  const prefs = readUiPrefs();
  const zone = readMyZone();
  const campus = String(state.campus || 'gz-huali');
  const loggedIn = Boolean(state.me && !window.HUALI_STATIC_DEMO);

  const modeCards = THEME_OPTIONS.map(([val, title, desc, swatch]) => `
    <button type="button" class="settings-mode-card${mode === val ? ' active' : ''}" data-action="set-theme" data-value="${val}" aria-pressed="${mode === val}">
      <span class="settings-mode-swatch" data-swatch="${swatch}" aria-hidden="true"><i></i><b></b></span>
      <span class="settings-mode-info">
        <strong>${title}</strong>
        <small>${desc}</small>
      </span>
      <span class="settings-mode-badge">${mode === val ? '当前使用' : '切换'}</span>
    </button>
  `).join('');

  const toggleRow = (key, title, desc, checked) => `
    <label class="settings-switch-row">
      <span class="settings-switch-text">
        <b>${title}</b>
        <small>${desc}</small>
      </span>
      <input type="checkbox" class="settings-control" data-setting="${key}" ${checked ? 'checked' : ''}>
    </label>
  `;

  modal(`
    <div class="settings-modal">
      <div class="settings-head">
        <span class="settings-head-icon">${icon('settings')}</span>
        <div>
          <h2>界面与偏好设置</h2>
          <p class="muted">切换纯净白天与深邃星空模式，管理星空交互、礼花彩蛋与校园偏好。</p>
        </div>
      </div>

      <div class="settings-body">
        <section class="settings-sec" aria-label="主题切换">
          <h3>主题切换</h3>
          <div class="settings-mode-grid">${modeCards}</div>
        </section>

        <section class="settings-sec" aria-label="外观动效与彩蛋">
          <h3>星空交互与彩蛋</h3>
          <div class="settings-switch-list">
            ${toggleRow('starryCanvas', '深邃星空动态背景', '在深邃星空模式下绘制交互星轨（切后台自动暂停，关闭后零画布渲染）', prefs.starryCanvas)}
            ${toggleRow('confettiEnabled', '右下角礼花彩蛋', '前后台右下角展示轻量礼盒图标，点按随机混爆、长按蓄力盛大爆发', prefs.confettiEnabled)}
            ${toggleRow('calmMotion', '柔和与省电模式', '减弱星空漂浮、卡片动效与礼花粒子量，笔记本续航更省电', prefs.calmMotion)}
          </div>
        </section>

        <section class="settings-sec" aria-label="布局与伙伴">
          <h3>布局与伙伴</h3>
          <div class="settings-switch-list">
            ${toggleRow('compactFeed', '紧凑好物排版', '收窄卡片留白与间距，一屏能多看几件校园闲置好物', prefs.compactFeed)}
            ${toggleRow('hidePet', '隐藏桌面伙伴codex龙娘', '暂时收起右下角悬浮形象，需要时可再开启或从顶部栏唤出对话', prefs.hidePet)}
          </div>
        </section>

        <section class="settings-sec" aria-label="常驻校区与自提片区">
          <h3>常驻校区与自提片区</h3>
          <div class="settings-select-grid">
            <label class="field">
              <span>常用校区</span>
              <select class="settings-control" data-setting="campus">
                ${CAMPUS_OPTIONS.map(([v, label]) => `<option value="${v}"${campus === v ? ' selected' : ''}>${label}</option>`).join('')}
              </select>
            </label>
            <label class="field">
              <span>常用自提片区</span>
              <select class="settings-control" data-setting="myZone">
                ${ZONE_OPTIONS.map(([v, label]) => `<option value="${e(v)}"${zone === v ? ' selected' : ''}>${e(label)}</option>`).join('')}
              </select>
            </label>
          </div>
        </section>

        <section class="settings-sec" aria-label="快捷工具与记录管理">
          <h3>快捷工具与记录管理</h3>
          <div class="settings-quick-actions">
            ${loggedIn ? `<button type="button" class="btn secondary sm" data-action="notify-prefs">消息提醒设置</button>` : ''}
            ${state.config?.ai ? `<button type="button" class="btn secondary sm" data-action="pet-settings">桌宠形象与语音</button>` : ''}
            ${loggedIn ? `<button type="button" class="btn secondary sm" data-action="ops-modal-go" data-target="me">前往个人中心</button>` : ''}
            <button type="button" class="btn secondary sm" data-action="clear-search-history">清空搜索记录</button>
            <button type="button" class="btn secondary sm" data-action="clear-recent-items">清空浏览足迹</button>
            <button type="button" class="btn secondary sm" data-action="open-privacy">隐私与交易规范</button>
          </div>
        </section>
      </div>

      <footer class="settings-foot">
        <button type="button" class="text-button" data-action="reset-settings">恢复默认设置</button>
        <button type="button" class="btn primary" data-action="close">完成</button>
      </footer>
    </div>
  `);
}
