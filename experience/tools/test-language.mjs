import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

// Exercise the scripts in their production load order without requiring
// a browser during the independent repository's offline build.
const scripts = ['portal.js', 'station.js', 'operations.js', 'business.js', 'runtime.js']
  .map(file => readFileSync(new URL('../../public/i18n/' + file, import.meta.url), 'utf8'))

function load(saved) {
  const values = new Map([['hn.language', saved]])
  const window = {
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    addEventListener() {},
  }
  const document = {
    readyState: 'loading', documentElement: {}, addEventListener() {},
    getElementById() {}, querySelectorAll: () => [],
  }
  const scope = {
    window, document, Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    MutationObserver: class { observe() {} takeRecords() {} },
  }
  for (const script of scripts) runInNewContext(script, scope)
  return { window, document, values, ...window.HNI18n }
}

test('选择语言后使用原始浏览器存储，忽略无效语言和站点代理', () => {
  const { window, document, values, getLanguage, setLanguage, t } = load('other')
  assert.equal(getLanguage(), 'zh-CN')
  assert.equal(t('登录'), '登录')
  window.localStorage = { setItem: () => assert.fail('不应写入站点会话') }
  setLanguage('en')
  assert.equal(document.documentElement.lang, 'en')
  assert.equal(values.get('hn.language'), 'en')
  assert.equal(t('登录'), 'Sign in')
  setLanguage('__proto__')
  assert.equal(getLanguage(), 'en')
  setLanguage('ja')
  assert.equal(t('登录'), 'ログイン')
  assert.equal(load(values.get('hn.language')).getLanguage(), 'ja')
  setLanguage('zh-CN')
  assert.equal(t(' 登录 '), ' 登录 ')
})

test('动态读数保留测点编号、数值、时刻和单位，优先采用完整词条', () => {
  const { t } = load('en')
  assert.equal(t('项目中心 · 汇能智能'), 'Projects · Huineng')
  assert.equal(t('网关回放　06/16 11:00:00'), 'Gateway replay　06/16 11:00:00')
  assert.equal(t('1号配电房 · in1.p · 2.43 kW'), 'Substation 1 · in1.p · 2.43 kW')
  assert.equal(t('2026 年 12 月 29 日 12时01分03秒'), 'Dec 29, 2026 12:01:03')
  assert.equal(t('3 台设备 / 12 个测点'), '3 devices / 12 points')
  assert.equal(t('1 个月'), '1 month')
  assert.equal(t('12 个月'), '12 months')
  assert.equal(t('  A-101.bat-1  '), '  A-101.bat-1  ')
  assert.equal(load('ja').t('12 个月'), '12 か月')
})
