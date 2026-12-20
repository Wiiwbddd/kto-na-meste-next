import {jobColor} from './colors.js?v=palette1'
import {layout} from './layout.js?v=palette1'
import {activity} from './activity.js?v=offline1'
import {outbox,project} from './offline.js?v=offline1'
import {stale} from './day.js'
import {accounts} from './accounts.js?v=access1'
import {pages} from './pages.js?v=access1'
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
  const app=core.initializeApp(config), auth=A.getAuth(app), db=F.initializeFirestore(app,{localCache:F.persistentLocalCache({tabManager:F.persistentMultipleTabManager()})})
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
  form.onsubmit=async e=>{
    e.preventDefault()
    const [email,password]=form.querySelectorAll('input')
    try{ await A.signInWithEmailAndPassword(auth,email.value.trim(),password.value); form.reset() }
    catch(err){report(err)}
  }
  const daily=activity({F,db,auth})
  const ui=pages({A,F,auth,db,locked:()=>locked})
  const dialog=$('#card'), view=$('#view')
  const permissions=accounts({A,F,auth,db,msg})
  let locked=false, role='',canLog=false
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
    logs.hidden=!canLog
    grid.querySelectorAll('[role=switch]').forEach(t=>t.disabled=locked||role==='viewer')
  }
  $('#cancel').onclick=()=>dialog.close()
  function details(row){
    const p=row.data(),list=$('#summaryFields')
    $('#heading').textContent=p.name
    list.replaceChildren()
    const stamp=label(p.changedAt?.toMillis(),p.present,Date.now(),true,p.changedAt&&p.resetAt?.isEqual(p.changedAt))
    for(const [key,value] of [['ФИО',p.fullName],['Звание',p.rank],['Должность и доп. информация',p.extra],['Телефон',p.phone],['Последняя отметка',stamp],['Примечание',p.note]]){
      if(!value)continue
      const dt=document.createElement('dt'),dd=document.createElement('dd')
      dt.textContent=key;dd.textContent=value;list.append(dt,dd)
    }
    $('#toDirectory').onclick=()=>{dialog.close();ui.showStaff(p.name)}
    dialog.showModal()
  }
  dialog.onclose=()=>{$('#summaryFields').replaceChildren();$('#heading').textContent='';$('#toDirectory').onclick=null}
  const logs=$('#logs'), history=$('#history'), entries=$('#entries')
  const more=$('#moreLogs')
  let stopLog=()=>{},logLimit=25
  more.onclick=()=>{logLimit+=25;closeLog();history.dispatchEvent(new Event('enter'))}
  function closeLog(){
    stopLog();more.hidden=true; entries.replaceChildren()
  }
  history.addEventListener('leave',()=>{logLimit=25;closeLog()})
  history.addEventListener('enter',()=>{
    if(!canLog)return
    entries.textContent='Загрузка…'

    const q=F.query(F.collection(db,'events'),F.orderBy('at','desc'),F.limit(logLimit))
    stopLog=F.onSnapshot(q,events=>{
      entries.replaceChildren()
      more.hidden=events.size<logLimit||logLimit>=100
      if(events.empty)entries.textContent='Отметок пока нет'
      const cancelled=new Set(events.docs.map(d=>d.data().cancelled))
      for(const row of events.docs){
        const e=row.data(), item=document.createElement('div'), info=document.createElement('small')
        const action=e.reset?'Сброс':e.cancelled?'Отмена '+(e.to?'ухода':'прихода'):e.to?'Приход':'Уход'
        item.textContent=e.name+' · '+action+(cancelled.has(row.id)?' (отменено)':'')
        info.textContent=(e.at?clock.format(e.at.toDate()):'Сохранение…')+' · '+(e.reset?'Система':e.author===auth.currentUser?.uid?'Вы':e.author)
        if(e.localAt){
          item.textContent+=' · Отложено '+clock.format(e.localAt.toDate())+(e.reversedAt?' · Отменено '+clock.format(e.reversedAt.toDate()):'')
          info.textContent='Доставлено '+info.textContent
        }
        item.append(info); entries.append(item)
      }
    },()=>{entries.textContent='Журнал недоступен'})
  })
  let stop=()=>{}
  A.onAuthStateChanged(auth,async user=>{
    editor.stop();daily.clear(); ui.reset(user); permissions()
    stop(); closeLog(); logs.hidden=true; dialog.close(); view.hidden=true; grid.replaceChildren(); msg('')
    mode="all";search.value="";authors.clear()
    form.hidden=!!user
    grid.hidden=$('section').hidden=true
    if(!user){localStorage.removeItem('dept.session');return}
    const saved=JSON.parse(localStorage.getItem('dept.session')||'{}')
    let token
    try{token=await user.getIdTokenResult()}catch{
      if(saved.uid!==user.uid){msg('Для первого входа подключитесь к сети.');return}
      token={claims:{auth_time:saved.at}}
    }
    if(auth.currentUser!==user)return
    let lastProfile
    const unsub=F.onSnapshot(F.doc(db,'members',user.uid),{includeMetadataChanges:true},profile=>{
      if(profile.metadata.hasPendingWrites||auth.currentUser!==user)return
      if(profile.metadata.fromCache&&(saved.uid!==user.uid||saved.at!==token.claims.auth_time||!profile.exists()))return
      if(!profile.metadata.fromCache&&profile.exists()){
        saved.uid=user.uid;saved.at=token.claims.auth_time
        localStorage.setItem('dept.session',JSON.stringify(saved))
      }
      const fingerprint=JSON.stringify(profile.data()??null)
      if(lastProfile===fingerprint)return
      lastProfile=fingerprint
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
      view.hidden=role==='viewer'
      logs.hidden=!canLog
      ui.start(m);daily.start(m);editor.start()
      let docs=[]
      const queue=outbox({F,db,user,auth,paint,role,clock})
      function paint(items){
        const rows=docs.map(row=>{
          const p=row.data(),state=project(p,items.filter(e=>e.id===row.id))
          if(!state.last&&!stale(p))return row
          const data={...p,...state,pending:!!state.last,
            changedAt:state.last?F.Timestamp.fromMillis(state.last.at):null,
            changedBy:state.last?user.uid:'system',undo:false}
          return {id:row.id,ref:row.ref,data:()=>data,source:row}
        })
        grid.hidden=$('section').hidden=false
        grid.replaceChildren()
        let count=0
        ui.rows(rows)
        const active=rows.filter(r=>!r.data().archived)
        for(const row of active){
          const p=row.data(), card=document.createElement('article')
          if(p.present)count++
          card.innerHTML='<div><button class="details"><b></b><span class="job"></span></button><a class="call"></a><button class="when"><span class="by"></span><time></time></button></div><button role="switch"></button><button class="memo"></button>'
          card.dataset.key=row.id
          if(p.pending){card.classList.add('pending');card.title='Ожидает отправки'}
          card.dataset.present=String(p.present)
          card.lookup=fold([p.name,p.fullName,p.rank,p.extra,p.phone].join(' '))
          card.number=(p.phone||'').replace(/\D/g,'')
          const job=card.querySelector('.job'),call=card.querySelector('.call'),by=card.querySelector('.by')
          job.textContent=[p.rank,p.extra].filter(Boolean).join(' · ')
          job.title=job.textContent
          const [category,tint]=jobColor(p)
          card.dataset.category=category
          card.dataset.tint=tint
          card.style.setProperty('--defaultTint',tint)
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
          const isReset=!!p.changedAt&&!!p.resetAt&&p.resetAt.isEqual(p.changedAt)
          time.dataset.reset=!!isReset
          time.textContent=label(at,p.present,Date.now(),false,isReset)
          time.title=label(at,p.present,Date.now(),true,isReset)
          card.querySelector('.details').onclick=()=>details(row)
          const memo=card.querySelector('.memo')
          memo.hidden=!p.note;memo.textContent=p.note||''
          memo.classList.toggle('blank',!p.note)
          memo.title=p.note||'Примечание'
          memo.onclick=()=>details(row)
          const toggle=card.querySelector('[role=switch]')
          toggle.disabled=locked||role==='viewer'
          toggle.setAttribute('aria-label',p.name+' на месте')
          toggle.setAttribute('aria-checked',String(!!p.present))
          toggle.onclick=async()=>{
            const ref=F.doc(F.collection(db,'events')),at=Date.now()
            if(queue.pending()||row.source){queue.add(row.source||row,ref.id,at);return}
            toggle.disabled=true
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
              if(['unavailable','deadline-exceeded'].includes(err.code)){queue.add(row,ref.id,at);return}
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
        $('#empty').hidden=!!active.length
      }
      const detach=F.onSnapshot(F.query(F.collection(db,'people'),F.orderBy('position')),{includeMetadataChanges:true},snap=>{
        docs=snap.docs;msg('');daily.update(docs);queue.snapshot(snap)
      },err=>{
        if(err.code==='permission-denied'){denied();return}
        grid.querySelectorAll('[role=switch]').forEach(t=>t.disabled=true)
        msg(err.code==='resource-exhausted'?'Квота Firebase исчерпана. Отметки остановлены, данные могут устареть.':'Нет синхронизации. Обновите страницу для повторного подключения.')
      })
      stopPeople=()=>{detach();queue.stop()}
    },denied)
    let stopPeople=()=>{},stopAuthors=()=>{}
    function denied(){editor.stop();stopAuthors();daily.clear();ui.reset(auth.currentUser);permissions();role='';canLog=false;closeLog();logs.hidden=true;stopPeople();grid.replaceChildren();dialog.close();view.hidden=grid.hidden=$('section').hidden=true;msg('Доступ к отделу закрыт. Обратитесь к администратору.')}
    stop=()=>{unsub();stopPeople();stopAuthors()}
  })
}
connect().catch(()=>msg('Подключение к Firebase пока недоступно.'))
if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn)
