const $=id=>document.getElementById(id)
export const actions={in:'На месте',out:'Ушли',cancel:'Отмена',reset:'Сброс',late:'Отложенные',create:'Добавление',edit:'Изменение',archive:'В архив',restore:'Из архива',permissions:'Права и профиль',block:'Блокировка',unblock:'Разблокировка',sessions:'Завершение сеансов',invite:'Создание кода',revoke:'Отзыв кода',layout:'Раскладка',import:'Импорт',backup:'Резервная копия',recover:'Восстановление'}
export function operation(e){
  return e.action||(e.reset?'reset':e.cancelled||e.reversedAt?'cancel':e.to?'in':'out')
}
export function fits(e,name,actor,action){
  const fold=s=>String(s||'').trim().toLowerCase().replaceAll('ё','е')
  return fold(e.name).includes(fold(name))&&fold(e.by).includes(fold(actor))&&(!action||(action==='late'?!!e.localAt:operation(e)===action))
}
export function range(from,to){
  const start=from?Date.parse(from+'T00:00:00+03:00'):0
  const end=to?Date.parse(to+'T00:00:00+03:00')+86400000:Infinity
  if(!(end>start))throw Error('Проверьте даты')
  return {start,end}
}
export function monitor(S,auth){
  let member={},reads=0,writes=0
  const paint=()=>{
    $('sessionUsage').textContent='Эта вкладка с момента открытия · получено документов ≈ '+reads+' · подтверждено записей '+writes
  }
  function count(s){
    if(!s.metadata?.fromCache&&!s.metadata?.hasPendingWrites){
      reads+=s.docChanges?s.docChanges().length:1;paint()
    }
    return s
  }
  function writer(tx,n){
    return {get:async r=>{reads++;paint();return tx.get(r)},
      set(...args){n.value++;tx.set(...args)},update(...args){n.value++;tx.update(...args)}}
  }
  const done=async (promise,n)=>{
    const result=await promise;writes+=n.value;paint();return result
  }
  const F={...S,
    profile(m){member=m||{};paint()},
    onSnapshot(ref,...args){
      const i=typeof args[0]==='function'?0:1,fn=args[i]
      args[i]=s=>fn(count(s))
      return S.onSnapshot(ref,...args)
    },
    getDocFromServer:async r=>count(await S.getDocFromServer(r)),
    getDocsFromServer:async r=>count(await S.getDocsFromServer(r)),
    setDoc:(...args)=>done(S.setDoc(...args),{value:1}),
    runTransaction(db,fn){
      const n={value:0}
      return done(S.runTransaction(db,tx=>{n.value=0;return fn(writer(tx,n))}),n)
    },
    writeBatch(db){
      const b=S.writeBatch(db),n={value:0}
      return {...writer(b,n),commit:()=>done(b.commit(),n)}
    },
    audit(tx,ref,action,name){
      if(member.role!=='admin')return
      tx.set(S.doc(S.collection(ref.firestore,'audit')),{action,name:String(name||'').slice(0,100),
        author:auth.currentUser.uid,authorName:member.name||'',at:S.serverTimestamp(),scope:ref.parent.id,target:ref.id})
    },
    create(ref,data,action,name){
      const b=F.writeBatch(ref.firestore);b.set(ref,data);F.audit(b,ref,action,name);return b.commit()
    }
  }
  return F
}

export function journal({F,db,auth,authors,clock}){
  let stop=()=>{},generation=0,rows=[],cursor,base,profile={},older=false
  const history=$('history'),list=$('entries'),more=$('moreLogs'),status=$('logStatus')
  function close(){
    stop();generation++;rows=[];cursor=base=null;older=false
    list.replaceChildren();more.hidden=true;status.textContent=''
  }
  function render(){
    const cancelled=new Set(rows.map(r=>r.data().cancelled))
    list.replaceChildren()
    for(const row of rows){
      const e=row.data(),op=operation(e)
      const by=e.reset?'Система':authors.get(e.author)||e.authorName||'Сотрудник'
      if(!fits({...e,by:by+' '+(e.authorName||'')},$('logPerson').value,$('logAuthor').value,$('logAction').value))continue
      const item=document.createElement('div'),info=document.createElement('small')
      item.textContent=e.name+' · '+(actions[op]||op)+(cancelled.has(row.id)?' (отменено)':'')
      const at=t=>t?clock.format(t.toDate()):'Сохранение…'
      info.textContent=by+' · '+(e.localAt?'Отложено '+at(e.localAt)+(e.reversedAt?' · Отменено '+at(e.reversedAt):'')+' · Доставлено ':'')+at(e.at)
      item.append(info);list.append(item)
    }
    status.textContent='Найдено '+list.childElementCount+' из '+rows.length+' загруженных'+(more.hidden?'':' · Для поиска глубже загрузите ещё')
  }
  function load(){
    close()
    if(!profile.logs&&profile.role!=='admin')return
    const audit=$('logKind').value==='audit'&&profile.role==='admin'
    const constraints=[F.orderBy('at','desc')]
    try{
      const {start,end}=range($('logFrom').value,$('logTo').value)
      if(start)constraints.push(F.where('at','>=',F.Timestamp.fromMillis(start)))
      if(isFinite(end))constraints.push(F.where('at','<',F.Timestamp.fromMillis(end)))
    }catch{status.textContent='Проверьте даты';return}
    base=F.query(F.collection(db,audit?'audit':'events'),...constraints)
    status.textContent='Загрузка…'
    const gen=generation
    stop=F.onSnapshot(F.query(base,F.limit(25)),{includeMetadataChanges:true},snap=>{
      if(gen!==generation||snap.metadata.fromCache||snap.metadata.hasPendingWrites)return
      if(older){
        const ids=new Set(snap.docs.map(d=>d.id))
        rows=[...snap.docs,...rows.filter(d=>!ids.has(d.id))]
      }else{
        rows=snap.docs;cursor=rows.at(-1);more.hidden=rows.length<25
      }
      render()
    },()=>{close();status.textContent='Журнал недоступен. Проверьте права и квоту.'})
  }
  more.onclick=async()=>{
    if(!cursor||more.disabled)return
    const gen=generation
    more.disabled=true;older=true
    try{
      const snap=await F.getDocsFromServer(F.query(base,F.startAfter(cursor),F.limit(25)))
      if(gen!==generation)return
      const ids=new Set(rows.map(d=>d.id))
      rows.push(...snap.docs.filter(d=>!ids.has(d.id)));cursor=snap.docs.at(-1);more.hidden=snap.size<25;render()
    }catch{if(gen===generation)status.textContent='Нет связи. Повторите загрузку.'}
    finally{more.disabled=false}
  }
  function kind(){
    $('logAction').replaceChildren(new Option('Все действия',''))
    for(const [i,[key,label]] of Object.entries(actions).entries())if((i<5)===($('logKind').value==='events'))$('logAction').add(new Option(label,key))
    load()
  }
  $('logKind').onchange=kind
  for(const id of ['logPerson','logAuthor','logAction'])$(id).oninput=render
  $('logApply').onclick=load
  function reset(){
    for(const id of ['logFrom','logTo','logPerson','logAuthor'])$(id).value=''
    kind()
  }
  $('logClear').onclick=reset
  history.addEventListener('leave',close)
  history.addEventListener('enter',()=>{$('logKind').value='events';$('logKind').hidden=profile.role!=='admin';reset()})
  return {close,profile(m){profile=m||{}},refresh(){if(rows.length)render()}}
}
