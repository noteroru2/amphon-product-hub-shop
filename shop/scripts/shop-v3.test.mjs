import test from 'node:test'
import assert from 'node:assert/strict'
import { coverOf, selectStock, highlights, matchesJob, nameOf } from '../src/lib/shop-v3.ts'

const laptop = {
  status:'published', availability:'available', sku:'NB-22', title:'HP Victus Ryzen 7 5800H',
  price:18900, categorySlug:'gaming-laptops', brand:'HP',
  specs:{cpu:'AMD Ryzen 7 5800H, 8 cores',gpu:'NVIDIA GeForce RTX 3050 Ti 4GB',ram:'16GB DDR4',ssd:'512 GB NVMe'},
}
const find=(params='',items=[laptop])=>selectStock(items,new URLSearchParams(params))
test('only published, available, positively priced units are selectable',()=>{
  for(const override of [{status:'draft'},{availability:'reserved'},{availability:'sold'},{price:0}]){
    assert.deepEqual(find('',[{...laptop,...override}]),[])
  }
})
test('search accepts compact GPU names, partial models and SKU',()=>{
  for(const spec of ['RTX3050 16GB','NB22','Victus Ryzen','rtx-3050 ti'])assert.deepEqual(find({spec}),[laptop])
  assert.deepEqual(find({spec:'RTX 4060'}),[])
})
test('price range is inclusive and combined with brand and category',()=>{
  assert.equal(find('min=18900&max=18900&brand=HP&category=gaming-laptops').length,1)
  for(const q of ['max=18899','min=18901','brand=Acer','category=macbooks','warranty=on'])assert.equal(find(q).length,0)
})
test('price sorting preserves source order',()=>{
  const stock=[laptop,{...laptop,price:10000}]
  assert.equal(find('sort=low',stock)[0].price,10000)
  assert.equal(stock[0].price,18900)
})
test('editing suggestions require confirmed RAM and supported category',()=>{
  assert(matchesJob(laptop,'create'))
  for(const ram of ['8 GB',null,''])assert(!matchesJob({...laptop,specs:{ram}},'create'))
  assert(!matchesJob(laptop,'photo'))
})
test('short cards keep full model and meaningful hardware values',()=>{
  assert.equal(nameOf(laptop),'HP Victus')
  assert.deepEqual(highlights(laptop),['Ryzen 7 5800H · RTX 3050 Ti','RAM 16 GB · SSD 512 GB'])
  assert.deepEqual(highlights({...laptop,specs:{cpu:'Apple M2',gpu:'Apple M2'}}),['Apple M2'])
})
test('cover preference and missing image fallback',()=>{
  assert.equal(coverOf({images:[]}),undefined)
  assert.equal(coverOf({images:[{url:'side'},{url:'front',isCover:true}]}).url,'front')
})
test('conflicting Apple chip data is flagged instead of recommended as a feature',()=>{
  assert.match(highlights({...laptop,specs:{cpu:'Apple A16 Pro',gpu:'Apple A18 Pro'}})[0],/ไม่ตรงกัน/)
})
