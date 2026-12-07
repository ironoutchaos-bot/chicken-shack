const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

function checkoutHarness({ mode = 'cod', failSave = false, packPrice = 188, quantity = 2, deliveryFee = 30, couponResponses = [], soldOut = false, commerce = null, benefitsFail = false, user = { id: 'test-user', name: 'Test Customer', phone: '9000000000' } } = {}) {
  let cursor = 0, clears = 0, confirmations = 0, logins = 0, gatewayCalls = 0
  const slots = [], requests = [], effects = [], storage = new Map()
  const cart = [{ productId: 'curry-500', name: 'Curry Cut', pricePerKg: packPrice, quantity, imageUrl: null, weightPerUnit: 500, unit: 'g', pieceSize: 'Small', itemNote: 'Cut preference test' }]
  const jsx = (type, props) => ({ type, props: props || {} })
  const hooks = {
    useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value }] },
    useRef(initial) { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index] },
    useEffect(effect) { cursor++; if (commerce) effects.push(effect) },
  }
  const pageWindow = { location: { origin: 'https://test.invalid', href: '' }, dataLayer: [] }
  const response = (body, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body })
  const module = { exports: {} }
  const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../app/order/components/CartSheet.tsx'), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  vm.runInNewContext(compiled, {
    exports: module.exports, module, window: pageWindow, console, AbortSignal, AbortController, crypto: require('node:crypto').webcrypto, process: { env: {} },
    localStorage: { setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref(); return timer }, clearTimeout,
    fetch: async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : null
      requests.push({ url, body })
      if (url === '/api/web-commerce' && !body) return response(commerce, !benefitsFail)
      if (url === '/api/web-commerce' && body?.code) return response(commerce?.account?.referralEligible === false
        ? { valid: false, error: 'You’ve already placed an order. Referral discounts are only available on your first order.' }
        : { valid: true, discount: 100, label: 'Referral' })
      if (url === '/api/coupon/validate' && couponResponses.length) return couponResponses.shift()
      if (url === '/api/coupon/validate') return response({ valid: true, discount: 188, label: 'Buy 1 Get 1 Free', freeItems: [{ productId: 'curry-500', quantity: 1 }] })
      if (url === '/api/cashfree/create-order') return response({ order_id: 'cf-test', payment_session_id: 'session-test' })
      if (url === '/api/orders/cod') return response(failSave ? { error: 'Test order save failure' } : { id: 'order-test' }, !failSave)
      return response({})
    },
    require(name) {
      if (name === '@/components/SoldOutNotice') return { __esModule: true, default: 'SoldOutNotice' }
      if (name === 'react') return hooks
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx }
      if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => key })
      if (name === './CartSheet.module.css') return {}
      if (name === './AddressSheetV2') return { __esModule: true, default: 'AddressSheet' }
      if (name === '@/lib/web-commerce-types') return { formatPaise: paise => '₹' + (paise / 100) }
      if (name === '@/lib/analytics-client') return { getAnalyticsDeviceId: () => 'test-device', trackFunnelEvent() {} }
      if (name === '@cashfreepayments/cashfree-js') return { load: async () => ({ checkout: async () => { gatewayCalls++ } }) }
      throw new Error(`Unexpected dependency: ${name}`)
    },
  })
  const noBenefits = { enabled: false, addons: [], account: null, error: false, reload() {}, updateAccount() {} }
  let props = { benefits: noBenefits, soldOutNotice: { enabled: soldOut, style: 'illustrated' }, open: true, onClose() {}, cart, onUpdateQty() {}, onClear() { clears++ }, user, onLoginRequired() { logins++ }, onOrderPlaced() { confirmations++ }, deliveryFee }
  function render() { cursor = 0; return module.exports.default(props) }
  function all(tree, predicate) { const found = []; function visit(node) { if (!node || typeof node !== 'object') return; if (Array.isArray(node)) return node.forEach(visit); if (predicate(node)) found.push(node); visit(node.props?.children) } visit(tree); return found }
  function text(node) { if (typeof node === 'string' || typeof node === 'number') return String(node); if (Array.isArray(node)) return node.map(text).join(''); return node?.props ? text(node.props.children) : '' }
  function button(label) { return all(render(), node => node.type === 'button' && text(node).includes(label))[0] }
  const address = { customerName: 'Test Customer', customerPhone: '9000000000', houseNumber: '42', streetAddress: 'Test Road', pincode: '560064', lat: 13.090123, lng: 77.630456 }
  function choosePayment() { button(mode === 'cod' ? 'Cash on Delivery' : 'Online').props.onClick() }
  async function confirmAddress() { const sheet = all(render(), node => node.type === 'AddressSheet')[0]; assert.equal(sheet.props.open, true); sheet.props.onConfirm(address); await new Promise(resolve => setTimeout(resolve, 20)) }
  async function coupon(code = 'TESTBOGO') {
    const input = all(render(), node => node.type === 'input' && /Enter coupon/.test(node.props.placeholder))[0]
    input.props.onChange({ target: { value: code } })
    await button('Apply').props.onClick()
  }
  async function loadBenefits() {
    props = {
      ...props,
      benefits: benefitsFail ? { ...noBenefits, error: true } : { ...noBenefits, ...commerce },
    }
  }
  function control(label) {
    return all(render(), node => node.props?.['aria-label'] === label)[0]
  }
  return { requests, storage, pageWindow, render, all, text, button, control, address, choosePayment, confirmAddress, coupon, loadBenefits, setQuantity(quantity) { props = { ...props, cart: [{ ...cart[0], quantity }] } }, counters: () => ({ clears, confirmations, logins, gatewayCalls }) }
}

test('COD submits exact address and product preferences then opens thank-you', async () => {
  const app = checkoutHarness()
  app.choosePayment()
  await app.confirmAddress()
  const order = app.requests.find(request => request.url === '/api/orders/cod').body
  assert.equal(order.payment_status, 'cod')
  assert.equal(order.total_amount, 406)
  assert.equal(order.delivery_address.lat, app.address.lat)
  assert.equal(order.delivery_address.lng, app.address.lng)
  assert.equal(order.items[0].quantity, 2)
  assert.equal(order.items[0].pieceSize, 'Small')
  assert.equal(order.items[0].itemNote, 'Cut preference test')
  assert.match(app.pageWindow.location.href, /thank-you\?cod=1&order_id=order-test/)
  assert.equal(app.counters().confirmations, 1)
})
test('online checkout saves pending order before payment gateway handoff', async () => {
  const app = checkoutHarness({ mode: 'cashfree' })
  app.choosePayment()
  await app.confirmAddress()
  const order = app.requests.find(request => request.url === '/api/orders/cod').body
  assert.equal(order.payment_status, 'pending')
  assert.equal(order.cashfree_order_id, 'cf-test')
  assert.equal(order.delivery_address.lat, app.address.lat)
  assert.equal(app.counters().gatewayCalls, 1)
  assert.equal(app.counters().confirmations, 0)
  assert.equal(JSON.parse(app.storage.get('bf-pending-payment')).realOrderId, 'order-test')
})
test('failed order save cannot redirect to thank-you or clear COD cart', async () => {
  const app = checkoutHarness({ failSave: true })
  app.choosePayment()
  await app.confirmAddress()
  assert.equal(app.pageWindow.location.href, '')
  assert.equal(app.counters().clears, 0)
  assert.equal(app.counters().confirmations, 0)
  assert.ok(app.text(app.render()).includes('Test order save failure'))
})
test('online save failure cannot open payment gateway', async () => {
  const app = checkoutHarness({ mode: 'cashfree', failSave: true })
  app.choosePayment()
  await app.confirmAddress()
  assert.equal(app.counters().gatewayCalls, 0)
  assert.equal(app.counters().clears, 0)
})
test('login is required before address or order submission', () => {
  const app = checkoutHarness({ user: null })
  app.choosePayment()
  assert.equal(app.counters().logins, 1)
  assert.equal(app.requests.length, 0)
})
test('BOGO discount and delivery fee are passed consistently', async () => {
  const app = checkoutHarness()
  await app.coupon()
  app.choosePayment()
  await app.confirmAddress()
  const order = app.requests.find(request => request.url === '/api/orders/cod').body
  assert.equal(order.coupon_code, 'TESTBOGO')
  assert.equal(order.total_amount, 218)
  assert.equal(order.coupon_discount, 188)
})
test('changing quantity removes old coupon discount before checkout', async () => {
  const app = checkoutHarness()
  await app.coupon()
  app.setQuantity(1)
  app.choosePayment()
  await app.confirmAddress()
  const order = app.requests.find(request => request.url === '/api/orders/cod').body
  assert.equal(order.coupon_code, null)
  assert.equal(order.coupon_discount, 0)
  assert.equal(order.total_amount, 218)
})


test('99% coupon on ₹209 revalidates before opening the ₹2 online payment', async () => {
  const quote = () => ({ ok: true, json: async () => ({ valid: true, discount: 207, label: '99% off' }) })
  const app = checkoutHarness({ mode: 'cashfree', packPrice: 209, quantity: 1, deliveryFee: 0, couponResponses: [quote(), quote()] })
  await app.coupon()
  app.choosePayment()
  await app.confirmAddress()
  assert.deepEqual(app.requests.map(request => request.url), [
    '/api/coupon/validate', '/api/coupon/validate', '/api/cashfree/create-order', '/api/orders/cod',
  ])
  assert.equal(app.requests[2].body.amount_inr, 2)
  assert.equal(app.requests[3].body.total_amount, 2)
  assert.equal(app.counters().gatewayCalls, 1)
})

for (const [name, checkoutResponse, message, displayedTotal] of [
  ['coupon settings outage', { ok: false, json: async () => ({ valid: false, error: 'Coupon verification is temporarily unavailable.' }) }, 'temporarily unavailable', '₹2'],
  ['disabled coupon', { ok: true, json: async () => ({ valid: false, error: 'This coupon is not active' }) }, 'not active', '₹209'],
  ['changed discount', { ok: true, json: async () => ({ valid: true, discount: 100, label: 'Updated coupon' }) }, 'discount changed', '₹109'],
]) {
  test(`${name} stops checkout before creating a payment and preserves the cart`, async () => {
    const applied = { ok: true, json: async () => ({ valid: true, discount: 207, label: '99% off' }) }
    const app = checkoutHarness({ mode: 'cashfree', packPrice: 209, quantity: 1, deliveryFee: 0, couponResponses: [applied, checkoutResponse] })
    await app.coupon()
    app.choosePayment()
    await app.confirmAddress()
    assert.equal(app.requests.length, 2)
    assert.equal(app.counters().gatewayCalls, 0)
    assert.equal(app.counters().clears, 0)
    assert.ok(app.text(app.render()).includes(message))
    assert.ok(app.text(app.button('Online')).includes(displayedTotal))
  })
}

for (const mode of ['cod', 'cashfree']) {
  test(`${mode} checkout stays open while sold out and saves next-day 9 AM delivery notes`, async () => {
    const app = checkoutHarness({ mode, soldOut: true })
    const paymentButton = app.button(mode === 'cod' ? 'Cash on Delivery' : 'Pay')
    assert.equal(paymentButton.props.disabled, false)
    app.choosePayment()
    await app.confirmAddress()
    const order = app.requests.find(request => request.url === '/api/orders/cod')
    assert.ok(order)
    assert.equal(order.body.notes, 'Sold-out preorder: deliver tomorrow at 9 AM.')
    assert.ok(app.all(app.render(), node => node.type === 'SoldOutNotice').length)
  })
}


test('cart applies server-designated referrals and includes selected add-ons in the COD total', async () => {
  const addonId = 'ee2ed037-57a4-4c85-84d3-1b65ae1cbb85'
  const app = checkoutHarness({
    packPrice: 209, quantity: 1, deliveryFee: 0,
    commerce: {
      enabled: true, account: { balancePaise: 0, activity: [], referralEligible: true, settings: { enabled: true } },
      addons: [{ id: addonId, name: 'Broth bones', price_paise: 1000, max_quantity: 1 }],
    },
  })
  await app.loadBenefits()
  app.control('Add Broth bones').props.onClick()
  await app.coupon('BFREF-123456789ABC')
  app.choosePayment()
  await app.confirmAddress()
  const order = app.requests.find(request => request.url === '/api/orders/cod').body
  assert.equal(order.total_amount, 119)
  assert.equal(order.coupon_code, null)
  assert.equal(order.web_benefits.referralCode, 'BFREF-123456789ABC')
  assert.deepEqual(order.web_benefits.addons, { [addonId]: 1 })
  assert.match(order.web_benefits.requestId, /^[0-9a-f-]{36}$/)
})


test('returning customers see a coupon-only code field and a clear referral error', async () => {
  const app = checkoutHarness({
    commerce: { enabled: true, addons: [], account: { balancePaise: 0, activity: [], referralEligible: false, settings: { enabled: true } } },
  })
  await app.loadBenefits()
  const fields = app.all(app.render(), node => node.type === 'input' && node.props.placeholder)
  assert.equal(fields[0].props.placeholder, 'Enter coupon code')
  await app.coupon('BFREF-123456789ABC')
  assert.match(app.text(app.render()), /You’ve already placed an order/)
  assert.ok(app.button('Online'))
})

test('benefits load silently and show a retry on failure while regular checkout stays available', async () => {
  const app = checkoutHarness({ commerce: { enabled: true }, benefitsFail: true })
  assert.doesNotMatch(app.text(app.render()), /Checking add-ons and referral eligibility/)
  await app.loadBenefits()
  assert.match(app.text(app.render()), /Could not refresh cart benefits/)
  assert.ok(app.button('Retry'))
  assert.equal(app.button('Cash on Delivery').props.disabled, false)
})
