// Run from shop/ with node --test scripts/shop-v2.test.mjs. All network responses are synthetic.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
function moduleFor(file, bindings, select = text=>text) {
  const text = select(readFileSync(new URL(file,import.meta.url),'utf8')).replaceAll('import.meta.env','({})')
  const js = ts.transpile(text,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS})
  const exports = {}
  vm.runInNewContext(js,{exports,URLSearchParams,Response,Request, ...bindings})
  return exports
}
function auth(fetch) {
  const storage = new Map()
  const api = moduleFor('../src/lib/customer-auth.ts',{fetch,navigator:{},window:{dispatchEvent(){}},CustomEvent,localStorage:{
    getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)
  }})
  api.saveCustomerSession({access_token:'old',refresh_token:'initial',expires_at:1})
  return api
}
test('refresh is shared by concurrent callers', async()=>{
  let n=0
  const api=auth(async()=>{n++;return Response.json({access_token:'renewed',refresh_token:'rotated'})})
  const results=await Promise.all([api.getValidCustomerSession(),api.getValidCustomerSession()])
  assert.equal(n,1)
  assert.ok(results.every(s=>s.refresh_token==='rotated'))
})
test('temporary outage retains the customer, revoked refresh signs out',async()=>{
  const api=auth(async()=>new Response('',{status:503}))
  await assert.rejects(api.getValidCustomerSession())
  assert.equal(api.readCustomerSession().refresh_token,'initial')
  const revoked=auth(async()=>Response.json({error_code:'refresh_token_not_found'},{status:400}))
  assert.equal(await revoked.getValidCustomerSession(),null)
  assert.equal(revoked.readCustomerSession(),null)
})
test('logout during refresh is not reversed',async()=>{
  const api=auth(async()=>{api.clearCustomerSession();return Response.json({access_token:'late',refresh_token:'late'})})
  assert.equal(await api.getValidCustomerSession(),null)
})
for(const method of ['CARD','PROMPTPAY','AUTO'])test('Stripe '+method+' uses one stable order key and exact amount',async()=>{
  const sent=[]
  const api=moduleFor('../../workers/r2-upload/src/index.ts',{
    serviceRest:async(_env,path)=>path.startsWith('commerce_orders?')?[{id:'order1',public_token:'token',payment_method:'STRIPE',currency:'THB',shipping_amount:100,reservation_expires_at:new Date(Date.now()+3600000).toISOString()}]:
      path.startsWith('commerce_order_items?')?[{sku:'SKU',unit_price:8900,title:'Example'}]:[{site_url:'https://shop.example',stripe_enabled:true,stripe_promptpay_enabled:true}],
    fetch:async(_url,init)=>{sent.push(init);return Response.json({id:'session',url:'https://checkout.stripe.com/example'})}
  },s=>s.slice(s.indexOf('function minorAmount'),s.indexOf('async function createStripeFullRefund'))+'\nexport {createStripeCheckoutSession}')
  for(let i=0;i<2;i++)await api.createStripeCheckoutSession({STRIPE_SECRET_KEY:'test'},'order1',method)
  const body=new URLSearchParams(sent[0].body)
  assert.equal(body.get('payment_method_types[0]'),method==='PROMPTPAY'?'promptpay':'card')
  assert.equal(body.get('payment_method_types[1]'),method==='AUTO'?'promptpay':null)
  assert.equal(body.get('line_items[0][price_data][unit_amount]'),'890000')
  assert.equal(body.get('line_items[1][price_data][unit_amount]'),'10000')
  for(const req of sent)assert.equal(req.headers['Idempotency-Key'],'shop-order-order1')
})
