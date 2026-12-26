const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

test('The live card moves with the order, ends with it, and never stops the ordinary notification', async () => {
  const source = fs.readFileSync(require.resolve('../lib/mobile-push.ts'), 'utf8')
  const code = ts.transpileModule(source, {compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  }}).outputText
  const account = project_id => JSON.stringify({project_id, private_key:'mock', client_email:project_id})
  const env = {
    MOBILE_PUSH_ENABLED:'true', NEXT_PUBLIC_SUPABASE_URL:'https://mock.invalid',
    SUPABASE_SERVICE_ROLE_KEY:'mock', FIREBASE_SERVICE_ACCOUNT_JSON:account('original'),
    FILM_FIREBASE_SERVICE_ACCOUNT_JSON:account('bluru-test'),
  }
  const jobs = ['packed','on_the_way','delivered','cancelled','assigned'].map(status => ({
    id:status, event_key:`order:123:${status}:recipient`, order_id:'123', recipient_id:'recipient',
    role:status === 'assigned' ? 'driver' : 'customer',
    kind:status === 'assigned' ? 'driver_dispatch' : 'order_status',
    title:'test', body:'test', attempts:1,
  }))
  const messages = []
  let removed = 0, broken = ''
  const response = data => new Response(JSON.stringify(data))
  async function transport(url, options) {
    if (url.includes('oauth2.googleapis.com')) {
      const payload = options.body.get('assertion').split('.')[1]
      return response({access_token:JSON.parse(Buffer.from(payload,'base64url')).iss})
    }
    if (url.includes('fcm.googleapis.com')) {
      const message = JSON.parse(options.body).message
      if (broken === 'send' && message.apns?.live_activity_token) return new Response('{}',{status:400})
      const project = message.token === 'film' ? 'bluru-test' : 'original'
      assert.equal(options.headers.Authorization, 'Bearer ' + project)
      assert.equal(url, 'https://fcm.googleapis.com/v1/projects/' + project + '/messages:send')
      messages.push(message)
      return response({})
    }
    if (url.includes('/mobile_live_cards?')) {
      if (broken === 'table') return new Response('{}',{status:404})
      if (options?.method === 'DELETE') { removed++; return new Response(null,{status:204}) }
      return response([{device_token:'device-1',card_token:'ab12',arrives_at:'2026-12-26T11:46:00Z'}])
    }
    if (url.includes('/rpc/')) return response(jobs)
    if (url.includes('/orders?')) return response([{order_status:'packed', payment_status:'cod'}])
    if (url.includes('/drivers?')) return response([{id:'recipient'}])
    if (url.includes('/mobile_push_devices?')) return response(url.includes('role=eq.driver')
      ? [{token:'driver'}] : [{token:'bluru-test/film'}, {token:'standard'}])
    return response([])
  }
  const sender = {}
  const imports = name => name === 'next/server' ? {} : {
    createHash:require('node:crypto').createHash,
    createSign:()=>({update(){return this},end(){},sign:()=>Buffer.from('mock')}),
  }
  new Function('require','exports','process','fetch',code)(imports,sender,{env},transport)
  const result = await sender.drainMobilePush()
  assert.equal(result.failed,0)
  const cards = messages.filter(m=>m.apns?.live_activity_token)
  assert.deepEqual(cards.map(m=>[m.apns.payload.aps.event, m.apns.payload.aps['content-state'].step]), [['update',1],['update',2],['end',3],['end',0]])
  assert.ok(cards.every(m=>m.token === 'device-1' && !m.notification && !m.data))
  assert.equal(cards[0].apns.payload.aps['stale-date'], Date.parse('2026-12-26T11:46:00Z')/1000)
  assert.equal(removed, 2)
  assert.equal(messages.filter(m=>m.token === 'standard').length, 3)
  // The table may be missing, or Apple may refuse the card.
  for (const fault of ['table','send']) {
    broken = fault; messages.length = 0
    const again = await sender.drainMobilePush()
    assert.equal(again.failed, 0)
    assert.equal(messages.filter(m=>m.token === 'standard').length, 3)
  }
})
