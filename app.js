import {label} from './time.js'
function refresh(){
  for(const time of document.querySelectorAll('article time')){
    const at=time.dataset.at
    time.textContent=label(at?Number(at):null,time.dataset.present==='true')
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
  form.onsubmit=async e=>{
    e.preventDefault()
    const [email,password]=form.querySelectorAll('input')
    try{ await A.signInWithEmailAndPassword(auth,email.value.trim(),password.value); form.reset() }
    catch(err){report(err)}
  }
  $('#logout').onclick=()=>A.signOut(auth)
  const add=$('#add'), dialog=$('dialog'), view=$('#view')
  let locked=false, role=''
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
    locked=!locked
    view.setAttribute('aria-pressed',String(locked))
    add.hidden=locked||role!=='admin'
    grid.querySelectorAll('[role=switch]').forEach(t=>t.disabled=locked||role==='viewer')
  }
  $('#cancel').onclick=()=>dialog.close()
  function details(row){
    const p=row?.data(), writable=role==='admin'&&!locked
    $('#heading').textContent=p?'Карточка сотрудника':'Новый сотрудник'
    $('#personName').value=p?.name||''
    $('#note').value=p?.note||''
    $('#note').hidden=!p
    $('#personName').readOnly=$('#note').readOnly=$('#save').hidden=!writable
    $('#stamp').textContent=p?label(p.changedAt?.toMillis(),p.present,Date.now(),true):''
    $('#problem').textContent=''
    $('#person').onsubmit=async e=>{
      e.preventDefault()
      if(!writable||role!=='admin'||locked)return
      const name=$('#personName').value.trim(),note=$('#note').value.trim()
      if(!name){$('#problem').textContent='Укажите имя';return}
      $('#save').disabled=true
      try{
        if(!row)await F.addDoc(F.collection(db,'people'),{name,position:Date.now(),present:false,version:0})
        else await F.runTransaction(db,async tx=>{
          const current=(await tx.get(row.ref)).data()
          if(current.version!==p.version)throw Error('conflict')
          tx.update(row.ref,{name,note,version:p.version+1})
        })
        dialog.close()
      }catch(err){$('#problem').textContent=err.message==='conflict'?'Карточка изменилась. Откройте её заново.':'Не удалось сохранить. Проверьте связь и права.'}
      finally{$('#save').disabled=false}
    }
    dialog.showModal()
  }
  add.onclick=()=>details()
  let stop=()=>{}
  A.onAuthStateChanged(auth,user=>{
    stop(); dialog.close(); view.hidden=true; grid.replaceChildren(); msg(''); add.hidden=true
    form.hidden=!!user; $('nav').hidden=!user
    grid.hidden=$('section').hidden=true
    if(!user)return
    const unsub=F.onSnapshot(F.doc(db,'members',user.uid),profile=>{
      stopPeople(); grid.replaceChildren()
      dialog.close(); role=profile.data()?.role; view.hidden=role==='viewer'
      add.hidden=locked||role!=='admin'
      if(!['admin','editor','viewer'].includes(role)){denied();return}
      stopPeople=F.onSnapshot(F.query(F.collection(db,'people'),F.orderBy('position')),snap=>{
        grid.hidden=$('section').hidden=false
        grid.replaceChildren()
        let count=0
        for(const row of snap.docs){
          const p=row.data(), card=document.createElement('article')
          if(p.present)count++
          card.innerHTML='<div><button class="details"><b></b><time></time><small></small></button></div><button role="switch"></button>'
          card.querySelector('b').textContent=p.name
          const time=card.querySelector('time'), at=p.changedAt?.toMillis()
          time.dataset.at=at??''
          time.dataset.present=p.present
          time.textContent=label(at,p.present)
          time.title=label(at,p.present,Date.now(),true)
          card.querySelector('.details').onclick=()=>details(row)
          card.querySelector('small').textContent=p.note||''
          const toggle=card.querySelector('[role=switch]')
          toggle.disabled=locked||role==='viewer'
          toggle.setAttribute('aria-label',p.name+' на месте')
          toggle.setAttribute('aria-checked',String(!!p.present))
          toggle.onclick=async()=>{
            toggle.disabled=true
            try{
              await F.runTransaction(db,async tx=>{
                const current=(await tx.get(row.ref)).data()
                if(current.version!==p.version)throw Error()
                tx.update(row.ref,{present:!p.present,version:p.version+1,changedBy:user.uid,changedAt:F.serverTimestamp()})
              })
            }catch{msg('Отметка не сохранена. Проверьте соединение и актуальный статус.')}
            finally{toggle.disabled=locked}
          }
          grid.append(card)
        }
        $('#here').textContent='На месте '+count
        $('#away').textContent='Ушли '+(snap.size-count)
        msg(snap.empty?'В отделе пока нет сотрудников':'')
      },denied)
    },denied)
    let stopPeople=()=>{}
    function denied(){stopPeople();grid.replaceChildren();dialog.close();view.hidden=add.hidden=grid.hidden=$('section').hidden=true;msg('Доступ к отделу закрыт. Обратитесь к администратору.')}
    stop=()=>{unsub();stopPeople()}
  })
}
connect().catch(()=>msg('Подключение к Firebase пока недоступно.'))
if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn)
