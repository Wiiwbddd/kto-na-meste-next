const date = new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'})
export function label(at,present,now=Date.now(),full=false,reset=false){
  if(at==null)return 'Нет отметок'
  const minutes=Math.floor((now-at)/60000)
  const when=full||minutes>=60?date.format(at):minutes<1?'только что':minutes+' мин назад'
  return (reset?'Сброс':present?'Пришёл':'Ушёл')+' · '+when
}
