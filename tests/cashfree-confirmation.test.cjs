const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')

const source = fs.readFileSync(path.join(__dirname, '../lib/cashfree-confirmation.ts'), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

function fixture({ gateway = {}, status = 200, race = false } = {}) {
  const order = {
    id: 'test-order',
    user_id: 'test-user',
    razorpay_order_id: 'cf_test',
    payment_status: 'pending',
    order_status: 'placed',
    total_amount: 359,
  }
  const observed = { changes: 0, notifications: 0, gatewayLookups: 0 }
  const after = []
  const module = { exports: {} }
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    AbortSignal,
    process: { env: {
      NEXT_PUBLIC_SUPABASE_URL: 'https://database.invalid',
      SUPABASE_SERVICE_ROLE_KEY: 'test-only',
      CASHFREE_APP_ID: 'test-only',
      CASHFREE_SECRET_KEY: 'test-only',
    } },
    require: name => name === 'next/server'
      ? { after: callback => after.push(callback) }
      : { notifyAllDrivers: async () => { observed.notifications++ } },
    fetch: async (url, init) => {
      if (url.startsWith('https://api.cashfree.com')) {
        observed.gatewayLookups++
        return Response.json({ order_id: 'cf_test', order_currency: 'INR', order_amount: 359, order_status: 'PAID', ...gateway }, { status })
      }
      const filter = new URL(url).searchParams
      if (filter.has('user_id') && filter.get('user_id') !== 'eq.test-user') return Response.json([])
      if (init.method === 'PATCH') {
        assert.equal(filter.get('payment_status'), 'eq.pending')
        assert.equal(filter.get('order_status'), 'neq.cancelled')
        assert.equal(filter.get('total_amount'), 'eq.359')
        if (order.payment_status === 'paid') return Response.json([])
        order.payment_status = 'paid'
        if (race) return Response.json([])
        observed.changes++
      }
      return Response.json([order])
    },
  })
  return { confirm: module.exports.confirmCashfreePayment, observed, after }
}

test('a verified payment confirms once and queues one notification across duplicate callbacks', async () => {
  const { confirm, after, observed } = fixture()
  const results = await Promise.all([confirm({ cashfreeId: 'cf_test' }), confirm({ cashfreeId: 'cf_test' })])
  assert.deepEqual(results.map(result => result.changed).sort(), [false, true])
  assert.equal(observed.changes, 1)
  assert.equal(after.length, 1)
  await after[0]()
  assert.equal(observed.notifications, 1)
})

test('a competing confirmation returns the paid order without scheduling a duplicate', async () => {
  const { confirm, after } = fixture({ race: true })
  const result = await confirm({ cashfreeId: 'cf_test' })
  assert.equal(result.changed, false)
  assert.equal(result.order.payment_status, 'paid')
  assert.equal(after.length, 0)
})

for (const [label, options, expected] of [
  ['wrong amount', { gateway: { order_amount: 358.99 } }, 422],
  ['wrong currency', { gateway: { order_currency: 'USD' } }, 422],
  ['wrong gateway order', { gateway: { order_id: 'cf_other' } }, 422],
  ['incomplete payment', { gateway: { order_status: 'ACTIVE' } }, 409],
  ['gateway outage', { status: 503 }, 503],
]) {
  test(`${label} never changes the order`, async () => {
    const { confirm, observed } = fixture(options)
    await assert.rejects(confirm({ cashfreeId: 'cf_test' }), { status: expected })
    assert.equal(observed.changes, 0)
  })
}

test('a customer can only verify an order on their own account', async () => {
  const { confirm, observed } = fixture()
  await assert.rejects(confirm({ cashfreeId: 'cf_test', userId: 'other-user' }), { status: 404 })
  assert.equal(observed.gatewayLookups, 0)
})
