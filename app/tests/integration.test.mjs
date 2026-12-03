import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { structuredCall,schemas } from '../lib/ai.mjs';
test('Ошибка 429 различает баланс и скорость без раскрытия текста провайдера',async()=>{
  const connection={key:'fixture',base:'https://example.test/v1',model:'fixture',style:'responses'};
  for(const [code,expected] of [['insufficient_quota',/баланс API/],['rate_limit_exceeded',/скорость запросов/],['unknown',/лимите запросов или баланса/]]){
    await assert.rejects(()=>structuredCall(connection,'',{},schemas.connection,'check',async()=>({ok:false,status:429,json:async()=>({error:{code,message:'SENSITIVE_PROVIDER_MESSAGE'}})})),error=>{assert.match(error.message,expected);assert(!error.message.includes('SENSITIVE'));return true;});
  }
});
async function fixture(t,call){
  const app=await createApp({statsPath:':memory:',connection:{key:'',model:'fixture-model'},call});app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
  t.after(()=>new Promise(resolve=>{app.server.closeAllConnections();app.server.close(resolve);}));
  const origin=`http://127.0.0.1:${app.server.address().port}`;
  const initial=await fetch(origin+'/api/bootstrap'),cookie=initial.headers.get('set-cookie').split(';')[0],bootstrap=await initial.json();
  const request=async(path,data,extra={})=>{const r=await fetch(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:origin,...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':bootstrap.csrf}),...extra},body:data===undefined?undefined:JSON.stringify(data)});return {status:r.status,data:await r.json()};};
  return {origin,bootstrap,request,cookie,app};
}
test('SMART требует ключ ИИ; закрытые файлы и чужой Origin недоступны',async t=>{
  const f=await fixture(t);
  const missing=await f.request('smart/sessions',{});assert.equal(missing.status,503);assert.match(missing.data.error,/не подключён/);
  assert.equal((await f.request('settings',{base:'https://api.openai.com/v1',model:'m',style:'responses'},{Origin:'https://foreign.example'})).status,403);
  assert.equal((await f.request('settings',{base:'https://api.openai.com/v1',model:'m',style:'responses'},{'X-CSRF-Token':'wrong'})).status,403);
  for(const path of ['/.env','/server.mjs','/data/config.json','/../02_Инструкция_модели_Нейротренера.md'])assert.equal((await fetch(f.origin+path)).status,404);
});
test('Responses API использует JSON Schema, store=false и обрабатывает отказ без демо-подмены',async()=>{
  const connection={key:'fixture',base:'https://api.openai.com/v1',model:'fixture',style:'responses'};
  let request;
  const value=await structuredCall(connection,'instruction',{},schemas.connection,'test_connection',async(url,options)=>{request=JSON.parse(options.body);return {ok:true,json:async()=>({status:'completed',output:[{content:[{type:'output_text',text:'{"ok":true}'}]}]})};});
  assert(value.ok);assert.equal(request.store,false);assert.equal(request.text.format.type,'json_schema');assert(request.text.format.strict);
  await assert.rejects(()=>structuredCall(connection,'',{},schemas.connection,'test',async()=>({ok:true,json:async()=>({status:'completed',output:[{content:[{type:'refusal',refusal:'declined'}]}]})})),/отказалась/);
  await assert.rejects(()=>structuredCall(connection,'',{},schemas.connection,'test',async()=>({ok:false,status:401})),/ключ/);
});
test('Совместимый Chat Completions API получает соответствующий формат и обрабатывает обрезанный ответ',async()=>{
  const connection={key:'fixture',base:'https://example.test/v1',model:'fixture',style:'chat'};let requestPath,request;
  await structuredCall(connection,'rules',{},schemas.connection,'test',async(url,options)=>{requestPath=url;request=JSON.parse(options.body);return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]})};});
  assert.equal(requestPath,'https://example.test/v1/chat/completions');assert.equal(request.response_format.type,'json_schema');assert(request.response_format.json_schema.strict);
  await assert.rejects(()=>structuredCall(connection,'',{},schemas.connection,'test',async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:'{}'}}]})})),/обрезан/);
});
