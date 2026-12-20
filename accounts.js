const $=s=>document.querySelector(s)
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('')
const hash=async s=>hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))
const names={viewer:'Наблюдатель',editor:'Оператор',admin:'Администратор'}
const format=t=>new Date(t).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'})
const day=86400000
function el(tag,text,cls){
  const node=document.createElement(tag)
  node.textContent=text
  if(cls)node.className=cls
  return node
}
function action(text,fn){
  const b=el('button',text,'link')
  b.type='button'
  b.onclick=async()=>{
    b.disabled=true
    $('#adminError').textContent=''
    try{await fn()}catch{$('#adminError').textContent='Не удалось выполнить действие. Проверьте соединение и права.'}
    finally{b.disabled=false}
  }
  return b
}
export function accounts({A,F,auth,db}){
  let self={},members=[],invites=[],stop=()=>{}
  const panel=$('#panel'), join=$('#join'), profile=$('#profile')
  const access=$('#admin'), activate=$('#activate')
  const canGrant=()=>self.owner||self.grant
  const clear=()=>{
    stop();stop=()=>{}
    members=[];invites=[]
    $('#users').replaceChildren();$('#issued').replaceChildren()
    $('#secret').hidden=true;$('#code').textContent=''
    $('#adminError').textContent=''
    profile.close();$('#editUser').reset()
  }
  panel.addEventListener('leave',clear)
  $('#joinCancel').onclick=()=>join.close()
  join.onclose=()=>{$('#registration').reset();$('#joinError').textContent=''}
  $('#register').onclick=activate.onclick=()=>{
    const signed=!!auth.currentUser
    for(const input of join.querySelectorAll('.credential'))input.disabled=input.hidden=signed
    $('#joinError').textContent=''
    join.showModal()
  }
  $('#registration').onsubmit=async e=>{
    e.preventDefault()
    const f=e.currentTarget, button=$('#joinSubmit'), error=$('#joinError')
    const name=f.elements.display.value.trim()
    const code=f.elements.invitation.value.toLowerCase().replace(/[-\s]/g,'')
    if(!name||!/^[a-f0-9]{32}$/.test(code)){error.textContent='Укажите имя и полный код приглашения.';return}
    const proof=await hash(code), id=await hash(proof)
    const ref=F.doc(db,'invites',id)
    button.disabled=true;error.textContent='Проверяем приглашение…'
    try{
      const inv=(await F.getDocFromServer(ref)).data()
      if(inv?.state!=='open')throw Error()
      let user=auth.currentUser
      if(!user){
        const email=f.elements.email.value.trim(),password=f.elements.password.value
        try{user=(await A.createUserWithEmailAndPassword(auth,email,password)).user}
        catch(err){
          if(err.code!=='auth/email-already-in-use')throw err
          user=(await A.signInWithEmailAndPassword(auth,email,password)).user
        }
      }
      const batch=F.writeBatch(db)
      batch.set(F.doc(db,'members',user.uid),{name,role:'viewer',invite:id,joined:F.serverTimestamp()})
      batch.update(ref,{state:'used',usedBy:user.uid,usedAt:F.serverTimestamp(),proof})
      await batch.commit()
      join.close()
    }catch(err){
      error.textContent=err.code?.startsWith('auth/')?'Проверьте почту и пароль. Если аккаунт уже есть, сначала войдите.':'Код недействителен, уже использован или нет связи. Проверьте приглашение.'
      if(auth.currentUser)for(const input of join.querySelectorAll('.credential'))input.disabled=input.hidden=true
    }finally{button.disabled=false}
  }
  function showUsers(){
    const list=$('#users');list.replaceChildren()
    const q=$('#memberSearch').value.trim().toLowerCase()
    $('#userCount').textContent='Пользователи · '+members.length
    for(const m of members.filter(m=>(m.name||'Владелец').toLowerCase().includes(q))){
      const row=el('div','','accountRow'), info=el('div',m.name||(m.owner?'Владелец':'Без имени'))
      if(m.id===auth.currentUser.uid)info.append(el('small','Вы'))
      row.append(info,el('span',m.owner?'Владелец':names[m.role]),el('span',m.role==='viewer'||m.blocked?'Нет':'Да'),el('span',m.blocked?'Заблокирован':'Активен',m.blocked?'blocked':'active'))
      if(!m.owner && m.id!==auth.currentUser.uid && (m.role!=='admin'||self.owner)){
        row.append(action('Изменить',()=>edit(m)))
      }
      list.append(row)
    }
  }
  function edit(m){
    const f=$('#editUser'), fields=f.elements, admin=fields.adminAccess, mark=fields.markAccess
    fields.display.value=m.name
    admin.checked=m.role==='admin'
    admin.parentElement.hidden=!canGrant()
    admin.disabled=!canGrant()
    mark.checked=m.role==='editor'
    for(const k of ['notes','directory','logs','grant'])fields[k].checked=!!m[k]
    admin.onchange=mark.onchange=()=>{
      for(const k of ['markAccess','notes','directory','logs','grant']){
        const field=fields[k]
        field.disabled=k==='grant'?(!self.owner||!admin.checked):admin.checked||(k==='notes'&&!mark.checked)
        field.parentElement.hidden=field.disabled&&k!=='notes'
      }
      $('#accessHint').textContent=admin.checked?'Администратор может ставить отметки, изменять примечания и справочники, просматривать оба журнала.':
        mark.checked?'Оператор может ставить отметки. Дополнительные права выбираются отдельно.':
        'Наблюдатель видит доску и справочники. Для права менять примечания разрешите отмечать приход и уход.'
    }
    admin.onchange()
    const result=$('#editError')
    result.textContent=''
    const update=async data=>{
      try{
        await F.runTransaction(db,async tx=>{
          const fresh=(await tx.get(m.ref)).data()
          if(!fresh||['role','logs','notes','grant','blocked','directory','name'].some(k=>fresh[k]!==m[k]))throw Error()
          tx.update(m.ref,data)
          if(Object.keys(data).some(k=>data[k]!==fresh[k]))
            F.audit(tx,m.ref,'blocked' in data?data.blocked?'block':'unblock':data.name?'permissions':'sessions',m.name)
        })
        profile.close()
      }catch{result.textContent='Не удалось сохранить. Откройте актуальную карточку и проверьте права.'}
    }
    f.onsubmit=e=>{
      e.preventDefault()
      const name=f.elements.display.value.trim()
      if(!name){result.textContent='Укажите имя';return}
      const data={name,role:admin.checked?'admin':mark.checked?'editor':'viewer'}
      for(const k of ['notes','directory','logs','grant'])data[k]=!f.elements[k].disabled&&f.elements[k].checked
      if(m.blocked)data.cutoff=F.serverTimestamp()
      update(data)
    }
    $('#block').textContent=m.blocked?'Разблокировать':'Заблокировать'
    $('#block').onclick=()=>{if(confirm($('#block').textContent+' пользователя «'+m.name+'»?'))update({blocked:!m.blocked,cutoff:F.serverTimestamp()})}
    $('#end').onclick=()=>{if(confirm('Завершить все сеансы пользователя «'+m.name+'»?'))update({cutoff:F.serverTimestamp()})}
    $('#editCancel').onclick=()=>profile.close()
    profile.showModal()
  }
  function showInvites(){
    const list=$('#issued');list.replaceChildren()
    for(const i of invites){
      if(!i.created)continue
      const end=i.created.toMillis()+day
      const active=i.state==='open'&&end>Date.now()
      const row=el('div','','accountRow'),info=el('div',(active?names.viewer:names[i.role])+' · '+i.id.slice(0,6))
      const user=members.find(m=>m.id===i.usedBy)
      info.append(el('small',active?'До '+format(end)+' МСК':i.state==='used'?'Использовано · '+(user?.name||format(i.usedAt?.toMillis())):i.state==='revoked'?'Отозвано':'Срок истёк'))
      row.append(info)
      if(active)row.append(action('Отозвать',async()=>{
        const b=F.writeBatch(db);b.update(i.ref,{state:'revoked'});F.audit(b,i.ref,'revoke','Код '+i.id.slice(0,6));await b.commit()
        if($('#secret').dataset.key===i.id){$('#secret').hidden=true;$('#code').textContent=''}
      }))
      list.append(row)
    }
    if(!list.children.length)list.textContent='Приглашений пока нет'
  }
  $('#issue').onclick=async e=>{
    const button=e.currentTarget
    button.disabled=true
    $('#adminError').textContent=''
    try{
      const code=hex(crypto.getRandomValues(new Uint8Array(16)))
      const id=await hash(await hash(code))
      const role='viewer'
      await F.create(F.doc(db,'invites',id),{by:auth.currentUser.uid,role,created:F.serverTimestamp(),state:'open'},'invite','Код '+id.slice(0,6))
      if(panel.hidden)return
      $('#secret').hidden=false
      $('#secret').dataset.key=id
      $('#code').textContent=code.match(/.{4}/g).join('-')
      $('#receipt').textContent=names[role]+' · '+id.slice(0,6)+' · Скопируйте код сейчас. Повторно он не отображается.'
      $('#copyCode').textContent='Скопировать'
    }catch{$('#adminError').textContent='Не удалось создать приглашение.'}
    finally{button.disabled=false}
  }
  $('#copyCode').onclick=async()=>{
    try{await navigator.clipboard.writeText($('#code').textContent);$('#copyCode').textContent='Скопировано'}
    catch{$('#copyCode').textContent='Выделите код вручную'}
  }
  $('#hideCode').onclick=()=>{$('#code').textContent='';$('#secret').hidden=true}
  panel.addEventListener('enter',()=>{
    clear()
    $('#memberSearch').value=''
    const listen=(q,fn,fail)=> {
      let active=true
      const unsubscribe=F.onSnapshot(q,s=>{
        if(active)fn(s.docs.map(d=>({...d.data(),id:d.id,ref:d.ref})))
      },()=>{
        if(!active)return
        fail?.()
        $('#adminError').textContent='Не удалось загрузить список. Проверьте доступ.'
      })
      return ()=>{active=false;unsubscribe()}
    }
    let stopInvites,timer
    const stopMembers=listen(F.collection(db,'members'),rows=>{members=rows;showUsers();if(stopInvites)showInvites()})
    function hideInvites(){
      stopInvites?.();stopInvites=null;clearInterval(timer)
      invites=[];$('#issued').replaceChildren()
    }
    function tab(inviting){
      $('#userSheet').hidden=inviting;$('#inviteSheet').hidden=!inviting
      $('#userTab').setAttribute('aria-pressed',String(!inviting));$('#inviteTab').setAttribute('aria-pressed',String(inviting))
      if(!inviting)return hideInvites()
      if(stopInvites)return
      $('#adminError').textContent=''
      stopInvites=listen(F.query(F.collection(db,'invites'),F.orderBy('created','desc'),F.limit(50)),rows=>{invites=rows;showInvites()},hideInvites)
      timer=setInterval(showInvites,30000)
    }
    $('#memberSearch').oninput=showUsers
    $('#userTab').onclick=()=>tab(false);$('#inviteTab').onclick=()=>tab(true)
    tab(false)
    stop=()=>{
      stopMembers();hideInvites()
      $('#userTab').onclick=$('#inviteTab').onclick=$('#memberSearch').oninput=null
    }
  })
  return (m={},missing=false)=>{
    clear(); self=m
    access.hidden=m.role!=='admin'
    activate.hidden=!missing
    if(m.role||!auth.currentUser)join.close()
  }
}
