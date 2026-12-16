// 龙娘（GPT 娘）姿势皮肤 + 语音朗读的自检。
// 运行：node tests/pet_skin_voice.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const store = {};
globalThis.window = { HUALI_STATIC_DEMO: false, addEventListener(){}, scrollTo(){}, innerWidth: 1200, innerHeight: 900 };
globalThis.sessionStorage = { getItem: () => null, setItem(){}, removeItem(){} };
globalThis.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
};
globalThis.document = {
  querySelector: () => null, querySelectorAll: () => [], addEventListener(){},
  createElement: () => ({ appendChild(){}, classList: { add(){}, remove(){}, toggle(){} } }),
  documentElement: { style: { setProperty(){} } },
};
globalThis.fetch = async () => ({ ok: false, json: async () => ({ error: 'mock' }) });
globalThis.location = { hash: '', href: 'http://localhost/' };

const { SKINS, SKIN_LIST, DEFAULT_SKIN, resolveAct, festivalAct, getSkinId } =
  await import('../web 7M/src/components/pet-skins.js');
const { cleanForSpeech, chunkForSpeech, getVoiceRate, setVoiceRate, getVoiceOn, setVoiceOn, speak, voiceSupported } =
  await import('../web 7M/src/components/pet-voice.js');

test('codex龙娘默认皮肤：原创 2D 过渡静态形象、资源存在、旧非商用素材已移除', () => {
  const skin = SKINS.gpt;
  assert.equal(skin.id, 'gpt', '内部皮肤 id 保留兼容旧本地存储');
  assert.equal(skin.name, 'codex龙娘');
  assert.ok(skin.note.includes('原创'));
  assert.ok(skin.mode === 'static');
  assert.equal(DEFAULT_SKIN, 'gpt');
  assert.equal(SKIN_LIST[0].id, 'gpt', 'codex龙娘排第一位');
  assert.ok(skin.acts.idle && skin.acts.greet);
  assert.equal(skin.atlas, '/assets/ai-pet/codex-longniang.svg');
  assert.ok(fs.existsSync(path.join(ROOT, 'web 7M', 'assets', 'ai-pet', 'codex-longniang.svg')), '缺原创形象文件');
  const svg = fs.readFileSync(path.join(ROOT, 'web 7M', 'assets', 'ai-pet', 'codex-longniang.svg'), 'utf8');
  assert.ok(svg.includes('<svg') && svg.includes('codex龙娘'));
  // 旧的 CrossPet 非商用姿势素材目录应已从仓库移除，避免误用/误分发
  assert.equal(fs.existsSync(path.join(ROOT, 'web 7M', 'assets', 'ai-pet', 'gpt')), false, '旧 CrossPet 非商用素材仍在仓库');
});

test('状态映射：静态过渡形象回落 idle；大乔/小毛图集皮肤不受影响', () => {
  const gpt = SKINS.gpt;
  assert.equal(resolveAct(gpt, 'typing').act, 'idle');
  assert.equal(resolveAct(gpt, 'review').act, 'idle');
  assert.equal(resolveAct(gpt, 'point').act, 'idle');
  assert.equal(resolveAct(gpt, 'greet').act, 'greet');
  // 大乔没有 think/write，仍走原来的 lie。
  assert.equal(resolveAct(SKINS.daqiao, 'review').act, 'lie');
  assert.equal(resolveAct(SKINS.daqiao, 'typing').act, 'lie');
});

test('节日装扮：默认静态过渡形象不携带旧节日图；其他皮肤保持可区分', () => {
  assert.equal(festivalAct(SKINS.gpt, new Date('2026-02-18T10:00:00')), '');
  assert.equal(festivalAct(SKINS.gpt, new Date('2026-10-03T10:00:00')), '');
  assert.equal(festivalAct(SKINS.daqiao, new Date('2026-02-18T10:00:00')), '');
  assert.equal(SKINS.zhuan.name, '团子小兽');
  assert.notEqual(SKINS.daqiao.name, SKINS.gpt.name);
  assert.notEqual(SKINS.xiaomao.name, SKINS.gpt.name);
});

test('语音文本清洗：Markdown、链接、表情都读不出来', () => {
  const out = cleanForSpeech('**发布** 的步骤：\n1. 点 [这里](https://a.b) 🎉\n`code`');
  assert.ok(!out.includes('*'), out);
  assert.ok(!out.includes('http'), out);
  assert.ok(!out.includes('🎉'), out);
  assert.ok(out.includes('发布'), out);
  assert.deepEqual(chunkForSpeech('好。'.repeat(120)).length > 1, true, '长句要切开');
});

test('语速与开关：范围受限，写进 localStorage', () => {
  setVoiceRate(3);
  assert.equal(getVoiceRate(), 1.4);
  setVoiceRate(.2);
  assert.equal(getVoiceRate(), .8);
  setVoiceOn(false);
  assert.equal(getVoiceOn(), false);
  // Node 里没有 speechSynthesis：speak 应该安静地返回 false，不能抛错。
  assert.equal(voiceSupported(), false);
  assert.equal(speak('你好'), false);
});
