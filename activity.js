import {cutoff,stale,notify,reset} from './day.js'
const $=s=>document.querySelector(s)
const text=(tag,str)=>Object.assign(document.createElement(tag),{textContent:str})
const clock=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',timeStyle:'medium'})
const deviceKey='dept.notify.'
const normalize=v=>v.trim().toLocaleLowerCase('ru').replace(/\s+/g,' ')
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
export function activity({db,F,auth}){
  let uid='',rows=[],choices={},unsub=()=>{},generation=0,from=0,loaded=false
  const previous=new Map(),pending=new Map(),running=new Set()
  const modal=$('#settingsBox'),list=$('#prefs'),device=$('#device'),state=$('#alertState')
  let noticeTimer,resetTimer,retryAt=0
  function enabled(){
    return 'Notification' in window&&Notification.permission==='granted'&&localStorage.getItem(deviceKey+uid)==='yes'
  }
  function status(){
    device.textContent=enabled()?'Отключить на устройстве':'Включить на устройстве'
    device.disabled=!('Notification' in window)
    state.textContent=device.disabled?'Браузер поддерживает только сообщения внутри страницы.':Notification.permission==='denied'?'Уведомления заблокированы в настройках браузера.':enabled()?'Системные уведомления включены.':'Сейчас уведомления появятся только на странице.'
  }
  device.onclick=async()=>{
    const id=uid
    if(enabled())localStorage.removeItem(deviceKey+id)
    else try{
      if(await Notification.requestPermission()==='granted'&&uid===id){
        localStorage.setItem(deviceKey+id,'yes')
        await show('Уведомления включены','Проверка уведомлений на этом устройстве','test-'+uid)
      }
    }catch{state.textContent='Не удалось включить уведомления. Проверьте разрешения браузера.';return}
    status()
  }
  async function show(title,body,tag){
    const opts={body,tag,icon:new URL('icon.svg',location.href).href,renotify:false}
    if('serviceWorker' in navigator){
      const worker=await navigator.serviceWorker.getRegistration(location.href)
      if(worker?.active&&enabled())return worker.showNotification(title,opts)
    }
    if(enabled())new Notification(title,opts)
  }
  $('#settings').onclick=()=>{status();render();modal.showModal()}
  $('#settingsClose').onclick=()=>modal.close()
  function render(){
    list.replaceChildren()
    const active=rows.filter(r=>!r.data().archived)
    if(!active.length){list.append(text('p','Добавьте сотрудников в отдел, чтобы выбрать события.'));return}
    for(const row of active){
      const label=row.data().name, group=text('div','')
      group.append(text('span',label))
      for(const [bit,action] of [[1,'Приход'],[2,'Уход']]){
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
          }catch{if(uid===id){render();state.textContent='Не удалось сохранить выбор. Проверьте подключение.'}}
          finally{box.disabled=false}
        }
        group.append(box)
      }
      list.append(group)
    }
  }
  async function deliver(id,p,gen){
    if(!uid||gen!==generation||!notify(choices[id],p))return
    const key='dept.last.'+uid+'.'+id
    const send=async()=>{
      if(gen!==generation||localStorage.getItem(key)===p.eventId||!notify(choices[id],p))return
      localStorage.setItem(key,p.eventId)
      const body=(p.present?'Пришёл':'Ушёл')+' · '+clock.format(p.changedAt.toDate())+' МСК'
      $('#toast').textContent=p.name+' · '+body
      clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('#toast').textContent='',7000)
      if(enabled())try{await show(p.name,body,p.eventId)}catch{state.textContent='Ошибка системного уведомления.'}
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
      try{
        const fresh=(await F.getDocFromServer(row.ref)).data()
        if(fresh?.eventId===p.eventId)await deliver(row.id,fresh,gen)
      }catch{}
    },Math.max(1,p.changedAt.toMillis()+10500-Date.now()))
    pending.set(row.id,timer)
  }
  async function sweep(){
    clearTimeout(resetTimer)
    if(!uid)return
    const now=Date.now(),gen=generation
    const todo=rows.filter(r=>!r.metadata.hasPendingWrites&&stale(r.data(),now)&&!running.has(r.id))
    if(navigator.onLine&&now>=retryAt&&todo.length){
      for(const row of todo)running.add(row.id)
      await Promise.all(todo.map(async row=>{
        try{await reset(F,db,row.ref,now)}
        catch{retryAt=Date.now()+30000}
        finally{running.delete(row.id)}
      }))
      if(gen!==generation)return
    }
    const waiting=rows.some(r=>stale(r.data()))
    $('#syncStatus').textContent=!navigator.onLine?'Нет сети · Отметки временно недоступны':waiting?'Синхронизация утреннего сброса…':''
    clearTimeout(resetTimer)
    resetTimer=setTimeout(sweep,Math.max(300,Math.min(waiting?30000:60000,cutoff()+86400000-Date.now()+100)))
  }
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
        batch.set(F.doc(db,'people','imp_'+key),{name,...snapshot.get(name),position:now+i,present:false,version:0})
      }
      await batch.commit()
      raw.value='';result.textContent='Добавлено в отдел — '+names.length+'.'
    }catch{result.textContent='Не удалось импортировать. Проверьте имена и соединение.'}
    finally{button.disabled=false}
  }
  function clear(){
    generation++;uid='';rows=[];choices={};loaded=false;unsub();modal.close();importer.close()
    previous.clear();pending.forEach(t=>clearTimeout(t));pending.clear();clearTimeout(resetTimer)
    $('#syncStatus').textContent=$('#toast').textContent='';list.replaceChildren()
    $('#settings').hidden=$('#importOpen').hidden=true
  }
  return {clear,start(m){
    clear();uid=auth.currentUser.uid;from=Date.now()
    $('#settings').hidden=false;$('#importOpen').hidden=!m.owner
    unsub=F.onSnapshot(F.doc(db,'alerts',uid),s=>{
      choices=s.data()?.choices||{};loaded=true;if(modal.open)render()
    },()=>{choices={};loaded=false;state.textContent='Настройки недоступны.'})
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
    sweep()
  }}
}
