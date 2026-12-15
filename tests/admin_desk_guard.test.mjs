import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';

globalThis.window = { crypto: webcrypto, HUALI_STATIC_DEMO: false, addEventListener() {}, scrollTo() {} };
globalThis.sessionStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
globalThis.localStorage = globalThis.sessionStorage;
globalThis.location = { hash: '', href: 'http://localhost/' };

const appEl = { innerHTML: '', textContent: '' };
globalThis.document = {
  body: { dataset: {} },
  documentElement: { setAttribute() {}, removeAttribute() {}, style: { setProperty() {} }, classList: { toggle() {} } },
  querySelector: sel => (sel === '#app' ? appEl : null),
  querySelectorAll: () => [],
  getElementById: () => null,
  createElement: () => ({ content: {}, appendChild() {}, setAttribute() {}, classList: { add() {}, remove() {} } }),
  addEventListener() {},
};

const { state } = await import('../web 7M/src/core/state.js');
const { resolveAdminSection, adminDesk } = await import('../web 7M/src/pages/admin-desk.js');

test('resolveAdminSection blocks ops-only sections and marketing alias when operations_desk is off', () => {
  for (const sec of ['goods', 'orders', 'follow', 'bulletins', 'ops', 'marketing']) {
    const res = resolveAdminSection(sec, false);
    assert.equal(res.blocked, true, `${sec} must be blocked when ops switch is off`);
  }
  for (const sec of ['overview', 'dashboard', 'people', 'growth', 'audit', 'workbench', 'users']) {
    const res = resolveAdminSection(sec, false);
    assert.equal(res.blocked, false, `${sec} should remain accessible when ops switch is off`);
  }
  for (const sec of ['goods', 'orders', 'follow', 'bulletins', 'ops', 'marketing']) {
    const res = resolveAdminSection(sec, true);
    assert.equal(res.blocked, false, `${sec} should be allowed when ops switch is on`);
  }
  assert.equal(resolveAdminSection('marketing', true).key, 'bulletins');
});

test('adminDesk makes zero backend calls for non-admin roles and blocked ops routes', async () => {
  const fetched = [];
  globalThis.fetch = async url => {
    fetched.push(url);
    return Response.json({});
  };

  // AD-01 & AD-02: 普通用户与客服一律 0 个 /api/admin/* 请求
  for (const role of ['user', 'support']) {
    state.me = { id: 10, nickname: '测试', role };
    state.config = { name: '转角', operations_desk: true };
    fetched.length = 0;
    await adminDesk('goods');
    await adminDesk('marketing');
    assert.equal(fetched.length, 0, `${role} must trigger zero admin requests`);
    assert.match(appEl.innerHTML, /权限提示/);
  }

  // AD-03 & AD-04: 管理员在 operations_desk 关闭时直达受控分区与 marketing 别名，0 个受控接口请求
  state.me = { id: 1, nickname: '管理员', role: 'admin' };
  state.config = { name: '转角', operations_desk: false };
  for (const target of ['goods', 'orders', 'follow', 'bulletins', 'ops', 'marketing']) {
    fetched.length = 0;
    await adminDesk(target);
    assert.equal(fetched.length, 0, `${target} must not fire any API when operations_desk is false`);
    assert.match(appEl.innerHTML, /该运营分区当前未开放/);
  }
});
