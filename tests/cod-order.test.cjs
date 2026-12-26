const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const ts = require('typescript')

const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../app/api/orders/cod/route.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

test('A cash order is answered before WhatsApp is, and the message is still sent once', async () => {
  const later = [], sent = []
  const saved = { id: 'order-1', payment_status: 'cod', customer_phone: '0000000000', customer_name: 'Test', items: [], total_amount: 195 }
  const stubs = {
    'next/server': { after: work => later.push(work), NextResponse: Response },
    'iron-session': { getIronSession: async () => ({ userId: 'user-1' }) },
    'next/headers': { cookies: async () => ({}) },
    '@/lib/push-notify': { notifyAllDrivers: async id => { sent.push(['drivers', id]) } },
    '@/lib/aisensy': { summarizeItems: () => 'items', sendOrderConfirmationOnce: async input => { sent.push(['whatsapp', input.orderId, input.paymentMode]) } },
    '@/lib/delivery-zone': { ALLOWED_DELIVERY_PINCODES: ['560064'], normalizePincode: String, isAllowedDeliveryPincode: () => true, checkDeliveryZone: () => ({ deliverable: true }) },
  }
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, console, AbortSignal, Response,
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://database.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test-only' } },
    require: name => stubs[name] ?? {},
    fetch: async (url, init) => url.endsWith('/orders') && init.method === 'POST' ? Response.json([saved]) : Response.json([{ id: 'user-1' }]),
  })
  const response = await module.exports.POST({ json: async () => ({ payment_status: 'cod', customer_name: 'Test', total_amount: 195,
    items: [{ productId: 'a', pricePerKg: 195, quantity: 1 }], delivery_address: { pincode: '560064', lat: 13, lng: 77 } }) })
  assert.equal(response.status, 201)
  assert.equal((await response.json()).id, 'order-1')
  assert.deepEqual(sent, [])
  await Promise.all(later.map(work => work()))
  assert.deepEqual(sent, [['drivers', 'order-1'], ['whatsapp', 'order-1', 'COD']])
})
