import {trackShopEvent} from './conversion-events'

export function initSelection(){
  const dock=document.querySelector<HTMLElement>('#compare-dock')!
  const picks=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pick]'))
  const params=new URLSearchParams(location.search)
  const table=document.querySelector<HTMLElement>('[data-compare-table]')
  const key='amphon:compare:3'
  let ids:string[]=[]
  function read(){
    try{
      const raw:unknown=JSON.parse(sessionStorage.getItem(key)||'[]')
      if(Array.isArray(raw))ids=raw.filter(x=>typeof x==='string').slice(0,4)
    }catch{ids=[]}
  }
  function render(){
    for(const button of picks){
      const active=ids.includes(button.dataset.pick!)
      if(button.closest('.buy-panel'))button.textContent=active?'ดูตารางเทียบ':'เทียบรุ่น'
      button.setAttribute('aria-pressed',String(active))
      button.setAttribute('aria-label',(active?button.closest('.buy-panel')?'ดูตารางเทียบ ':'เอาออกจากตาราง ':'เทียบ ')+button.dataset.model)
    }
    const q=new URLSearchParams()
    ids.forEach(id=>q.append('compare',id))
    dock.hidden=ids.length===0||picks.length===0||!!document.querySelector('.product-detail,.checkout-shell,.cart-page')||
      (!!table && ids.join()===params.getAll('compare').join())
    dock.querySelector('a')!.href='/choose/?'+q.toString()
    dock.querySelector('span')!.textContent='เลือกเทียบ '+ids.length+' / 4 รุ่น'
    document.querySelectorAll('[data-save-sku]').forEach(el=>{
      try{el.setAttribute('aria-pressed',String(!!localStorage.getItem('favorite:'+el.getAttribute('data-save-sku'))))}catch{}
    })
  }
  function save(){
    try{sessionStorage.setItem(key,JSON.stringify(ids))}catch{}
    render()
  }
  read()
  if(location.pathname==='/choose/'&&params.has('compare')){
    ids=Array.from(document.querySelectorAll<HTMLElement>('[data-compared]'),el=>el.dataset.compared!)
    save()
  }
  dock.querySelector('button')!.onclick=()=>{ids=[];save()}
  for(const button of picks)button.onclick=()=>{
    const id=button.dataset.pick!
    if(ids.includes(id)){if(!button.closest('.buy-panel')) ids=ids.filter(v=>v!==id)}
    else if(ids.length<4)ids.push(id)
    else { alert('เลือกได้สูงสุด 4 รุ่น กรุณาเอารุ่นเดิมออกก่อน');return }
    save()
    if(!dock.hidden && button.closest(".v3-card")){
      const overlap=button.getBoundingClientRect().bottom-dock.getBoundingClientRect().top+12
      if(overlap>0)window.scrollBy({top:overlap,behavior:"instant"})
    }
    if(button.closest('.buy-panel,.related-section') || (table && button.closest('[data-compare-table]'))){
      params.delete('compare')
      ids.forEach(s=>params.append('compare',s))
      location.href='/choose/?'+params.toString()
    }
  }
  document.querySelectorAll<HTMLElement>('[data-job]').forEach(a=>a.addEventListener('click',()=>trackShopEvent('select_use',{source:a.dataset.job})))
  if(table)trackShopEvent('compare_view')
  if(location.pathname==='/choose/' && ['min','max','category','brand','spec','use'].some(k=>params.get(k)))trackShopEvent('filter_results')
  window.addEventListener('pageshow',e=>{if(e.persisted){read();render()}})
  render()
}
