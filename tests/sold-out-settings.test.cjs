const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const path = require('node:path')

function load(file, dependencies = {}, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
  const module = { exports: {} }
  vm.runInNewContext(code, { module, exports: module.exports, Response, console, process: { env: {} }, require: name => dependencies[name], ...globals })
  return module.exports
}
const noticeSettings = () => load('lib/sold-out.ts')

test('notice is off by default and offers illustrated or simple presentation', () => {
  const { parseSoldOutNotice, SOLD_OUT_MESSAGE } = noticeSettings()
  for (const value of [null, undefined, {}, { enabled: 'true' }]) assert.equal(parseSoldOutNotice(value).enabled, false)
  assert.equal(parseSoldOutNotice({ enabled: true, style: 'simple' }).style, 'simple')
  assert.equal(parseSoldOutNotice({ enabled: true, style: 'illustrated' }).enabled, true)
  assert.match(SOLD_OUT_MESSAGE, /still order now/)
  assert.match(SOLD_OUT_MESSAGE, /tomorrow at 9 AM/)
})

test('notice changes require admin and validate payloads before writing', async () => {
  let admin = false, writes = 0, fail = false, saved
  const api = load('app/api/settings/route.ts', {
    '@/lib/sold-out': noticeSettings(), 'next/server': { NextResponse: Response },
    '@/app/api/admin/login/route': { isAdminRequest: () => admin },
  }, { fetch: async (_, options) => {
    writes++
    saved = JSON.parse(options.body).value
    return Response.json(fail ? {} : [{ key: 'sold_out_notice', value: saved }], { status: fail ? 500 : 200 })
  } })
  const request = value => ({ json: async () => ({ key: 'sold_out_notice', value }) })
  assert.equal((await api.PATCH(request({ enabled: true, style: 'simple' }))).status, 401)
  assert.equal(writes, 0)
  admin = true
  assert.equal((await api.PATCH(request({ enabled: 'true', style: 'simple' }))).status, 400)
  assert.equal(writes, 0)
  assert.equal((await api.PATCH(request({ enabled: true, style: 'simple' }))).status, 200)
  assert.equal(saved.enabled, true)
  assert.equal((await api.PATCH(request({ enabled: false, style: 'illustrated' }))).status, 200)
  assert.equal(saved.enabled, false)
  fail = true
  assert.equal((await api.PATCH(request({ enabled: true, style: 'simple' }))).status, 500)
})

test('first save inserts a missing setting and subsequent reads expose saved appearance', async () => {
  let stored, calls = []
  const api = load('app/api/settings/route.ts', {
    '@/lib/sold-out': noticeSettings(), 'next/server': { NextResponse: Response },
    '@/app/api/admin/login/route': { isAdminRequest: () => true },
  }, { fetch: async (url, options) => {
    calls.push(options.method ?? 'GET')
    if (options.method === 'PATCH') return Response.json([])
    if (options.method === 'POST') { stored = JSON.parse(options.body); return new Response(null, { status: 201 }) }
    return Response.json([stored])
  } })
  assert.equal((await api.PATCH({ json: async () => ({ key: 'sold_out_notice', value: { enabled: true, style: 'simple' } }) })).status, 200)
  const response = await api.GET()
  assert.equal((await response.json()).sold_out_notice.enabled, true)
  assert.match(response.headers.get('Cache-Control'), /no-store/)
  assert.deepEqual(calls, ['PATCH', 'POST', 'GET'])
})

test('analytics cannot crowd the website notice out of the 1000-row settings response', async () => {
  const api = load('app/api/settings/route.ts', {
    '@/lib/sold-out': noticeSettings(), 'next/server': { NextResponse: Response },
    '@/app/api/admin/login/route': { isAdminRequest: () => false },
  }, { fetch: async url => {
    const filtered = url.includes('key=not.like.analytics_*')
      && url.includes('key=not.in.(shop_device_ids,shop_device_ids_today)')
    return Response.json(filtered
      ? [{ key: 'sold_out_notice', value: { enabled: true, style: 'simple' } }]
      : Array.from({ length: 1000 }, (_, i) => ({ key: `analytics_day_${i}`, value: {} })))
  } })
  const settings = await (await api.GET()).json()
  assert.equal(settings.sold_out_notice.enabled, true)
  assert.equal(Object.keys(settings).some(key => key.startsWith('analytics_')), false)
})
