const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')

test('Premium order events use only buyer credentials and one data-only message per device', async () => {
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
  const response = data => new Response(JSON.stringify(data))
  async function transport(url, options) {
    if (url.includes('oauth2.googleapis.com')) {
      const payload = options.body.get('assertion').split('.')[1]
      return response({access_token:JSON.parse(Buffer.from(payload,'base64url')).iss})
    }
    if (url.includes('fcm.googleapis.com')) {
      const message = JSON.parse(options.body).message
      const project = message.token === 'film' ? 'bluru-test' : 'original'
      assert.equal(options.headers.Authorization, 'Bearer ' + project)
      assert.equal(url, 'https://fcm.googleapis.com/v1/projects/' + project + '/messages:send')
      messages.push(message)
      return response({})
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
  const film = messages.filter(m=>m.token === 'film')
  assert.deepEqual(film.map(m=>m.data.status), ['packed','on_the_way','delivered','cancelled'])
  assert.ok(film.every(m=>!m.notification && !m.android.notification && m.data.orderId === '123'))
  assert.deepEqual(messages.filter(m=>m.token === 'standard').map(m=>m.android.notification.channel_id),
    ['orders','orders','orders'])
  assert.equal(messages.find(m=>m.token === 'driver').android.notification.sound,'partner_reward')
  assert.ok(messages.filter(m=>m.token === 'standard').every(m=>m.apns.payload.aps.sound === 'buyer_doorbell.wav' && m.apns.payload.aps.category === 'order'))
  assert.ok(messages.filter(m=>m.token !== 'standard').every(m=>!m.apns))
})
