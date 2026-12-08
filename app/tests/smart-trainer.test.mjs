import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {structuredCall} from '../lib/ai.mjs';
import {SmartTrainer,smartInstruction,smartGuide} from '../lib/smart-trainer.mjs';
import {createApp} from '../server.mjs';
const connection={key:'fixture-not-a-real-key'};
import {feedback} from './smart-fixtures.mjs';
test('SMART uses the selected assignee throughout the assessment',async()=>{
  const prompts=[];
  const trainer=new SmartTrainer(async(_connection,prompt)=>{prompts.push(prompt);return feedback(true);});
  const subordinate=trainer.get(trainer.start('manager',connection).id,'manager');
  await trainer.turn(subordinate,'Подготовь выгрузку к пятнице.','one','subordinate');
  await trainer.turn(subordinate,'Добавь итоги по каждому отделу.','two');
  assert(prompts.every(prompt=>prompt.includes('для подчинённого')));
  await assert.rejects(trainer.turn(subordinate,'Подготовь выгрузку к пятнице.','one','self'),{status:409});
  const personal=trainer.get(trainer.start('employee',connection).id,'employee');
  await trainer.turn(personal,'Подготовлю выгрузку к пятнице.','one','self');
  assert.match(prompts.at(-1),/ставит рабочую задачу себе/);
});
test('A requested SMART fragment changes one score, while a new goal is scored in full',async()=>{
  const trainer=new SmartTrainer(async(_connection,_instruction,input,schema)=>{
    assert(schema.properties.nextCriterion.enum.includes('M'));
    if(input.answerNumber===1){
      assert.equal(input.revisionTarget,undefined);
      const result=feedback(true);
      result.criteria.M=feedback().criteria.M;
      return {...result,improve:'Уточни измеримость.',nextCriterion:'M'};
    }
    assert.equal(input.revisionTarget,'M');
    const result=feedback();
    return input.history.at(-1).text==='Не позднее двух часов.'
      ? {...result,criteria:{M:feedback(true).criteria.M},focusedRevision:true,nextCriterion:''}
      : {...result,focusedRevision:false,nextCriterion:''};
  });
  const session=trainer.get(trainer.start('owner',connection).id,'owner');
  const first=await trainer.turn(session,'Сократить время ответа до конца недели.','one');
  assert.match(first.history.at(-1).text,/Пришли только исправленный фрагмент по пункту «Измеримость»/);
  const second=await trainer.turn(session,'Не позднее двух часов.','two');
  assert(second.accepted);
  for(const letter of ['S','A','R','T']) assert.deepEqual(second.criteria[letter],first.criteria[letter]);
  const other=trainer.get(trainer.start('other',connection).id,'other');
  await trainer.turn(other,'Сократить время ответа до конца недели.','one');
  const third=await trainer.turn(other,'Новая задача: подготовить отчёт.','two');
  assert.equal(third.accepted,false);
  assert.equal(third.criteria.A.met,false);
});
test('More than three responses are allowed; explicit finish is idempotent and costs no AI call',async()=>{
  const inputs=[];const trainer=new SmartTrainer(async(c,instruction,input)=>{inputs.push(input);return feedback();});
  const started=trainer.start('owner',connection),s=trainer.get(started.id,'owner');
  assert.throws(()=>trainer.finish(s),{status:409});
  for(let i=1;i<=5;i++){
    const view=await trainer.turn(s,'Моя цель '+i,'request-'+i);assert.equal(view.answers,i);assert.equal(view.complete,false);assert.equal(view.canFinish,i>=2);
    assert(view.history.at(-1).text.startsWith(i===1?'Привет! Давай без воды, по делу!':'Что хорошо:'));assert.match(view.history.at(-1).text,/Что стоит доработать:\n/);assert.match(view.history.at(-1).text,/Рекомендации:\n/);
    if(i===1)assert.match(view.history.at(-1).text,/^Привет! Давай без воды, по делу! Ты/);
    assert.deepEqual(await trainer.turn(s,'Моя цель '+i,'request-'+i),view);
  }
  assert.equal(inputs.length,5);assert.equal(inputs[2].finalTurn,undefined);assert.equal(inputs[4].history.filter(m=>m.role==='user').length,5);
  const finished=trainer.finish(s);assert(finished.complete);assert.equal(finished.accepted,false);assert.deepEqual(trainer.finish(s),finished);
  await assert.rejects(trainer.turn(s,'Ещё одна цель','six'),{status:409});assert.equal(inputs.length,5);
});
test('Sufficient goal permits early finish without forcing more revisions',async()=>{
  let calls=0;const trainer=new SmartTrainer(async()=>{calls++;return feedback(true);});const s=trainer.get(trainer.start('o',connection).id,'o');
  const result=await trainer.turn(s,'Рабочая цель','one');assert(!result.complete&&result.accepted&&result.canFinish);assert.equal(result.answers,1);assert.match(result.history.at(-1).text,/корректно по SMART/);trainer.finish(s);
  await assert.rejects(trainer.turn(s,'Изменения','two'),{status:409});assert.equal(calls,1);
});
test('Only the server renders the greeting, feedback headings and closing phrases',async()=>{
  const greeting='Привет! Давай без воды, по делу!';
  const accepted='Цель сформулирована корректно по SMART. Дорабатывать её дальше не требуется.';
  const revise='Нажми «Вставить мой последний ответ» и дополни формулировку с учётом рекомендаций Твоего Нейротренера.';
  const occurrences=(text,phrase)=>text.split(phrase).length-1;
  const trainer=new SmartTrainer(async(_,__,{answerNumber})=>{
    const result=feedback(answerNumber>=2);
    result.good=`${greeting}\nЧто хорошо:\n${result.good}`;
    result.improve=`Что стоит доработать:\n${result.improve}`;
    result.recommendation=`Рекомендации:\n${result.recommendation}\n${accepted}\n${revise}`;
    result.criteria.S.reason+=`\n${accepted}`;
    return result;
  });
  const session=trainer.get(trainer.start('owner',connection).id,'owner');
  const first=await trainer.turn(session,'Первый вариант','one');
  const firstText=first.history.at(-1).text;
  assert(firstText.startsWith(greeting));
  assert(firstText.endsWith(revise));
  assert.deepEqual([greeting,revise,accepted].map(phrase=>occurrences(firstText,phrase)),[1,1,0]);
  assert.equal(occurrences(firstText,'Что стоит доработать:'),1);
  assert.equal(occurrences(firstText,'Рекомендации:'),1);

  const second=await trainer.turn(session,'Уточнённый вариант','two');
  const secondText=second.history.at(-1).text;
  assert(secondText.startsWith('Что хорошо:'));
  assert(secondText.endsWith(accepted));
  assert.deepEqual([greeting,revise,accepted].map(phrase=>occurrences(secondText,phrase)),[0,0,1]);
  assert.equal(occurrences(secondText,'Что хорошо:'),1);
  assert.equal(occurrences(secondText,'Что стоит доработать:'),0);
  assert.equal(occurrences(secondText,'Рекомендации:'),1);
  assert(!second.criteria.S.reason.includes(accepted));
  const third=await trainer.turn(session,'Дополнительное уточнение','three');
  const transcript=third.history.filter(entry=>entry.role==='assistant').map(entry=>entry.text).join('\n');
  assert.equal(occurrences(transcript,greeting),1);
  assert.equal(occurrences(transcript,accepted),1);
  assert(third.accepted && third.canFinish);
});
test('Off-topic replies and missing substantive recommendations do not advance SMART',async()=>{
  let response={onTopic:false};
  const trainer=new SmartTrainer(async()=>response);
  const session=trainer.get(trainer.start('owner',connection).id,'owner');
  await assert.rejects(trainer.turn(session,'Посторонний запрос','off-topic'),{status:422});
  response={...feedback(true),recommendation:'Рекомендации:'};
  await assert.rejects(trainer.turn(session,'Рабочая цель','retry'),{status:502});
  assert.equal(session.answers,0);
  assert.deepEqual(session.history,[]);
  response=feedback(true);
  assert.equal((await trainer.turn(session,'Рабочая цель','retry')).answers,1);
});
test('Failure preserves the goal, response count and ability to retry',async()=>{
  let bad=true;const trainer=new SmartTrainer(async()=>{if(bad)throw new Error('Временная ошибка');return feedback();});const s=trainer.get(trainer.start('o',connection).id,'o');
  await assert.rejects(trainer.turn(s,'Моя цель','same'));assert.equal(s.answers,0);assert.equal(s.history.length,0);assert.equal(s.busy,false);
  bad=false;await trainer.turn(s,'Моя цель','same');assert.equal(s.answers,1);
  await assert.rejects(trainer.turn(s,'Другой текст','same'),{status:409});
});
test('Concurrent sends are rejected and malformed feedback is not saved',async()=>{
  let resolve;const trainer=new SmartTrainer(()=>new Promise(r=>resolve=r));const s=trainer.get(trainer.start('o',connection).id,'o');
  const first=trainer.turn(s,'Моя цель','one');await assert.rejects(trainer.turn(s,'Моя цель','two'),{status:409});assert.throws(()=>trainer.finish(s),{status:409});resolve({...feedback(true),criteria:{}});
  await assert.rejects(first,{status:502});assert.equal(s.answers,0);assert.equal(s.history.length,0);
});
test('SMART letters are independent, can regress, and determine acceptance without trusting a separate verdict',async()=>{
  let response=feedback();const trainer=new SmartTrainer(async()=>response),s=trainer.get(trainer.start('o',connection).id,'o');
  const first=await trainer.turn(s,'Первая формулировка','a');assert.equal(first.criteria.S.met,true);assert.equal(first.criteria.M.met,false);assert.equal(first.accepted,false);
  assert.equal(first.criteria.M.recommendation,'Укажи максимальное время ответа клиенту.');
  response=feedback(true);const second=await trainer.turn(s,'Уточнённая цель','b');assert.equal(second.accepted,true);assert(Object.values(second.criteria).every(c=>c.met));
  response=feedback();response.criteria.S={met:false,reason:'Не назван конкретный результат.',recommendation:'Опиши, что должно измениться для клиента.'};const third=await trainer.turn(s,'Другая расплывчатая цель','c');assert.equal(third.accepted,false);assert.equal(third.criteria.S.met,false);assert.equal(first.criteria.S.met,true);
  response.criteria.S.recommendation=' ';
  await assert.rejects(trainer.turn(s,'Ещё одна цель','d'),{status:502});assert.equal(s.answers,3);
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
test('SMART sends the UTF-8 file as system instructions and falls back when missing or blank',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'smart-coach-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const methodology='РОЛЬ\nОцени рабочую задачу сотрудника по новой методике.';
  const tone='ТОН И ГРАНИЦЫ\nОбращайся на «ты».';
  const fileInstruction=[methodology,'ПЕРВЫЙ ОТВЕТ\nПриветствие из файла.',
    'ПОВТОРНЫЙ ОТВЕТ\nФинальная фраза из файла.',tone].join('\n\n').replaceAll('\n','\r\n');
  const learnerText='До пятницы подготовить отчёт по обучению';
  const logs=t.mock.method(console,'info',()=>{});
  for(const [label,fileText] of [['missing',undefined],['empty',''],['whitespace','\ufeff \n\t'],['nonempty',fileInstruction]]){
    await t.test(label,async()=>{
      const smartPromptPath=join(directory,label+'.txt');
      if(fileText!==undefined)await writeFile(smartPromptPath,fileText,'utf8');
      const requests=[];
      const fakeFetch=async(_url,options)=>{
        requests.push(JSON.parse(options.body));
        return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(feedback())}]}]});
      };
      const app=await createApp({
        smartPromptPath,statsPath:':memory:',employeeAllowlist:[],
        call:(c,instruction,input,schema,name)=>structuredCall(c,instruction,input,schema,name,fakeFetch)
      });
      const trainer=app.smartTrainer;
      const fixtureConnection={...connection,base:'https://fixture.invalid',style:'responses'};
      const session=trainer.get(trainer.start('test-owner',fixtureConnection).id,'test-owner');
      await trainer.turn(session,learnerText,'first');
      assert.equal(requests.length,1);
      const [{input,text:{format}}]=requests;
      assert.deepEqual(input.map(message=>message.role),['system','user']);
      if(label==='nonempty'){
        const instruction=input[0].content.replaceAll('\r\n','\n');
        assert(instruction.startsWith(methodology+'\n\n'+tone+'\n\n'));
        assert.doesNotMatch(instruction,/Приветствие из файла|Финальная фраза из файла/);
        assert(!input[0].content.includes('СОБСТВЕННЫХ реальных рабочих целей'));
        assert.match(input[0].content,/Формат обмена с приложением/);
      }else{
        assert(input[0].content.startsWith(smartInstruction+'\n\n'));
      }
      assert.deepEqual(JSON.parse(input[1].content),{answerNumber:1,history:[{role:'user',text:learnerText}]});
      assert.equal(format.name,'trainer_smart');
      assert.equal(format.strict,true);
      assert.deepEqual(format.schema.properties.criteria.required,['S','M','A','R','T']);
      assert.deepEqual(format.schema.properties.criteria.properties.S.properties.level.enum,['missing','partial','complete']);
    });
  }
  assert.deepEqual(logs.mock.calls.map(call=>call.arguments),[
    ['[SMART] instruction source: built-in'],
    ['[SMART] instruction source: built-in'],
    ['[SMART] instruction source: built-in'],
    ['[SMART] instruction source: secret-file']
  ]);
});
test('Default HTTP app offers only SMART, without a job profile; access and logout protect sessions',async t=>{
  let calls=0;const app=await createApp({statsPath:':memory:',accessRequired:true,employeeAllowlist:[{fullName:'Тестов Тест'}],connection,call:async()=>{calls++;return feedback();}});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.server.closeAllConnections();app.server.close();});
  const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function req(path,data){const response=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:base,...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf})},body:data===undefined?undefined:JSON.stringify(data)});if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];const value=await response.json();if(value.csrf)csrf=value.csrf;return {status:response.status,value};}
  await req('auth/status');assert.equal((await req('smart/sessions',{})).status,401);await req('auth/login',{fullName:'Тестов Тест'});
  const catalog=await req('bootstrap');assert.equal(catalog.value.concept,'smart-goal');assert.equal(catalog.value.profiles,undefined);assert.equal(catalog.value.scenarios,undefined);
  assert.equal(catalog.value.hasSmartTraining,false);
  for(const path of ['scenarios','history','leaderboard','analytics','feedback','sessions/00000000-0000-0000-0000-000000000000'])assert.equal((await req(path)).status,404);
  assert.equal((await req('sessions',{})).status,404);
  assert.equal((await req('sessions/00000000-0000-0000-0000-000000000000/turn',{})).status,404);
  assert.equal((await fetch(base+'/workspace.js')).status,404);
  const started=await req('smart/sessions',{});assert.equal(started.status,201);const id=started.value.id;
  const view=await req(`smart/sessions/${id}/turn`,{message:'Моя цель',requestId:'one'});assert.equal(view.value.answers,1);assert.equal(calls,1);
  assert.equal((await fetch(base+`/api/smart/sessions/${id}`)).status,401);
  await req('auth/logout',{});assert.equal(app.smartTrainer.sessions.size,0);
  await req('auth/status');
  assert.equal((await req('auth/login',{fullName:'Тест Тестов'})).status,200);
  assert.equal((await req('bootstrap')).value.hasSmartTraining,true);
});
