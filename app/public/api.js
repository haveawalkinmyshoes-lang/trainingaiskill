// These failures are returned before a request reaches the trainer or AI.
const staleErrors=new Set(['Откройте приложение перед отправкой запроса','Обновите страницу: истек токен запроса']);
async function readTrainerStream(body,onPreview) {
  let pending = '';
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending+chunk).split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      if (event.result) return {value:event.result,status:200};
      if (event.error) return {value:event,status:event.status};
      if (typeof event.preview === 'string') onPreview?.(event.preview);
    }
  }
  throw new Error('Соединение прервалось до завершения ответа. Попробуй ещё раз.');
}

export function createApi({getCsrf,setCsrf,onExpired,fetchImpl=fetch}){
  async function api(path,data,onPreview,retried=false){
    const binary = data instanceof Blob;
    const response=await fetchImpl('/api/'+path,{method:data===undefined?'GET':'POST',credentials:'same-origin',
      headers:data===undefined?{}:{'Content-Type':binary?data.type:'application/json','X-CSRF-Token':getCsrf(),...(onPreview?{Accept:'application/x-ndjson'}:{})},
      body:binary?data:JSON.stringify(data)});
    let value,status=response.status;
    if (response.headers?.get('content-type')?.includes('application/x-ndjson')) {
      ({value,status}=await readTrainerStream(response.body,onPreview));
    } else {
      try{value=await response.json();}catch{throw new Error('Сервер временно недоступен. Попробуйте ещё раз.');}
    }
    const auth=path.startsWith('auth/');
    if(status===403&&staleErrors.has(value.error)){
      if(retried)throw new Error('Не удалось восстановить доступ. Обновите страницу и убедитесь, что браузер разрешает cookie для приложения.');
      const fresh=await api('auth/status');setCsrf(fresh.csrf);
      if(!auth){
        if(fresh.required&&!fresh.employee){
          const message='Сессия завершена. Войдите снова, чтобы начать новую тренировку.';
          onExpired({login:true,message});throw new Error(message);
        }
        // A restart or a login in another tab may have removed this conversation.
        const session=path.match(/^((?:smart|skills)\/sessions\/[a-f0-9-]+)(?:\/|$)/);
        if(session)await api(session[1]);
      }
      return api(path,data,onPreview,true);
    }
    if(status<200||status>=300){
      if(!auth&&status===401){
        const message='Сессия завершена. Войдите снова.';
        onExpired({login:true,message});throw new Error(message);
      }
      if(status===404&&/^(?:smart|skills)\/sessions\//.test(path)){
        const message='Разговор больше недоступен: сервер был перезапущен или вход изменился. Начните новую тренировку.';
        onExpired({login:false,message});throw new Error(message);
      }
      throw new Error(value.error||'Не удалось выполнить запрос');
    }
    return value;
  }
  return api;
}
