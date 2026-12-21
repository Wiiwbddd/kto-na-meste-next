import {withAudit,journal} from './ops.js?v=2.11'
import {vault} from './backup.js?v=2.11'
import {jobColor} from './colors.js?v=2.11'
import {layout} from './layout.js?v=2.11'
import {activity} from './activity.js?v=2.11'
import {outbox,project} from './offline.js?v=2.11'
import {cutoff,stale} from './day.js?v=2.11'
import {accounts} from './accounts.js?v=2.11'
import {pages} from './pages.js?v=2.11'
import {mark} from './mark.js?v=2.11'
import {label} from './time.js?v=2.11'
import {canEditNote,visibleNote} from './note.js?v=2.11'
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
  const [core,A,S]=await Promise.all(['app','auth','firestore'].map(sdk))
  const app=core.initializeApp(config), auth=A.getAuth(app), F=withAudit(S,auth), db=F.initializeFirestore(app,{localCache:F.persistentLocalCache({tabManager:F.persistentMultipleTabManager()})})
  const form=$('form'), grid=$('main')
  let mode='all',compact=localStorage.getItem('compact')==='yes'
  const search=$('#findStaff'),density=$('#density')
  const fold=s=>s.toLowerCase().replaceAll('ё','е')
  function filter(){
    const q=fold(search.value.trim()),digits=q.replace(/\D/g,'')
    let shown=0
    for(const card of grid.children){
      const match=card.lookup.includes(q)||(digits&&!/[а-яa-z]/.test(q)&&card.number.includes(digits))
      card.hidden=!match||(mode!=='all'&&mode!==card.dataset.filterPresent)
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
  const dialog=$('#card'), view=$('#view'), noteBox=$('#noteBox'), noteInput=$('#noteInput'), noteError=$('#noteError')
  const permissions=accounts({A,F,auth,db,msg})
  let locked=false, role='',canLog=false,canNote=false,detailId='',editingNote
  const editor=layout({F,db,grid,allowed:()=>role==='admin'&&!locked})
  $('#deptPage').addEventListener('leave',()=>{$('#layoutDialog').close();noteBox.close();dialog.close()})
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
    refreshBoardAccess()
  }
  function refreshBoardAccess(){
    for(const card of grid.children){
      const editable=!locked&&canNote
      card.querySelector('[role=switch]').disabled=locked||role==='viewer'||card.markUnavailable
      const memo=card.querySelector('.memoText')
      memo.hidden=editable||!memo.textContent
      card.querySelector('.memoEdit').hidden=!editable
    }
  }
  $('#noteCancel').onclick=()=>noteBox.close()
  noteBox.onclose=()=>{editingNote=null;noteError.textContent='';noteInput.value=''}
  function openNote(row){
    if(!canNote||locked)return
    const p=row.data(),initial=visibleNote(p)
    editingNote={row,initial}
    $('#notePerson').textContent=p.name
    noteError.textContent=''
    noteInput.value=initial
    noteBox.showModal()
  }
  $('#noteForm').onsubmit=async e=>{
    e.preventDefault()
    if(!canNote||locked||!editingNote)return
    const saving=editingNote,{row,initial}=saving,note=noteInput.value.trim()
    if(noteInput.value===initial||note===initial){noteBox.close();return}
    const save=$('#noteSave')
    save.disabled=true
    noteError.textContent=''
    try{
      await F.runTransaction(db,async tx=>{
        const current=(await tx.get(row.ref)).data()
        if(!current||current.archived||current.version!==(row.source||row).data().version)throw Error('conflict')
        tx.update(row.ref,{note,noteAt:F.serverTimestamp(),version:current.version+1})
        F.audit(tx,row.ref,'edit',current.name)
      })
      if(editingNote===saving)noteBox.close()
    }catch(err){
      if(editingNote===saving)noteError.textContent=err.message==='conflict'?'Карточка изменилась. Откройте примечание заново.':'Не удалось сохранить примечание. Проверьте права и подключение.'
    }finally{save.disabled=false}
  }
  $('#cancel').onclick=()=>dialog.close()
  function detailNote(value){
    const list=$('#summaryFields')
    for(const previous of list.querySelectorAll('.detailNote'))previous.remove()
    if(!value)return
    const dt=document.createElement('dt'),dd=document.createElement('dd')
    dt.className=dd.className='detailNote'
    dt.textContent='Примечание';dd.textContent=value;list.append(dt,dd)
  }
  function details(row){
    const p=row.data(),list=$('#summaryFields')
    detailId=row.id
    $('#heading').textContent=p.name
    list.replaceChildren()
    const stamp=label(p.changedAt?.toMillis(),p.present,Date.now(),true,p.changedAt&&p.resetAt?.isEqual(p.changedAt))
    for(const [key,value] of [['ФИО',p.fullName],['Звание',p.rank],['Должность и доп. информация',p.extra],['Телефон',p.phone],['Последняя отметка',stamp]]){
      if(!value)continue
      const dt=document.createElement('dt'),dd=document.createElement('dd')
      dt.textContent=key;dd.textContent=value;list.append(dt,dd)
    }
    detailNote(visibleNote(p))
    $('#toDirectory').onclick=()=>{dialog.close();ui.showStaff(p.name)}
    dialog.showModal()
  }
  dialog.onclose=()=>{detailId='';$('#summaryFields').replaceChildren();$('#heading').textContent='';$('#toDirectory').onclick=null}
  const logs=$('#logs'),logbook=journal({F,db,auth,authors,clock}),closeLog=logbook.close
  const peopleQuery=F.query(F.collection(db,'people'),F.orderBy('position'))
  const backups=vault({F,db,auth,project:config.projectId,clock,peopleQuery})
  function session(m){F.profile(m);backups(m);logbook.profile(m)}
  let stop=()=>{}
  A.onAuthStateChanged(auth,async user=>{
    session(null);editor.stop();daily.clear(); ui.reset(user); permissions()
    stop(); closeLog(); logs.hidden=true; dialog.close(); noteBox.close(); view.hidden=true; grid.replaceChildren(); msg('')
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
    // Keep the department stream and notification timers alive across profile edits.
    let lastProfile,member,queue,stopPeople=()=>{},stopAuthors=()=>{}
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
      const m=profile.data()
      if(!m){denied();permissions({},true);msg('Введите код приглашения для доступа к отделу.');return}
      if(m.blocked||token.claims.auth_time*1000<=(m.cutoff?.toMillis()||0)){
        denied()
        A.signOut(auth).then(()=>msg(m.blocked?'Доступ заблокирован.':'Сеанс завершён. Войдите снова.'))
        return
      }
      if(!['admin','editor','viewer'].includes(m.role)){denied();return}
      const previousRole=member?.role
      member=m;role=m.role
      closeLog();dialog.close();noteBox.close()
      if(previousRole!==role){
        stopAuthors();stopAuthors=()=>{};authors.clear()
      }
      session(m);permissions(m)
      authors.set(user.uid,'Вы')
      if(role==='admin'&&previousRole!==role)stopAuthors=F.onSnapshot(F.collection(db,'members'),snap=>{
        authors.clear()
        for(const r of snap.docs)authors.set(r.id,r.id===user.uid?'Вы':r.data().name||(r.data().owner?'Владелец':'Сотрудник'))
        updateAuthors();logbook.refresh()
      },()=>{
        // Firestore may revoke the admin-only query before the role update arrives.
        authors.clear();authors.set(user.uid,'Вы')
        updateAuthors();logbook.refresh()
      })
      canLog=role==='admin'||m.logs===true
      canNote=canEditNote(m)
      view.hidden=role==='viewer'
      logs.hidden=!canLog
      ui.start(m)
      if(queue){
        daily.profile(m)
        if(role!=='admin')$('#layoutDialog').close()
        if(previousRole!==role)queue.setRole(role)
        refreshBoardAccess();editor.render()
        return
      }
      daily.start(m);editor.start()
      let docs=[],streamActive=true
      const marks=new Map()
      const markError=$('#queueError'),announcement=$('#markAnnouncement')
      const currentQueue=outbox({F,db,user,auth,paint,role,clock})
      queue=currentQueue
      function showMark(card,p){
        const request=marks.get(card.dataset.key),sending=currentQueue.sending(card.dataset.key)
        const present=request?.present??p.present
        const status=request?'Сохраняем…':sending?'Отправляем…':p.pending?'В очереди':''
        const toggle=card.querySelector('[role=switch]'),progress=card.querySelector('.markProgress')
        card.classList.toggle('marking',!!request||sending)
        card.classList.toggle('pending',!!p.pending)
        card.dataset.present=String(present)
        card.dataset.filterPresent=String(p.present)
        toggle.setAttribute('aria-checked',String(present))
        if(request||sending)toggle.setAttribute('aria-disabled','true')
        else toggle.removeAttribute('aria-disabled')
        progress.textContent=status
        progress.hidden=!status
        card.querySelector('time').hidden=!!status
        card.querySelector('.by').hidden=!!status||!p.changedBy||p.changedBy==='system'||!!p.undo
      }
      function settleMarks(){
        if(!marks.size)return
        const latest=new Map(docs.map(row=>[row.id,row]))
        for(const [id,request] of marks){
          const row=latest.get(id),p=row?.data()
          if(!row||row.metadata.fromCache||row.metadata.hasPendingWrites)continue
          if(p.eventId!==request.key&&!(request.committed&&p.version>request.version))continue
          marks.delete(id)
          announcement.textContent=request.name+' · Отметка сохранена.'
        }
      }
      async function changeStatus(card,row,p){
        if(!streamActive||locked||role==='viewer'||marks.has(row.id)||currentQueue.sending(row.id))return
        const at=Date.now()
        if(at-(card.markClickedAt??0)<300)return
        card.markClickedAt=at
        markError.textContent=''
        const ref=F.doc(F.collection(db,'events'))
        if(currentQueue.pending()||row.source){currentQueue.add(row.source||row,ref.id,at);return}
        const request={key:ref.id,version:p.version,present:!p.present,name:p.name}
        marks.set(row.id,request)
        showMark(card,p)
        announcement.textContent=p.name+' · Сохраняем отметку.'
        try{
          await F.runTransaction(db,async tx=>{
            const current=(await tx.get(row.ref)).data()
            if(!streamActive||auth.currentUser!==user)throw Error('session')
            if(!current||current.version!==p.version)throw Error('conflict')
            const next=mark(current,user.uid,ref.id,F.serverTimestamp())
            tx.update(row.ref,next)
            tx.set(ref,{person:row.id,name:current.name,author:user.uid,authorName:member.name||'',at:F.serverTimestamp(),
              from:current.present,to:next.present,cancelled:next.undo?current.eventId:null})
          })
          if(marks.get(row.id)!==request)return
          request.committed=true
          settleMarks()
          if(!marks.has(row.id))currentQueue.repaint()
        }catch(err){
          if(!streamActive||auth.currentUser!==user||marks.get(row.id)!==request)return
          marks.delete(row.id)
          announcement.textContent=''
          if(['unavailable','deadline-exceeded'].includes(err.code)&&role!=='viewer'){
            if(!currentQueue.add(row,ref.id,at))currentQueue.repaint()
            return
          }
          markError.textContent=p.name+' · '+(err.message==='conflict'?'Карточку уже изменили. Проверьте текущий статус.':
            'Отметка не сохранена. Проверьте связь, права и время устройства.')
          currentQueue.repaint()
        }
      }
      function paint(items){
        const rows=docs.map(row=>{
          const p=row.data(),state=project(p,items.filter(e=>e.id===row.id))
          if(!state.last&&!stale(p))return row
          const changedAt=F.Timestamp.fromMillis(state.last?.at??cutoff())
          const data={...p,...state,pending:!!state.last,changedAt,
            resetAt:state.last?p.resetAt:changedAt,changedBy:state.last?user.uid:'system',undo:false}
          return {id:row.id,ref:row.ref,data:()=>data,source:row}
        })
        grid.hidden=$('section').hidden=false
        const existing=new Map([...grid.children].map(card=>[card.dataset.key,card]))
        const focused=document.activeElement?.closest?.('main article')
        let count=0
        ui.rows(rows)
        if(dialog.open){
          const current=rows.find(r=>r.id===detailId)
          if(current)detailNote(visibleNote(current.data()))
          else dialog.close()
        }
        if(noteBox.open&&editingNote&&noteInput.value===editingNote.initial&&!$('#noteSave').disabled){
          const current=rows.find(r=>r.id===editingNote.row.id)
          if(current&&!current.data().archived){
            const initial=visibleNote(current.data())
            editingNote={row:current,initial}
            noteInput.value=initial
          }else noteBox.close()
        }
        const active=rows.filter(r=>!r.data().archived)
        for(const [index,row] of active.entries()){
          const p=row.data()
          let card=existing.get(row.id)
          if(!card){
            card=document.createElement('article')
            card.innerHTML='<div class="personHead"><button class="details"><b></b><span class="job"></span></button><a class="call"></a><button class="when"><span class="by"></span><time></time><span class="markProgress" hidden></span></button></div><button role="switch"></button><button class="memoEdit"></button><p class="memoText"></p>'
          }
          existing.delete(row.id)
          if(p.present)count++
          card.dataset.key=row.id
          card.markUnavailable=!streamActive
          card.lookup=fold([p.name,p.fullName,p.rank,p.extra,p.phone].join(' '))
          card.number=(p.phone||'').replace(/\D/g,'')
          const job=card.querySelector('.job'),call=card.querySelector('.call'),by=card.querySelector('.by')
          job.textContent=[p.rank,p.extra].filter(Boolean).join(' · ')
          job.title=job.textContent
          const [category,tint]=jobColor(p)
          card.dataset.category=category
          card.dataset.tint=tint
          card.style.setProperty('--defaultTint',tint)
          call.textContent=p.phone||''
          if(card.number.length>=5)call.href='tel:'+(p.phone.startsWith('+')?'+':'')+card.number
          else call.removeAttribute('href')
          by.uid=p.changedBy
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
          const memo=card.querySelector('.memoEdit'),note=visibleNote(p)
          const memoText=card.querySelector('.memoText')
          memoText.textContent=memoText.title=note
          memo.textContent=note||'Добавить примечание'
          memo.title=note||'Добавить примечание'
          memo.setAttribute('aria-label',(note?'Изменить':'Добавить')+' примечание · '+p.name)
          memo.onclick=()=>openNote(row)
          const toggle=card.querySelector('[role=switch]')
          toggle.setAttribute('aria-label',p.name+' на месте')
          toggle.onclick=()=>changeStatus(card,row,p)
          showMark(card,p)
          if(grid.children[index]!==card)grid.insertBefore(card,grid.children[index]||null)
        }
        for(const card of existing.values())card.remove()
        $('#tools').hidden=!active.length
        updateAuthors();refreshBoardAccess();filter();editor.render()
        if(focused?.hidden)$('#modes [aria-pressed=true]').focus()
        $('#here').textContent='На месте '+count+' из '+active.length
        $('#away').textContent='Ушли '+(active.length-count)
        $('#empty').hidden=!!active.length
      }
      const detach=F.onSnapshot(peopleQuery,{includeMetadataChanges:true},snap=>{
        docs=snap.docs;settleMarks();msg('');daily.update(docs);currentQueue.snapshot(snap)
      },err=>{
        if(err.code==='permission-denied'){denied();return}
        streamActive=false
        if(marks.size)markError.textContent='Не удалось подтвердить отметки. После подключения проверьте текущие статусы.'
        marks.clear();announcement.textContent='';currentQueue.repaint()
        msg(err.code==='resource-exhausted'?'Квота Firebase исчерпана. Отметки остановлены, данные могут устареть.':'Нет синхронизации. Обновите страницу для повторного подключения.')
      })
      stopPeople=()=>{streamActive=false;marks.clear();announcement.textContent='';detach();currentQueue.stop();queue=member=null}
    },denied)
    function denied(){session(null);editor.stop();stopAuthors();daily.clear();ui.reset(auth.currentUser);permissions();role='';canLog=canNote=false;closeLog();logs.hidden=true;stopPeople();grid.replaceChildren();dialog.close();noteBox.close();view.hidden=grid.hidden=$('section').hidden=true;msg('Доступ к отделу закрыт. Обратитесь к администратору.')}
    stop=()=>{unsub();stopPeople();stopAuthors()}
  })
}
connect().catch(()=>msg('Подключение к Firebase пока недоступно.'))
if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn)
