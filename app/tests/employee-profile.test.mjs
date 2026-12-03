import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createApp} from '../server.mjs';
test('Должность из Битрикс24 сохраняется только после проверки кода; SMART не требует профиля',async t=>{
  let code;
  const app=await createApp({statsPath:':memory:',accessRequired:true,codeVerification:true,employeeAllowlist:[{fullName:'Тестов Тест',email:'test@example.test'}],sendCode:async data=>{code=data.code;return {position:'Финансовый директор'};},connection:{key:''}});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.server.closeAllConnections();app.server.close();});
  const origin='http://127.0.0.1:'+app.server.address().port;
  const first=await fetch(origin+'/api/auth/status');let cookie=first.headers.get('set-cookie').split(';')[0],csrf=(await first.json()).csrf;
  const request=(path,data)=>fetch(origin+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:origin,...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf})},body:data===undefined?undefined:JSON.stringify(data)});
  await request('auth/login',{fullName:'Тест Тестов',profileId:'ROLE_001',position:'Генеральный директор'});
  assert.equal((await (await request('auth/status')).json()).employee,null);
  const verified=await request('auth/verify',{code,position:'Генеральный директор'});const value=await verified.json();assert.equal(value.employee.position,'Финансовый директор');cookie=verified.headers.get('set-cookie').split(';')[0];csrf=value.csrf;
  const catalog=await (await request('bootstrap')).json();
  assert.equal(catalog.concept,'smart-goal');
  assert.equal(catalog.employeeProfile,undefined);
  assert.equal((await request('scenarios')).status,404);
});
