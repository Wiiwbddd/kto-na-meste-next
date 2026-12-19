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
  panel.onclose=clear
  $('#dismiss').onclick=()=>panel.close()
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
      batch.set(F.doc(db,'members',user.uid),{name,role:inv.role,invite:id,joined:F.serverTimestamp()})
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
    for(const m of members){
      const row=el('div','','accountRow'), info=el('div',m.name||(m.owner?'Владелец':'Без имени'))
      info.append(el('small',(m.owner?'Владелец':names[m.role])+(m.blocked?' · Заблокирован':'')+(m.id===auth.currentUser.uid?' · Вы':'')))
      row.append(info)
      if(!m.owner && m.id!==auth.currentUser.uid && (m.role!=='admin'||self.owner)){
        row.append(action('Изменить',()=>edit(m)))
      }
      list.append(row)
    }
  }
  function edit(m){
    const f=$('#editUser'), role=f.elements.level
    f.elements.display.value=m.name
    role.querySelector('[value=admin]').disabled=!canGrant()
    role.value=m.role
    for(const k of ['notes','directory','logs','grant'])f.elements[k].checked=!!m[k]
    role.onchange=()=>{
      for(const k of ['notes','directory','logs','grant']){
        const field=f.elements[k]
        field.disabled=k==='grant'?(!self.owner||role.value!=='admin'):k==='notes'?role.value!=='editor':role.value==='admin'
        field.parentElement.hidden=field.disabled
      }
    }
    role.onchange()
    const result=$('#editError')
    result.textContent=''
    const update=async data=>{
      try{
        await F.runTransaction(db,async tx=>{
          const fresh=(await tx.get(m.ref)).data()
          if(!fresh||['role','logs','notes','grant','blocked','directory','name'].some(k=>fresh[k]!==m[k]))throw Error()
          tx.update(m.ref,data)
        })
        profile.close()
      }catch{result.textContent='Не удалось сохранить. Откройте актуальную карточку и проверьте права.'}
    }
    f.onsubmit=e=>{
      e.preventDefault()
      const name=f.elements.display.value.trim()
      if(!name){result.textContent='Укажите имя';return}
      const data={name,role:role.value}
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
      const row=el('div','','accountRow'),info=el('div',names[i.role]+' · '+i.id.slice(0,6))
      const user=members.find(m=>m.id===i.usedBy)
      info.append(el('small',active?'До '+format(end)+' МСК':i.state==='used'?'Использовано · '+(user?.name||format(i.usedAt?.toMillis())):i.state==='revoked'?'Отозвано':'Срок истёк'))
      row.append(info)
      if(active)row.append(action('Отозвать',async()=>{
        await F.updateDoc(i.ref,{state:'revoked'})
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
      const role=$('#inviteRole').value
      await F.setDoc(F.doc(db,'invites',id),{by:auth.currentUser.uid,role,created:F.serverTimestamp(),state:'open'})
      if(!panel.open)return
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
  access.onclick=()=>{
    clear()
    $('#inviteRole').value='viewer'
    $('#inviteRole [value=admin]').disabled=!canGrant()
    panel.showModal()
    const listen=(q,fn)=>F.onSnapshot(q,s=>fn(s.docs.map(d=>({...d.data(),id:d.id,ref:d.ref}))),()=>{$('#adminError').textContent='Не удалось загрузить список. Проверьте доступ.'})
    const a=listen(F.collection(db,'members'),rows=>{members=rows;showUsers();showInvites()})
    const b=listen(F.query(F.collection(db,'invites'),F.orderBy('created','desc')),rows=>{invites=rows;showInvites()})
    const t=setInterval(showInvites,30000)
    stop=()=>{a();b();clearInterval(t)}
  }
  return (m={},missing=false)=>{
    clear(); panel.close();self=m
    access.hidden=m.role!=='admin'
    activate.hidden=!missing
    if(m.role||!auth.currentUser)join.close()
  }
}
