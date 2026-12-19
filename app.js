import {layout} from './layout.js?v=grid1'
import {activity} from './activity.js?v=cards2'
import {stale} from './day.js'
import {accounts} from './accounts.js?v=8'
import {pages} from './pages.js?v=grid1'
import {mark} from './mark.js?v=morning1'
import {label} from './time.js?v=morning1'
function refresh(){
  for(const time of document.querySelectorAll('article time')){
    const at=time.dataset.at
    time.textContent=label(at?Number(at):null,time.dataset.present==='true',Date.now(),false,time.dataset.reset==='true')
  }
}
setInterval(refresh,1000)
document.addEventListener('visibilitychange',refresh)
const $ = s => document.querySelector(s)
const msg = text => $('#msg').textContent = text
function theme(dark) {
  document.body.classList.toggle('dark',dark)
  for(const id of ['light','dark']) {
    const button = $('#'+id)
    button.setAttribute('aria-pressed',String((id==='dark')===dark))
    button.onclick=()=>{localStorage.setItem('appearance',id); theme(id==='dark')}
  }
}
theme((localStorage.getItem('appearance') || (matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'))==='dark')
$('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()
const clock = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'medium'})
function tick(){ $('section time').textContent=clock.format(new Date())+' МСК' }
tick(); setInterval(tick,1000)

async function connect(){
  const cfg=await fetch('./firebase.json',{cache:'no-store'})
  if(!cfg.ok) throw Error()
  const config=await cfg.json()
  const sdk=name=>import('https://www.gstatic.com/firebasejs/10.12.2/firebase-'+name+'.js')
  const [core,A,F]=await Promise.all(['app','auth','firestore'].map(sdk))
  const app=core.initializeApp(config), auth=A.getAuth(app), db=F.getFirestore(app)
  const form=$('form'), grid=$('main')
  let mode='all',compact=localStorage.getItem('compact')==='yes'
  const search=$('#findStaff'),density=$('#density')
  const fold=s=>s.toLowerCase().replaceAll('ё','е')
  function filter(){
    const q=fold(search.value.trim()),digits=q.replace(/\D/g,'')
    let shown=0
    for(const card of grid.children){
      const match=card.lookup.includes(q)||(digits&&!/[а-яa-z]/.test(q)&&card.number.includes(digits))
      card.hidden=!match||(mode!=='all'&&mode!==card.dataset.present)
      if(!card.hidden)shown++
    }
    $('#noMatch').hidden=!!shown||!grid.childElementCount
    grid.classList.toggle('filtered',!!q||mode!=='all')
    grid.hidden=!shown
    grid.classList.toggle('expanded',!compact)
    density.textContent=compact?'Подробные карточки':'Компактные карточки'
    for(const b of $('#modes').children)b.setAttribute('aria-pressed',String(mode===b.dataset.mode))
  }
  search.oninput=filter
  for(const b of $('#modes').children)b.onclick=()=>{mode=b.dataset.mode;filter()}
  density.onclick=()=>{compact=!compact;localStorage.setItem('compact',compact?'yes':'no');filter()}
  const authors=new Map()
  function updateAuthors(){
    for(const el of grid.querySelectorAll('.by'))el.textContent=authors.get(el.uid)||'Сотрудник'
  }
  const fields={rank:$('#staffRank'),extra:$('#staffExtra'),phone:$('#staffPhone')}
  form.onsubmit=async e=>{
    e.preventDefault()
    const [email,password]=form.querySelectorAll('input')
    try{ await A.signInWithEmailAndPassword(auth,email.value.trim(),password.value); form.reset() }
    catch(err){report(err)}
  }
  const daily=activity({F,db,auth})
  const ui=pages({A,F,auth,db,locked:()=>locked})
  const add=$('#add'), dialog=$('#card'), view=$('#view')
  const permissions=accounts({A,F,auth,db,msg})
  let locked=false, role='',canLog=false,canNote=false
  const editor=layout({F,db,grid,allowed:()=>role==='admin'&&!locked})
  $('#deptPage').addEventListener('leave',()=>$('#layoutDialog').close())
  const report=err=>msg(({
    'auth/network-request-failed':'Нет связи с Firebase. Проверьте подключение.',
    'auth/too-many-requests':'Слишком много попыток. Попробуйте позже.',
    'auth/invalid-credential':'Почта или пароль не подходят. Проверьте данные или восстановите пароль.',
    'auth/user-disabled':'Учётная запись отключена.'
  })[err.code]||'Ошибка входа ('+(err.code||'неизвестная ошибка')+')')
  $('#reset').onclick=async e=>{
    const mail=form.querySelector('input')
    if(!mail.reportValidity())return
    const button=e.currentTarget
    button.disabled=true
    try{
      await A.sendPasswordResetEmail(auth,mail.value.trim())
      msg('Если учётная запись существует, письмо со ссылкой придёт на почту. Проверьте также папку «Спам».')
    }catch(err){report(err)}
    finally{button.disabled=false}
  }
  view.onclick=()=>{
    locked=!locked;ui.refresh();editor.refresh()
    view.setAttribute('aria-pressed',String(locked))
    logs.hidden=!canLog; add.hidden=locked||role!=='admin'
    grid.querySelectorAll('[role=switch]').forEach(t=>t.disabled=locked||role==='viewer')
  }
  $('#cancel').onclick=()=>dialog.close()
  function details(row){
    const p=row?.data(), writable=(role==='admin'||(p&&canNote))&&!locked
    $('#heading').textContent=p?'Карточка сотрудника':'Новый сотрудник'
    $('#personName').value=p?.name||''
    for(const [k,input] of Object.entries(fields)){
      input.value=p?.[k]||''
      input.readOnly=!writable||role!=='admin'
      input.hidden=input.readOnly&&!input.value
    }
    $('#note').value=p?.note||''
    $('#note').hidden=!p
    $('#personName').readOnly=!writable||role!=='admin'
    $('#note').readOnly=$('#save').hidden=!writable
    $('#stamp').textContent=p?label(p.changedAt?.toMillis(),p.present,Date.now(),true,p.resetAt?.isEqual(p.changedAt)):''
    $('#problem').textContent=''
    $('#person').onsubmit=async e=>{
      e.preventDefault()
      if(!writable||locked)return
      const name=$('#personName').value.trim(),note=$('#note').value.trim()
      const profile=Object.fromEntries(Object.entries(fields).map(([k,input])=>[k,input.value.trim()]))
      if(!name){$('#problem').textContent='Укажите имя';return}
      $('#save').disabled=true
      try{
        if(!row)await F.addDoc(F.collection(db,'people'),{name,...profile,position:Date.now(),present:false,version:0})
        else await F.runTransaction(db,async tx=>{
          const current=(await tx.get(row.ref)).data()
          if(current.version!==p.version)throw Error('conflict')
          const changes={}
          if(role==='admin')for(const [k,v] of Object.entries({name,...profile}))if(v!==(current[k]||''))changes[k]=v
          if(note!==(current.note||''))changes.note=note
          if(Object.keys(changes).length)tx.update(row.ref,{...changes,version:p.version+1})
        })
        dialog.close()
      }catch(err){$('#problem').textContent=err.message==='conflict'?'Карточка изменилась. Откройте её заново.':'Не удалось сохранить. Проверьте связь и права.'}
      finally{$('#save').disabled=false}
    }
    dialog.showModal()
  }
  add.onclick=()=>details()
  const logs=$('#logs'), history=$('#history'), entries=$('#entries')
  let stopLog=()=>{}
  function closeLog(){
    stopLog(); entries.replaceChildren()
  }
  history.addEventListener('leave',closeLog)
  history.addEventListener('enter',()=>{
    if(!canLog)return
    entries.textContent='Загрузка…'

    const q=F.query(F.collection(db,'events'),F.orderBy('at','desc'),F.limit(100))
    stopLog=F.onSnapshot(q,events=>{
      entries.replaceChildren()
      if(events.empty)entries.textContent='Отметок пока нет'
      const cancelled=new Set(events.docs.map(d=>d.data().cancelled))
      for(const row of events.docs){
        const e=row.data(), item=document.createElement('div'), info=document.createElement('small')
        const action=e.reset?'Сброс':e.cancelled?'Отмена '+(e.to?'ухода':'прихода'):e.to?'Приход':'Уход'
        item.textContent=e.name+' · '+action+(cancelled.has(row.id)?' (отменено)':'')
        info.textContent=(e.at?clock.format(e.at.toDate()):'Сохранение…')+' · '+(e.reset?'Система':e.author===auth.currentUser?.uid?'Вы':e.author)
        item.append(info); entries.append(item)
      }
    },()=>{entries.textContent='Журнал недоступен'})
  })
  let stop=()=>{}
  A.onAuthStateChanged(auth,async user=>{
    editor.stop();daily.clear(); ui.reset(user); permissions()
    stop(); closeLog(); logs.hidden=true; dialog.close(); view.hidden=true; grid.replaceChildren(); msg(''); add.hidden=true
    mode="all";search.value="";authors.clear()
    form.hidden=!!user
    grid.hidden=$('section').hidden=true
    if(!user)return
    let token
    try{token=await user.getIdTokenResult()}catch{msg('Не удалось проверить сеанс. Войдите заново.');return}
    if(auth.currentUser!==user)return
    const unsub=F.onSnapshot(F.doc(db,'members',user.uid),{includeMetadataChanges:true},profile=>{
      if(profile.metadata.hasPendingWrites||auth.currentUser!==user)return
      stopAuthors();authors.clear();stopPeople(); closeLog(); grid.replaceChildren()
      dialog.close()
      const m=profile.data()
      if(!m){denied();permissions({},true);msg('Введите код приглашения для доступа к отделу.');return}
      if(m.blocked||token.claims.auth_time*1000<=(m.cutoff?.toMillis()||0)){
        denied()
        A.signOut(auth).then(()=>msg(m.blocked?'Доступ заблокирован.':'Сеанс завершён. Войдите снова.'))
        return
      }
      role=m.role
      if(!['admin','editor','viewer'].includes(role)){denied();return}
      permissions(m)
      authors.set(user.uid,'Вы')
      if(role==='admin')stopAuthors=F.onSnapshot(F.collection(db,'members'),snap=>{
        authors.clear()
        for(const r of snap.docs)authors.set(r.id,r.id===user.uid?'Вы':r.data().name||(r.data().owner?'Владелец':'Сотрудник'))
        updateAuthors()
      })
      canLog=role==='admin'||m.logs===true
      canNote=role==='editor'&&m.notes===true
      view.hidden=role==='viewer'
      logs.hidden=!canLog; add.hidden=locked||role!=='admin'
      ui.start(m);daily.start(m);editor.start()
      stopPeople=F.onSnapshot(F.query(F.collection(db,'people'),F.orderBy('position')),{includeMetadataChanges:true},snap=>{
        grid.hidden=$('section').hidden=false
        grid.replaceChildren()
        let count=0
        ui.rows(snap.docs);daily.update(snap.docs)
        const active=snap.docs.filter(r=>!r.data().archived)
        for(const row of active){
          const p=row.data(), card=document.createElement('article')
          if(p.present)count++
          card.innerHTML='<div><button class="details"><b></b><span class="job"></span></button><a class="call"></a><button class="when"><span class="by"></span><time></time></button></div><button role="switch"></button><button class="memo"></button>'
          card.dataset.key=row.id
          card.dataset.present=String(p.present)
          card.lookup=fold([p.name,p.fullName,p.rank,p.extra,p.phone].join(' '))
          card.number=(p.phone||'').replace(/\D/g,'')
          const job=card.querySelector('.job'),call=card.querySelector('.call'),by=card.querySelector('.by')
          job.textContent=[p.rank,p.extra].filter(Boolean).join(' · ')
          job.title=job.textContent
          card.dataset.group=/руководител/i.test(p.extra)?'lead':/канцеляр|специалист/i.test(p.extra)?'office':/помощ/i.test(p.extra)?'support':/следоват/i.test(p.extra)||/лейтенант/i.test(p.rank)?'field':'other'
          if(p.phone){
            call.textContent=p.phone
            if(card.number.length>=5)call.href='tel:'+(p.phone.startsWith('+')?'+':'')+card.number
          }
          by.uid=p.changedBy
          by.hidden=!p.changedBy||p.changedBy==='system'||!!p.undo
          card.querySelector('.when').onclick=()=>details(row)
          card.querySelector('b').textContent=p.name
          const time=card.querySelector('time'), at=p.changedAt?.toMillis()
          time.dataset.at=at??''
          time.dataset.present=p.present
          const isReset=!!p.resetAt&&p.resetAt.isEqual(p.changedAt)
          time.dataset.reset=!!isReset
          time.textContent=label(at,p.present,Date.now(),false,isReset)
          time.title=label(at,p.present,Date.now(),true,isReset)
          card.querySelector('.details').onclick=()=>details(row)
          const memo=card.querySelector('.memo')
          memo.textContent=p.note||'+ Примечание'
          memo.classList.toggle('blank',!p.note)
          memo.title=p.note||'Примечание'
          memo.onclick=()=>{details(row);$('#note').focus()}
          const toggle=card.querySelector('[role=switch]')
          toggle.disabled=locked||role==='viewer'
          toggle.setAttribute('aria-label',p.name+' на месте')
          toggle.setAttribute('aria-checked',String(!!p.present))
          toggle.onclick=async()=>{
            if(stale(p)||!navigator.onLine){msg('Дождитесь подключения и утреннего сброса.');return}
            toggle.disabled=true
            const ref=F.doc(F.collection(db,'events'))
            try{
              await F.runTransaction(db,async tx=>{
                const current=(await tx.get(row.ref)).data()
                if(current.version!==p.version)throw Error('conflict')
                const next=mark(current,user.uid,ref.id,F.serverTimestamp())
                tx.update(row.ref,next)
                tx.set(ref,{person:row.id,name:current.name,author:user.uid,at:F.serverTimestamp(),
                  from:current.present,to:next.present,cancelled:next.undo?current.eventId:null})
              })
            }catch(err){
              msg(err.message==='conflict'?'Карточку уже изменили. Проверьте текущий статус.':'Отметка не сохранена. Проверьте связь, время и статус.')
            }
            finally{toggle.disabled=locked}
          }
          grid.append(card)
        }
        $('#tools').hidden=!active.length
        updateAuthors();editor.render();filter()
        $('#here').textContent='На месте '+count+' из '+active.length
        $('#away').textContent='Ушли '+(active.length-count)
        msg(''); $('#empty').hidden=!!active.length
      },denied)
    },denied)
    let stopPeople=()=>{},stopAuthors=()=>{}
    function denied(){editor.stop();stopAuthors();daily.clear();ui.reset(auth.currentUser);permissions();role='';canLog=canNote=false;closeLog();logs.hidden=true;stopPeople();grid.replaceChildren();dialog.close();view.hidden=add.hidden=grid.hidden=$('section').hidden=true;msg('Доступ к отделу закрыт. Обратитесь к администратору.')}
    stop=()=>{unsub();stopPeople();stopAuthors()}
  })
}
connect().catch(()=>msg('Подключение к Firebase пока недоступно.'))
if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn)
