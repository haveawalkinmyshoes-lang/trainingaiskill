import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';
import {createApp} from '../server.mjs';
import {analyticsCode} from '../lib/practice-journal.mjs';
import {feedback} from './smart-fixtures.mjs';
import {auditTypography} from './typography-layout.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1201-1055-0_26.1201.1055.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/playwright');
async function saveRequiredSurvey(page) {
  for (const id of ['recommendation','satisfaction','ease']) await page.locator('#'+id+'-scores label').last().click();
  await page.locator('#save-rating').click();
  await page.getByText('Спасибо! Ответы сохранены.',{exact:true}).waitFor();
}
async function assertProfileAligned(page) {
  const {top,right}=await page.locator('.employee-progress').evaluate(panel=>{
    const header=panel.closest('.topbar');
    const avatar=header.querySelector('#employee-top-avatar');
    const bounds=panel.getBoundingClientRect();
    return {top:bounds.top-header.getBoundingClientRect().bottom,right:bounds.right-avatar.getBoundingClientRect().right};
  });
  assert(Math.abs(top) < 1 && Math.abs(right) < 1,`Profile alignment: ${top}px vertical, ${right}px horizontal`);
}
async function assertTourSpotlight(page,centered=true,extraTarget=null) {
  const {outside,targetVisible,centeredVertically,bounds}=await page.evaluate(extraSelector=>{
    const veil=document.getElementById('intro-tour-veil');
    const opening=veil.getBoundingClientRect();
    const targets=[document.querySelector('.intro-tour-target')];
    if(extraSelector)targets.push(document.querySelector(extraSelector));
    const dialog=document.getElementById('intro-tour').getBoundingClientRect();
    const style=getComputedStyle(veil);
    return {
      outside:style.boxShadow.includes('rgba(0, 0, 0, 0.32)') &&
        style.backgroundColor==='rgba(0, 0, 0, 0)' && !veil.hidden,
      targetVisible:targets.map(node=>node.getBoundingClientRect()).every(target=>opening.left<=target.left && opening.top<=target.top &&
        opening.right>=target.right && opening.bottom>=target.bottom &&
        (dialog.right<=target.left || dialog.left>=target.right ||
          dialog.bottom<=target.top || dialog.top>=target.bottom)),
      centeredVertically:Math.abs((dialog.top+dialog.bottom-innerHeight)/2)<1,
      bounds:{opening,dialog,targets:targets.map(node=>node.getBoundingClientRect())}
    };
  },extraTarget);
  assert(outside);
  assert(targetVisible,JSON.stringify(bounds));
  if(centered!==null)assert.equal(centeredVertically,centered);
}
const composerAppearance=field=>{
  const editor=field.closest('.composer-editor');
  const tools=editor.querySelector('.composer-tools');
  const frameStyle=getComputedStyle(editor);
  const inputStyle=getComputedStyle(field);
  return {
    frame:frameStyle.borderWidth+' '+frameStyle.borderStyle,
    toolbar:getComputedStyle(tools).backgroundColor,
    icons:tools.querySelectorAll('svg').length,
    inputBorder:inputStyle.borderWidth,
    height:inputStyle.minHeight,
    fontSize:inputStyle.fontSize
  };
};
const reportDraft='До пятницы подготовить отчёт по обучению';
const reportRevision='До 16:00 4 декабря передать руководителю отчёт по ноябрьскому вводному обучению для решения о повторном назначении. Выгрузка из LMS уже есть. В отчёте указать назначения, завершения и список незавершённых с просрочкой; итоговые данные сверить с выгрузкой.';
const reportCriteria={
  S:{met:false,level:'partial',reason:'Неясно, какое обучение охватывает отчёт.',recommendation:'Укажи программу и период обучения.'},
  M:{met:false,level:'missing',reason:'Состав отчёта не задан.',recommendation:'Перечисли данные, которые обязательно должны быть в отчёте.'},
  A:{met:false,reason:'Пока неясно, доступны ли данные к сроку.',recommendation:'Уточни, есть ли готовая выгрузка по обучению.'},
  R:{met:false,reason:'Назначение отчёта неизвестно.',recommendation:'Укажи, какое рабочее решение поможет принять отчёт.'},
  T:{met:true,level:'complete',reason:'В контексте этого примера речь о ближайшей пятнице.',recommendation:''}
};
const reportCompleteCriteria={
  S:{met:true,reason:'Указано ноябрьское вводное обучение.',recommendation:''},
  M:{met:true,reason:'Перечислены данные отчёта и указана сверка с выгрузкой.',recommendation:''},
  A:{met:true,reason:'Выгрузка из LMS уже доступна.',recommendation:''},
  R:{met:true,reason:'Руководитель сможет принять решение о повторном назначении.',recommendation:''},
  T:{met:true,reason:'Срок указан точно: 4 декабря до 16:00.',recommendation:''}
};
const reportRequests=[];
const promptDirectory=await mkdtemp(join(tmpdir(),'smart-browser-'));
const smartPromptPath=join(promptDirectory,'smart-coach.txt');
const feedbackInstructionFile=join(promptDirectory,'feedback.txt');
const fixtureMethodology='Оцени формулировку по S, M, A, R, T. Учитывай доступность выгрузки и назначение отчёта.';
await writeFile(smartPromptPath,fixtureMethodology,'utf8');
await writeFile(feedbackInstructionFile,'Помоги подготовиться к рабочему разговору.','utf8');
let calls=0;
let imageCalls=0, voiceCalls=0;
const smartReviewStarted = Promise.withResolvers();
const finishSmartReview = Promise.withResolvers();
const delegationReviewStarted = Promise.withResolvers();
const finishDelegationReview = Promise.withResolvers();
const secret='browser-test-bridge-secret-long-enough';
const app=await createApp({adminContactEmail:'admin@example.test',smartPromptPath,feedbackInstructionFile,statsPath:':memory:',bridgeSettings:{token:secret},accessRequired:true,employeeAllowlist:[{fullName:'Петров Иван Сергеевич'},{fullName:'Сидорова Анна'},{fullName:'Грачев Антон'},{fullName:'Зотов Максим'}],connection:{key:'fixture-not-real'},transcribeSmartAudio:async(_connection,audio)=>{
  voiceCalls++;assert.equal(audio.mime,'audio/webm');assert(audio.bytes.length>4);
  return 'Подготовить отчёт до понедельника.';
}, call:async(c,instruction,input,schema,name,_fetch,transport)=>{
  if(name==='trainer_delegation_question') {
    assert.match(instruction,/Роль/);
    assert.equal(input.stage,'roleplay');
    return {onTopic:true,question:'Могу ли я сам согласовать изменения с клиентом?'};
  }
  if(name==='trainer_delegation') {
    assert.equal(input.stage,'review');
    assert.match(input.initialExchange.question,/согласовать изменения/);
    delegationReviewStarted.resolve();
    await finishDelegationReview.promise;
    return {onTopic:true,steps:Object.fromEntries(schema.properties.steps.required.map(key=>[
      key,{met:key!=='understanding',observation:'Договорённость обозначена.',improvement:key==='understanding'?'Попроси назвать первый шаг.':''}
    ])),priority:'Уточни первый шаг.'};
  }
  if(name==='smart_image_goals'){
    imageCalls++;assert.match(transport.image,/^data:image\/png;base64,/);
    return {goals:['Проверить все заявки до пятницы.','Уточнить сроки по проектам.']};
  }
  if(name==='trainer_image_text') {
    assert.match(transport.image,/^data:image\/png;base64,/);
    return {goals:['Текст с изображения.']};
  }
  if(name==='trainer_time') {
    return {onTopic:true,day:'Запланируй первый шаг.',week:'Согласуй сроки.',month:'Проверь прогресс.',
      toolsReview:'Добавь контрольную точку.',review:'Уточни контрольную точку.',
      used:Object.fromEntries(schema.properties.used.required.map(key=>[key,false]))};
  }
  if(name==='trainer_feedback_preparation') {
    return {stage:'clarify',text:'О каком сроке вы договорились?'};
  }
  if(name==='trainer_feedback') {
    return {onTopic:true,steps:Object.fromEntries(schema.properties.steps.required.map(key=>[
      key,{met:true,observation:'договорённость понятна.',improvement:''}
    ])),priority:'Сохрани конкретный срок.'};
  }
  if(input.history.at(-1).text==='Сгенерируй изображение кота')return {onTopic:false};
  if(input.history[0].text===reportDraft){
    reportRequests.push({instruction,input,name});
    return input.answerNumber===1
      ? {onTopic:true,good:'Ты назвал результат и срок.',improve:'Уточни состав отчёта.',recommendation:'Какие данные нужны руководителю?',criteria:reportCriteria}
      : {onTopic:true,good:'Теперь понятны состав отчёта, его назначение и источник данных.',improve:'',recommendation:'Используй состав отчёта как чек-лист.',criteria:reportCompleteCriteria};
  }
  calls++;const accepted=input.history[0].text.includes('корректная');
  if(input.history.at(-1).text==='Хочу быстрее отвечать клиентам') {
    smartReviewStarted.resolve();
    await finishSmartReview.promise;
  }
  const result=feedback(accepted);if(input.answerNumber>=2)result.criteria.M={met:true,reason:'В формулировке есть измеримый показатель.',recommendation:''};return result;
}});
app.server.listen(0,'127.0.0.1');await once(app.server,'listening');
await mkdir('outputs/smart-goal-2026-12-02',{recursive:true});
const browser=await chromium.launch({headless:true,channel:'msedge',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
try{
  const context=await browser.newContext({viewport:{width:1440,height:1050}});
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('http://127.0.0.1:'+app.server.address().port);await page.locator('#login-view').waitFor({state:'visible'});
  const loginCardAppearance=()=>page.locator('#login-form').evaluate(node=>{
    const {backgroundColor,opacity}=getComputedStyle(node);
    return {backgroundColor,opacity};
  });
  assert.deepEqual(await loginCardAppearance(),{backgroundColor:'rgba(255, 255, 255, 0.76)',opacity:'1'});
  const loginPortraits=await page.locator('#login-avatars img').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('src')));assert.equal(loginPortraits.length,3);assert.equal(new Set(loginPortraits).size,3);
  assert.equal(await page.locator('.login-brand .brand-symbol').count(),0);assert.equal(await page.locator('.login-brand-name').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Твой Нейротренер');assert.equal(await page.locator('.login-brand-caption').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Практика рабочих навыков');
  assert(Math.abs(await page.locator('#login-avatars img').first().evaluate(node=>node.getBoundingClientRect().width)-41.4)<0.2);
  await auditTypography(page,'login');
  await page.screenshot({path:'outputs/smart-goal-2026-12-02/login-desktop.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});
  assert.deepEqual(await loginCardAppearance(),{backgroundColor:'rgba(255, 255, 255, 0.76)',opacity:'1'});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await page.screenshot({path:'outputs/smart-goal-2026-12-02/login-mobile.png',fullPage:true,animations:'disabled'});await page.setViewportSize({width:1440,height:1050});
  assert.equal((await page.locator('#login-name-hint').innerText()).replace(/\s+/gu,' '),'Введите фамилию и имя кириллицей. Порядок любой.');
  assert.equal(await page.getByText('Начните тренировку',{exact:true}).isVisible(),true);
  assert.doesNotMatch(await page.locator('#login-view').innerText(),/одобренном\sсписке/);
  const buttonBackground=selector=>page.locator(selector).evaluate(node=>getComputedStyle(node).backgroundColor);
  const sampleColor='rgb(90, 122, 147)';
  assert.equal(await buttonBackground('#login-submit'),sampleColor);
  assert.equal(await buttonBackground('#login-view [data-login-step="name"] > span'),sampleColor);
  await page.locator('#login-submit').hover();
  assert.equal(await buttonBackground('#login-submit'),sampleColor);
  assert.equal(await page.locator('#login-submit').evaluate(node=>getComputedStyle(node).outlineStyle),'none');
  const returningEmployee = {fullName:'Петров Иван Сергеевич'};
  assert.equal(app.stats.recordIntroTourVisit(returningEmployee,null,1),true);
  const legacyTourKey = 'nt-intro-tour:' + createHash('sha256').update(app.stats.identity(returningEmployee).id).digest('hex');
  await page.evaluate(key=>localStorage.setItem(key,'1'),legacyTourKey);
  await page.locator('#login-full-name').fill('Иван Петров');await page.locator('#login-submit').click();await page.locator('#topics-view').waitFor({state:'visible'});
  assert.equal(await page.locator('#nav-statistics').isHidden(),true);
  assert(await page.locator('#history-shortcut').isHidden());
  const tourDialog=page.locator('#intro-tour');
  const skipTour=tourDialog.getByRole('button',{name:'Пропустить'});
  const nextTour=tourDialog.getByRole('button',{name:'Далее'});
  await page.getByRole('dialog',{name:'Пожалуйста, ознакомься с проектом и навигацией.'}).waitFor();
  assert.match(await tourDialog.locator('#intro-tour-step').innerText(),/Шаг 1 из\s6/);
  assert(await tourDialog.getByText('Инструкция демонстрируется только один раз.').isVisible());
  assert(await tourDialog.locator('#intro-tour-navigation').isVisible());
  assert(await page.locator('#intro-tour-veil').isHidden());
  assert.equal(await page.locator('.intro-tour-target').count(),0);
  await nextTour.click();
  await page.getByRole('dialog',{name:'Как открыть упражнение?'}).waitFor();
  assert.match(await tourDialog.locator('#intro-tour-copy').innerText(),/\nчтобы [^\n]+,\nнажми /u);
  assert(await tourDialog.locator('#intro-tour-once').isHidden());
  assert(await tourDialog.locator('#intro-tour-navigation').isHidden());
  assert(await skipTour.isVisible());
  const tourCard=page.locator('.topic-card.smart.intro-tour-target');
  assert(await tourCard.isVisible());
  assert(await tourCard.locator('#enter-smart').isVisible());
  await assertTourSpotlight(page,false);
  await nextTour.click();
  await page.getByRole('dialog',{name:'Как вернуться к выбору навыка?'}).waitFor();
  assert(await skipTour.isVisible());
  assert(await tourDialog.locator('#intro-tour-example').isVisible());
  assert(await page.locator('#breadcrumb-topics.intro-tour-target').isVisible());
  assert.match(await tourDialog.locator('#intro-tour-description').innerText(),/вернуться к\sсписку\sупражнений/);
  await assertTourSpotlight(page);
  await nextTour.click();
  await page.getByRole('dialog',{name:'Где моя статистика?'}).waitFor();
  assert(await page.locator('#employee-profile summary.intro-tour-target').isVisible());
  assert.match(await tourDialog.locator('#intro-tour-description').innerText(),/Написать администратору/);
  assert.match(await tourDialog.locator('#intro-tour-copy').innerText(),/\nчтобы откры[^\n]+\nЕго\s+e-mail/u);
  assert.match(await tourDialog.locator('#intro-tour-description').innerText(),/ты\sзавершил\./u);
  await page.locator('#copy-admin-email').waitFor();
  await assertProfileAligned(page);
  await assertTourSpotlight(page,true,'.employee-progress');
  await nextTour.click();
  await page.getByRole('dialog',{name:'Как посмотреть полный диалог?'}).waitFor();
  assert(await page.locator('.employee-progress').isHidden());
  assert(await skipTour.isVisible());
  assert.match(await tourDialog.locator('#intro-tour-step').innerText(),/Шаг 5 из\s6/);
  assert(await tourDialog.locator('#intro-tour-example').isHidden());
  assert.equal((await page.locator('.sidebar .employee-account').innerText()).trim(),'Выйти');
  assert.match(await tourDialog.locator('#intro-tour-description').innerText(),/Посмотреть диалог/);
  assert.match(await tourDialog.locator('#intro-tour-copy').innerText(),/\n\nПосле нескольких тренировок[^\n]+частых ошибках и\sрекомендации/u);
  assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'true');
  await page.locator('.sidebar.intro-tour-target').waitFor();
  await assertTourSpotlight(page,true,'#sidebar-toggle');
  await nextTour.click();
  await page.getByRole('dialog',{name:'Как выйти из Нейротренера?'}).waitFor();
  assert.match(await tourDialog.locator('#intro-tour-step').innerText(),/Шаг 6 из\s6/);
  assert(await page.locator('#sign-out.intro-tour-target').isVisible());
  await assertTourSpotlight(page);
  await tourDialog.getByRole('button',{name:'Понятно'}).click();
  await tourDialog.waitFor({state:'hidden'});
  await page.locator('#intro-tour-veil').waitFor({state:'hidden'});
  assert(await page.locator('#exercise-history').isHidden());
  assert.equal(await page.locator('#sidebar-toggle').getAttribute('aria-expanded'),'false');
  assert.equal(app.smartTrainer.sessions.size,0);
  await page.reload();
  await page.locator('#topics-view').waitFor({state:'visible'});
  assert(await tourDialog.isHidden());

  const mobile=await browser.newPage({viewport:{width:390,height:720},isMobile:true,hasTouch:true});
  await mobile.goto(page.url());
  await mobile.locator('#login-full-name').fill('Сидорова Анна');
  await mobile.locator('#login-submit').click();
  const mobileTour=mobile.locator('#intro-tour');
  await mobileTour.waitFor();
  assert(await mobile.locator('#history-shortcut').isHidden());
  assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert(await mobileTour.locator('#intro-tour-once').isVisible());
  await mobileTour.getByRole('button',{name:'Далее'}).click();
  assert(await mobile.locator('#enter-smart.intro-tour-target').isVisible());
  await assertTourSpotlight(mobile,false);
  await mobileTour.getByRole('button',{name:'Далее'}).click();
  await mobileTour.getByRole('button',{name:'Далее'}).click();
  await mobile.locator('#copy-admin-email').waitFor();
  assert.match(await mobileTour.locator('#intro-tour-description').innerText(),/ты\sзавершила/u);
  await assertProfileAligned(mobile);
  await assertTourSpotlight(mobile,null,'.employee-progress');
  await mobileTour.getByRole('button',{name:'Далее'}).click();
  assert.equal(await mobile.locator('#sidebar-toggle').getAttribute('aria-expanded'),'true');
  assert(await mobile.locator('.sidebar.intro-tour-target').evaluate(sidebar=>{
    const opening=document.getElementById('intro-tour-veil').getBoundingClientRect();
    const bounds=sidebar.getBoundingClientRect();
    const dialog=document.getElementById('intro-tour').getBoundingClientRect();
    const signOut=document.getElementById('sign-out').getBoundingClientRect();
    return opening.left<=bounds.left && opening.right>=bounds.right &&
      opening.top<=bounds.top && opening.bottom>=bounds.bottom && dialog.bottom<=signOut.top;
  }));
  await mobileTour.getByRole('button',{name:'Далее'}).click();
  assert(await mobile.locator('#sign-out.intro-tour-target').isVisible());
  await assertTourSpotlight(mobile);
  await mobileTour.getByRole('button',{name:'Пропустить'}).click();
  await mobileTour.waitFor({state:'hidden'});
  await mobile.locator('#intro-tour-veil').waitFor({state:'hidden'});
  assert(await mobile.locator('#exercise-history').isHidden());
  await mobile.close();

  const anotherBrowser=await browser.newPage();
  await anotherBrowser.goto('data:text/html,<title>Предыдущая страница</title>');
  await anotherBrowser.goto(new URL('/#/admin',page.url()).href);
  await anotherBrowser.locator('#login-full-name').fill('Сидорова Анна');
  await anotherBrowser.locator('#login-submit').click();
  await anotherBrowser.locator('#topics-view').waitFor({state:'visible'});
  assert.equal(new URL(anotherBrowser.url()).hash,'#/skills');
  assert(await anotherBrowser.locator('#intro-tour').isHidden());
  for (const topic of ['smart','feedback','time','goals','pdca','delegation']) {
    const action = anotherBrowser.locator('#enter-'+topic);
    assert(await action.isVisible() && await action.isEnabled());
  }
  const delegationCard=anotherBrowser.locator('#delegation-card');
  const coverHeading=delegationCard.getByRole('heading',{name:'Делегирование'});
  await coverHeading.scrollIntoViewIfNeeded();
  const bounds=await coverHeading.boundingBox();
  const point={x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2};
  assert.equal(await anotherBrowser.evaluate(({x,y})=>document.elementFromPoint(x,y).closest('button')?.id,point),'enter-delegation');
  assert.equal(await delegationCard.evaluate(node=>getComputedStyle(node,'::before').opacity),'0.76');
  assert.match(await delegationCard.evaluate(node=>getComputedStyle(node,'::before').backgroundImage),/\/skill-backgrounds\/delegation\.webp/);
  const delegationCreated=anotherBrowser.waitForResponse(response=>response.url().endsWith('/api/skills/sessions')&&response.request().method()==='POST');
  await anotherBrowser.mouse.click(point.x,point.y);
  const {id:delegationId}=await (await delegationCreated).json();
  await anotherBrowser.locator('#delegation-guide').waitFor();
  assert.equal(new URL(anotherBrowser.url()).hash,'#/exercise/delegation');
  assert.match(await anotherBrowser.locator('main').evaluate(node=>getComputedStyle(node).backgroundImage),/\/exercise-backgrounds\/delegation-dialogue\.webp/);
  assert.equal(await anotherBrowser.locator('#delegation-guide .smart-guide-item').count(),5);
  await anotherBrowser.locator('#skill-context').fill('Передаю коллеге подготовку отчёта.');
  assert(await anotherBrowser.locator('#skill-message').isHidden());
  await anotherBrowser.getByRole('button',{name:'Отправить контекст',exact:true}).click();
  await anotherBrowser.locator('#skill-message').fill('Подготовь отчёт к пятнице, черновик обсудим в среду.');
  await anotherBrowser.getByRole('button',{name:'Передать задачу',exact:true}).click();
  await anotherBrowser.getByText('Могу ли я сам согласовать изменения с клиентом?').waitFor();
  assert(await anotherBrowser.locator('#skill-finish').isHidden());
  assert.equal(await anotherBrowser.locator('#delegation-criteria .smart-met').count(),0);
  await anotherBrowser.locator('#skill-message').fill('Можешь самостоятельно согласовать мелкие правки.');
  const delegationMessages = anotherBrowser.locator('#skill-history .message-row.character');
  const countBeforeReview = await delegationMessages.count();
  await anotherBrowser.getByRole('button',{name:'Ответить коллеге'}).click();
  await delegationReviewStarted.promise;
  assert.equal(await delegationMessages.count(),countBeforeReview);
  finishDelegationReview.resolve();
  await anotherBrowser.locator('#delegation-criteria .smart-open').waitFor();
  assert.equal(await anotherBrowser.locator('#delegation-criteria .smart-met').count(),4);
  await anotherBrowser.locator('#skill-finish').click();
  await anotherBrowser.locator('#rating-section').waitFor();
  await anotherBrowser.locator('#recommendation-scores label').nth(9).click();
  await anotherBrowser.locator('#satisfaction-scores label').last().click();
  await anotherBrowser.locator('#ease-scores label').last().click();
  await anotherBrowser.locator('#save-rating').click();
  await anotherBrowser.getByText('Спасибо! Ответы сохранены.',{exact:true}).waitFor();
  await anotherBrowser.reload();
  await anotherBrowser.getByRole('button',{name:'Попробовать ещё раз'}).waitFor();
  assert(await anotherBrowser.locator('input[name="ease"][value="5"]').isChecked());
  await anotherBrowser.locator('#sidebar-toggle').click();
  await anotherBrowser.locator('.sidebar .exercise-history-item').filter({hasText:'Делегирование'}).waitFor();
  await anotherBrowser.locator('#sidebar-toggle').click();
  await anotherBrowser.locator('#breadcrumb-topics').click();
  await anotherBrowser.locator('#topics-view').waitFor();
  for (const table of ['skill_ratings','skill_completions','skill_attempts']) {
    const column=table==='skill_ratings'?'session_id':'id';
    app.stats.db.prepare(`DELETE FROM ${table} WHERE ${column}=?`).run(delegationId);
  }
  await anotherBrowser.locator('#enter-feedback').click();
  await anotherBrowser.locator('#skill-view').waitFor();
  assert.equal(new URL(anotherBrowser.url()).hash,'#/exercise/feedback');
  assert.equal(await anotherBrowser.getByRole('button',{name:'Все темы'}).count(),0);
  const feedbackDraft=anotherBrowser.locator('#skill-context');
  await feedbackDraft.fill('Черновик для проверки перехода назад.');
  await anotherBrowser.reload();
  await feedbackDraft.waitFor();
  assert.equal(await feedbackDraft.inputValue(),'Черновик для проверки перехода назад.');
  await anotherBrowser.goBack();
  await anotherBrowser.locator('#topics-view').waitFor({state:'visible'});
  assert.equal(new URL(anotherBrowser.url()).hash,'#/skills');
  await anotherBrowser.goForward();
  await anotherBrowser.locator('#skill-view').waitFor();
  assert.equal(await feedbackDraft.inputValue(),'Черновик для проверки перехода назад.');
  const feedbackAnswer=anotherBrowser.locator('#skill-message');
  const feedbackShortcuts=anotherBrowser.locator('#skill-shortcuts');
  assert(await feedbackShortcuts.isVisible());
  await feedbackDraft.press('End');
  await feedbackDraft.press('Shift+Enter');
  await feedbackDraft.press('X');
  assert.equal(await feedbackDraft.inputValue(),'Черновик для проверки перехода назад.\nX');
  await feedbackDraft.press('Enter');
  await feedbackAnswer.fill('Отчёт был нужен в пятницу.');
  assert(await feedbackShortcuts.isVisible());
  await feedbackAnswer.press('Enter');
  await anotherBrowser.locator('#skill-history').getByText('Предоставь обратную связь. Шпаргалка справа поможет это сделать.').waitFor();
  await feedbackAnswer.fill('Отчёт пришёл в понедельник, поэтому сверку перенесли. Давай договоримся предупреждать о задержке заранее.');
  await feedbackAnswer.press('Enter');
  const feedbackFinish=anotherBrowser.locator('#skill-finish');
  await feedbackFinish.waitFor();
  const closingText='Обратная связь готова. Если уместно, начни разговор с короткой фразы о том, что хочешь обсудить. В конце можешь сказать, чем готов помочь собеседнику.';
  const lastFeedbackMessage=anotherBrowser.locator('#skill-history .message-text').last();
  assert.notEqual((await lastFeedbackMessage.innerText()).replace(/\s+/gu,' ').trim(),closingText);
  const feedbackCompletion=anotherBrowser.waitForResponse(response=>response.url().endsWith('/finish') && response.request().method()==='POST');
  await feedbackFinish.click();
  const {id:feedbackId}=await (await feedbackCompletion).json();
  await anotherBrowser.locator('#skill-complete').waitFor();
  assert.equal((await lastFeedbackMessage.innerText()).replace(/\s+/gu,' ').trim(),closingText);
  await anotherBrowser.reload();
  await anotherBrowser.locator('#skill-complete').waitFor();
  assert.equal((await lastFeedbackMessage.innerText()).replace(/\s+/gu,' ').trim(),closingText);
  await anotherBrowser.locator('#breadcrumb-topics').click();
  const leaveDialog=anotherBrowser.getByRole('dialog',{name:'Заполни опрос'});
  await leaveDialog.getByRole('button',{name:'Ответить'}).click();
  await leaveDialog.waitFor({state:'hidden'});
  assert.equal(await anotherBrowser.locator('#rating-title').evaluate(node=>node===document.activeElement),true);
  await saveRequiredSurvey(anotherBrowser);
  for (const [table,column] of [['skill_ratings','session_id'],['skill_completions','id'],['skill_attempts','id']]) {
    app.stats.db.prepare(`DELETE FROM ${table} WHERE ${column}=?`).run(feedbackId);
  }
  await anotherBrowser.getByRole('button',{name:'Выбор навыка'}).click();
  await anotherBrowser.locator('#topics-view').waitFor({state:'visible'});
  await anotherBrowser.reload();
  await anotherBrowser.locator('#topics-view').waitFor({state:'visible'});
  await anotherBrowser.close();

  const designPage=await browser.newPage();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mMAAQAABQABoIJXOAAAAABJRU5ErkJggg==','base64');
  await designPage.goto(page.url());
  await designPage.locator('#login-full-name').fill('Антон Грачёв');
  await designPage.locator('#login-submit').click();
  await designPage.locator('#intro-tour-skip').click();
  assert(await designPage.locator('.employee-progress').isHidden());
  const statisticsLink = designPage.getByRole('button',{name:'Статистика',exact:true});
  assert(await statisticsLink.evaluate(link => link.previousElementSibling === null &&
    link.nextElementSibling.id === 'sign-out' && link.childElementCount === 0 &&
    getComputedStyle(link).fontSize === getComputedStyle(link.nextElementSibling).fontSize));
  await statisticsLink.click();
  await designPage.getByRole('heading',{name:'Посмотреть успеваемость'}).waitFor();
  await designPage.locator('#breadcrumb-topics').click();
  const smartComposer=await designPage.locator('#message-input').evaluate(composerAppearance);
  const guideTitles={
    smart:'Твоя шпаргалка по SMART',
    feedback:'Твоя шпаргалка по обратной связи',
    time:'Твоя шпаргалка по управлению временем',
    goals:'Твоя шпаргалка по целям и ключевым результатам',
    pdca:'Твоя шпаргалка по циклу улучшений',
    delegation:'Твоя шпаргалка по делегированию'
  };
  for (const [topic,title] of Object.entries(guideTitles)) {
    await designPage.locator('#enter-'+topic).click();
    const exercise=designPage.locator(topic==='smart'?'#chat-view':'#skill-view');
    await exercise.waitFor({state:'visible'});
    const guidePanel=exercise.locator('.session-aside:not([hidden])');
    const guideTitle=await guidePanel.locator('h2').innerText();
    assert.equal(guideTitle.replace(/\s+/gu,' ').trim(),title);
    assert.equal(await guidePanel.locator('.criterion-status:visible').count(),0,topic);
    if (topic==='feedback') {
      const definitions=await guidePanel.locator('.criterion-definition:visible').allTextContents();
      assert.deepEqual(definitions.map(text=>text.replace(/\s+/gu,' ').trim()),[
        'Ты называешь узнаваемый эпизод, наблюдаемое действие или проверяемый результат.',
        'Объясняешь, как эпизод отразился на работе, команде, клиенте или на тебе самом.',
        'В реплике есть конкретный и выполнимый следующий шаг, который можно обсудить с собеседником.'
      ]);
    }
    const [main,guide,instructions]=await exercise.evaluate(node=>[
      node.querySelector('.chat-column, #skill-work'),
      node.querySelector('.session-aside:not([hidden]) > .aside-card'),
      node.querySelector('.exercise-instructions')
    ].map(panel=>getComputedStyle(panel).backgroundColor));
    assert.deepEqual([main,guide,instructions],['rgba(255, 255, 255, 0.6)','rgba(255, 255, 255, 0.6)','rgba(0, 0, 0, 0)'],topic);
    const fields=exercise.locator('textarea:visible');
    assert.equal(await fields.count(),{smart:1,feedback:1,time:3,goals:1,pdca:2,delegation:1}[topic],topic);
    for (const field of await fields.all()) {
      assert.deepEqual(await field.evaluate(composerAppearance),smartComposer,topic);
      const tools=field.locator('..').locator('.composer-tools');
      assert(await tools.getByRole('button',{name:/^(Прикрепить файл|Добавить изображение)/}).isEnabled(),topic);
      assert(await tools.getByRole('button',{name:'Начать диктовку',exact:true}).isEnabled(),topic);
    }
    await designPage.setViewportSize({width:390,height:844});
    assert(await exercise.locator(topic==='smart'?'#smart-shortcuts':'#skill-shortcuts').isVisible(),topic);
    for (const field of await fields.all()) assert(await field.evaluate(node=>{
      const tools=node.closest('.composer-editor').querySelector('.composer-tools');
      const frame=tools.getBoundingClientRect();
      return frame.left>=0 && frame.right<=innerWidth && tools.scrollWidth===tools.clientWidth;
    }),topic);
    if (topic==='time') {
      const chooser=designPage.waitForEvent('filechooser');
      await exercise.getByRole('button',{name:'Прикрепить файл в раздел «Неделя»'}).click();
      await (await chooser).setFiles({name:'plan.txt',mimeType:'text/plain',buffer:Buffer.from('Согласовать план с командой')});
      await designPage.waitForFunction(()=>document.getElementById('time-week').value==='Согласовать план с командой');
      assert.equal(await designPage.locator('#time-day').inputValue(),'');
      assert(await designPage.locator('#skill-message').isHidden());
      await designPage.locator('#time-week').press('Enter');
      await designPage.locator('#skill-message').fill('Отмечу приоритеты недели.');
      await designPage.locator('#skill-message').press('Enter');
      const completed=designPage.waitForResponse(response=>response.url().endsWith('/finish') && response.request().method()==='POST');
      await designPage.locator('#skill-finish').click();
      const {id}=await (await completed).json();
      assert.equal(await guidePanel.locator('.criterion-status:visible').count(),7);
      await designPage.locator('#recommendation-scores label').last().click();
      await designPage.locator('#satisfaction-scores label').last().click();
      await designPage.locator('#ease-scores label').last().click();
      await designPage.locator('#save-rating').click();
      await designPage.getByText('Спасибо! Ответы сохранены.',{exact:true}).waitFor();
      await designPage.reload();
      await designPage.getByText('Анкета сохранена.',{exact:true}).waitFor();
      assert(await designPage.locator('#recommendation-scores input[value="10"]').isChecked());
      assert(await designPage.locator('input[name="satisfaction"][value="5"]').isChecked());
      for (const [table,column] of [['skill_ratings','session_id'],['skill_completions','id'],['skill_attempts','id']]) {
        app.stats.db.prepare(`DELETE FROM ${table} WHERE ${column}=?`).run(id);
      }
    }
    if (topic==='goals') {
      const context=designPage.locator('#skill-context');
      const response=designPage.locator('#skill-message');
      const contextEditor=context.locator('..');
      const answerEditor=response.locator('..');
      const chooser=designPage.waitForEvent('filechooser');
      await contextEditor.getByRole('button',{name:'Прикрепить файл',exact:true}).click();
      await (await chooser).setFiles({name:'context.txt',mimeType:'text/plain',buffer:Buffer.from('Контекст для целеполагания.')});
      await designPage.waitForFunction(()=>document.getElementById('skill-context').value==='Контекст для целеполагания.');
      assert(await response.isHidden());
      await context.press('Enter');
      await response.waitFor();
      assert.equal(await response.inputValue(),'');
      await answerEditor.getByRole('button',{name:'Начать диктовку',exact:true}).click();
      const stop=answerEditor.getByRole('button',{name:'Остановить запись и распознать',exact:true});
      await stop.waitFor();
      assert(await designPage.locator('#skill-submit').isDisabled());
      await designPage.waitForTimeout(500);
      await stop.click();
      await designPage.waitForFunction(()=>document.getElementById('skill-message').value==='Подготовить отчёт до понедельника.');
      assert(await designPage.locator('#skill-history').getByText('Контекст для целеполагания.',{exact:true}).isVisible());
      const imageChooser=designPage.waitForEvent('filechooser');
      await answerEditor.getByRole('button',{name:'Прикрепить файл',exact:true}).click();
      await (await imageChooser).setFiles({name:'note.png',mimeType:'image/png',buffer:png});
      await designPage.waitForFunction(()=>document.getElementById('skill-message').value.endsWith('Текст с изображения.'));
      assert(await designPage.locator('#skill-history').getByText('Контекст для целеполагания.',{exact:true}).isVisible());
    }
    await designPage.setViewportSize({width:1280,height:720});
    await designPage.locator('#breadcrumb-topics').click();
    await designPage.locator('#topics-view').waitFor();
  }
  await designPage.locator('#sign-out').click();
  await designPage.locator('#login-view').waitFor();
  await designPage.close();
  assert.equal(await buttonBackground('#enter-smart'),sampleColor);
  for (const selector of ['#nav-statistics','#sign-out','#breadcrumb-topics']) {
    const style=await page.locator(selector).evaluate(node=>{
      const {backgroundColor,color}=getComputedStyle(node);
      return {backgroundColor,color};
    });
    assert.deepEqual(style,{backgroundColor:'rgba(0, 0, 0, 0)',color:'rgb(0, 0, 0)'});
  }
  const sidebarToggle = page.locator('#sidebar-toggle');
  await sidebarToggle.hover();
  assert.equal(await buttonBackground('#sidebar-toggle'),'rgb(255, 255, 255)');
  assert(await sidebarToggle.evaluate(node=>{
    const style=getComputedStyle(node);
    const sidebar=getComputedStyle(node.closest('.sidebar'));
    return style.borderRadius==='0px' && style.borderWidth==='1px' && style.borderColor===sidebar.borderRightColor;
  }));
  assert.equal(await sidebarToggle.getAttribute('aria-expanded'),'false');
  assert.equal(await sidebarToggle.locator('svg').count(),1);
  assert.match(await sidebarToggle.getAttribute('class'),/is-collapsed/);
  assert(await page.locator('body').evaluate(body=>body.classList.contains('sidebar-collapsed')));
  await sidebarToggle.click();
  assert.equal(await sidebarToggle.getAttribute('aria-expanded'),'true');
  assert.doesNotMatch(await sidebarToggle.getAttribute('class'),/is-collapsed/);
  await sidebarToggle.click();
  assert.equal(await sidebarToggle.getAttribute('aria-expanded'),'false');
  assert.equal(await page.locator('#breadcrumb-topics').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Выбор навыка');assert(await page.locator('#breadcrumb-current').isHidden());
  const smartCard = page.locator('#topics-view .topic-card.smart');
  assert(await page.locator('#chat-view').isHidden());assert.match(await smartCard.evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),/Постановка задач по SMART/);assert.equal(await page.locator('#enter-smart').evaluate(node=>node.tagName),'BUTTON');
  assert.equal(await smartCard.evaluate(card=>getComputedStyle(card).borderRadius),'0px');
  assert.equal(await smartCard.evaluate(card=>getComputedStyle(card,'::before').opacity),'0.76');
  await auditTypography(page,'topics');
  await page.screenshot({path:'outputs/smart-goal-2026-12-02/topics-desktop.png',fullPage:true,animations:'disabled'});
  const topicAvatar=await page.locator('#brand-avatar img').getAttribute('src');assert.equal(await page.locator('.brand-symbol,.brand-mark').count(),0);
  await page.locator('#enter-smart').click();await page.locator('#chat-view').waitFor({state:'visible'});assert.notEqual(await page.locator('#brand-avatar img').getAttribute('src'),topicAvatar);
  assert.equal(new URL(page.url()).hash,'#/smart');
  await page.goBack();
  await page.locator('#topics-view').waitFor({state:'visible'});
  await page.goForward();
  await page.locator('#chat-view').waitFor({state:'visible'});
  assert.equal(await page.title(),'Твой Нейротренер');
  const brandPortrait=await page.locator('#brand-avatar img').getAttribute('src');
  const favicon=await page.locator('#app-favicon').getAttribute('href');
  assert.equal(favicon,brandPortrait.replace('.webp','-favicon.webp'));
  assert.equal((await page.request.get(new URL(favicon,page.url()).href)).status(),200);
  assert.equal(await page.getByRole('button',{name:'Начать',exact:true}).count(),0);
  assert.equal(await page.locator('#breadcrumb-current').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Постановка задач по SMART');assert(await page.locator('#breadcrumb-current').isVisible());
  assert.equal(await page.locator('#employee-top-name').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Петров Иван Сергеевич');
  assert.match(await page.locator('#employee-top-avatar img').getAttribute('src'),/male-/);
  const employeeProfile = page.locator('#employee-profile');
  await employeeProfile.locator('summary').hover();
  const contactAdministrator=employeeProfile.getByRole('button',{name:'Написать администратору'});
  await contactAdministrator.hover();
  assert(await contactAdministrator.isVisible());
  await assertProfileAligned(page);
  await page.locator('#page-breadcrumb').hover();
  await contactAdministrator.waitFor({state:'hidden'});
  await employeeProfile.locator('summary').click();
  assert(await employeeProfile.locator('.employee-progress').evaluate(menu=>
    menu.lastElementChild.id==='employee-contact' && !menu.querySelector('.exercise-history-panel')
  ));
  const smartCount=employeeProfile.locator('dd[data-progress-topic=smart]').filter({hasText:/^0$/});
  await smartCount.waitFor();
  assert.equal(await smartCount.evaluate(node=>getComputedStyle(node).fontWeight),'400');
  await page.context().grantPermissions(['clipboard-read','clipboard-write']);
  await contactAdministrator.click();
  await page.locator('#toast').filter({hasText:'E-mail администратора скопирован.'}).waitFor();
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'admin@example.test');
  await page.keyboard.press('Escape');
  assert(await employeeProfile.locator('#employee-progress-title').isHidden());
  assert.equal(await page.locator('[data-topic],#scenario-list,#nav-leaderboard,#show-result').count(),0);
  const steps = page.locator('#chat-view ol.instruction-steps');
  assert.equal(await steps.locator('li').count(),3);
  assert(await steps.evaluate(list => ['#messages','#message-form'].every(selector =>
    Boolean(list.compareDocumentPosition(document.querySelector(selector)) & Node.DOCUMENT_POSITION_FOLLOWING))));
  assert.equal(calls,0);
  await page.locator('#breadcrumb-topics').click();await page.locator('#topics-view').waitFor({state:'visible'});assert(await page.locator('#breadcrumb-current').isHidden());
  await page.locator('#enter-smart').click();await page.locator('#chat-view').waitFor({state:'visible'});
  await page.reload();await page.locator('#chat-view').waitFor({state:'visible'});assert(await steps.isVisible());
  await auditTypography(page,'chat instructions');
  const insertAnswer = page.getByRole('button',{name:'Вставить мой последний ответ',exact:true});
  const messageInput = page.locator('#message-input');
  assert(await insertAnswer.isHidden());
  assert.equal(await messageInput.getAttribute('placeholder'),'Какую рабочую цель ты хочешь поставить?');
  const emptyGap=await page.evaluate(()=>document.querySelector('#message-form').getBoundingClientRect().top-document.querySelector('.conversation-guidance').getBoundingClientRect().bottom);assert(emptyGap>=0&&emptyGap<=24,'Empty conversation gap: '+emptyGap);
  await page.screenshot({path:'outputs/smart-goal-2026-12-02/chat-empty-desktop.png',fullPage:true,animations:'disabled'});
  assert.deepEqual(await page.locator('.composer-tools button:enabled').evaluateAll(buttons=>buttons.map(button=>button.id)),['attach-goal','dictate-goal']);
  assert(await page.locator('#send-message').isEnabled());
  assert.equal(await buttonBackground('#send-message'),sampleColor);
  await page.setViewportSize({width:320,height:844});
  assert.equal(await page.locator('#message-form').evaluate(form=>form.scrollWidth>form.clientWidth),false);
  await page.setViewportSize({width:1440,height:1050});
  assert.equal(await page.locator('#chat-guide .smart-met,#chat-guide .smart-open').count(),0);

  const excelFixture = {};
  runInNewContext(await readFile(new URL('../public/vendor/sheetjs-0.20.3.js',import.meta.url),'utf8'), excelFixture);
  const {XLSX} = excelFixture;
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['Цель','Внутренняя заметка'],['Первая цель','Не отправлять'],['Проверить 10 заявок до пятницы','Заметка']]),'План');
  for(const [extension,mimeType] of [['xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],['xls','application/vnd.ms-excel']]) {
    const bytes=Buffer.from(XLSX.write(workbook,{bookType:extension,type:'array'}));
    await page.locator('#goal-file').setInputFiles({name:'plan.'+extension,mimeType,buffer:bytes});
    await page.locator('#imported-goals').waitFor({state:'visible'});
    assert.equal(await messageInput.inputValue(),'');
    await page.locator('#imported-goal').selectOption('1');
    assert.equal((await page.locator('#imported-goal-preview').innerText()).replace(/\u00a0/g,' '),'Проверить 10 заявок до пятницы');
    await page.locator('#use-imported-goal').click();
    assert.equal(await messageInput.inputValue(),'Проверить 10 заявок до пятницы');
    await messageInput.fill('');
  }
  assert.equal(imageCalls,0);

  await page.locator('#goal-file').setInputFiles({name:'goal.png',mimeType:'image/png',buffer:png});
  await page.locator('#imported-goals').waitFor({state:'visible'});
  await page.locator('#imported-goal').selectOption('1');
  await page.locator('#use-imported-goal').click();
  assert.equal(await messageInput.inputValue(),'Уточнить сроки по проектам.');assert.equal(imageCalls,1);

  await page.context().grantPermissions(['microphone']);
  await messageInput.fill('');
  await page.getByRole('button',{name:'Начать диктовку',exact:true}).click();
  await page.getByRole('button',{name:'Остановить запись и распознать',exact:true}).waitFor();
  await page.waitForTimeout(500);
  await page.getByRole('button',{name:'Остановить запись и распознать',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#message-input').value==='Подготовить отчёт до понедельника.');
  assert.equal(voiceCalls,2);assert.equal(calls,0);

  const assignee = page.getByLabel('Эта задача для подчинённого или для тебя?');
  await assignee.selectOption('subordinate');
  await page.reload();
  await assignee.waitFor();
  assert.equal(await assignee.inputValue(),'subordinate');
  await messageInput.fill('Сгенерируй изображение кота');await page.locator('#send-message').click();
  await page.locator('#message-error').waitFor({state:'visible'});
  assert.match(await page.locator('#message-error').innerText(),/Здесь можно проверить рабочую цель/);
  assert.equal(await page.locator('#messages .message-row').count(),0);

  async function send(text,answer){if(await assignee.isVisible()&&!await assignee.inputValue())await assignee.selectOption('self');await page.locator('#message-input').fill(text);await page.locator('#send-message').click();await page.waitForFunction(n=>document.querySelector('#answer-count').textContent.replace(/\u00a0/g,' ')===`Ответы тренера: ${n}`,answer);}
  await page.locator('#message-input').fill('Хочу быстрее отвечать клиентам');
  await page.locator('#send-message').click();
  await smartReviewStarted.promise;
  assert.equal(await page.locator('#messages .message-row.character').count(),0);
  finishSmartReview.resolve();
  await page.locator('#messages .message-row.character').first().waitFor();
  assert(await assignee.isHidden());
  await page.reload();await page.locator('#chat-view').waitFor({state:'visible'});assert.match(await page.locator('#messages').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),/Хочу быстрее отвечать клиентам/);
  assert.equal(await page.locator('.message-row.user .message-text').first().textContent(),'Хочу быстрее отвечать клиентам');
  assert((await page.locator('.message-row.character .message-text').first().evaluate(node=>node.textContent.replace(/\u00a0/g,' '))).startsWith('Привет! Давай без воды, по делу!'));assert.equal(await page.locator('.message-row.character .message-text strong').first().evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Привет!');
  const finishConversation = page.locator('#finish-conversation');
  assert.equal(await page.locator('#chat-guide [data-letter="S"]').getAttribute('class'),'smart-guide-item smart-met');assert.equal(await page.locator('#chat-guide .smart-open').count(),4);assert(await finishConversation.isHidden());
  assert.equal(await page.locator('#chat-guide .criterion-status:visible').count(),5);
  const measurableCriterion = page.locator('#chat-guide [data-letter="M"]');
  assert.match(await measurableCriterion.locator('.criterion-reason').innerText(),/проверить\s+скорость\s+ответа/);
  assert.equal((await measurableCriterion.locator('.criterion-recommendation').innerText()).replace(/\u00a0/g,' '),'Рекомендация: Укажи максимальное время ответа клиенту.');
  assert.equal(await page.locator('#chat-guide .smart-open .criterion-recommendation:visible').count(),4);
  assert.equal(await page.locator('#chat-guide .smart-met .criterion-recommendation:visible').count(),0);
  assert.equal(await messageInput.getAttribute('placeholder'),'Вставь свой последний ответ и дополни формулировку');
  const coachClosing = page.locator('.message-row.character .feedback-paragraph').last();
  assert.match(await coachClosing.evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),/Нажми «Вставить мой последний ответ» и дополни формулировку/);
  await insertAnswer.click();
  assert.equal(await messageInput.inputValue(),'Хочу быстрее отвечать клиентам');
  await page.keyboard.type('!');
  assert.equal(await messageInput.inputValue(),'Хочу быстрее отвечать клиентам!');
  await insertAnswer.click();
  assert.equal(await messageInput.inputValue(),'Хочу быстрее отвечать клиентам!');
  await send('Сократить время ответа до двух часов',2);await finishConversation.waitFor({state:'visible'});
  assert.equal(await page.getByRole('button',{name:'Продолжить улучшать формулировку',exact:true}).count(),0);
  assert(await messageInput.isVisible());
  assert(await page.locator('#finish-conversation').isEnabled());
  assert.equal(await page.getByText('Продолжишь улучшать формулировку или закончишь разговор?',{exact:true}).count(),0);
  assert.equal(await page.locator('#chat-guide .smart-met').count(),2);
  assert(await measurableCriterion.locator('.criterion-recommendation').isHidden());
  assert((await page.locator('.message-row.character .message-text').nth(1).evaluate(node=>node.textContent.replace(/\u00a0/g,' '))).startsWith('Что хорошо:'));assert.equal(await page.locator('.message-row.character .message-text').nth(1).locator('strong').first().evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),'Что хорошо:');
  await auditTypography(page,'chat');
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'outputs/smart-goal-2026-12-02/criteria-desktop.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert(await page.locator('#employee-top-name').isVisible());
  await employeeProfile.locator('summary').click();
  await employeeProfile.locator('dd[data-progress-topic=smart]').filter({hasText:/^0$/}).waitFor();
  assert(await employeeProfile.locator('.employee-progress').evaluate(node=>{
    const box=node.getBoundingClientRect();
    return box.left>=0 && box.right<=innerWidth;
  }));
  await page.keyboard.press('Escape');
  const insertBox = await insertAnswer.boundingBox(), finishBox = await finishConversation.boundingBox();
  assert(insertBox && finishBox && insertBox.x + insertBox.width <= finishBox.x && Math.abs(insertBox.y - finishBox.y) < 1);
  await page.screenshot({path:'outputs/smart-goal-2026-12-02/criteria-mobile.png',fullPage:true,animations:'disabled'});await page.setViewportSize({width:1440,height:1050});
  await send('До конца месяца сократить среднее время ответа до двух рабочих часов',3);
  await insertAnswer.click();
  assert(await messageInput.evaluate(node => document.activeElement === node));
  assert.equal(await messageInput.inputValue(),'До конца месяца сократить среднее время ответа до двух рабочих часов');
  assert(await page.locator('#finish-conversation').isVisible());
  await send('Проверять новые обращения каждый час',4);
  assert.equal(await page.locator('#chat-complete').count(),0);assert(await page.locator('#rating-section').isHidden());assert.equal(app.stats.report().totals.completed,0);await page.locator('#finish-conversation').click();
  const historyPanel=page.locator('.sidebar #exercise-history');
  const historyShortcut=page.getByRole('button',{name:'История тренировок',exact:true});
  assert(await historyPanel.isHidden());
  await historyShortcut.waitFor();
  assert.equal(await historyShortcut.innerText(),'!');
  assert(await historyShortcut.evaluate(shortcut=>{
    const training=document.getElementById('new-training');
    const [shortcutBounds,trainingBounds]=[shortcut,training].map(button=>button.getBoundingClientRect());
    const [shortcutStyle,trainingStyle]=[shortcut,training].map(button=>getComputedStyle(button));
    return shortcutBounds.width===shortcutBounds.height &&
      shortcutBounds.width===trainingBounds.width && shortcutBounds.height===trainingBounds.height &&
      shortcutStyle.backgroundColor===trainingStyle.backgroundColor && shortcutStyle.borderRadius===trainingStyle.borderRadius;
  }));
  await historyShortcut.click();
  assert(await historyShortcut.isHidden());
  const historyItem=historyPanel.locator('.exercise-history-item').filter({hasText:'Постановка задач по SMART'});
  await historyItem.waitFor();
  assert.match(await historyItem.innerText(),/ПРОЙДЕНО[\s\S]*Посмотреть диалог/);
  const completedTime=historyItem.locator('time');
  assert.match((await completedTime.innerText()).replace(/\s+/gu,' '),/\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2} МСК/);
  assert(Number.isFinite(Date.parse(await completedTime.getAttribute('datetime'))));
  assert.deepEqual(await historyItem.locator('.exercise-history-meta').evaluateAll(nodes=>
    nodes.map(node=>getComputedStyle(node).fontSize)),['11px','11px']);
  await page.setViewportSize({width:390,height:844});
  await historyPanel.waitFor({state:'hidden'});
  await page.waitForFunction(()=>['new-training','history-shortcut'].every(id=>{
    const {width,height}=document.getElementById(id).getBoundingClientRect();
    return width>0 && width===height;
  }));
  await historyShortcut.click();
  assert(await historyShortcut.isHidden());
  assert(await historyPanel.evaluate(node=>{
    const box=node.getBoundingClientRect();
    return box.left>=0 && box.right<=innerWidth;
  }));
  await historyItem.click();
  const savedResult=page.locator('#exercise-result');
  const archivedDialogue=savedResult.getByRole('region',{name:'История диалога'});
  const archivedUser=archivedDialogue.locator('.message-row.user .message-text');
  await archivedUser.last().waitFor();
  assert.equal(await archivedUser.count(),4);
  assert.equal(await archivedDialogue.locator('.message-row.character').count(),4);
  assert.match((await archivedUser.nth(2).innerText()).replace(/\s+/gu,' '),/До конца месяца сократить среднее время ответа до двух рабочих часов/);
  assert.match((await archivedUser.last().innerText()).replace(/\s+/gu,' '),/Проверять новые обращения каждый час/);
  await savedResult.getByRole('button',{name:'Закрыть'}).click();
  await savedResult.waitFor({state:'hidden'});
  await sidebarToggle.click();
  assert(await historyPanel.isHidden());
  assert(await historyShortcut.isVisible());
  await page.setViewportSize({width:1440,height:1050});
  await page.locator('#rating-section').waitFor({state:'visible'});assert(await page.locator('#message-form').isHidden());assert.equal(calls,4);
  const localRecords=await page.evaluate(()=>Object.entries(localStorage).filter(([key])=>key.startsWith('nt-history-v1:')).map(([,value])=>value));
  assert(localRecords.length>0 && localRecords.every(value=>!value.includes('Проверять новые обращения')));
  const wipedHistory=route=>route.fulfill({json:{items:[]}});
  const missingResult=route=>route.fulfill({status:404,json:{error:'Тренировка не найдена'}});
  await page.route('**/api/account/history',wipedHistory);
  await page.route('**/api/account/history/*',missingResult);
  await page.reload();
  await page.locator('#rating-section').waitFor({state:'visible'});
  await historyShortcut.click();
  await historyItem.click();
  await archivedDialogue.locator('.message-row.character').last().waitFor();
  assert.equal(await archivedUser.count(),4);
  assert.match(await savedResult.innerText(),/Проверять новые обращения каждый\sчас/);
  await savedResult.getByRole('button',{name:'Закрыть'}).click();
  await sidebarToggle.click();
  await page.unroute('**/api/account/history',wipedHistory);
  await page.unroute('**/api/account/history/*',missingResult);
  await employeeProfile.locator('summary').click();
  await employeeProfile.locator('dd[data-progress-topic=smart]').filter({hasText:/^1$/}).waitFor();
  await page.keyboard.press('Escape');
  assert(await insertAnswer.isHidden());
  await auditTypography(page,'survey');
  assert.equal(await page.locator('#chat-complete,#completion-text,#another-goal').count(),0);
  assert.equal(await page.locator('#rating-form fieldset').count(),3);
  for (const legend of await page.locator('#rating-form legend').allTextContents()) assert.match(legend,/\*$/);
  const wishes = page.locator('#rating-improvement');
  assert(await wishes.isVisible());
  assert.equal(await wishes.evaluate(field=>field.required),false);
  const anotherGoal = page.locator('#another-goal-after-rating');
  const returnToSkills = page.getByRole('button',{name:'Практиковать другой навык',exact:true});
  const saveRating = page.locator('#save-rating');
  assert(await anotherGoal.isHidden() && await returnToSkills.isHidden());
  await saveRating.click();
  await page.getByText('Ответь на все обязательные вопросы, отмеченные *.',{exact:true}).waitFor();
  assert(await page.locator('input[name="recommendation"]').first().evaluate(input=>input.validity.valueMissing));
  for (const button of [anotherGoal,returnToSkills]) {
    await button.click();
    const dialog=page.getByRole('dialog',{name:'Заполни опрос'});
    await dialog.getByRole('button',{name:'Ответить'}).click();
    await dialog.waitFor({state:'hidden'});
  }
  assert.equal(app.stats.report().totals.ratings,0);
  await page.locator('#recommendation-scores label').first().click();
  await page.locator('#satisfaction-scores label').nth(3).click();
  await page.locator('#ease-scores label').last().click();
  await wishes.fill('Добавь больше примеров.');
  assert(await anotherGoal.isVisible() && await returnToSkills.isVisible());
  await page.route('**/api/smart/ratings/*',route=>route.fulfill({status:503,json:{error:'Временная ошибка сохранения.'}}),{times:1});
  await saveRating.click();
  await page.getByText('Временная ошибка сохранения.',{exact:true}).waitFor();
  assert(await anotherGoal.isVisible() && await returnToSkills.isVisible());
  await saveRating.click();await page.getByText('Спасибо! Ответы сохранены.',{exact:true}).waitFor();
  assert(await anotherGoal.isVisible() && await returnToSkills.isVisible() && await saveRating.isHidden());
  assert.deepEqual(await Promise.all(['#another-goal-after-rating','#topics-after-rating'].map(buttonBackground)),[
    'rgb(237, 244, 248)','rgb(35, 70, 93)'
  ]);
  await page.locator('#ease-scores label').first().click();
  assert(await anotherGoal.isVisible() && await returnToSkills.isVisible() && await saveRating.isVisible());
  await page.reload();
  await page.getByText('Анкета сохранена.',{exact:true}).waitFor();
  assert(await page.locator('input[name="recommendation"][value="0"]').isChecked());
  assert(await page.locator('input[name="satisfaction"][value="4"]').isChecked());
  assert(await page.locator('input[name="ease"][value="5"]').isChecked());
  assert.equal(await wishes.inputValue(),'Добавь больше примеров.');
  assert(await anotherGoal.isVisible() && await returnToSkills.isVisible() && await saveRating.isHidden());
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'outputs/smart-goal-2026-12-02/chat-desktop.png',fullPage:true,animations:'disabled'});
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'outputs/smart-goal-2026-12-02/chat-mobile.png',fullPage:true,animations:'disabled'});
  assert.equal(await page.locator('.sidebar').evaluate(n=>Math.round(n.getBoundingClientRect().width)),64);
  assert(await page.locator('#nav-statistics').isHidden());
  const statisticsPage = await context.newPage();
  await statisticsPage.setViewportSize({width:390,height:844});
  await statisticsPage.goto(new URL('/#/admin',page.url()).href);
  await statisticsPage.getByRole('heading',{name:'Посмотреть успеваемость'}).waitFor();
  assert(await statisticsPage.locator('#statistics-status').isHidden());
  assert.equal(await statisticsPage.locator('#statistics-login p').count(),0);
  assert.equal(await statisticsPage.locator('#statistics-title').innerText(),'Статистика упражнений');
  await statisticsPage.locator('#statistics-code').fill('wrong');await statisticsPage.locator('#statistics-login button').click();await statisticsPage.waitForFunction(()=>document.querySelector('#statistics-status').textContent.replace(/\u00a0/g,' ').includes('не подошел'));
  await statisticsPage.locator('#statistics-code').fill(analyticsCode(secret));await statisticsPage.locator('#statistics-login button').click();await statisticsPage.locator('#statistics-content').waitFor({state:'visible'});
  const overview=statisticsPage.getByRole('region',{name:'Сводная аналитика'});
  const siteVisits=statisticsPage.locator('#site-visits');
  const visitsSummary=siteVisits.locator('summary');
  const visits=siteVisits.locator('#site-visits-rows tr');
  const visitsButton=siteVisits.locator('#site-visits-export-reset');
  assert.equal(await siteVisits.evaluate(node=>node.open),false);
  assert(await visitsButton.isHidden());
  assert(await siteVisits.evaluate(node=>{
    const metrics=document.getElementById('statistics-totals');
    return Boolean(metrics.compareDocumentPosition(node)&Node.DOCUMENT_POSITION_FOLLOWING);
  }));
  await visitsSummary.click();
  await visitsButton.waitFor();
  assert(await siteVisits.evaluate(node=>{
    const button=node.querySelector('#site-visits-export-reset').getBoundingClientRect();
    const table=node.querySelector('.stats-table-wrap').getBoundingClientRect();
    return button.top-table.bottom>=16;
  }));
  assert.equal(await overview.locator('#analytics-exercise-rows tr').count(),6);
  assert.deepEqual(await overview.locator('#analytics-exercise-rows tr').first().locator('td').allTextContents(),['1','1']);
  assert.deepEqual((await overview.locator('#analytics-rating-rows dd').allTextContents()).map(text=>text.replace(/\u00a0/g,' ')),['-','-','0 / 10']);
  assert.match(await overview.locator('#analytics-nps').textContent(),/100$/);
  assert.deepEqual(await overview.locator('#analytics-nps-groups dd').allTextContents(),['0','0','1']);
  assert.equal(await overview.locator('.analytics-grid').evaluate(node=>getComputedStyle(node).gridTemplateColumns.split(' ').length),1);
  assert.equal(await statisticsPage.locator('#performance-rows tr').count(),3);
  assert(Number(await statisticsPage.locator('#performance-rows tr').last().locator('td').last().innerText())>0);
  for(const name of ['exercise-time','people','suggestions']) {
    const details=statisticsPage.locator(`[data-statistics-section="${name}"]`);
    assert.equal(await details.locator('tbody tr, .employee-suggestion').count(),0);
    await details.locator('summary').click();
    await details.locator('[data-statistics-data]').waitFor();
  }
  const timing = statisticsPage.locator('#exercise-time-table tbody');
  assert.match(await timing.locator('th[scope="rowgroup"]').innerText(),/Петров\sИван/);
  assert.equal(await timing.locator('tr').count(),7);
  assert.deepEqual((await timing.locator('th[scope="row"]').allTextContents()).map(title=>title.replace(/\u00a0/g,' ')),[
    'Постановка задач','Обратная связь','Управление временем','Целеполагание','Улучшение рабочих процессов','Делегирование','Всего'
  ]);
  assert.match(await timing.locator('td').first().innerText(),/\d+\sс$/);
  const period=statisticsPage.locator('#statistics-period');
  const positionsMatch=()=>period.evaluate(select=>{
    const text=select.parentElement.querySelector('#statistics-period-text').getBoundingClientRect();
    const arrow=select.parentElement.querySelector('.period-select-arrow').getBoundingClientRect();
    const expected=(text.right+select.getBoundingClientRect().right)/2;
    return Math.abs(arrow.left+arrow.width/2-expected)<1;
  });
  assert(await positionsMatch());
  await period.selectOption('7');
  assert(await positionsMatch());
  await period.selectOption('all');
  await statisticsPage.locator('[data-statistics-section="people"] [data-statistics-data]').waitFor();
  await statisticsPage.locator('[data-statistics-section="suggestions"] [data-statistics-data]').waitFor();
  await visitsButton.waitFor();
  assert.equal(await siteVisits.evaluate(node=>node.open),true);
  assert.match(await statisticsPage.locator('#statistics-rows').evaluate(node=>node.textContent.replace(/\u00a0/g,' ')),/Петров Иван/);assert.equal(app.stats.report().totals.ratings,1);assert.equal(app.stats.report().totals.completed,1);
  assert.equal((await statisticsPage.locator('.employee-suggestion-text').innerText()).replace(/\s+/gu,' ').trim(),'Добавь больше примеров.');
  await auditTypography(statisticsPage,'statistics');
  const download=statisticsPage.waitForEvent('download');await statisticsPage.locator('#statistics-excel').click();await (await download).saveAs('outputs/smart-goal-2026-12-02/statistics.xlsx');
  assert.equal(await visits.filter({hasText:'Зотов Максим'}).count(),0);
  assert((await visits.locator('td:last-child').allTextContents()).every(count=>Number(count)>0));
  assert.equal(await visits.filter({hasText:'Петров Иван Сергеевич'}).locator('td').last().innerText(),'1');
  const visitExport=statisticsPage.waitForEvent('download');
  statisticsPage.once('dialog',dialog=>dialog.accept());
  await visitsButton.click();
  assert.equal((await visitExport).suggestedFilename(),'site-visits.xlsx');
  await statisticsPage.getByText('Excel скачан. Статистика посещений сброшена.').waitFor();
  await siteVisits.getByText('После последнего сброса входов пока нет.').waitFor();
  assert.equal(await visits.count(),0);
  assert.equal(app.stats.report().totals.ratings,1);
  assert.equal(await statisticsPage.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await statisticsPage.screenshot({path:'outputs/smart-goal-2026-12-02/statistics-mobile.png',fullPage:true,animations:'disabled'});
  await statisticsPage.setViewportSize({width:1440,height:1050});await statisticsPage.screenshot({path:'outputs/smart-goal-2026-12-02/statistics-desktop.png',fullPage:true,animations:'disabled'});
  await statisticsPage.reload();
  await statisticsPage.locator('#statistics-content').waitFor({state:'visible'});
  assert(await visitsButton.isHidden());
  await statisticsPage.close();
  await page.setViewportSize({width:1440,height:1050});
  await returnToSkills.click();
  await page.locator('#topics-view').waitFor({state:'visible'});
  await page.locator('#enter-smart').click();
  await messageInput.waitFor({state:'visible'});
  assert.equal(await messageInput.getAttribute('placeholder'),'Какую рабочую цель ты хочешь поставить?');
  await send('Моя корректная рабочая цель',1);
  await page.locator('#rating-section').waitFor({state:'visible'});
  assert.equal(await page.locator('#chat-guide .smart-met').count(),5);
  assert(await messageInput.isHidden());
  assert(await page.locator('#finish-conversation').isHidden());
  await page.locator('#recommendation-scores label').last().click();
  await page.locator('#satisfaction-scores label').last().click();
  await page.locator('#ease-scores label').last().click();
  await saveRating.click();
  await anotherGoal.click();await messageInput.waitFor({state:'visible'});
  assert(await steps.isVisible());assert.equal(calls,5);
  const reportCards=page.locator('#chat-guide [data-letter]');
  const statusTexts=async()=>(await reportCards.locator('.criterion-status').allTextContents())
    .map(status=>status.replace(/\u00a0/g,' '));
  const coachMessages=page.locator('.message-row.character .message-text');
  await messageInput.fill('Черновик для проверки перезагрузки.');
  await page.reload();
  await messageInput.waitFor({state:'visible'});
  assert.equal(await messageInput.inputValue(),'Черновик для проверки перезагрузки.');
  await send(reportDraft,1);
  assert.deepEqual(await reportCards.evaluateAll(cards=>cards.map(card=>card.dataset.letter)),['S','M','A','R','T']);
  assert.deepEqual(await statusTexts(),['Частично выполнен','Пропущен','Нужно доработать','Нужно доработать','Выполнен']);
  assert.equal(await page.locator('#chat-guide .practice-partial').count(),1);
  assert.equal(await page.locator('#chat-guide .smart-open').count(),4);
  assert.equal(await page.locator('#chat-guide [data-letter="T"].smart-met').count(),1);
  assert.equal(await page.locator('#chat-guide .smart-open .criterion-recommendation:visible').count(),4);
  assert((await coachMessages.first().textContent()).replace(/\u00a0/g,' ').startsWith('Привет! Давай без воды, по делу!'));
  assert(await insertAnswer.isVisible() && await finishConversation.isHidden());
  await insertAnswer.click();
  assert.equal(await messageInput.inputValue(),reportDraft);

  await send(reportRevision,2);
  assert.deepEqual(await statusTexts(),Array(5).fill('Соответствует'));
  assert.equal(await page.locator('#chat-guide .smart-met').count(),5);
  assert.equal(await page.locator('#chat-guide .criterion-recommendation:visible').count(),0);
  const finalFeedback=(await coachMessages.nth(1).textContent()).replace(/\u00a0/g,' ');
  assert(finalFeedback.startsWith('Что хорошо:'));
  assert.match(finalFeedback,/Цель сформулирована корректно по SMART\. Дорабатывать её дальше не требуется\./);
  assert.doesNotMatch(finalFeedback,/Привет!|Что стоит доработать/);
  assert(await finishConversation.isHidden());
  assert(await page.locator('#rating-section').isVisible());
  assert.equal(reportRequests.length,2);
  assert(reportRequests.every(({name,instruction})=>name==='trainer_smart' && instruction.startsWith(fixtureMethodology+'\n\n')));
  const [firstRequest,secondRequest]=reportRequests.map(request=>request.input);
  assert.deepEqual(firstRequest,{answerNumber:1,history:[{role:'user',text:reportDraft}]});
  assert.equal(secondRequest.answerNumber,2);
  assert.deepEqual(secondRequest.history.map(message=>message.role),['user','assistant','user']);
  assert.deepEqual(secondRequest.history[1].criteria,reportCriteria);
  assert.equal(secondRequest.history[2].text,reportRevision);

  const member={fullName:'Петров Иван Сергеевич'};
  await saveRequiredSurvey(page);
  const beforeTransfer=app.stats.practiceCheckpoints(member,'browser');
  assert.equal(beforeTransfer.smart.ready,false);
  app.stats.db.prepare("UPDATE trainings SET finished_at=? WHERE employee_id=? AND status='completed'")
    .run(Date.now()-4*86400000,app.stats.identity(member,'browser').id);
  await page.reload();
  await page.getByRole('button',{name:'Выбор навыка'}).click();
  assert.equal(app.stats.practiceCheckpoints(member,'browser').smart.ready,true);
  assert.equal(await page.locator('#practice-checkpoints').count(),0);
  const restoreTransfer = async topic => {
    await page.evaluate(async topic=>{
      const {csrf}=await fetch('/api/auth/status').then(response=>response.json());
      const smart=topic==='smart';
      const endpoint=smart?'/api/smart/sessions':'/api/skills/sessions';
      const response=await fetch(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},
        body:JSON.stringify({topic,transfer:true})
      });
      if (!response.ok) throw new Error('Не удалось создать тестовый кейс');
      const {id}=await response.json();
      sessionStorage.setItem(smart?'nt-current-session':'nt-current-skill',id);
      history.pushState({trainerView:smart?'chat':'skill',trainerDepth:1},'',smart?'#/smart':'#/exercise/'+topic);
    },topic);
    await page.reload();
  };
  await restoreTransfer('smart');
  await page.locator('#smart-practice-case').waitFor();
  assert(await page.locator('#chat-guide').isHidden());
  await send('Обработать заявки быстрее к пятнице.',1);
  assert(await page.locator('#chat-guide').isVisible());
  app.stats.completeSkill({id:'older-time-plan',topic:'time',employee:member,progressOwner:'browser',createdAt:Date.now()-4*86400000});
  app.stats.db.prepare('UPDATE skill_completions SET finished_at=? WHERE id=?').run(Date.now()-4*86400000,'older-time-plan');
  await finishConversation.click();
  await page.locator('#practice-comparison').waitFor();
  assert.match((await page.locator('#practice-comparison').innerText()).replace(/\u00a0/g,' '),/Первая попытка на новом кейсе/);
  assert.equal(app.stats.practiceCheckpoints(member,'browser').smart.completed,true);
  await saveRequiredSurvey(page);
  await page.getByRole('button',{name:'Выбор навыка'}).click();
  await restoreTransfer('time');
  await page.locator('#skill-practice-case').waitFor();
  assert(await page.locator('#time-guide').isHidden());
  await page.locator('#skill-message').fill('День: ответить на заявку. Неделя: согласовать договор. Месяц: проверить запуск процесса.');
  await page.locator('#skill-submit').click();
  await page.locator('#time-guide').waitFor();
  await page.locator('#skill-finish').click();
  await page.locator('#practice-comparison').waitFor();
  assert.equal(app.stats.practiceCheckpoints(member,'browser').time.completed,true);
  await saveRequiredSurvey(page);

  const resetPage=await context.newPage();
  await resetPage.goto(new URL('/#/admin',page.url()).href);
  const clearHistory=resetPage.getByRole('button',{name:'Очистить историю'});
  await clearHistory.waitFor();
  const previousTourReset=app.stats.introTourReset();
  resetPage.once('dialog',dialog=>dialog.dismiss());
  await clearHistory.click();
  assert.equal(app.stats.introTourReset(),previousTourReset);
  resetPage.once('dialog',dialog=>dialog.accept());
  await clearHistory.click();
  await resetPage.getByText('Вся история и статистика очищены.').waitFor();
  assert.notEqual(app.stats.introTourReset(),previousTourReset);
  await resetPage.close();
  await page.locator('#sign-out').click();await page.locator('#login-view').waitFor({state:'visible'});assert.equal(app.smartTrainer.sessions.size,0);
  await page.locator('#login-full-name').fill('Иван Петров');
  await page.locator('#login-submit').click();
  await tourDialog.waitFor();
  assert.match(await tourDialog.locator('#intro-tour-step').innerText(),/Шаг 1 из\s6/);
  assert(await page.locator('#history-shortcut').isHidden());
  await skipTour.click();
  await page.reload();
  await page.locator('#topics-view').waitFor();
  assert(await tourDialog.isHidden());
  assert.deepEqual(errors,[]);const result={desktop:true,mobile:true,topicSelection:true,independentCriteriaColors:true,choicesAfterTwo:true,moreThanThreeAnswers:true,explicitFinish:true,earlyCompletion:true,reload:true,loginWithoutJobProfile:true,logout:true,oldBlocksAbsent:true,starsSaved:true,freeAnswerSaved:true,freeAnswerInAdmin:true,adminGate:true,excelDownload:true,canonicalName:true,errors,paidApiCalls:0};
  await writeFile('outputs/smart-goal-2026-12-02/browser-verification.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));
}finally{await browser.close();app.server.closeAllConnections();await new Promise(r=>app.server.close(r));await rm(promptDirectory,{recursive:true,force:true});}
