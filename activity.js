import {cutoff,stale,notify,reset} from './day.js?v=2.11'
const $=s=>document.querySelector(s)
const text=(tag,str)=>Object.assign(document.createElement(tag),{textContent:str})
const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',timeStyle:'medium'})
const deviceKey='dept.notify.'
const normalize=v=>v.trim().toLocaleLowerCase('ru').replace(/\s+/g,' ')
const eventName=present=>present?'Пришёл':'Ушёл'
export const notificationBody=p=>eventName(p.present)+' · '+clock.format(p.changedAt.toDate())+' МСК'
export function plan(raw,known,profiles=new Map()){
  const names=[],seen=new Set(known.map(normalize))
  let duplicates=0
  for(const s of raw.split(/\r?\n/)){
    if(!s.trim())continue
    const [name,rank='',extra='',phone='',...rest]=s.split(/[|\t]/).map(v=>v.trim())
    if(!name||rest.length||rank.length>200||extra.length>1000||phone.length>200)throw Error('Проверьте поля и разделители.')
    if(!name)continue
    if(name.length>80)throw Error('Имя длиннее 80 символов. Проверьте список.')
    if(seen.has(normalize(name))){duplicates++;continue}
    profiles.set(name,{rank,extra,phone});names.push(name);seen.add(normalize(name))
  }
  if(names.length>200)throw Error('За один раз можно добавить до 200 человек.')
  return {names,duplicates}
}
// All clients can finish the reset. A successful first transaction earns a
// head start, but the next device takes over if confirmed progress stops.
export function morning({run,status}){
  let rows=[],timer,busy=false,active=true,leader=false,deadline=0,retryAt=0,misses=0
  const completed=new Map(),seen=new Map(),inFlight=new Set()
  const confirmed=r=>!r.metadata.fromCache&&!r.metadata.hasPendingWrites
  const todo=()=>rows.filter(r=>confirmed(r)&&stale(r.data())&&completed.get(r.id)!==r.data().version)
  function defer(){
    leader=false
    deadline=Date.now()+6000+Math.floor(Math.random()*6000)
  }
  async function batch(){
    if(!active||!navigator.onLine||Date.now()<deadline)return
    const part=todo().slice(0,leader?4:1)
    if(!part.length)return
    misses=0
    const now=Date.now()
    const results=await Promise.all(part.map(async r=>{
      inFlight.add(r.id)
      try{
        const changed=await run(r.ref,now)
        // The listener can lag behind a commit or a transaction that saw
        // another device's newer version. Never reread that same version.
        completed.set(r.id,r.data().version)
        return changed
      }catch{
        retryAt=Date.now()+30000+Math.floor(Math.random()*10000)
        return false
      }finally{inFlight.delete(r.id)}
    }))
    if(!active)return
    if(!results.some(Boolean))defer()
    else if(deadline<=now){leader=true;deadline=Date.now()+300}
  }
  async function attempt(){
    busy=true
    try{
      // Do not queue suspended tabs behind each other or the offline outbox.
      // A stalled lock holder cannot block recovery indefinitely.
      if(navigator.locks&&misses<2){
        let entered=false
        try{
          await navigator.locks.request('dept.morning.'+cutoff(),{ifAvailable:true},lock=>{
            entered=true
            if(lock)return batch()
            misses++;defer()
          })
        }catch{if(!entered)await batch()}
      }else await batch()
    }finally{
      busy=false
      if(active)sweep()
    }
  }
  function sweep(){
    clearTimeout(timer)
    if(!active||busy)return
    const now=Date.now(),waiting=navigator.onLine&&todo().length>0
    status(waiting?'Синхронизация утреннего сброса…':'')
    if(!waiting){
      leader=false;deadline=0;misses=0
      timer=setTimeout(sweep,Math.max(300,Math.min(60000,cutoff(now)+86400000-now+100)))
      return
    }
    if(!deadline)deadline=now+500+Math.floor(Math.random()*7500)
    const delay=Math.max(deadline,retryAt)-now
    if(delay>0)timer=setTimeout(sweep,delay)
    else return attempt()
  }
  return {sweep,stop(){active=false;clearTimeout(timer)},update(docs){
    rows=docs
    for(const r of rows){
      if(!confirmed(r))continue
      const p=r.data()
      if(seen.has(r.id)&&seen.get(r.id)!==p.eventId&&p.changedBy==='system'&&
         p.resetAt?.toMillis()===cutoff()&&!inFlight.has(r.id)&&!completed.has(r.id)){
        misses=0;defer()
      }
      seen.set(r.id,p.eventId)
      if(completed.get(r.id)!==p.version)completed.delete(r.id)
    }
    sweep()
  }}
}
export function activity({db,F,auth}){
  let uid='',rows=[],choices={},unsub=()=>{},generation=0,from=0,loaded=false
  const previous=new Map(),pending=new Map()
  const modal=$('#settingsBox'),list=$('#prefs'),device=$('#device'),state=$('#alertState'),prefStatus=$('#prefStatus')
  let noticeTimer,resetter,deviceError=''
  const supportsSystem=()=>window.isSecureContext&&typeof window.Notification==='function'
  function selected(){
    return !!uid&&localStorage.getItem(deviceKey+uid)==='yes'
  }
  function enabled(){
    return supportsSystem()&&Notification.permission==='granted'&&selected()
  }
  function status(){
    const supported=supportsSystem(),denied=supported&&Notification.permission==='denied'
    device.textContent=enabled()?'Отключить на устройстве':'Включить на устройстве'
    device.disabled=!supported||denied
    state.textContent=denied?'Браузер заблокировал системные уведомления. Измените разрешение для сайта.':
      !supported?'В этом браузере доступны сообщения на странице.':
      deviceError|| (enabled()?'Системные уведомления включены. Нужна открытая вкладка.':
        'В открытой вкладке будут сообщения на странице.')
    if(!navigator.onLine)state.textContent+=' Сейчас нет сети.'
  }
  device.onclick=async()=>{
    const id=uid
    deviceError=''
    if(enabled())localStorage.removeItem(deviceKey+id)
    else try{
      if(await Notification.requestPermission()==='granted'&&uid===id){
        localStorage.setItem(deviceKey+id,'yes')
        await show('Уведомления включены','Проверка уведомлений на этом устройстве','test-'+uid)
      }
    }catch{
      if(uid!==id)return
      localStorage.removeItem(deviceKey+id)
      deviceError='Проверочное уведомление не отправилось. Пока доступны сообщения на странице.'
    }
    status()
  }
  async function show(title,body,tag){
    const opts={body,tag,icon:new URL('icon.svg',location.href).href,renotify:false}
    if('serviceWorker' in navigator)try{
      const worker=await navigator.serviceWorker.getRegistration(location.href)
      if(worker?.active&&enabled()){await worker.showNotification(title,opts);return}
    }catch{ /* The browser may also support notifications directly. */ }
    if(enabled())new Notification(title,opts)
  }
  $('#settings').onclick=()=>{status();render();modal.showModal()}
  $('#settingsClose').onclick=()=>modal.close()
  const search=$('#prefSearch')
  search.oninput=render
  modal.addEventListener('close',()=>{search.value='';list.replaceChildren()})
  async function bulk(value){
    const id=uid,active=rows.filter(r=>!r.data().archived)
    if(!loaded||!id||!active.length)return
    $('#allOn').disabled=$('#allOff').disabled=true
    try{
      const data=Object.fromEntries(active.map(r=>[r.id,value]))
      await F.setDoc(F.doc(db,'alerts',id),{choices:data},{merge:true})
      if(id===uid)prefStatus.textContent=value?'Выбраны «Пришёл» и «Ушёл» для всех сотрудников.':'Все подписки сняты.'
    }catch{if(id===uid)prefStatus.textContent='Не удалось сохранить выбор.'}
    finally{if(id===uid&&modal.open)render()}
  }
  $('#allOn').onclick=()=>bulk(3)
  $('#allOff').onclick=()=>bulk(0)
  function render(){
    list.replaceChildren()
    const active=rows.filter(r=>!r.data().archived)
    $('#prefCount').textContent=active.filter(r=>choices[r.id]).length+' из '+active.length
    $('#allOn').disabled=$('#allOff').disabled=!loaded||!active.length
    if(!active.length){list.append(text('p','Добавьте сотрудников в отдел, чтобы выбрать события.'));return}
    for(const row of active){
      if(!normalize(row.data().name).includes(normalize(search.value)))continue
      const label=row.data().name, group=text('div','')
      group.append(text('span',label))
      for(const [bit,action] of [[1,eventName(true)],[2,eventName(false)]]){
        const box=document.createElement('input')
        box.type='checkbox';box.setAttribute('aria-label',label+' · '+action)
        box.disabled=!loaded;box.checked=!!(choices[row.id]&bit)
        box.onchange=async()=>{
          const id=uid, checked=box.checked
          box.disabled=true
          try{
            const pref=F.doc(db,'alerts',id)
            await F.runTransaction(db,async tx=>{
              const old=(await tx.get(pref)).data()?.choices?.[row.id]||0
              const val=checked?old|bit:old&~bit
              tx.set(pref,{choices:{[row.id]:val}},{merge:true})
            })
          }catch{if(uid===id){render();prefStatus.textContent='Не удалось сохранить выбор. Проверьте подключение.'}}
          finally{box.disabled=false}
        }
        group.append(box)
      }
      list.append(group)
    }
    if(!list.children.length)list.append(text('p','Ничего не найдено'))
  }
  async function deliver(id,p,gen){
    if(!uid||gen!==generation||!notify(choices[id],p))return
    const key='dept.last.'+uid+'.'+id
    const send=async()=>{
      if(gen!==generation||localStorage.getItem(key)===p.eventId||!notify(choices[id],p))return
      localStorage.setItem(key,p.eventId)
      const body=notificationBody(p)
      $('#toast').textContent=p.name+' · '+body
      clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#toast').textContent='',7000)
      if(enabled())try{
        await show(p.name,body,p.eventId)
        if(gen===generation){deviceError='';status()}
      }catch{
        if(gen===generation){deviceError='Системное уведомление не отправилось. Событие показано на странице.';status()}
      }
    }
    if(navigator.locks)await navigator.locks.request(key,send)
    else await send()
  }
  function schedule(row,p){
    if(!p.changedAt||!p.eventId||p.undo||p.changedBy==='system'||p.archived||
       !loaded||!(choices[row.id]&(p.present?1:2))||p.changedAt.toMillis()<from)return
    const gen=generation
    const timer=setTimeout(async()=>{
      pending.delete(row.id)
      if(gen!==generation||!navigator.onLine||!notify(choices[row.id],p))return
      const fresh=rows.find(r=>r.id===row.id)
      if(fresh&&!fresh.metadata.hasPendingWrites&&!fresh.metadata.fromCache&&fresh.data().eventId===p.eventId)
        await deliver(row.id,fresh.data(),gen)
    },Math.max(1,p.changedAt.toMillis()+10500-Date.now()))
    pending.set(row.id,timer)
  }
  const sweep=()=>{resetter?.sweep();if(modal.open)status()}
  for(const ev of ['online','offline','pageshow','focus'])window.addEventListener(ev,sweep)
  document.addEventListener('visibilitychange',sweep)
  const importer=$('#importBox'),raw=$('#names'),result=$('#importResult')
  $('#importOpen').onclick=()=>{raw.value='';result.textContent='';importer.showModal()}
  $('#importClose').onclick=()=>importer.close()
  importer.onclose=()=>{raw.value='';result.textContent=''}
  const profiles=new Map()
  importer.addEventListener("close",()=>profiles.clear())
  function preview(){
    profiles.clear()
    const data=plan(raw.value,rows.map(r=>r.data().name),profiles)
    result.textContent='Новых имён — '+data.names.length+'. Пропущено повторов — '+data.duplicates+'.'
    return data.names
  }
  raw.oninput=()=>{try{preview()}catch(e){result.textContent=e.message}}
  $('#importSave').onclick=async e=>{
    const button=e.currentTarget
    button.disabled=true
    try{
      const names=preview(), snapshot=new Map(profiles)
      if(!names.length)return
      const now=Date.now(), batch=F.writeBatch(db)
      for(const [i,name] of names.entries()){
        const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalize(name)))
        const key=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')
        const ref=F.doc(db,'people','imp_'+key)
        if(!i)F.audit(batch,ref,'import','Сотрудников · '+names.length)
        batch.set(ref,{name,...snapshot.get(name),position:now+i,present:false,version:0})
      }
      await batch.commit()
      raw.value='';result.textContent='Добавлено в отдел — '+names.length+'.'
    }catch{result.textContent='Не удалось импортировать. Проверьте имена и соединение.'}
    finally{button.disabled=false}
  }
  function clear(){
    resetter?.stop();resetter=null;generation++;uid='';rows=[];choices={};loaded=false;unsub();modal.close();importer.close()
    previous.clear();pending.forEach(t=>clearTimeout(t));pending.clear();deviceError='';prefStatus.textContent=''
    $('#syncStatus').textContent=$('#toast').textContent='';list.replaceChildren()
    $('#settings').hidden=$('#importOpen').hidden=true
  }
  function profile(m){
    $('#importOpen').hidden=!m.owner
    if(!m.owner)importer.close()
  }
  return {clear,profile,start(m){
    clear();uid=auth.currentUser.uid;from=Date.now()
    resetter=morning({run:(ref,now)=>reset(F,db,ref,now),status:s=>$('#syncStatus').textContent=s})
    $('#settings').hidden=false;
    const url=new URL(location.href)
    if(url.searchParams.get('settings')==='1'){
      url.searchParams.delete('settings');window.history.replaceState(null,'',url);$('#settings').click()
    }
    profile(m)
    unsub=F.onSnapshot(F.doc(db,'alerts',uid),s=>{
      choices=s.data()?.choices||{};loaded=true;if(modal.open)render()
    },()=>{choices={};loaded=false;prefStatus.textContent='Подписки недоступны. Проверьте связь.';if(modal.open)render()})
  },update(docs){
    rows=docs
    for(const row of docs){
      const p=row.data()
      if(row.metadata.hasPendingWrites||row.metadata.fromCache)continue
      if(previous.has(row.id)&&previous.get(row.id)!==p.eventId){
        clearTimeout(pending.get(row.id));schedule(row,p)
      }
      previous.set(row.id,p.eventId)
    }
    if(modal.open)render()
    resetter?.update(docs)
  }}
}
