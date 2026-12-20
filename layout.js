import {palette} from './colors.js?v=palette1'
const clamp=(v,min,max,d)=>Number.isInteger(v)?Math.min(max,Math.max(min,v)):d
const compare=(a,b)=>a.y-b.y||a.x-b.x
const overlap=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y
// Reserve explicit cells first. Only displaced or new cards need a free cell.
export function arrange(ids,source={},priority=''){
  const cols=clamp(source?.cols,1,8,5)
  const saved=new Map((Array.isArray(source?.items)?source.items:[]).map(c=>[c?.id,c]))
  const items=[],pending=[]
  for(const id of [...ids].sort((a,b)=>Number(b===priority)-Number(a===priority))){
    const old=saved.get(id)||{},w=clamp(old.w,1,Math.min(cols,3),1)
    const c={id,w,h:clamp(old.h,1,3,1),x:clamp(old.x,0,cols-w,0),y:clamp(old.y,0,Math.max(100,ids.length*3),0),
      color:typeof old.color==='string'&&/^#[a-f0-9]{6}$/i.test(old.color)?old.color:'',font:clamp(old.font,12,24,14)}
    if(saved.has(id)&&!items.some(b=>overlap(b,c)))items.push(c)
    else pending.push(c)
  }
  const occupied=new Set()
  function occupy(c){
    for(let i=0;i<c.h;i++)for(let j=0;j<c.w;j++)occupied.add((c.y+i)*cols+c.x+j)
  }
  items.forEach(occupy)
  let first=0
  for(const c of pending){
    while(occupied.has(first))first++
    for(let n=first;;n++){
      c.x=n%cols;c.y=Math.floor(n/cols)
      if(c.x+c.w<=cols&&!occupied.has(n)&&((c.w===1&&c.h===1)||!items.some(b=>overlap(b,c))))break
    }
    occupy(c);items.push(c)
  }
  return {cols,items:items.sort(compare)}
}
export function change(state,id,patch){
  const c=state.items.find(i=>i.id===id)
  const target=state.items.find(i=>i.x===patch.x&&i.y===patch.y&&i.id!==id)
  const items=state.items.map(i=>i===c?{...c,...patch}:i===target?{...i,x:c.x,y:c.y}:i)
  return arrange(items.map(i=>i.id),{...state,items},id)
}
function decorate(card,c){
  card.style.setProperty('--cx',c.x+1)
  card.style.setProperty('--cy',c.y+1)
  card.style.setProperty('--cw',c.w)
  card.style.setProperty('--ch',c.h)
  card.style.setProperty('--size',c.font+'px')
  card.style.setProperty('--paint',c.color)
  card.classList.toggle('painted',!!c.color)
}
const $=id=>document.getElementById(id)
export function layout({F,db,grid,allowed}){
  const ref=F.doc(db,'layouts','department'),dialog=$('layoutDialog'),board=$('board'),message=$('layoutMessage')
  const launch=$('layoutOpen'),save=$('layoutSave'),preview=$('layoutPreview'),undo=$('layoutUndo')
  let cards=new Map(),saved=null,revision=0,base=0,draft,history=[],selected,unsub=()=>{},busy=false,ready=false,previewing=false
  const ids=()=>Array.from(cards.keys())
  const inputs={x:$('cellX'),y:$('cellY'),w:$('cellW'),h:$('cellH'),font:$('cellFont')}
  const refresh=()=>{launch.hidden=!allowed()||!ready||!cards.size}
  function apply(){
    refresh()
    const active=!!saved?.items?.length
    grid.classList.toggle('arranged',active)
    const current=arrange(ids(),saved)
    grid.style.setProperty('--cols',current.cols)
    for(const c of current.items){
      const el=cards.get(c.id)
      if(active)decorate(el,c)
      else{el.removeAttribute('style');el.style.setProperty('--defaultTint',el.dataset.tint);el.classList.remove('painted')}
      grid.append(el)
    }
  }
  function draw(){
    clearDrag()
    const c=draft.items.find(c=>c.id===selected)
    if(!c){dialog.close();return}
    const cols=draft.cols,rows=Math.max(...draft.items.map(i=>i.y+i.h),1)+(previewing?0:1)
    board.style.setProperty('--cols',cols)
    board.classList.toggle('expanded',grid.classList.contains('expanded'))
    board.replaceChildren()
    const used=new Set()
    for(const item of draft.items){
      for(let y=item.y;y<item.y+item.h;y++)for(let x=item.x;x<item.x+item.w;x++)used.add(y*cols+x)
      const card=cards.get(item.id).cloneNode(true)
      card.hidden=false
      card.dataset.key=item.id
      for(const child of card.children)child.inert=true
      decorate(card,item)
      card.classList.toggle('selected',item.id===selected&&!previewing)
      if(!previewing){
        card.tabIndex=0
        card.setAttribute('role','button')
        card.setAttribute('aria-label',card.querySelector('b').textContent+' · '+(item.y+1)+' / '+(item.x+1))
        card.onkeydown=e=>{
          if(['Enter',' '].includes(e.key)){e.preventDefault();select(item.id);board.querySelector('.selected')?.focus()}
        }
      }
      board.append(card)
    }
    if(!previewing)for(let n=0;n<cols*rows;n++)if(!used.has(n)){
      const slot=document.createElement('button'),x=n%cols,y=Math.floor(n/cols)
      slot.className='slot';slot.textContent=(y+1)+' / '+(x+1)
      slot.title='Переместить выбранную карточку сюда'
      slot.style.gridArea=(y+1)+' / '+(x+1)
      slot.onclick=()=>modify({x,y})
      board.append(slot)
    }
    $('chosen').textContent=cards.get(selected).querySelector('b').textContent
    $('columns').value=cols
    inputs.x.max=cols;inputs.y.max=Math.max(100,cards.size*3)+1
    inputs.w.max=Math.min(3,cols)
    for(const [k,input] of Object.entries(inputs))input.value=k==='color'?c.color||'#2786ef':c[k]+Number(k==='x'||k==='y')
    const currentColor=c.color||cards.get(selected).dataset.tint
    $('cellColor').style.setProperty('--sample',currentColor)
    $('autoColor').setAttribute('aria-pressed',String(!c.color))
    for(const sample of $('swatches').children)sample.setAttribute('aria-pressed',String(sample.dataset.color===currentColor))
    undo.disabled=!history.length||previewing
    dialog.classList.toggle('previewing',previewing)
    preview.textContent=previewing?'К редактированию':'Предпросмотр'
    preview.setAttribute('aria-pressed',String(previewing))
  }
  function select(id){selected=id;draw()}
  function replace(next){
    if(busy||previewing||JSON.stringify(next)===JSON.stringify(draft))return
    history.push(draft);if(history.length>60)history.shift()
    draft=next;draw()
    board.querySelector('.selected')?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function modify(patch){replace(change(draft,selected,patch))}
  for(const [k,input] of Object.entries(inputs))input.onchange=()=>{
    if(!input.value||!input.checkValidity()){draw();return}
    modify({[k]:k==='color'?input.value:Number(input.value)-Number(k==='x'||k==='y')})
  }
  $('columns').onchange=e=>replace(arrange(draft.items.map(i=>i.id),{...draft,cols:Number(e.target.value)}))
  function colors(open){
    $('swatches').hidden=!open
    $('cellColor').setAttribute('aria-expanded',String(open))
  }
  $('cellColor').onclick=()=>colors($('swatches').hidden)
  for(const [name,color] of palette){
    const sample=document.createElement('button')
    sample.style.setProperty('--sample',color)
    sample.dataset.color=color
    sample.textContent=name;sample.title=name
    sample.onclick=()=>{colors(false);modify({color})}
    $('swatches').append(sample)
  }
  $('autoColor').onclick=()=>{colors(false);modify({color:''})}
  undo.onclick=()=>{if(history.length&&!busy){draft=history.pop();draw()}}
  preview.onclick=()=>{colors(false);previewing=!previewing;draw()}
  $('layoutCancel').onclick=()=>dialog.close()
  dialog.oncancel=e=>{if(busy)e.preventDefault()}
  dialog.onclose=()=>{board.replaceChildren();history=[];draft=null;$('chosen').textContent=''}
  let drag
  function clearDrag(){
    board.querySelector('.landing')?.classList.remove('landing')
    board.querySelector('.moving')?.classList.remove('moving')
    drag=null
  }
  board.onpointerdown=e=>{
    const card=e.target.closest('article')
    if(!card||previewing||busy||e.button!==0)return
    e.preventDefault();board.setPointerCapture(e.pointerId)
    drag={id:card.dataset.key,card,x:e.clientX,y:e.clientY}
  }
  function hit(e){
    return document.elementFromPoint(e.clientX,e.clientY)?.closest('#board article,#board .slot')
  }
  board.onpointermove=e=>{
    if(!drag||Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return
    drag.card.classList.add('moving')
    board.querySelector('.landing')?.classList.remove('landing')
    hit(e)?.classList.add('landing')
    const area=board.parentElement,r=area.getBoundingClientRect()
    if(e.clientY<r.top+28)area.scrollTop-=16
    if(e.clientY>r.bottom-28)area.scrollTop+=16
    if(e.clientX<r.left+24)area.scrollLeft-=14
    if(e.clientX>r.right-24)area.scrollLeft+=14
  }
  board.onlostpointercapture=clearDrag
  board.onpointerup=e=>{
    if(!drag)return
    selected=drag.id
    const target=hit(e)
    clearDrag()
    if(!target||target.dataset.key===selected){draw();return}
    const dest=draft.items.find(i=>i.id===target.dataset.key)
    modify(dest?{x:dest.x,y:dest.y}:{x:Number(target.style.gridColumnStart)-1,y:Number(target.style.gridRowStart)-1})
  }
  launch.onclick=()=>{
    if(!ready||!allowed()||!cards.size)return
    base=revision;previewing=false;history=[];message.textContent=''
    const compact=!grid.classList.contains('expanded')
    const initial=compact?{cols:5,items:ids().map((id,n)=>({id,x:Math.floor(n/10),y:n%10}))}:{cols:5}
    draft=arrange(ids(),saved?.items?.length?saved:initial)
    selected=draft.items[0].id
    colors(false);dialog.showModal();draw()
    board.parentElement.scrollTo(0,0)
  }
  save.onclick=async()=>{
    if(!allowed()||busy||!draft)return
    const json=JSON.stringify(draft),expected=base
    busy=save.disabled=$('layoutCancel').disabled=true
    message.textContent='Сохранение…'
    try{
      await F.runTransaction(db,async tx=>{
        const current=await tx.get(ref)
        if((current.data()?.revision||0)!==expected)throw Error('conflict')
        tx.set(ref,{json,revision:expected+1})
        F.audit(tx,ref,'layout','Отдел')
      })
      dialog.close()
    }catch(err){
      message.textContent=err.message==='conflict'?'Другой администратор изменил сетку. Закройте редактор и откройте заново.':'Не удалось сохранить. Проверьте сеть и права.'
    }finally{busy=save.disabled=$('layoutCancel').disabled=false}
  }
  function stop(){
    unsub();dialog.close();cards.clear();saved=null;ready=false;revision=0;refresh()
  }
  return {stop,refresh,start(){
    stop()
    unsub=F.onSnapshot(ref,{includeMetadataChanges:true},snap=>{
      if(snap.metadata.hasPendingWrites)return
      revision=snap.data()?.revision||0
      try{saved=JSON.parse(snap.data()?.json||'null')}catch{saved=null}
      ready=true;apply()
      if(dialog.open&&base!==revision&&!busy)message.textContent='Сетка изменилась. Откройте редактор заново.'
    },()=>{ready=false;refresh()})
  },render(){
    cards=new Map([...grid.children].map(c=>[c.dataset.key,c]))
    apply()
    if(dialog.open){
      if(draft.items.length!==cards.size||draft.items.some(c=>!cards.has(c.id))){
        draft=arrange(ids(),draft);history=[]
        if(!cards.has(selected))selected=draft.items[0]?.id
        message.textContent='Состав отдела изменился. Проверьте раскладку.'
      }
      draw()
    }
  }}
}
