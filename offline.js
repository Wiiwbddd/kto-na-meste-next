import {cutoff,stale} from './day.js?v=2.11'

export function project(p,queue,now=Date.now()){
  const reset=stale(p,now)
  const last=queue.findLast(e=>e.at>=cutoff(now)&&!e.reverse)
  return last?{present:!last.from,version:last.version+1,last}:
    {present:!reset&&p.present,version:p.version+Number(reset)}
}

export function enqueue(p,items,id,key,at=Date.now()){
  const state=project(p,items,at),prev=state.last
  if(prev&&at>=prev.at&&at-prev.at<=10000)return {...prev,reverse:at}
  return {id,key,at,version:state.version,from:state.present}
}

export function check(p,e,now=Date.now()){
  if(!p||p.archived)return 'Сотрудник удалён или в архиве'
  if(p.eventId===e.key)return 'sent'
  if(e.at>now+30000)return p.name+' · Проверьте часы устройства'
  if(e.reverse||e.at<cutoff(now))return 'history'
  if(stale(p,now))return 'wait'
  if(p.version!==e.version||p.present!==e.from||p.changedAt?.toMillis()>e.at)
    return p.name+' · Изменились статус или время. Сейчас '+(p.present?'на месте':'ушли')
  return 'apply'
}

export function outbox({F,db,user,auth,paint,role,clock}){
  const prefix='dept.queue.'+user.uid+'.',sync='dept.sync.'+user.uid
  const banner=document.querySelector('#queueStatus'),warning=document.querySelector('#queueError')
  let connected=false,active=true,busy=false,retry,delay=3000,day=cutoff(),sending=''
  const awaiting=new Map()
  let confirmed=new Map()
  const current=()=>active&&auth.currentUser===user
  const online=()=>navigator.onLine&&connected
  const all=()=>Object.keys(localStorage).filter(k=>k.startsWith(prefix))
    .map(k=>JSON.parse(localStorage.getItem(k))).filter(Boolean).sort((a,b)=>a.at-b.at)
  function draw(){
    if(!current())return
    const queue=all(),stamp=Number(localStorage.getItem(sync))
    banner.textContent=[!online()?(stamp?'Нет сети · Данные на '+clock.format(stamp)+' МСК':'Ожидание сети…'):'',
      queue.length?'Ожидают отправки '+queue.length:'',
      awaiting.size?'Ожидают подтверждения '+awaiting.size:''].filter(Boolean).join(' · ')
    paint([...queue,...awaiting.values()].sort((a,b)=>a.at-b.at))
  }
  async function send(e,authorName){
    return F.runTransaction(db,async tx=>{
      const ref=F.doc(db,'people',e.id),p=(await tx.get(ref)).data()
      if(!current())throw Error('session')
      const result=check(p,e)
      if(!['apply','history'].includes(result))return result
      const localAt=F.Timestamp.fromMillis(e.at)
      if(result==='apply')tx.update(ref,{present:!e.from,changedBy:user.uid,changedAt:localAt,
        eventId:e.key,version:e.version+1,priorAt:p.changedAt??null,undo:false})
      tx.set(F.doc(db,'events',e.key),{person:e.id,name:p.name,author:user.uid,authorName,
        at:F.serverTimestamp(),localAt,from:e.from,to:!e.from,cancelled:null,
        ...(e.reverse?{reversedAt:F.Timestamp.fromMillis(e.reverse)}:{})})
      return result==='apply'?'applied':'sent'
    })
  }
  function later(){
    clearTimeout(retry);retry=setTimeout(()=>{retry=null;drain()},delay);delay=Math.min(60000,delay*2)
  }
  async function run(){
    if(!current()||!online()||!all().length)return
    const m=(await F.getDocFromServer(F.doc(db,'members',user.uid))).data()
    if(!current())return
    if(!m||m.blocked||!['admin','editor'].includes(m.role)){
      for(const e of all())localStorage.removeItem(prefix+e.key)
      warning.textContent='Нет прав на отправку. Ожидающие отметки отменены.'
      draw();return
    }
    while(current()&&online()){
      const e=all()[0]
      if(!e)break
      sending=e.id
      draw()
      let result
      try{result=await send(e,m.name||'')}
      catch(err){
        if(err.code!=='permission-denied')throw err
        result='Сервер отклонил отметку. Проверьте права и время устройства.'
      }
      if(!current())return
      if(result==='wait'){later();break}
      if(result==='applied'&&(confirmed.get(e.id)??-1)<=e.version)awaiting.set(e.id,e)
      if(result!=='sent'&&result!=='applied')warning.textContent=result
      localStorage.removeItem(prefix+e.key)
      delay=3000;sending='';draw()
    }
  }
  async function drain(){
    if(busy||retry!=null||!current()||!online()||!all().length)return
    busy=true
    try{if(navigator.locks)await navigator.locks.request(prefix,run);else await run()}
    catch{if(current())later()}
    finally{
      busy=false
      if(sending){sending='';draw()}
    }
  }
  function change(ev){
    if(ev.type==='storage'&&!ev.key?.startsWith(prefix))return
    if(ev.type==='online'){clearTimeout(retry);retry=null}
    draw();drain()
  }
  const timer=setInterval(()=>{if(day!==cutoff()){day=cutoff();draw();drain()}},1000)
  const events=['storage','online','offline','pageshow']
  events.forEach(name=>window.addEventListener(name,change))
  return {
    setRole(next){
      role=next
      draw()
    },
    snapshot(snap){
      connected=!snap.metadata.fromCache&&!snap.metadata.hasPendingWrites
      if(connected){
        confirmed=new Map(snap.docs.map(row=>[row.id,row.data().version]))
        for(const [id,e] of awaiting)if((confirmed.get(id)??Infinity)>e.version)awaiting.delete(id)
        localStorage.setItem(sync,String(Date.now()))
      }
      draw();drain()
    },
    pending:()=>!online()||all().length>0,
    sending:id=>sending===id||awaiting.has(id),
    repaint:draw,
    add(row,key,at){
      if(!current()||role==='viewer')return
      if(sending===row.id||awaiting.has(row.id)){warning.textContent='Идёт отправка. Дождитесь обновления карточки.';draw();return}
      const item=enqueue(row.data(),all().filter(e=>e.id===row.id),row.id,key,at)
      try{localStorage.setItem(prefix+item.key,JSON.stringify(item))}
      catch{warning.textContent='Недостаточно места. Отметка не сохранена.';return}
      draw();drain()
      return true
    },
    stop(){
      active=false;awaiting.clear();clearInterval(timer);clearTimeout(retry)
      events.forEach(name=>window.removeEventListener(name,change))
      banner.textContent=warning.textContent=''
    }
  }
}
