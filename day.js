// 06:00 Europe/Moscow = 03:00 UTC
export function cutoff(now=Date.now()){
  return Math.floor((now-10800000)/86400000)*86400000+10800000
}
export function stale(person,now=Date.now()){
  return !!person.present&&!person.archived&&!!person.changedAt&&person.changedAt.toMillis()<cutoff(now)
}
export function notify(mask,p,now=Date.now()){
  const time=p.changedAt?.toMillis()
  return !p.archived&&!p.undo&&p.changedBy!=='system'&&!!p.eventId&&time>=cutoff(now)&&now-time>10000&&now-time<120000&&!!(mask&(p.present?1:2))
}
export async function reset(F,db,ref,now=Date.now()){
  const at=F.Timestamp.fromMillis(cutoff(now)),event=F.doc(F.collection(db,'events'))
  return F.runTransaction(db,async tx=>{
    const row=await tx.get(ref)
    if(!row.exists()||!stale(row.data(),now))return false
    const p=row.data()
    tx.update(ref,{present:false,version:p.version+1,changedBy:'system',changedAt:at,resetAt:at,undo:false,eventId:event.id,priorAt:p.changedAt})
    tx.set(event,{person:ref.id,name:p.name,from:true,to:false,author:'system',at,receivedAt:F.serverTimestamp(),reset:true,cancelled:null})
    return true
  })
}
