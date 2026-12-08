import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server.mjs';
import {loadDelegationInstruction, loadPdcaInstruction, SkillPractice} from '../lib/skill-practice.mjs';

const instruction = 'Локальная инструкция из файла для проверки подстановки.';
const orderedSteps = ['specifics','impact','solution'];

test('A separate context is saved without calling the trainer and can be retried',async()=>{
  const practice = new SkillPractice(()=>assert.fail('Context must not call the trainer'),
    ()=>assert.fail('Context must not count as a model request'),null,{timeEnabled:true,feedbackInstruction:instruction});
  const input = {requestId:'context',message:' Первая строка.\nВторая строка. '};
  for (const topic of ['goals','time','delegation']) {
    const {id} = practice.start(topic,'owner',null,'owner',{key:'test'});
    const session = practice.get(id,'owner');
    const saved = await practice.prepare(session,input);
    assert.equal(saved.context,input.message.trim());
    assert.deepEqual(saved.history,[]);
    assert.deepEqual(await practice.prepare(session,input),saved);
    await assert.rejects(practice.prepare(session,{...input,message:'Другой текст'}),{status:409});
    await assert.rejects(practice.prepare(session,{...input,requestId:'other'}),{status:409});
  }
  const {id} = practice.start('pdca','owner',null,'owner',{key:'test'});
  const pdca = practice.get(id,'owner');
  await assert.rejects(practice.prepare(pdca,input),{status:409});
});

test('Focused revisions preserve the other assessments in every skill exercise',async()=>{
  const targets={feedback:'solution',goals:'measurement',pdca:'check',delegation:'checkpoint',time:'pomodoro'};
  for(const [topic,target] of Object.entries(targets)){
    const practice=new SkillPractice(async(_connection,_instruction,input,schema,name)=>{
      if(name==='trainer_delegation_question') return {onTopic:true,question:'Когда сверим прогресс?'};
      const focused=input.message==='В пятницу в 15:00.';
      assert.equal(input.revisionTarget,focused ? target : undefined);
      const result={onTopic:true,focusedRevision:focused,nextCriterion:focused?'':target,priority:'Уточни проверку.'};
      if(topic==='time'){
        const tools=schema.properties.used.required;
        return {...result,day:'Разбор дня.',week:'Разбор недели.',month:'Разбор месяца.',
          review:'Уточнение принято.',toolsReview:'Инструмент применён.',
          used:focused?{[target]:true}:Object.fromEntries(tools.map(key=>[key,key!==target])),
          toolLevels:focused?{[target]:'complete'}:Object.fromEntries(tools.map(key=>[key,key===target?'partial':'complete']))};
      }
      const keys=focused ? [target] : schema.properties.steps.required;
      return {...result,steps:Object.fromEntries(keys.map(key=>[key,{
        met:focused||key!==target,observation:focused?'уточнение принято.':'исходная оценка.',improvement:''
      }]))};
    },()=>{},null,{timeEnabled:true,feedbackInstruction:instruction});
    const started=practice.start(topic,'owner',null,'owner',{key:'test'},'Условия тренировочного кейса.');
    const session=practice.get(started.id,'owner');
    if(topic==='delegation') await practice.turn(session,{message:'Передаю задачу.',requestId:'roleplay'});
    const first=(await practice.turn(session,{message:'Полный ответ.',requestId:'first'})).history.at(-1);
    assert.match(first.review,/Пришли только исправленный фрагмент/);
    const second=(await practice.turn(session,{message:'В пятницу в 15:00.',requestId:'second'})).history.at(-1);
    if(topic==='time'){
      assert(second.used[target]);
      assert.deepEqual(second.toolLevels,{...first.toolLevels,[target]:'complete'});
      assert.doesNotMatch(second.reply,/Разбор дня|Разбор недели|Разбор месяца/);
    }else{
      assert(second.criteria[target].met);
      for(const key of Object.keys(first.criteria).filter(key=>key!==target)){
        assert.deepEqual(second.criteria[key],first.criteria[key]);
      }
      assert.doesNotMatch(second.review,/исходная оценка/);
    }
  }
});

test('Сервер в режиме Render читает инструкции из файлов для обратной связи и PDCA', async t => {
  const temp = await mkdtemp(path.join(tmpdir(),'render-feedback-'));
  const prompt = path.join(temp,'feedback.txt');
  await writeFile(prompt,instruction);
  const pdcaPrompt = path.join(temp,'pdca-coach.txt');
  const pdcaInstruction = 'Ты - тренер по PDCA. Это тестовая инструкция из файла.';
  assert.equal((await loadPdcaInstruction(pdcaPrompt)).source,'built-in');
  await writeFile(pdcaPrompt,'\n  \n');
  assert.equal((await loadPdcaInstruction(pdcaPrompt)).source,'built-in');
  await writeFile(pdcaPrompt,pdcaInstruction);
  const delegationPrompt = path.join(temp,'delegation-coach.txt');
  const delegationInstruction = 'Ты - тренер по делегированию. Это тестовая инструкция из файла.';
  assert.equal((await loadDelegationInstruction(delegationPrompt)).source,'built-in');
  await writeFile(delegationPrompt,delegationInstruction);
  const employee = {fullName:'Тестовый Сотрудник'};
  const otherEmployee = {fullName:'Мария Проверочная'};
  const alerts=[];
  const {server,stats} = await createApp({
    sendRatingAlert:async message=>{ alerts.push(message); },
    hosted:true, accessRequired:true, codeVerification:false,
    employeeAllowlist:[employee,otherEmployee], statsPath:':memory:',
    connection:{key:'test'}, feedbackInstructionFile:prompt, pdcaInstructionFile:pdcaPrompt,delegationInstructionFile:delegationPrompt,
    call:async (_connection, system, input, schema, name) => {
      if (name==='trainer_delegation_question') {
        assert(system.startsWith(delegationInstruction+'\n'));
        assert.match(system,/Используй формулировки без указания рода/);
        assert.equal(input.stage,'roleplay');
        assert.deepEqual(schema.required,['onTopic','question']);
        return {onTopic:true,question:'Могу ли я сам согласовать изменения с клиентом?'};
      }
      if (name==='trainer_delegation') {
        assert(system.startsWith(delegationInstruction+'\n\n'));
        assert.match(system,/partial/);
        assert.equal(input.stage,'review');
        assert.match(input.initialExchange.question,/согласовать изменения/);
        assert.equal(input.message,'Можешь согласовать мелкие правки.');
        return {onTopic:true,steps:Object.fromEntries(schema.properties.steps.required.map(key=>[
          key,{met:key!=='understanding',observation:'Договорённость обозначена.',improvement:key==='understanding'?'Попроси назвать первый шаг.':''}
        ])),priority:'Уточни первый шаг.'};
      }
      if (name === 'trainer_pdca') {
        assert(system.startsWith(pdcaInstruction+'\n'));
        assert.equal(input.situation,'Заявки возвращаются на уточнение.');
        assert.deepEqual(schema.properties.steps.required,['plan','do','check','act']);
        const steps = Object.fromEntries(['plan','do','check','act'].map(key => [
          key,{met:key !== 'act', observation:'Шаг разобран.', improvement:''}
        ]));
        return {onTopic:true,steps,priority:'Опиши следующий цикл PDCA, если пилот не сработает.'};
      }
      if (name === 'trainer_goals') {
        assert.match(system,/Избегай аббревиатуры метода/);
        const steps=Object.fromEntries(schema.properties.steps.required.map(key=>[
          key,{met:true,observation:'В OKR есть показатель.',improvement:'Уточни свой OKR.'}
        ]));
        return {onTopic:true,steps,priority:'Проверь свой OKR.'};
      }
      assert(system.startsWith(instruction));
      if (name === 'trainer_feedback_preparation') {
        if (input.previousStage === 'confirm') {
          assert.equal(input.clarifications.at(-1).answer,'Да.');
          return {stage:'ready',text:''};
        }
        return {stage:'confirm',text:'Отчёт задержался. Хочешь договориться о предупреждении. Я правильно понял ситуацию?'};
      }
      assert.equal(name,'trainer_feedback');
      assert.deepEqual(schema.properties.steps.required,orderedSteps);
      assert.equal(input.situation,'Отчёт задержался. Хочу договориться о предупреждении.');
      const steps = Object.fromEntries(orderedSteps.map(key => [key,{met:key !== 'solution', observation:'Шаг разобран.',improvement:''}]));
      return {onTopic:true,steps,priority:'Предложи конкретный срок.'};
    }
  });
  const employeeId = stats.identity(employee, 'unused').id;
  for (let index=0; index<5; index++) {
    stats.db.prepare('INSERT INTO trainings(id,employee_id,name,started_at,answers,status,accepted) VALUES(?,?,?,?,?,?,?)')
      .run('smart-'+index,employeeId,employee.fullName,Date.now(),1,'completed',1);
  }
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const launch = 'http://127.0.0.1:'+server.address().port;
  const previous = process.env.PUBLIC_URL;
  process.env.PUBLIC_URL = launch;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUBLIC_URL;
    else process.env.PUBLIC_URL = previous;
    await new Promise(resolve => server.close(resolve));
    await rm(temp,{recursive:true});
  });
  const health = await (await fetch(launch+'/healthz')).json();
  assert.equal(health.pdcaInstructionSource,'file');
  assert.equal(health.delegationInstructionSource,'file');
  assert(!JSON.stringify(health).includes(pdcaInstruction));
  let cookie,csrf;
  async function api(route, input, status=200) {
    const headers = cookie ? {Cookie:cookie} : {};
    if (input) Object.assign(headers,{'Content-Type':'application/json','X-CSRF-Token':csrf});
    const response = await fetch(launch+'/api/'+route,{
      headers, method:input ? 'POST' : 'GET', body:input && JSON.stringify(input)
    });
    const data = await response.json();
    cookie = response.headers.getSetCookie()[0]?.split(';')[0] || cookie;
    csrf = data.csrf || csrf;
    assert.equal(response.status,status,JSON.stringify(data));
    return data;
  }

  await api('bootstrap',undefined,401);
  await api('account/progress',undefined,401);
  await api('account/history',undefined,401);
  await api('auth/status');
  await api('auth/login',employee);
  assert.equal((await api('account/history')).items.length,5);
  assert.equal((await api('account/history/smart-0')).result,null);
  assert.deepEqual((await api('bootstrap')).skillProgress.feedback,{unlocked:true});
  const session = await api('skills/sessions',{topic:'feedback'},201);
  const route = 'skills/sessions/'+session.id;
  const question = await api(route+'/prepare',{requestId:'context',message:'Отчёт задержался. Хочу договориться о предупреждении.'});
  assert.equal(question.preparationStage,'confirm');
  assert.equal(question.ready,false);
  const reply = {requestId:'reply',message:'Коллега, давай обсудим сроки отчёта.'};
  await api(route+'/turn',reply,409);
  assert.equal((await api(route+'/prepare',{requestId:'confirmation',message:'Да.'})).ready,true);
  const {review} = (await api(route+'/turn',reply)).history[0];
  assert(review.startsWith('Хорошая работа, вот мои рекомендации:\n\n'));
  assert.deepEqual(review.match(/^(Открытие|Конкретика|Влияние|Решение|Поддержка): (?=[а-яё])/gm),[
    'Конкретика: ','Влияние: ','Решение: '
  ]);
  assert.match(review,/Приоритет для доработки/);
  const survey = 'skills/ratings/'+session.id;
  const answers = {usefulness:5,feedbackQuality:4,recommendation:9,satisfaction:4,ease:5,improvement:'Больше примеров.'};
  await api(survey,answers,404);
  assert.equal((await api(route+'/finish',{})).complete,true);
  assert((await api('account/history')).items.some(item=>item.id===session.id&&item.topic==='feedback'));
  const completedFeedback=await api('account/history/'+session.id);
  const {dialogue,firstAssessment,...legacyResult}=completedFeedback.result;
  assert.deepEqual(legacyResult,{context:'Отчёт задержался. Хочу договориться о предупреждении.',submission:reply.message,review});
  assert.deepEqual(firstAssessment,[
    {key:'specifics',label:'Конкретика',level:'complete'},
    {key:'impact',label:'Влияние',level:'complete'},
    {key:'solution',label:'Решение',level:'needs-work'}
  ]);
  const listing=await api('account/history');
  assert.deepEqual(listing.items.find(item=>item.id===session.id).firstAssessment,firstAssessment);
  assert(!Object.hasOwn(listing.items.find(item=>item.id===session.id),'result'));
  assert.deepEqual(dialogue.filter(message=>message.role==='user').map(message=>message.text),[
    legacyResult.context,'Да.',reply.message
  ]);
  assert.equal(dialogue.at(-2).text,review);
  assert.match(dialogue.at(-1).text,/^Обратная связь готова\./);
  assert.equal((await api(survey)).rating,null);
  await api(survey,{...answers,recommendation:null},400);
  assert.equal((await api(survey,{...answers,improvement:''})).ok,true);
  assert.equal((await api(survey,answers)).ok,true);
  assert.equal(alerts.length,0);
  const {rating} = await api(survey);
  const {savedAt,...actual} = rating;
  assert(savedAt);
  assert.deepEqual(actual,answers);
  await api(survey,{...answers,feedbackQuality:3});
  await api(survey,{...answers,usefulness:1,feedbackQuality:2});
  assert.deepEqual(alerts,['Твой Нейротренер. Низкая оценка за упражнение «Обратная связь».\nПольза: 5/5. Качество обратной связи: 3/5.']);
  await api('smart/ratings/'+session.id,undefined,404);
  await stats.rate('smart-0',employee,'unused',{...answers,usefulness:3});
  const smartAlert=stats.claimRatingAlert(Date.now());
  assert.deepEqual({...smartAlert},{scope:'smart',id:'smart-0',topic:'smart',usefulness:3,feedbackQuality:4});
  assert.equal(stats.claimRatingAlert(Date.now()),undefined);
  const olderCompletion = {id:'feedback-2', topic:'feedback', employee, progressOwner:'unused'};
  stats.completeSkill(olderCompletion);
  assert.deepEqual((await api('account/progress')).completed,{smart:5,feedback:2,time:0,goals:0,pdca:0,delegation:0});
  await api('smart/statistics',undefined,403);
  const pdca = await api('skills/sessions',{topic:'pdca'},201);
  const {history} = await api('skills/sessions/'+pdca.id+'/turn',{
    requestId:'pdca-plan', context:'Заявки возвращаются на уточнение.',
    message:'Проверю форму на заявках одной команды в течение недели.'
  });
  assert.deepEqual(history[0].review.match(/^(Plan|Do|Check|Act):/gm),['Plan:','Do:','Check:','Act:']);
  assert.doesNotMatch(history[0].review,/\bPDCA\b/i);
  assert.equal(history[0].criteria.act.met,false);
  assert.equal((await api('skills/sessions/'+pdca.id+'/finish',{})).complete,true);
  assert.deepEqual((await api('account/progress')).completed,{smart:5,feedback:2,time:0,goals:0,pdca:1,delegation:0});
  const [time] = stats.exerciseTime();
  assert.equal(time.name,employee.fullName);
  assert.deepEqual(Object.keys(time.byTopic).sort(),['feedback','pdca']);
  const measured=stats.db.prepare('SELECT started_at, finished_at FROM skill_completions WHERE id=?').get(pdca.id);
  assert.equal(time.byTopic.pdca,measured.finished_at-measured.started_at);
  stats.completeSkill({...olderCompletion,id:pdca.id,createdAt:0});
  assert.equal(stats.exerciseTime()[0].byTopic.pdca,time.byTopic.pdca);
  const goals=await api('skills/sessions',{topic:'goals'},201);
  const goalsTurn=await api('skills/sessions/'+goals.id+'/turn',{
    requestId:'goal-plan',context:'Команда хочет быстрее обрабатывать заявки.',message:'Сократить время обработки до двух дней.'
  });
  assert.doesNotMatch(JSON.stringify(goalsTurn.history),/\bOKR\b/i);
  assert.match(goalsTurn.history[0].review,/в плане есть показатель/);
  stats.completeSkill({...olderCompletion,id:'old-goals',topic:'goals',history:[
    {message:'Мой OKR',review:'Добавь исходное значение в OKR.'}
  ]});
  const savedGoals=await api('account/history/old-goals');
  assert.equal(savedGoals.result.review,'Добавь исходное значение в плане.');
  assert.equal(savedGoals.result.submission,'Мой OKR');
  const report=stats.report();
  assert.equal(report.items.find(item=>item.id===session.id).topic,'feedback');
  assert.equal(report.items.find(item=>item.id===session.id).feedbackQuality,2);
  assert.equal(report.items.find(item=>item.id===goals.id).status,'in_progress');
  assert.equal(report.items.find(item=>item.id===goals.id).answers,1);
  assert.equal(report.items.find(item=>item.id==='old-goals').status,'completed');
  assert.equal(report.items.find(item=>item.id==='old-goals').answers,null);
  assert.equal(report.totals.completed,9);
  const delegation = await api('skills/sessions',{topic:'delegation'},201);
  const delegationRoute = 'skills/sessions/'+delegation.id;
  const handoff={requestId:'handoff',context:'Передаю коллеге подготовку отчёта.',message:'Подготовь отчёт к пятнице, черновик обсудим в среду.'};
  const asked=await api(delegationRoute+'/turn',handoff);
  assert.deepEqual((await api(delegationRoute+'/turn',handoff)).history,asked.history);
  assert.deepEqual(asked.history,[{message:handoff.message,question:'Могу ли я сам согласовать изменения с клиентом?'}]);
  await api(delegationRoute+'/finish',{},409);
  const reviewed=await api(delegationRoute+'/turn',{requestId:'reply',message:'Можешь согласовать мелкие правки.'});
  assert.deepEqual(Object.keys(reviewed.history[1].criteria),['outcome','authority','resources','checkpoint','understanding']);
  const finished=await api(delegationRoute+'/finish',{});
  assert.match(finished.historyEntry.result.submission,/Подготовь отчёт[\s\S]*Коллега:[\s\S]*Можешь согласовать/);
  assert.match(finished.historyEntry.result.review,/Проверка понимания:/);
  assert.deepEqual(finished.historyEntry.result.dialogue.filter(message=>message.label==='Коллега').map(message=>message.text),[asked.history[0].question]);
  await api('skills/ratings/'+delegation.id,answers);
  assert.equal((await api('skills/ratings/'+delegation.id)).rating.improvement,answers.improvement);
  assert.equal((await api('account/progress')).completed.delegation,1);
  await api('auth/logout',{});
  await api('account/progress',undefined,401);
  await api('auth/status');
  await api('auth/login',otherEmployee);
  assert.deepEqual((await api('account/history')).items,[]);
  await api('account/history/'+session.id,undefined,404);
  assert.deepEqual((await api('account/progress')).completed,{smart:0,feedback:0,time:0,goals:0,pdca:0,delegation:0});
  for (const topic of ['delegation','pdca','goals','time','feedback']) {
    assert.equal((await api('skills/sessions',{topic},201)).topic,topic);
  }
});

test('Для доступа к упражнениям не требуется история прохождений', () => {
  const employee = {fullName:'Тестовый Сотрудник'};
  const topics = ['feedback','time','goals','pdca','delegation'];
  const practice = new SkillPractice(() => {}, () => {}, {}, {feedbackInstruction:instruction,timeEnabled:true});
  for (const topic of [...topics].reverse()) {
    assert.equal(practice.start(topic,'employee',employee,'employee',{key:'test'}).topic,topic);
  }
});
