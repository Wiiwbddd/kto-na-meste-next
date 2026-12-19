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
    catch{msg('Войти не удалось. Проверьте почту, пароль и соединение.')}
  }
  $('#logout').onclick=()=>A.signOut(auth)
  const add=$('#add')
  add.onclick=async()=>{
    const name=prompt('Имя сотрудника')?.trim()
    if(!name)return
    if(name.length>80)return msg('Имя должно быть не длиннее 80 символов')
    add.disabled=true
    try{
      await F.addDoc(F.collection(db,'people'),{name,position:Date.now(),present:false,version:0})
    }catch{msg('Сотрудника добавить не удалось. Проверьте права доступа.')}
    finally{add.disabled=false}
  }
  let stop=()=>{}
  A.onAuthStateChanged(auth,user=>{
    stop(); grid.replaceChildren(); msg(''); add.hidden=true
    form.hidden=!!user; $('nav').hidden=!user
    grid.hidden=$('section').hidden=true
    if(!user)return
    const unsub=F.onSnapshot(F.doc(db,'members',user.uid),profile=>{
      stopPeople(); grid.replaceChildren()
      const role=profile.data()?.role
      add.hidden=role!=='admin'
      if(!['admin','editor','viewer'].includes(role)){denied();return}
      stopPeople=F.onSnapshot(F.query(F.collection(db,'people'),F.orderBy('position')),snap=>{
        grid.hidden=$('section').hidden=false
        grid.replaceChildren()
        let count=0
        for(const row of snap.docs){
          const p=row.data(), card=document.createElement('article')
          if(p.present)count++
          card.innerHTML='<div><b></b><time></time><small></small></div><button role="switch"></button>'
          card.querySelector('b').textContent=p.name
          card.querySelector('time').textContent=p.changedAt?clock.format(p.changedAt.toDate()):'Нет отметок'
          card.querySelector('small').textContent=p.note||''
          const toggle=card.querySelector('button')
          toggle.disabled=role==='viewer'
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
            finally{toggle.disabled=false}
          }
          grid.append(card)
        }
        $('#here').textContent='На месте '+count
        $('#away').textContent='Ушли '+(snap.size-count)
        msg(snap.empty?'В отделе пока нет сотрудников':'')
      },denied)
    },denied)
    let stopPeople=()=>{}
    function denied(){stopPeople();grid.replaceChildren();add.hidden=grid.hidden=$('section').hidden=true;msg('Доступ к отделу закрыт. Обратитесь к администратору.')}
    stop=()=>{unsub();stopPeople()}
  })
}
connect().catch(()=>msg('Подключение к Firebase пока недоступно.'))
if('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn)
