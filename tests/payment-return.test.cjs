const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')

const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../components/PaymentReturn.tsx'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

async function open({ pending, pathname = '/order', search = '', paid = true, offline = false }) {
  const asked = [], went = [], heard = {}
  const state = { paid, visibilityState: 'visible' }
  const listen = { addEventListener: (name, run) => { heard[name] = run }, removeEventListener: name => { delete heard[name] } }
  let leave
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, URLSearchParams,
    require: () => ({ useEffect: run => { leave = run() } }),
    localStorage: { getItem: () => pending === undefined ? null : typeof pending === 'string' ? pending : JSON.stringify(pending) },
    window: { ...listen, location: { pathname, search, replace: url => went.push(url) } },
    document: { ...listen, get visibilityState() { return state.visibilityState } },
    fetch: async (url, init) => { asked.push([url, JSON.parse(init.body).order_id]); if (offline) throw new Error('offline'); return { ok: state.paid } },
  })
  module.exports.default(); await settle()
  return { asked, went, heard, state, leave: () => leave() }
}
const online = { cashfreeOrderId: 'cf_1', paymentType: 'Online' }

test('A paid order found on return goes to its confirmation', async () => {
  const page = await open({ pending: online })
  assert.deepEqual(page.asked, [['/api/cashfree/verify', 'cf_1']])
  assert.deepEqual(page.went, ['/thank-you?cashfree_order_id=cf_1'])
})

test('An unpaid order stays put, and is checked again on coming back', async () => {
  const page = await open({ pending: online, paid: false })
  assert.deepEqual(page.went, [])
  page.state.visibilityState = 'hidden'; page.heard.visibilitychange(); await settle()
  assert.equal(page.asked.length, 1)
  page.state.visibilityState = 'visible'; page.state.paid = true
  page.heard.visibilitychange(); page.heard.pageshow(); await settle()
  assert.equal(page.asked.length, 2)
  assert.deepEqual(page.went, ['/thank-you?cashfree_order_id=cf_1'])
  page.leave(); assert.deepEqual(page.heard, {})
})

test('Nothing is asked without an online payment, or where the page confirms it itself', async () => {
  for (const visit of [{}, { pending: 'broken{' }, { pending: 'null' }, { pending: { realOrderId: 'x', paymentType: 'COD' } },
    { pending: online, pathname: '/thank-you' }, { pending: online, search: '?cashfree_order_id=cf_1' }]) {
    const page = await open(visit)
    assert.deepEqual([page.asked, page.went], [[], []])
  }
})

test('No connection leaves the page as it is', async () => {
  assert.deepEqual((await open({ pending: online, offline: true })).went, [])
})
