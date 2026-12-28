// Local Stripe Checkout integration. No Supabase, inventory or production endpoints.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {createHmac, randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const offline=process.argv[2]==='--offline'
const key=offline?'sk_test_fixture':process.env.SHOP_TEST_STRIPE_KEY
const signing=offline?'whsec_fixture':process.env.SHOP_TEST_WEBHOOK_SECRET
if(!/^([rs]k)_test_\w+$/.test(key||'') || !/^whsec_\w+$/.test(signing||'')){
  throw Error('Requires SHOP_TEST_STRIPE_KEY (test only) and SHOP_TEST_WEBHOOK_SECRET')
}
const env={STRIPE_SECRET_KEY:key,STRIPE_WEBHOOK_SECRET:signing}
const origin='http://127.0.0.1:4242'
const endpoint='https://api.stripe.com/v1/checkout/sessions'
const orders=new Map()
const fixtures=new Map()
const headers={authorization:'Bearer '+key}

async function createSession(url,init){
  assert.equal(url,endpoint)
  assert.equal(init.method,'POST')
  assert.ok(init.headers.authorization===headers.authorization)
  const form=new URLSearchParams(init.body)
  const id=form.get('metadata[order_id]')
  const order=orders.get(id)
  assert.equal(form.get('payment_method_types[0]'),order.method.toLowerCase())
  assert.equal(form.get('payment_method_types[1]'),null)
  assert.equal(form.get('line_items[0][price_data][unit_amount]'),'10000')
  assert.equal(form.get('line_items[0][price_data][currency]'),'thb')
  assert.equal(form.get('success_url'),origin+'/order/'+order.public_token+'/?payment=success')
  if(offline){
    const session={id:'cs_test_'+randomUUID(),url:'https://checkout.stripe.com/fixture',livemode:false,
      metadata:{order_id:id},payment_status:'unpaid',amount_total:10000,currency:'thb',payment_intent:'pi_'+randomUUID()}
    fixtures.set(session.id,session)
    return Response.json(session)
  }
  const response=await fetch(endpoint,{...init,redirect:'error'})
  assert.ok(response.ok)
  const session=await response.json()
  assert.equal(session.livemode,false)
  assert.equal(session.metadata.order_id,id)
  return Response.json(session)
}

async function serviceRest(_,path,init){
  if(path.startsWith('commerce_orders?'))return [orders.get(new URLSearchParams(path.split('?')[1]).get('id').slice(3))]
  if(path.startsWith('commerce_order_items?'))return [{title:'Sandbox only',sku:'TEST',unit_price:100}]
  if(path.startsWith('commerce_store_settings?'))return [{site_url:origin,stripe_enabled:true,stripe_promptpay_enabled:true}]
  const args=JSON.parse(init.body)
  const order=orders.get(args.target_order_id)
  if(path==='rpc/attach_commerce_gateway_checkout'){
    assert.match(args.checkout_session_id,/^cs_test_[a-zA-Z0-9_-]+$/)
    assert.equal(new URL(args.checkout_url).origin,'https://checkout.stripe.com')
    order.session=args.checkout_session_id
    return
  }
  assert.equal(path,'rpc/process_gateway_payment_event')
  if(!order || order.session!==args.event_payload.objectId || args.normalized_event!=='PAYMENT_SUCCEEDED')return
  assert.ok(args.provider_event_id && args.provider_payment_id)
  assert.equal(args.amount_minor,10000)
  assert.equal(args.currency_code,'THB')
  const session=offline?fixtures.get(order.session):await (await fetch(endpoint+'/'+order.session+'?expand%5B%5D=payment_intent.latest_charge',{headers,redirect:'error'})).json()
  assert.equal(session.id,order.session)
  assert.equal(session.livemode,false)
  assert.equal(session.payment_status,'paid')
  assert.equal(session.metadata.order_id,order.id)
  const intent=session.payment_intent
  assert.equal(offline?intent:intent.id,args.provider_payment_id)
  if(!offline){
    assert.equal(intent.status,'succeeded')
    const details=intent.latest_charge.payment_method_details
    assert.equal(details.type,order.method.toLowerCase())
    order.wallet=details.card?.wallet?.type
  }
  assert.equal(session.amount_total,10000)
  assert.equal(session.currency,'thb')
  if(!order.paid){
    order.paid=true
    console.log(offline?'SIMULATED':'STRIPE TEST',order.method,order.wallet||'','paid + signed webhook + session verified')
  }
}

const source=readFileSync(new URL('../../workers/r2-upload/src/index.ts',import.meta.url),'utf8')
const section=(from,to)=>source.slice(source.indexOf(from),source.indexOf(to))
const code=section('function minorAmount','async function createStripeFullRefund')+
  section('function hex(','async function loadPublicDocument')+'\nexport {createStripeCheckoutSession,processStripeWebhook}'
const worker={}
vm.runInNewContext(ts.transpile(code,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}),
  {exports:worker,URLSearchParams,TextEncoder,crypto,Response,serviceRest,fetch:createSession})

async function start(method){
  const id=randomUUID()
  const order={id,method,public_token:randomUUID(),order_number:'QA-'+id,customer_email:'qa@example.com',
    currency:'THB',total:100,shipping_amount:0,payment_method:'STRIPE',reservation_expires_at:new Date(Date.now()+3600000).toISOString()}
  orders.set(id,order)
  const session=await worker.createStripeCheckoutSession(env,id,method)
  return {order,url:session.url}
}
async function webhook(body,signature){
  const event=JSON.parse(body)
  if(event.livemode!==false || event.data?.object?.livemode!==false)return 400
  const request=new Request(origin+'/webhooks/stripe',{method:'POST',headers:{'stripe-signature':signature},body})
  return (await worker.processStripeWebhook(request,env)).status
}

if(offline){
  for(const method of ['CARD','PROMPTPAY']){
    const {order}=await start(method)
    const session=fixtures.get(order.session)
    const event={id:'evt_'+randomUUID(),livemode:false,type:'checkout.session.completed',data:{object:session}}
    function send(secret=signing){
      const body=JSON.stringify(event)
      const t=Math.floor(Date.now()/1000)
      return webhook(body,'t='+t+',v1='+createHmac('sha256',secret).update(t+'.'+body).digest('hex'))
    }
    assert.equal(await send(),200)
    assert.ok(!order.paid)
    session.payment_status='paid'
    if(method==='PROMPTPAY')event.type='checkout.session.async_payment_succeeded'
    assert.equal(await send('invalid'),400)
    event.livemode=true
    assert.equal(await send(),400)
    event.livemode=false
    session.amount_total=1
    await assert.rejects(send(),{code:'ERR_ASSERTION'})
    session.amount_total=10000
    assert.ok(!order.paid)
    assert.equal(await send(),200)
    assert.equal(await send(),200)
    assert.ok(order.paid)
  }
}else{
  createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    try{
      assert.equal(req.headers.host,'127.0.0.1:4242')
      if(req.method==='POST' && req.url==='/webhooks/stripe'){
        let body=''
        req.setEncoding('utf8')
        for await(const chunk of req){body+=chunk;assert.ok(body.length<=1000000)}
        return res.writeHead(await webhook(body,req.headers['stripe-signature'])).end()
      }
      if(req.method==='POST' && ['/CARD','/PROMPTPAY'].includes(req.url)){
        assert.equal(req.headers.origin,origin)
        const {url}=await start(req.url.slice(1))
        return res.writeHead(303,{location:url}).end()
      }
      assert.equal(req.method,'GET')
      const order=[...orders.values()].find(o=>req.url.startsWith('/order/'+o.public_token+'/'))
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
      res.end('<h1>Stripe TEST · THB 100</h1>'+(order?
        order.method+(['apple_pay','google_pay'].includes(order.wallet)?' '+order.wallet:'')+(order.paid?' verified paid':' unverified · reload to check')+' <a href="/">Return</a>':
        '<form method="post"><button formaction="/CARD">Card / wallets</button><button formaction="/PROMPTPAY">PromptPay</button></form>'))
    }catch{res.writeHead(400).end('Test rejected or provider unavailable')}
  }).listen(4242,'127.0.0.1',()=>console.log('Stripe test only',origin))
}
