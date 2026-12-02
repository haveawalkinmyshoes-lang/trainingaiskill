import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {SmartTrainer,smartInstruction,smartGuide} from '../lib/smart-trainer.mjs';
import {createApp} from '../server.mjs';
const connection={key:'fixture-not-a-real-key'};
const feedback=(accepted=false)=>({good:'Ты обозначил рабочий результат.',improve:accepted?'':'Добавь срок достижения.',recommendation:'Определи дату проверки результата.',accepted});
test('Three coach responses are enforced; retry is idempotent and final advice is not acceptance',async()=>{
  const inputs=[];const trainer=new SmartTrainer(async(c,instruction,input)=>{inputs.push(input);return feedback();});
  const started=trainer.start('owner',connection),s=trainer.get(started.id,'owner');
  for(let i=1;i<=3;i++){
    const view=await trainer.turn(s,'Моя цель '+i,'request-'+i);assert.equal(view.answers,i);assert.equal(view.complete,i===3);
    assert.deepEqual(await trainer.turn(s,'Моя цель '+i,'request-'+i),view);
  }
  assert.equal(inputs.length,3);assert.equal(inputs[2].finalTurn,true);assert.equal(inputs[2].history.filter(m=>m.role==='user').length,3);
  assert.equal(s.accepted,false);assert.match(s.history.at(-1).text,/самостоятельной доработки/);assert.doesNotMatch(s.history.at(-1).text,/Попробуй доработать формулировку и отправить/);
  await assert.rejects(trainer.turn(s,'Ещё одна цель','four'),{status:409});assert.equal(inputs.length,3);
});
test('Sufficient goal ends immediately without requiring three rounds',async()=>{
  let calls=0;const trainer=new SmartTrainer(async()=>{calls++;return feedback(true);});const s=trainer.get(trainer.start('o',connection).id,'o');
  const result=await trainer.turn(s,'Рабочая цель','one');assert(result.complete&&result.accepted);assert.equal(result.answers,1);assert.match(result.history.at(-1).text,/корректно по SMART/);
  await assert.rejects(trainer.turn(s,'Изменения','two'),{status:409});assert.equal(calls,1);
});
test('Failure preserves the goal, response count and ability to retry',async()=>{
  let bad=true;const trainer=new SmartTrainer(async()=>{if(bad)throw new Error('Временная ошибка');return feedback();});const s=trainer.get(trainer.start('o',connection).id,'o');
  await assert.rejects(trainer.turn(s,'Моя цель','same'));assert.equal(s.answers,0);assert.equal(s.history.length,0);assert.equal(s.busy,false);
  bad=false;await trainer.turn(s,'Моя цель','same');assert.equal(s.answers,1);
  await assert.rejects(trainer.turn(s,'Другой текст','same'),{status:409});
});
test('Concurrent sends are rejected and malformed feedback is not saved',async()=>{
  let resolve;const trainer=new SmartTrainer(()=>new Promise(r=>resolve=r));const s=trainer.get(trainer.start('o',connection).id,'o');
  const first=trainer.turn(s,'Моя цель','one');await assert.rejects(trainer.turn(s,'Моя цель','two'),{status:409});resolve({...feedback(true),improve:'Противоречие'});
  await assert.rejects(first,{status:502});assert.equal(s.answers,0);assert.equal(s.history.length,0);
});
test('Isolation, new goal, missing AI and logout',()=>{
  const trainer=new SmartTrainer(()=>{});assert.throws(()=>trainer.start('o',{key:''}),{status:503});
  const a=trainer.start('o',connection);assert.throws(()=>trainer.get(a.id,'stranger'),{status:404});
  const b=trainer.start('o',connection);assert(trainer.get(a.id,'o').complete);assert.equal(b.answers,0);trainer.logout('o');assert.throws(()=>trainer.get(b.id,'o'),{status:404});
});
test('Classic SMART guide and informal supportive coaching instructions',()=>{
  assert.equal(smartGuide.map(x=>x.letter).join(''),'SMART');assert(smartGuide.every(x=>x.text.split(/[.!?]+/).filter(x=>x.trim()).length<=2));
  assert.match(smartInstruction,/Всегда обращайся на «ты»/);assert.match(smartInstruction,/Не доводи формулировку до идеала/);
});
test('Default HTTP app offers only SMART, without a job profile; access and logout protect sessions',async t=>{
  let calls=0;const app=await createApp({statsPath:':memory:',accessRequired:true,employeeAllowlist:[{fullName:'Тестов Тест'}],connection,call:async()=>{calls++;return feedback();}});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.server.closeAllConnections();app.server.close();});
  const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function req(path,data){const response=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:base,...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf})},body:data===undefined?undefined:JSON.stringify(data)});if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];const value=await response.json();if(value.csrf)csrf=value.csrf;return {status:response.status,value};}
  await req('auth/status');assert.equal((await req('smart/sessions',{})).status,401);await req('auth/login',{fullName:'Тестов Тест'});
  const catalog=await req('bootstrap');assert.equal(catalog.value.concept,'smart-goal');assert.equal(catalog.value.profiles,undefined);assert.equal(catalog.value.scenarios,undefined);
  for(const path of ['scenarios','history','leaderboard','analytics'])assert.equal((await req(path)).status,404);
  assert.equal((await req('sessions',{})).status,404);
  const started=await req('smart/sessions',{});assert.equal(started.status,201);const id=started.value.id;
  const view=await req(`smart/sessions/${id}/turn`,{message:'Моя цель',requestId:'one'});assert.equal(view.value.answers,1);assert.equal(calls,1);
  assert.equal((await fetch(base+`/api/smart/sessions/${id}`)).status,401);
  await req('auth/logout',{});assert.equal(app.smartTrainer.sessions.size,0);
});
