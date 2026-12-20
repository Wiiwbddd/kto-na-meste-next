const $=id=>document.getElementById(id)
const day=now=>Math.floor((now+10800000)/86400000)
const encoder=new TextEncoder()
const fields={people:['name','rank','fullName','phone','extra','note','archived','position'],
  contacts:['name','rank','fullName','phone','extra','group','third','fourth','reason','car','plate','assigned','archived']}
export function safeRow(group,data){
  const row={}
  for(const key of fields[group]){
    if(!(key in data))continue
    const v=data[key]
    if(key==='position'?!Number.isSafeInteger(v):['third','fourth','archived'].includes(key)?typeof v!=='boolean':typeof v!=='string')throw Error('Неверные поля')
    row[key]=v
  }
  if(!row.name||row.name.length>80||group==='contacts'&&!['north','drivers'].includes(row.group))throw Error('Неверная запись')
  return row
}
export function unpack(payload,project){
  const x=JSON.parse(payload)
  if(x.format!==1||x.project!==project||!Number.isSafeInteger(x.time))throw Error('Другой проект или формат')
  for(const group of Object.keys(fields)){
    const seen=new Set()
    for(const entry of x[group]){
      if(!/^[a-zA-Z0-9_-]{1,128}$/.test(entry.id)||seen.has(entry.id))throw Error('Неверный ID')
      seen.add(entry.id);entry.data=safeRow(group,entry.data)
    }
  }
  if(x.layout){
    const l=JSON.parse(x.layout)
    if(!Array.isArray(l.items)||!Number.isInteger(l.cols)||l.cols<1||l.cols>8)throw Error('Проверьте раскладку')
  }
  return x
}
export function patch(group,old,next){
  if(!old){
    const data={...next,version:0}
    delete data.archived
    if(group==='people'){data.present=false;data.position??=Date.now()}
    return data
  }
  const changes={}
  for(const k of fields[group]){
    if(k==='position'||k==='group')continue
    if(group==='contacts'&&old.group!==next.group)throw Error('Группа записи изменилась')
    const value=next[k]??(['third','fourth','archived'].includes(k)?false:'')
    if(value!==(old[k]??(['third','fourth','archived'].includes(k)?false:'')))changes[k]=value
  }
  if(!Object.keys(changes).length)return null
  return {...changes,version:old.version+1}
}
async function keyFor(password,salt){
  const p=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey'])
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},p,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
export async function seal(text,password){
  if(password.length<12)throw Error('Минимум 12 символов')
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12))
  const bytes=await crypto.subtle.encrypt({name:'AES-GCM',iv},await keyFor(password,salt),encoder.encode(text))
  return new Blob(['KNM1',salt,iv,bytes])
}
export async function unseal(file,password){
  if(file.size>1100000)throw Error('Размер файла')
  const b=new Uint8Array(await file.arrayBuffer())
  if(new TextDecoder().decode(b.slice(0,4))!=='KNM1')throw Error('Неверный файл')
  return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(20,32)},await keyFor(password,b.slice(4,20)),b.slice(32)))
}
export function vault({F,db,auth,project,clock,peopleQuery}){
  // Use the board's live query, including archived people. Keep the server
  // requirement so an offline or partial cached list cannot replace a backup.
  const source=group=>group==='people'?peopleQuery:F.collection(db,group)
  let uid='',timer,running=false,dates=[],selection='',preview=null,epoch=0
  const tell=message=>$('vaultStatus').textContent=message
  const active=()=>uid&&auth.currentUser?.uid===uid
  const ref=slot=>F.doc(db,'backups',slot)
  const summary=x=>clock.format(x.time)+' МСК · Отдел '+x.people.length+' · Справочники '+x.contacts.length
  async function snapshot(){
    const x={project,format:1,time:Date.now()}
    for(const group of Object.keys(fields)){
      const docs=await F.getDocsFromServer(source(group))
      x[group]=docs.docs.map(r=>({id:r.id,data:safeRow(group,r.data())}))
    }
    x.layout=(await F.getDocFromServer(F.doc(db,'layouts','department'))).data()?.json||null
    const payload=JSON.stringify(x)
    if(encoder.encode(payload).length>890000)throw Error('Копия слишком большая')
    unpack(payload,project)
    return payload
  }
  async function backup(manual){
    if(!active()||running||!navigator.onLine){if(manual)tell('Дождитесь сети или окончания копирования');return}
    const now=day(Date.now()),slot=manual?'m':String(now%7),marker='knm.daily.'+uid
    if(!manual&&Number(localStorage.getItem(marker))===now)return
    const gen=epoch
    running=true
    try{
      if(manual)tell('Создаю копию…')
      const previous=await F.getDocFromServer(ref(slot))
      if(!manual&&previous.exists()&&day(previous.data().at.toMillis())===now){localStorage.setItem(marker,String(now));return}
      if(manual&&previous.exists()&&!confirm('Заменить ручную копию? Ежедневные копии сохранятся.')){tell('Отменено');return}
      const payload=await snapshot()
      if(gen!==epoch||!active())return
      await F.runTransaction(db,async tx=>{
        const current=await tx.get(ref(slot))
        if(current.data()?.at?.toMillis()!==previous.data()?.at?.toMillis())throw Error('Копия изменилась')
        tx.set(ref(slot),{at:F.serverTimestamp(),payload})
        F.audit(tx,ref(slot),'backup',manual?'Ручная копия':'Ежедневная копия')
      })
      if(!manual)localStorage.setItem(marker,String(now))
      if(gen===epoch){tell('Сохранено · '+summary(JSON.parse(payload)));if($('vault').open)await list()}
    }catch{if(gen===epoch)tell('Копия не создана. Проверьте сеть, доступ, объём данных и квоту.')}
    finally{running=false}
  }
  function reset(){
    preview=null;selection='';$('preview').textContent='';$('recover').hidden=true
  }
  async function list(){
    if(!active())return
    const gen=epoch,docs=await F.getDocsFromServer(F.collection(db,'backups'))
    if(gen!==epoch)return
    reset();dates=docs.docs.map(p=>({slot:p.id,payload:p.data().payload})).sort((a,b)=>JSON.parse(b.payload).time-JSON.parse(a.payload).time)
    $('slots').replaceChildren(...dates.map(e=>new Option((e.slot==='m'?'Ручная · ':'')+summary(unpack(e.payload,project)),e.slot)))
    if(!dates.length)tell('Пока нет копий')
  }
  async function inspect(payload){
    const gen=epoch,x=unpack(payload,project),changes=[]
    reset()
    let skipped=0
    for(const group of Object.keys(fields)){
      const docs=await F.getDocsFromServer(source(group)),index=new Map(docs.docs.map(r=>[r.id,r.data()]))
      for(const row of x[group]){
        const old=index.get(row.id),data=patch(group,old,row.data)
        if(!data)continue
        if(!old&&row.data.archived||group==='people'&&old?.present&&'archived' in data){skipped++;continue}
        changes.push({ref:F.doc(db,group,row.id),version:old?.version,data,label:row.data.name,create:!old})
      }
    }
    if(x.layout){
      const layout=F.doc(db,'layouts','department'),old=(await F.getDocFromServer(layout)).data()
      if(x.layout!==old?.json)changes.push({ref:layout,version:old?.revision,data:{revision:(old?.revision||0)+1,json:x.layout},label:'Раскладка',create:!old})
    }
    if(gen!==epoch||!active())return
    selection=payload;preview=changes
    $('preview').textContent=summary(x)+' · Изменений '+changes.length+' · Пропущено '+skipped+'\n'+changes.map(c=>(c.create?'+ ':'• ')+c.label).join('\n')
    $('recover').hidden=!changes.length
    tell('Лишние записи не удаляются. Статусы, журнал и доступы не изменятся.')
  }
  function selected(){
    const item=dates.find(e=>e.slot===$('slots').value)
    if(!item)throw Error('Нет копии')
    return item.payload
  }
  async function restore(){
    if(!active()||!preview?.length||!selection||!confirm('Восстановить выбранные данные? Будут заменены поля показанных карточек.'))return
    const changes=preview,gen=epoch
    reset()
    let n=0
    for(const c of changes){
      if(gen!==epoch||!active())return
      try{
        await F.runTransaction(db,async tx=>{
          const p=await tx.get(c.ref),layout=c.ref.parent.id==='layouts'
          if(p.exists()===c.create||(layout?p.data()?.revision:p.data()?.version)!==c.version)throw Error('Конфликт')
          if(layout||c.create)tx.set(c.ref,c.data);else tx.update(c.ref,c.data)
          F.audit(tx,c.ref,'recover',c.label)
        });n++
      }catch{tell('Восстановлено '+n+' из '+changes.length+'. Ошибка или конфликт. Сверьте данные заново.');return}
    }
    tell('Восстановлено записей · '+n)
  }
  const guarded=fn=>async e=>{
    if(!active())return
    const b=e.currentTarget;b.disabled=true
    try{await fn()}catch{tell('Не удалось выполнить операцию. Проверьте копию, пароль и соединение.')}
    finally{b.disabled=false}
  }
  $('slots').onchange=reset
  $('newBackup').onclick=guarded(()=>backup(true))
  $('checkBackup').onclick=guarded(()=>inspect(selected()))
  $('recover').onclick=guarded(restore)
  $('downloadBackup').onclick=guarded(async()=>{
    const pass=$('keyBackup').value
    if(pass.length<12){tell('Введите пароль от 12 символов и сохраните его отдельно.');return}
    const file=await seal(selected(),pass)
    if(!active())return
    const link=document.createElement('a');link.href=URL.createObjectURL(file)
    link.download='department-'+Date.now()+'.knm';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000)
    $('keyBackup').value='';tell('Сохраните файл и пароль раздельно. Без пароля файл не открыть.')
  })
  $('loadBackup').onclick=guarded(async()=>{
    reset()
    const file=$('backupFile').files[0],pass=$('keyBackup').value
    $('keyBackup').value=''
    const data=await unseal(file,pass)
    if(active())await inspect(data)
  })
  $('vault').ontoggle=()=>{if($('vault').open&&active())list().catch(()=>tell('Не удалось загрузить список'))}
  function auto(){
    if(!active()||document.visibilityState!=='visible'||running||!navigator.onLine)return
    const gen=epoch
    const run=()=>gen===epoch&&active()&&backup(false)
    // Only one owner tab needs to check today's slot and take the snapshot.
    if(navigator.locks)navigator.locks.request('knm.daily.'+uid,{ifAvailable:true},lock=>lock&&run()).catch(()=>run())
    else run()
  }
  window.addEventListener('online',auto);document.addEventListener('visibilitychange',auto)
  return m=>{
    epoch++;clearInterval(timer);reset();dates=[];uid=m?.owner?auth.currentUser.uid:''
    $('vault').hidden=!uid;$('vault').open=false;$('slots').replaceChildren()
    $('keyBackup').value=$('backupFile').value='';tell('')
    if(uid){auto();timer=setInterval(auto,3600000)}
  }
}
