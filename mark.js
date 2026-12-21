import {cutoff} from './day.js?v=2.11'
export function mark(p,uid,eventId,stamp,now=Date.now()){
  const undo=p.changedBy===uid && p.undo===false && p.changedAt.toMillis()>=cutoff(now) && now<=p.changedAt.toMillis()+10000
  return {
    present:!p.present,version:p.version+1,changedBy:uid,eventId,undo,
    changedAt:undo?p.priorAt:stamp,priorAt:p.changedAt??null
  }
}

