import {createRequire} from 'node:module';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createApp} from '../server.mjs';
import {analyticsCode} from '../lib/practice-journal.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1201-1055-0_26.1201.1055.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
let calls=0;
const secret='browser-test-bridge-secret-long-enough';
const app=await createApp({statsPath:':memory:',bridgeSettings:{token:secret},accessRequired:true,employeeAllowlist:[{fullName:'Петров Иван Сергеевич'}],connection:{key:'fixture-not-real'},call:async(c,instruction,input)=>{
  calls++;const accepted=input.history[0].text.includes('корректная');
  return {good:'Ты обозначил рабочий результат и направление изменений.',improve:accepted?'':'Пока не хватает срока и способа проверки результата.',recommendation:accepted?'Проверь результат в установленный тобой срок.':'Добавь дату и признак, по которому ты поймёшь, что цель достигнута.',accepted};
}});
app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
await mkdir('outputs/smart-goal-2026-12-02',{recursive:true});
const browser=await chromium.launch({headless:true,channel:'msedge'});
try{
  const page=await browser.newPage({viewport:{width:1440,height:1050}}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+app.server.address().port);await page.locator('#login-view').waitFor({state:'visible'});
  await page.locator('#login-full-name').fill('Иван Петров Сергеевич');await page.locator('#login-submit').click();await page.locator('#setup-view').waitFor({state:'visible'});
  assert.equal(await page.locator('#employee-top-name').textContent(),'Твой Нейротренер');
  assert.equal(await page.locator('[data-topic],#scenario-list,#nav-leaderboard,#show-result').count(),0);
  assert.equal(await page.locator('#setup-guide .smart-guide-item').count(),5);
    await page.screenshot({path:'outputs/smart-goal-2026-12-02/start-desktop.png',fullPage:true,animations:'disabled'});
  await page.locator('#start-session').click();await page.locator('#chat-view').waitFor({state:'visible'});
  async function send(text,answer){await page.locator('#message-input').fill(text);await page.locator('#send-message').click();await page.waitForFunction(n=>document.querySelector('#answer-count').textContent===`Ответы тренера: ${n} из 3`,answer);}
  await send('Хочу быстрее отвечать клиентам',1);await page.reload();await page.locator('#chat-view').waitFor({state:'visible'});assert.match(await page.locator('#messages').textContent(),/Хочу быстрее отвечать клиентам/);
  await send('Сократить время ответа до двух часов',2);await send('До конца месяца сократить среднее время ответа до двух рабочих часов',3);
  await page.locator('#chat-complete').waitFor({state:'visible'});assert(await page.locator('#message-form').isHidden());assert.equal(calls,3);
  await page.locator('label[for="usefulness-5"]').click();await page.locator('label[for="feedbackQuality-4"]').click();await page.locator('#save-rating').click();await page.getByText('Спасибо! Обе оценки сохранены.',{exact:true}).waitFor();
  await page.reload();await page.locator('label[for="usefulness-5"].selected').waitFor();assert.equal(await page.locator('#feedbackQuality-4').isChecked(),true);
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'outputs/smart-goal-2026-12-02/chat-desktop.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'outputs/smart-goal-2026-12-02/chat-mobile.png',fullPage:true,animations:'disabled'});
  assert.equal(await page.locator('.sidebar').evaluate(n=>Math.round(n.getBoundingClientRect().width)),64);
  await page.locator('#nav-statistics').click();await page.locator('#statistics-code').fill('wrong');await page.locator('#statistics-login button').click();await page.waitForFunction(()=>document.querySelector('#statistics-status').textContent.includes('не подошел'));
  await page.locator('#statistics-code').fill(analyticsCode(secret));await page.locator('#statistics-login button').click();await page.locator('#statistics-content').waitFor({state:'visible'});
  assert.match(await page.locator('#statistics-rows').textContent(),/Петров Иван/);assert.equal(app.stats.report().totals.ratings,1);assert.equal(app.stats.report().totals.completed,1);
  const download=page.waitForEvent('download');await page.locator('#statistics-excel').click();await (await download).saveAs('outputs/smart-goal-2026-12-02/statistics.xlsx');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:'outputs/smart-goal-2026-12-02/statistics-mobile.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:1440,height:1050});await page.screenshot({path:'outputs/smart-goal-2026-12-02/statistics-desktop.png',fullPage:true,animations:'disabled'});
  await page.locator('#new-training').click();await page.locator('#start-session').click();await send('Моя корректная рабочая цель',1);
  assert(await page.locator('#message-form').isHidden());assert.match(await page.locator('#completion-text').textContent(),/корректно/);assert.equal(calls,4);
  await page.locator('#sign-out').click();await page.locator('#login-view').waitFor({state:'visible'});assert.equal(app.smartTrainer.sessions.size,0);
  assert.deepEqual(errors,[]);const result={desktop:true,mobile:true,threeAnswerLimit:true,earlyCompletion:true,reload:true,loginWithoutJobProfile:true,logout:true,oldBlocksAbsent:true,starsSaved:true,adminGate:true,excelDownload:true,canonicalName:true,errors,paidApiCalls:0};
  await writeFile('outputs/smart-goal-2026-12-02/browser-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();app.server.closeAllConnections();await new Promise(r=>app.server.close(r));}
