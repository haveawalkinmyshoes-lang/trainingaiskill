import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {once} from 'node:events';
import {SmartStats} from '../lib/smart-stats.mjs';
import {EmployeeAccess} from '../lib/access.mjs';
import {analyticsCode} from '../lib/practice-journal.mjs';
import {statisticsXlsx} from '../lib/statistics-xlsx.mjs';
import {createApp} from '../server.mjs';
import {feedback} from './smart-fixtures.mjs';
const person={fullName:'Петров Иван Сергеевич'};
const sample=(id,extra={})=>({id,employee:person,owner:'browser1',createdAt:Date.now(),answers:0,complete:false,accepted:false,...extra});
test('SQLite saves separate ratings and deduplicated completions across closing and reopening',async t=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'smart-stats-'));t.after(()=>rm(folder,{recursive:true,force:true}));const filename=path.join(folder,'stats.sqlite');
  let store=new SmartStats(filename);store.capture(sample('a'));store.capture(sample('a',{answers:1,complete:true,finishedByUser:true,accepted:true}));store.capture(sample('a',{answers:1,complete:true,finishedByUser:true,accepted:true}));
  store.capture(sample('b',{answers:3,complete:true,finishedByUser:true}));store.capture(sample('c',{answers:1,complete:true}));
  store.rate('a',person,'another-browser',{usefulness:5,feedbackQuality:2,recommendation:0,improvement:'Первое предложение'});store.rate('a',person,'another-browser',{usefulness:4,feedbackQuality:3,recommendation:9,improvement:'  Больше примеров.\nКороче ответы.  '});store.close();
  store=new SmartStats(filename);try{const report=store.report();assert.equal(report.totals.completed,2);assert.equal(report.totals.started,3);assert.equal(report.totals.accepted,1);assert.equal(report.totals.ratings,1);assert.equal(report.totals.usefulness,4);assert.equal(report.totals.feedbackQuality,3);assert.equal(report.employees[0].name,'Петров Иван');assert.equal(report.employees[0].unfinished,1);assert.equal(store.rating('a',person,'new').usefulness,4);assert.equal(store.rating('a',person,'new').improvement,'Больше примеров.\nКороче ответы.');assert.equal(report.items.find(i=>i.id==='a').improvement,'Больше примеров.\nКороче ответы.');assert.equal(store.storage().persistent,true);}
  finally{store.close();}
});
test('Existing ratings keep their scores; new ratings require NPS and allow a blank comment',async t=>{
  const folder=await mkdtemp(path.join(os.tmpdir(),'smart-migration-'));t.after(()=>rm(folder,{recursive:true,force:true}));const filename=path.join(folder,'old.sqlite');
  const old=new DatabaseSync(filename);old.exec('CREATE TABLE ratings(session_id TEXT PRIMARY KEY,usefulness INTEGER NOT NULL,feedback_quality INTEGER NOT NULL,saved_at INTEGER NOT NULL)');old.prepare('INSERT INTO ratings VALUES(?,?,?,?)').run('legacy',4,3,Date.now());old.close();
  const store=new SmartStats(filename);try{store.capture(sample('legacy',{answers:2,complete:true,finishedByUser:true}));const rating=store.rating('legacy',person,'o');assert.equal(rating.usefulness,4);assert.equal(rating.feedbackQuality,3);assert.equal(rating.improvement,'');
    assert.equal(rating.recommendation,null);
    for(const improvement of [5,{},'a'.repeat(3001)])assert.throws(()=>store.rate('legacy',person,'o',{usefulness:5,feedbackQuality:4,recommendation:7,improvement}),{status:400});
    for(const recommendation of [undefined,null,-1,11,7.5,'0'])assert.throws(()=>store.rate('legacy',person,'o',{usefulness:5,feedbackQuality:4,recommendation}),{status:400});
    assert.equal(store.rate('legacy',person,'o',{usefulness:5,feedbackQuality:4,recommendation:0}).rating.improvement,'');
    assert.equal(store.report().totals.nps,-100);
    store.rate('legacy',person,'o',{usefulness:5,feedbackQuality:4,recommendation:10,improvement:'Исправленный ответ'});assert.equal(store.rating('legacy',person,'o').improvement,'Исправленный ответ');
    assert.equal(store.report().totals.nps,100);
    for (const answers of [{recommendation:10,satisfaction:5},{recommendation:10,ease:5},{satisfaction:5,ease:5}]) {
      assert.throws(()=>store.rate('legacy',person,'o',answers),{status:400});
    }
    store.rate('legacy',person,'o',{recommendation:9,satisfaction:5,ease:4});
    assert.equal(store.rating('legacy',person,'o').improvement,'Исправленный ответ');
    store.capture(sample('new',{answers:1,complete:true,finishedByUser:true}));
    const updated=store.rate('new',person,'o',{recommendation:10,satisfaction:4,ease:5}).rating;
    assert.equal(updated.usefulness,null);
    assert.equal(updated.feedbackQuality,null);
    const report=store.report();
    assert.deepEqual([report.totals.ratings,report.totals.usefulness,report.analytics.csi,report.analytics.ces],[2,5,90,4.5]);
  }finally{store.close();}
  const reopened=new SmartStats(filename);assert.equal(reopened.rating('legacy',person,'o').usefulness,5);reopened.close();
});
test('Input order maps to canonical surname-first reports without merging ambiguous identities',()=>{
  const access=new EmployeeAccess([person]),store=new SmartStats(':memory:');
  try{for(const [i,name]of ['Иван Петров Сергеевич','Петров Иван Сергеевич','Иван Сергеевич Петров','Иван Петров','Петров Иван'].entries()){const canonical=access.login('owner'+i,name);store.capture(sample('p'+i,{employee:canonical,answers:1,complete:true,finishedByUser:true,accepted:true}));}
    const report=store.report();assert.equal(report.employees.length,1);assert.equal(report.employees[0].name,'Петров Иван');assert.equal(report.employees[0].completed,5);
    const ambiguous=new EmployeeAccess([{fullName:'Петров Иван'},{fullName:'Иван Петров'}]);assert.throws(()=>ambiguous.login('o','Иван Петров'),/неоднозначно/);
  }finally{store.close();}
});
test('Ratings require two integer scores, completion and the same employee',()=>{
  const store=new SmartStats(':memory:');try{store.capture(sample('a',{answers:1,complete:true,finishedByUser:true,accepted:true}));store.capture(sample('b'));
    for(const input of [{usefulness:0,feedbackQuality:5},{usefulness:5,feedbackQuality:6},{usefulness:'5',feedbackQuality:3},{usefulness:5}])assert.throws(()=>store.rate('a',person,'o',{...input,recommendation:9,improvement:'Больше примеров'}),{status:400});
    assert.throws(()=>store.rate('b',person,'o',{usefulness:5,feedbackQuality:5}),{status:409});assert.throws(()=>store.rating('a',{fullName:'Другой Человек'},'o'),{status:404});assert.equal(store.report().totals.ratings,0);
  }finally{store.close();}
});
test('Analytics counts repeats separately from people, uses distinct topics and applies the period to measured visits',()=>{
  const store=new SmartStats(':memory:');
  try {
    const another={fullName:'Сидорова Анна'};
    const now=Date.now()-60_000;
    const old=now-10*86400000;
    for (const [id,employee,createdAt] of [['first',person,now],['repeat',person,now],['other',another,old]]) {
      store.capture(sample(id,{employee,createdAt,answers:1,complete:true,finishedByUser:true}));
    }
    store.capture(sample('draft',{employee:another,createdAt:now,answers:1}));
    store.completeSkill({id:'feedback',topic:'feedback',employee:person,progressOwner:'same',createdAt:now});
    store.rate('first',person,'same',{usefulness:5,feedbackQuality:3,recommendation:10,satisfaction:4,ease:5});
    store.rate('first',person,'same',{usefulness:5,feedbackQuality:3,recommendation:10});
    store.rate('repeat',person,'same',{usefulness:4,feedbackQuality:4,recommendation:0});
    store.rate('feedback',person,'same',{usefulness:3,feedbackQuality:5,recommendation:8,satisfaction:5,ease:2},'skills');
    const week=store.report('7');
    assert.deepEqual(week.analytics.completionsByTopic,{feedback:{completed:1,people:1},smart:{completed:2,people:1}});
    assert.deepEqual(week.analytics.byExerciseCount,{2:1});
    assert.equal(week.analytics.participants,1);
    assert.deepEqual(store.report().analytics.byExerciseCount,{1:1,2:1});
    assert.deepEqual([week.totals.usefulness,week.totals.feedbackQuality,week.analytics.recommendationAverage],[4,4,6]);
    assert.equal(week.totals.nps,0);
    assert.deepEqual([week.analytics.csi,week.analytics.csiResponses,week.analytics.ces,week.analytics.cesResponses],[90,2,3.5,2]);
    assert.deepEqual(week.analytics.npsGroups,{promoters:1,passives:1,detractors:1});
    for (const [id,started,duration] of [['visit1',now,20_000],['visit2',now,10_000],['older',old,2_000],['unmeasured',now,null]]) {
      store.recordSiteLogin(id,person,started);
      if (duration!==null) store.recordSiteActivity(id,duration,started+duration);
    }
    const recent=store.siteVisitSummary('7');
    assert.deepEqual({...recent},{measuredVisits:2,averageDuration:15_000});
    assert.equal(store.siteVisitSummary('all').measuredVisits,3);
  } finally {store.close();}
});
test('A visit alone makes the statistics database nonempty',()=>{
  const store=new SmartStats(':memory:');
  try {
    assert.equal(store.isEmpty(),true);
    store.recordSiteLogin('pilot-visit',person);
    assert.equal(store.isEmpty(),false);
  } finally {store.close();}
});
test('Three or more responses and green SMART criteria do not count as completion before finish',()=>{
  const store=new SmartStats(':memory:');try{const session=sample('manual',{answers:4,accepted:true});store.capture(session);assert.equal(store.report().totals.completed,0);assert.equal(store.report().totals.accepted,0);assert.throws(()=>store.rate('manual',person,'o',{usefulness:5,feedbackQuality:5}),{status:409});
    session.complete=true;session.finishedByUser=true;store.capture(session);assert.equal(store.report().totals.completed,1);assert.equal(store.report().totals.accepted,1);
  }finally{store.close();}
});
test('CSV resists formulas; Excel is a real XLSX zip with separate sheets',async()=>{
  const store=new SmartStats(':memory:');try{store.capture(sample('x',{employee:{fullName:'=FORMULA Иван'},answers:3,complete:true,finishedByUser:true}));store.rate('x',{fullName:'=FORMULA Иван'},'',{usefulness:2,feedbackQuality:5,recommendation:9,improvement:'Всё устроило'});
    assert.match(store.csv('all'),/'=FORMULA/);const xlsx=statisticsXlsx(store.report());assert.equal(xlsx.readUInt32LE(0),0x04034b50);assert.equal(xlsx.readUInt32LE(xlsx.length-22),0x06054b50);assert.equal(xlsx.readUInt16LE(xlsx.length-12),7);
    if(process.env.SMART_XLSX_VERIFY_FILE)await writeFile(process.env.SMART_XLSX_VERIFY_FILE,xlsx);
  }finally{store.close();}
});
test('HTTP admin statistics and both exports are protected; ratings remain after logout',async t=>{
  const secret='test-bridge-secret-which-is-long-enough';const app=await createApp({statsPath:':memory:',accessRequired:true,employeeAllowlist:[person,{fullName:'Сидорова Анна'}],bridgeSettings:{token:secret},connection:{key:'fixture'},call:async()=>feedback(true)});
  app.server.listen(0,'127.0.0.1');await once(app.server,'listening');t.after(()=>{app.server.closeAllConnections();app.server.close();});const base='http://127.0.0.1:'+app.server.address().port;
  let cookie='',csrf='';async function call(route,data){const response=await fetch(base+'/api/'+route,{method:data===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:base,...(data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf})},body:data===undefined?undefined:JSON.stringify(data)});if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];const json=response.headers.get('content-type').includes('application/json')?await response.json():null;if(json?.csrf)csrf=json.csrf;return {response,json};}
  await call('auth/status');await call('auth/login',{fullName:'Иван Петров Сергеевич'});
  const requestId='01234567-0123-4567-8123-0123456789ab';
  const reset='smart/statistics/visits/export-and-reset';
  assert.equal((await call(reset,{requestId})).response.status,403);
  for(const ext of ['', '.csv','.xlsx'])assert.equal((await call('smart/statistics'+ext)).response.status,403);
  const id=(await call('smart/sessions',{})).json.id;await call(`smart/sessions/${id}/turn`,{message:'Моя рабочая цель',requestId:'one'});await call(`smart/sessions/${id}/finish`,{});
  assert.equal((await call('smart/ratings/'+id,{usefulness:5,feedbackQuality:4})).response.status,400);
  assert.equal((await call('smart/ratings/'+id,{usefulness:5,feedbackQuality:4,recommendation:7})).response.status,200);
  await call('account/activity',{elapsed:300});
  await call('smart/admin/login',{code:analyticsCode(secret)});
  const stats=(await call('smart/statistics')).json;
  assert.equal(stats.totals.completed,1);
  assert.equal(stats.totals.nps,0);
  assert.deepEqual(stats.siteVisits.map(row=>[row.name,row.count]),[[person.fullName,1],['Сидорова Анна',0]]);
  assert(stats.siteVisits[0].lastDuration>0);
  const excel=await call('smart/statistics.xlsx');assert.equal(excel.response.status,200);assert.equal(excel.response.headers.get('content-type'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const visits=Buffer.from(await (await call(reset,{requestId})).response.arrayBuffer());
  assert.equal(visits.readUInt32LE(0),0x04034b50);
  const after=(await call('smart/statistics')).json;
  assert.deepEqual(after.siteVisits.map(row=>row.count),[0,0]);
  assert.equal(after.totals.ratings,1);
  assert.deepEqual(Buffer.from(await (await call(reset,{requestId})).response.arrayBuffer()),visits);
  await call('auth/logout',{});await call('auth/status');await call('auth/login',{fullName:'Петров Иван Сергеевич'});assert.equal((await call('smart/ratings/'+id)).json.rating.feedbackQuality,4);assert.equal((await call('smart/statistics')).response.status,403);
  const clear='smart/statistics/clear-history';
  const generation=app.stats.generation();
  assert.equal((await call(clear,{confirm:true,generation})).response.status,403);
  await call('smart/admin/login',{code:analyticsCode(secret)});
  assert.equal((await call(clear,{confirm:false,generation})).response.status,400);
  await call('account/performance',{kind:'trainer-turn',milliseconds:500,generation});
  const active=(await call('smart/sessions',{})).json.id;
  assert.equal(app.stats.isEmpty(),false);
  const cleared=await call(clear,{confirm:true,generation});
  assert.equal(cleared.response.status,200);
  assert.notEqual(cleared.json.generation,generation);
  assert.equal(app.stats.isEmpty(),true);
  assert.equal((await call('smart/ratings/'+id)).response.status,404);
  assert.equal((await call('smart/sessions/'+active)).response.status,404);
  assert.deepEqual((await call('account/history')).json.items,[]);
  await call('account/performance',{kind:'trainer-turn',milliseconds:500,generation});
  assert.equal(app.stats.isEmpty(),true);
  const newAttempt=await call('smart/sessions',{});
  assert.equal(newAttempt.response.status,201);
  assert.equal((await call(clear,{confirm:true,generation})).response.status,409);
  assert.equal((await call('smart/sessions/'+newAttempt.json.id)).response.status,200);
});
