export function canEditNote(member){
  return member?.role==='admin'||(member?.role==='editor'&&member.notes===true)
}

export function visibleNote(person){
  const {note,noteAt,changedAt}=person
  if(noteAt&&changedAt){
    const seconds=changedAt.seconds-noteAt.seconds
    if(seconds>180||(seconds===180&&changedAt.nanoseconds>=noteAt.nanoseconds))return ''
  }
  return note||''
}
