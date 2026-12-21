import {canEditNote,visibleNote} from './note.js?v=2.10'
const $=s=>document.querySelector(s)
const node=(tag,text='')=>Object.assign(document.createElement(tag),{textContent:text})
const groups={people:'Отдел',north:'Северяне',drivers:'Водители'}
const common={name:'Как называют',fullName:'ФИО',rank:'Звание',phone:'Телефон',extra:'Дополнительная информация'}
const fieldsFor={
  people:{...common,extra:'Должность и дополнительная информация',note:'Примечание'},
  north:{...common,third:'На 3',fourth:'На 4',reason:'Кто разрешил или причина'},
  drivers:{...common,car:'Марка автомобиля',plate:'Госномер',assigned:'За кем закреплён'}
}
const fold=s=>(s||'').trim().toLocaleLowerCase('ru').replaceAll('ё','е')
export function matches(p,query){
  const q=fold(query), digits=q.replace(/\D/g,'')
  return !q||[p.name,p.fullName,p.phone].some(v=>fold(v).includes(q))||
    (!!digits&&!/[а-яa-z]/i.test(q)&&(p.phone||'').replace(/\D/g,'').includes(digits))
}
export function pages({A,F,auth,db,locked}){
  const exit=$('#exitBox'),pass=$('#exitPass'),error=$('#exitError')
  $('#logout').onclick=()=>{pass.value='';error.textContent='';exit.showModal();pass.focus()}
  $('#exitCancel').onclick=()=>exit.close()
  exit.onclose=()=>{pass.value='';error.textContent=''}
  $('#exitForm').onsubmit=async e=>{
    e.preventDefault()
    const user=auth.currentUser
    $('#exitConfirm').disabled=true
    try{
      await A.reauthenticateWithCredential(user,A.EmailAuthProvider.credential(user.email,pass.value))
      if(exit.open&&user===auth.currentUser)await A.signOut(auth)
    }catch(err){
      pass.value=''
      error.textContent=err.code==='auth/too-many-requests'?'Слишком много попыток. Попробуйте позже.':err.code==='auth/network-request-failed'?'Нет связи с сервером.':'Не удалось подтвердить пароль. Вы остались в аккаунте.'
      pass.focus()
    }finally{$('#exitConfirm').disabled=false}
  }
  const screens={dept:$('#deptPage'),info:$('#infoPage'),logs:$('#history'),admin:$('#panel')}
  const links=[...document.querySelectorAll('nav a')]
  const list=$('#records'), modal=$('#record'),search=$('#search')
  let member=null, route='',group='people', archived=false,people=[],others=[],unsub=()=>{},loading=false,failed=false
  let syncOpenNote=()=>{}
  const canEdit=()=>!!member&&!locked()&&(member.role==='admin'||member.directory===true)
  const canNotes=()=>!locked()&&canEditNote(member)
  function leave(){
    if(route){
      screens[route].hidden=true
      screens[route].dispatchEvent(new Event('leave'))
    }
    unsub();unsub=()=>{};others=[];route=''
    list.replaceChildren();modal.close();syncOpenNote=()=>{}
  }
  function navigate(){
    if(!member)return
    const to=links.find(a=>!a.hidden&&a.hash===location.hash)?.hash.slice(1)||'dept'
    if(route===to)return
    leave()
    route=to
    for(const a of links){
      if(a.hash==='#'+to){a.setAttribute('aria-current','page');document.title='Кто на месте · '+a.textContent}
      else a.removeAttribute('aria-current')
    }
    screens[to].hidden=false
    screens[to].dispatchEvent(new Event('enter'))
    if(to==='info'){
      listenGroup()
    }
    window.scrollTo(0,0)
  }
  window.addEventListener('hashchange',navigate)
  function listenGroup(){
    unsub();unsub=()=>{};loading=group!=='people';others=[];failed=false
    if(loading)unsub=F.onSnapshot(F.query(F.collection(db,'contacts'),F.where('group','==',group)),s=>{others=s.docs;loading=false;render()},()=>{failed=true;loading=false;others=[];render()})
    render()
  }
  function render(){
    if(route!=='info')return
    $('#newRecord').hidden=archived||!canEdit()||(group==='people'&&member.role!=='admin')
    $('#archive').setAttribute('aria-pressed',String(archived))
    for(const b of document.querySelectorAll('#groups [data-group]'))b.setAttribute('aria-pressed',String(group===b.dataset.group))
    list.replaceChildren()
    const rows=(group==='people'?people:others.filter(r=>r.data().group===group))
      .filter(r=>!!r.data().archived===archived&&matches(r.data(),search.value))
      .sort((a,b)=>a.data().name.localeCompare(b.data().name,'ru'))
    const columns=Object.entries(fieldsFor[group])
    const table=node('table'),head=table.createTHead().insertRow(),body=table.createTBody()
    table.setAttribute('aria-label',groups[group]+(archived?' · Архив':''))
    for(const [key,title] of columns){
      const th=node('th',key==='extra'&&group==='people'?'Должность и доп. информация':title)
      th.scope='col';head.append(th)
    }
    for(const r of rows){
      const p=r.data(),tr=body.insertRow()
      tr.onclick=e=>{if(!e.target.closest('a'))open(r)}
      for(const [key] of columns){
        const td=tr.insertCell(),v=key==='note'?visibleNote(p):p[key]
        if(key==='name')td.append(node('button',v))
        else if(key==='phone'&&v&&v.replace(/\D/g,'').length>=5){
          const a=node('a',v)
          a.href='tel:'+(v.startsWith('+')?'+':'')+v.replace(/\D/g,'')
          td.append(a)
        }else if(key==='third'||key==='fourth')td.textContent=v?'Да':'Нет'
        else if(v)td.textContent=v
        else td.append(node('span','—'))
      }
    }
    if(rows.length)list.append(table)
    if(!rows.length)list.append(node('p',group!=='people'&&loading?'Загрузка…':group!=='people'&&failed?'Не удалось загрузить справочник':search.value?'Ничего не найдено':archived?'Архив пуст':'В справочнике пока нет записей'))
  }
  search.oninput=render
  for(const b of document.querySelectorAll('#groups [data-group]'))b.onclick=()=>{if(group===b.dataset.group)return;group=b.dataset.group;search.value='';archived=false;listenGroup()}
  $('#archive').onclick=()=>{archived=!archived;render()}
  $('#newRecord').onclick=()=>open()
  $('#recordCancel').onclick=()=>modal.close()
  modal.onclose=()=>{syncOpenNote=()=>{}}
  function open(row){
    const p=row?.data()||{}, area=$('#fields'), err=$('#recordError'), archive=$('#archiveRecord'), save=$('#recordSave')
    const staff=group==='people', edit=canEdit()&&!archived, inputs={}
    let initialNote=visibleNote(p)
    $('#recordTitle').textContent=groups[group]+' · '+(row?'Карточка':'Новая запись')
    area.replaceChildren();err.textContent=''
    for(const [key,text] of Object.entries(fieldsFor[group])){
      const check=['third','fourth'].includes(key), label=node('label',text), input=node('input')
      input.type=check?'checkbox':key==='phone'?'tel':'text'
      if(check){input.checked=!!p[key];label.className='check';label.prepend(input)}
      else{input.value=key==='note'?initialNote:p[key]||'';input.maxLength=key==='name'?80:key==='extra'?1000:200;label.append(input)}
      input.disabled=key==='note'?!canNotes()||archived:!edit
      input.required=key==='name'
      if(key==='name')input.placeholder='Короткое имя'
      inputs[key]=input;area.append(label)
    }
    archive.hidden=!row||!canEdit()||(staff&&member.role!=='admin')
    archive.textContent=archived?'Восстановить':'В архив'
    save.hidden=!edit&&!(staff&&canNotes()&&!archived)
    if(staff&&row)syncOpenNote=()=>{
      const current=people.find(r=>r.id===row.id)
      if(current&&inputs.note.value===initialNote)initialNote=inputs.note.value=visibleNote(current.data())
    }
    async function commit(data){
      err.textContent='';save.disabled=archive.disabled=true
      try{
        if(row)await F.runTransaction(db,async tx=>{
          const current=(await tx.get(row.ref)).data()
          if(!current||current.version!==p.version)throw Error('conflict')
          if('noteAt' in data||Object.keys(data).some(k=>data[k]!==current[k])){
            tx.update(row.ref,{...data,version:p.version+1})
            F.audit(tx,row.ref,'archived' in data?data.archived?'archive':'restore':'edit',p.name)
          }
        })
        else await F.create(F.doc(F.collection(db,staff?'people':'contacts')),{...data,version:0,...(staff?{position:Date.now(),present:false}:{group})},'create',data.name)
        modal.close()
      }catch(e){err.textContent=e.message==='conflict'?'Запись изменилась. Откройте её заново.':'Не удалось сохранить. Проверьте права и соединение.'}
      finally{save.disabled=archive.disabled=false}
    }
    archive.onclick=()=>{
      if(staff&&p.present&&!archived){err.textContent='Сначала отметьте уход сотрудника.';return}
      if(archived||confirm('Перенести запись в архив? История сохранится.'))commit({archived:!archived})
    }
    $('#recordForm').onsubmit=e=>{
      e.preventDefault()
      if(save.hidden)return
      const data={}
      for(const [k,v] of Object.entries(inputs))if(!v.disabled)data[k]=v.type==='checkbox'?v.checked:v.value.trim()
      if(data.name===''){err.textContent='Укажите короткое имя.';return}
      if('note' in data){
        if(inputs.note.value===initialNote||data.note===initialNote)delete data.note
        else data.noteAt=F.serverTimestamp()
      }
      commit(data)
    }
    modal.showModal()
  }
  function refresh(){
    $('#empty p').textContent=member?.role==='admin'&&!locked()?'Откройте «Информация» → «Отдел» → «+ Добавить».':'Здесь появятся карточки сотрудников отдела.'
    render()
  }
  return {
    reset(user){
      member=null;leave();people=[];search.value='';group='people';archived=false
      $('#fields').replaceChildren();$('nav').hidden=true;$('#logout').hidden=!user;exit.close()
    },
    start(m){
      leave();member=m;$('nav').hidden=false
      refresh()
      navigate()
    },
    showStaff(name){
      group='people';archived=false;search.value=name
      location.hash='info'
      navigate()
      list.scrollTop=list.scrollLeft=0
    },
    rows(rows){people=rows;if(modal.open)syncOpenNote();render()},
    refresh
  }
}
