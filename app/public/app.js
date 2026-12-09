import {createApi} from '/api.js?v=trainer-complete-1';
import {startTypography} from '/typography.js';
import {accountPortrait,alternatePortrait,avatarGender,portraitFiles} from '/avatars.js';
import {createComposerInputs} from '/composer-inputs.js';
import {makeHistoryCache} from '/history-cache.js';
const $=id=>document.getElementById(id);
const initialGoalPlaceholder = $('message-input').placeholder;
let skillUI;
const state={csrf:'',session:null,busy:false,employee:null,connection:null,pending:null,hosted:false};
let firstScreenObserver,lcp,firstScreenSent=false;
function performanceSample(kind,duration,generation=state.statisticsGeneration) {
  const milliseconds=Math.round(duration);
  if (!state.csrf || !generation || !Number.isSafeInteger(milliseconds) || milliseconds<0 || milliseconds>180_000) return;
  void fetch('/api/account/performance',{
    method:'POST',keepalive:true,credentials:'same-origin',
    headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},body:JSON.stringify({kind,milliseconds,generation})
  }).catch(()=>{});
}
if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('largest-contentful-paint')) {
  firstScreenObserver=new PerformanceObserver(list=>{lcp=list.getEntries().at(-1)?.startTime ?? lcp;});
  firstScreenObserver.observe({type:'largest-contentful-paint',buffered:true});
}
function reportFirstScreen() {
  if (firstScreenSent || !firstScreenObserver || !state.csrf) return;
  lcp=firstScreenObserver.takeRecords().at(-1)?.startTime ?? lcp;
  if (lcp==null) return;
  firstScreenSent=true;
  firstScreenObserver.disconnect();
  performanceSample('first-screen',lcp);
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)reportFirstScreen();});
window.addEventListener('pagehide',reportFirstScreen);
document.addEventListener('pointerdown',reportFirstScreen,{capture:true});
document.addEventListener('keydown',reportFirstScreen,{capture:true});
async function trainerRequest(path,data) {
  const started=performance.now();
  const generation=state.statisticsGeneration;
  const result=await api(path,data);
  performanceSample('trainer-turn',performance.now()-started,generation);
  return result;
}
let draftOwner;
const draftKey = scope => 'nt-draft-v1:'+draftOwner+':'+scope;
const recoveryKey = () => 'nt-update-draft:'+draftOwner;
const draftLabels = {
  'message-input':'Ответ по SMART', 'skill-context':'Рабочая ситуация', 'skill-message':'Ответ на упражнение',
  'time-day':'План на день', 'time-week':'План на неделю', 'time-month':'План на месяц'
};
function renderRecoveredDraft() {
  const panel=$('recovered-draft');
  const container=$('recovered-draft-fields');
  const recovered=[];
  if (draftOwner) {
    try {
      const scopes=JSON.parse(sessionStorage.getItem(recoveryKey())) || [];
      for (const scope of scopes) {
        const values=JSON.parse(sessionStorage.getItem(draftKey(scope)));
        for (const [fieldId,value] of Object.entries(values || {})) {
          if (!Object.hasOwn(draftLabels,fieldId) || typeof value!=='string' || !value) continue;
          const field=el('textarea');
          field.readOnly=true;
          field.rows=3;
          field.value=value;
          const label=el('label','',draftLabels[fieldId]);
          label.append(field);
          recovered.push(label);
        }
      }
    } catch {}
  }
  container.replaceChildren(...recovered);
  if (panel.hidden && recovered.length) panel.firstElementChild.open=true;
  panel.hidden=!recovered.length;
  if (panel.hidden) panel.firstElementChild.open=false;
}
const drafts = {
  save(scope,fields,keepForRecovery=false) {
    const values=Object.fromEntries(fields.filter(field=>!field.closest('[hidden]')&&field.value).map(field=>[field.id,field.value]));
    const hasText=Object.keys(values).length>0;
    if (!draftOwner || !scope) return !hasText;
    try {
      if (hasText) sessionStorage.setItem(draftKey(scope),JSON.stringify(values));
      else sessionStorage.removeItem(draftKey(scope));
      if (keepForRecovery && hasText) {
        const scopes=JSON.parse(sessionStorage.getItem(recoveryKey())) || [];
        if (!scopes.includes(scope)) sessionStorage.setItem(recoveryKey(),JSON.stringify([...scopes,scope]));
      }
      return true;
    } catch {
      return !hasText;
    }
  },
  restore(scope,fields) {
    if (!draftOwner || !scope) return;
    try {
      const values=JSON.parse(sessionStorage.getItem(draftKey(scope)));
      for (const field of fields) if (typeof values?.[field.id]==='string'&&!field.value) field.value=values[field.id].slice(0,field.maxLength);
      const scopes=JSON.parse(sessionStorage.getItem(recoveryKey())) || [];
      if (scopes.includes(scope)) {
        sessionStorage.setItem(recoveryKey(),JSON.stringify(scopes.filter(saved=>saved!==scope)));
        renderRecoveredDraft();
      }
    } catch {}
  },
  clear(scope) {
    if (!draftOwner || !scope) return;
    try {sessionStorage.removeItem(draftKey(scope));} catch {}
  }
};
const smartAssignee=$('smart-assignee');
const smartFields=[$('message-input'),smartAssignee];
const smartDraftScope=()=>state.session && (state.session.answers===0 ? 'smart:first:'+Boolean(state.session.practiceCase) : 'smart:'+state.session.id+':'+state.session.answers);
for (const field of smartFields) field.addEventListener('input',()=>drafts.save(smartDraftScope(),smartFields));
function saveDraftForUpdate() {
  if (!$('chat-view').hidden) return drafts.save(smartDraftScope(),smartFields,true);
  if (!$('skill-view').hidden && skillUI) return skillUI.saveDraftForUpdate();
  return true;
}
let activeSince;
function trackVisibleVisit() {
  activeSince = state.employee && !document.hidden ? performance.now() : undefined;
}
function reportSiteActivity() {
  if (activeSince===undefined) return Promise.resolve();
  const elapsed = Math.min(30_000,Math.max(0,Math.round(performance.now()-activeSince)));
  activeSince = undefined;
  return fetch('/api/account/activity',{
    method:'POST',keepalive:true,credentials:'same-origin',
    headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},body:JSON.stringify({elapsed})
  }).catch(()=>{});
}
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) void reportSiteActivity();
  else trackVisibleVisit();
});
window.addEventListener('pagehide',()=>void reportSiteActivity());
window.addEventListener('pageshow',trackVisibleVisit);
setInterval(()=>{
  if (activeSince===undefined) return;
  void reportSiteActivity();
  trackVisibleVisit();
},20_000);
const workspaceUI=null;
const narrowSidebar=matchMedia('(max-width:960px)');
const employeeProfile = $('employee-profile');
const employeeContact = $('employee-contact');
const exerciseHistory = $('exercise-history');
const historyShortcut = $('history-shortcut');
const resultDialog = $('exercise-result');
const exerciseTitles = {
  smart:'Постановка задач по SMART', feedback:'Обратная связь', time:'Управление временем',
  goals:'Целеполагание', pdca:'Улучшение рабочих процессов', delegation:'Делегирование'
};
let adminContactEmail = '';
let historyCache = null;
let historyGeneration;
function validateHistoryGeneration(remote) {
  if (!remote?.generation || remote.generation===historyGeneration) return true;
  historyCache=null;
  historyGeneration=remote.generation;
  return false;
}
const el=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,7500);}
const trainerRoutes = {topics:'#/skills',chat:'#/smart',skill:'#/exercise',statistics:'#/admin',survey:'#/survey'};
function replaceNavigation(view,depth=0) {
  history.replaceState({trainerView:view,trainerDepth:depth},'',trainerRoutes[view]);
}
function enterTrainerView(view,topic) {
  if (!history.state?.trainerView) replaceNavigation('topics');
  const {trainerView,trainerDepth} = history.state;
  if (trainerView===view) return false;
  const address = topic ? trainerRoutes[view]+'/'+topic : trainerRoutes[view];
  history.pushState({trainerView:view,trainerDepth:trainerDepth+1},'',address);
  return true;
}
function showView(name,record=true){
  if (record && blockRatingNavigation()) return;
  if (record) {
    if (!history.state?.trainerView) replaceNavigation('topics');
    const {trainerView,trainerDepth} = history.state;
    if (name==='topics' && trainerView!=='topics' && trainerDepth>0) {
      history.go(-trainerDepth);
      return;
    }
    enterTrainerView(name);
  }
  refreshBrandAvatar();
  employeeProfile.open=false;
  document.querySelector('main').dataset.view=name;
  for (const id of ['topics','chat','statistics','skill','survey']) $(id+'-view').hidden=name!==id;
  if (name==='topics') renderRecoveredDraft();
  $('nav-statistics').setAttribute('aria-current',name==='statistics'?'page':'false');
  $('new-training').classList.toggle('active',name!=='statistics');
  const label=name==='topics'?'':name==='survey'?'Опрос':name==='statistics'?'Статистика':name==='skill'?skillUI.title():'Постановка задач по SMART';
  $('breadcrumb-current').textContent=label;
  $('breadcrumb-current').hidden=!label;
  document.body.classList.remove('sidebar-mobile-open');
  syncSidebarToggle();
  window.scrollTo({top:0});
  if (name==='chat') composerInputs.sync();
  else composerInputs.reset();
  skillUI?.syncMedia(name==='skill');
}
function newTraining(){if(state.busy||blockRatingNavigation())return;state.session=null;state.pending=null;skillUI?.clear();sessionStorage.removeItem('nt-current-session');$('message-input').value='';showView('topics');}
const api=createApi({getCsrf:()=>state.csrf,setCsrf:value=>state.csrf=value,onExpired:({login,message})=>{
  saveDraftForUpdate();
  state.pending=null;sessionStorage.removeItem('nt-current-session');if(login){codeScreen(false);showLogin(message);}else{state.session=null;replaceNavigation('topics',history.state?.trainerDepth);showView('topics',false);}toast(message);
}});
const composerInputs = createComposerInputs({api, activeSession:() =>
  !state.busy && !state.session?.complete && !$('chat-view').hidden && !$('message-form').hidden ? state.session?.id : null
});
function portrait(src){const img=el('img');img.src=src;img.alt='';img.width=48;img.height=48;return img;}
function renderEmployeeProfile(employee) {
  employeeProfile.open = false;
  employeeProfile.hidden = !employee;
  historyCache = null;
  exerciseHistory.hidden = true;
  historyShortcut.hidden = true;
  $('exercise-history-items').replaceChildren();
  if (resultDialog.open) resultDialog.close();
  $('topbar-brand').hidden = Boolean(employee);
  $('employee-progress-counts').hidden = $('employee-progress-status').hidden = true;
  employeeContact.hidden = true;
  adminContactEmail = '';
  const fullName = employee?.fullName?.trim() || '';
  const name = fullName ? fullName.split(/\s+/).slice(0,2) : [];
  $('employee-top-name').textContent = fullName;
  employeeProfile.querySelector('summary').setAttribute('aria-label',fullName ? 'Личный кабинет. '+fullName : 'Личный кабинет');
  const avatar = $('employee-top-avatar');
  const gender = avatarGender(employee?.fullName,employee?.gender);
  if (gender) avatar.replaceChildren(portrait(accountPortrait(employee.fullName,gender)));
  else avatar.textContent = name.map(word => word[0]).join('').toLocaleUpperCase('ru');
}

let progressRequest = 0;
let profileOpenedByHover = false;
let profileCloseTimer;
const profileSummary = employeeProfile.querySelector('summary');
profileSummary.addEventListener('pointerenter',event=>{
  if (event.pointerType !== 'mouse' || employeeProfile.open) return;
  profileOpenedByHover = true;
  employeeProfile.open = true;
});
profileSummary.addEventListener('click',event=>{
  if (!profileOpenedByHover || !employeeProfile.open || event.detail === 0) return;
  event.preventDefault();
  profileOpenedByHover = false;
});
employeeProfile.addEventListener('pointerleave',()=>{
  if (!profileOpenedByHover) return;
  profileCloseTimer = setTimeout(()=>{
    if (profileOpenedByHover) employeeProfile.open = false;
  },200);
});
employeeProfile.addEventListener('pointerenter',()=>clearTimeout(profileCloseTimer));
employeeProfile.addEventListener('toggle',async()=>{
  if (!employeeProfile.open) {
    clearTimeout(profileCloseTimer);
    profileOpenedByHover = false;
    return;
  }
  if (!state.employee) return;
  const employee = state.employee;
  const request = ++progressRequest;
  const counts = $('employee-progress-counts');
  const status = $('employee-progress-status');
  counts.hidden = true;
  employeeContact.hidden = true;
  status.hidden = false;
  status.textContent = 'Загружаем статистику…';
  try {
    const {completed,adminEmail} = await api('account/progress');
    if (state.employee !== employee || request !== progressRequest || !employeeProfile.open) return;
    for (const counter of counts.querySelectorAll('dd[data-progress-topic]')) {
      counter.textContent = completed[counter.dataset.progressTopic];
    }
    counts.hidden = false;
    adminContactEmail = adminEmail || '';
    employeeContact.hidden = !adminContactEmail;
    status.hidden = true;
  } catch (error) {
    if (state.employee === employee && request === progressRequest && employeeProfile.open) status.textContent = error.message;
  }
});
$('copy-admin-email').addEventListener('click',async()=>{
  const email = adminContactEmail;
  if (!email) return;
  try {
    await navigator.clipboard.writeText(email);
    toast('E-mail администратора скопирован.');
  } catch {
    toast('Не удалось скопировать. E-mail администратора: '+email);
  }
});
document.addEventListener('click',event=>{
  if (resultDialog.open || introTour.open) return;
  if (employeeProfile.open && !employeeProfile.contains(event.target)) employeeProfile.open = false;
});
document.addEventListener('keydown',event=>{
  if (event.key === 'Escape' && employeeProfile.open && !resultDialog.open && !introTour.open) {
    employeeProfile.open = false;
    employeeProfile.querySelector('summary').focus();
  }
});
let historyRequest = 0;
function exerciseInsight(entries,topic) {
  const attempts=entries.filter(entry=>entry.topic===topic);
  if (attempts.length<2) return '';
  const assessed=attempts.map(entry=>entry.firstAssessment).filter(assessment=>assessment?.length);
  if (assessed.length<2) return 'Для подсказки нужны оценки первых ответов хотя бы в двух тренировках.';
  const counts=new Map();
  for (const assessment of assessed) {
    for (const {key,label,level} of assessment) {
      if (level==='complete') continue;
      const count=counts.get(key) || {label,total:0,missing:0};
      count.total++;
      if (level==='missing') count.missing++;
      counts.set(key,count);
    }
  }
  const [first,second]=[...counts.values()].sort((a,b)=>b.total-a.total || b.missing-a.missing);
  if (!first) return 'В первых ответах все критерии были выполнены. Сохраняй этот подход.';
  const atTop=second?.total!==first.total;
  const kind=first.missing===first.total ? 'пропускался' : 'требовал доработки';
  const intro=atTop ? 'В первых ответах чаще всего '+kind+' критерий' : 'В первых ответах один из частых пробелов - критерий';
  return `${intro} «${first.label}»: ${first.total} из ${assessed.length} тренировок. Обрати на него внимание в следующий раз.`;
}
async function loadExerciseHistory() {
  if (!state.employee) return;
  const request = ++historyRequest;
  const employee = state.employee;
  const items = $('exercise-history-items');
  const status = $('exercise-history-status');
  const isCurrent = () => employee === state.employee && request === historyRequest;
  if (!items.childElementCount) {
    status.hidden = false;
    status.textContent = 'Загружаем историю…';
  }
  try {
    const cache = historyCache;
    const [remote,cached] = await Promise.allSettled([api('account/history'),cache?.list()]);
    if (!isCurrent()) return;
    const entries = new Map((validateHistoryGeneration(remote.value)?cached.value ?? []:[]).map(item=>[
      item.id,{id:item.id,topic:item.topic,finishedAt:item.finishedAt,firstAssessment:item.result?.firstAssessment}
    ]));
    for (const item of remote.value?.items ?? []) entries.set(item.id,{...entries.get(item.id),...item});
    if (remote.status==='rejected' && !entries.size) throw remote.reason;
    const sorted = [...entries.values()].sort((a,b)=>(b.finishedAt ?? b.startedAt ?? 0)-(a.finishedAt ?? a.startedAt ?? 0));
    const insights=new Map(Object.keys(exerciseTitles).map(topic=>[topic,exerciseInsight(sorted,topic)]));
    items.replaceChildren();
    for (const {id,topic,finishedAt} of sorted) {
      if (!Object.hasOwn(exerciseTitles,topic)) continue;
      const item = el('li');
      const button = el('button','exercise-history-item');
      button.type = 'button';
      button.append(el('span','small-note exercise-history-meta','ПРОЙДЕНО'),el('strong','',exerciseTitles[topic]));
      if (Number.isFinite(finishedAt)) {
        const time=el('time','small-note exercise-history-meta',moscowDate.format(finishedAt)+' МСК');
        time.dateTime=new Date(finishedAt).toISOString();
        button.append(time);
      } else button.append(el('span','small-note exercise-history-meta','Дата завершения не сохранена'));
      button.append(el('span','small-note exercise-history-link','Посмотреть диалог'));
      button.onclick = () => openExerciseResult(id,topic,insights.get(topic));
      item.append(button);
      items.append(item);
    }
    status.hidden = Boolean(items.children.length);
    status.textContent = status.hidden ? '' : 'Завершённых тренировок пока нет.';
    syncSidebarToggle();
  } catch (error) {
    if (isCurrent()) {
      status.hidden = false;
      status.textContent = error.message;
    }
  }
}
async function rememberCompletion(entry) {
  if (entry?.result) await historyCache?.save(entry);
  void loadExerciseHistory();
}

let resultRequest = 0;
async function openExerciseResult(id,topic,insight) {
  const request = ++resultRequest;
  const status = $('exercise-result-status');
  const content = $('exercise-result-content');
  $('exercise-result-title').textContent = exerciseTitles[topic];
  status.textContent = 'Загружаем диалог…';
  content.replaceChildren();
  resultDialog.showModal();
  try {
    const cache = historyCache;
    let entry;
    try {
      entry = await api('account/history/'+encodeURIComponent(id));
    } catch (error) {
      const history=await api('account/history').catch(()=>null);
      if (!validateHistoryGeneration(history)) throw error;
      entry = await cache?.get(id);
      if (!entry || cache!==historyCache) throw error;
    }
    if (!resultDialog.open || request !== resultRequest) return;
    const {finishedAt,result} = entry;
    if (result) void cache?.save(entry);
    const completed = finishedAt ? 'Завершено '+new Intl.DateTimeFormat('ru',{dateStyle:'long',timeZone:'Europe/Moscow'}).format(finishedAt) : '';
    const fullDialogue=Boolean(result?.dialogue?.length);
    const note=fullDialogue ? '' : result ? 'В этой тренировке сохранился только итоговый разбор.' :
      'Сохранилась отметка о завершении тренировки. Текст ответа и разбор недоступны.';
    status.textContent=[completed,note].filter(Boolean).join('. ');
    if (insight) {
      const summary=el('aside','history-insight');
      summary.append(el('h3','','На что обратить внимание'),el('p','',insight));
      content.append(summary);
    }
    if (fullDialogue) {
      for (const message of result.dialogue) {
        if (message.role==='case') {
          const section=el('section','history-case');
          section.append(el('h3','',message.label),el('p','message-text',message.text));
          content.append(section);
        } else content.append(messageRow(message,message.label));
      }
    } else if (result) {
      for (const [heading,value] of [['Ситуация',result.context],['Твой ответ',result.submission],['Рекомендации тренера',result.review]]) {
        if (!value) continue;
        const section = el('section');
        section.append(el('h3','',heading),el('p','message-text',value));
        content.append(section);
      }
    }
  } catch (error) {
    if (resultDialog.open && request === resultRequest) status.textContent = error.message;
  }
}
function refreshBrandAvatar(){const previous=$('brand-avatar').firstElementChild?.getAttribute('src'),choices=portraitFiles.filter(src=>src!==previous),src=choices[Math.floor(Math.random()*choices.length)];$('brand-avatar').replaceChildren(portrait(src));$('app-favicon').href=src.replace('.webp','-favicon.webp');}
function busy(value){state.busy=value;document.body.classList.toggle('busy',value);$('message-input').disabled=value||!state.session;for(const id of ['insert-last-answer','new-training','another-goal-after-rating','topics-after-rating','enter-smart','breadcrumb-topics'])$(id).disabled=value;skillUI?.syncButtons();composerInputs.sync();$('send-message').textContent=value?'Тренер отвечает…':'Отправить';}
function acceptSession(session){state.session=session;sessionStorage.setItem('nt-current-session',session.id);}
const feedbackHeadings = /^(Открытие|Конкретика|Влияние|Решение|Поддержка|Приоритет для доработки|Цель|Вклад в приоритет|Ключевые результаты|Измеримость|Проверка прогресса|Результат|Полномочия|Ресурсы|Контрольная точка|Проверка понимания|Plan|Do|Check|Act):/;
function feedbackParagraph(block) {
  const paragraph = el('p','feedback-paragraph');
  const heading = block.match(feedbackHeadings)?.[0];
  if (heading) paragraph.append(el('strong','',heading),document.createTextNode(block.slice(heading.length)));
  else paragraph.textContent = block;
  return paragraph;
}
function messageText(message){const node=el('div','message-text');if(message.role==='user'){node.textContent=message.text;return node;}if(message.kind==='feedback-review'){node.append(...message.text.split(/\n{2,}/).map(feedbackParagraph));return node;}const headings=new Set(['Что хорошо:','Что стоит доработать:','Рекомендации:']);for(const [blockIndex,block]of message.text.split(/\n{2,}/).entries()){const paragraph=el('p','feedback-paragraph');for(const [i,line]of block.split('\n').entries()){if(i)paragraph.append(document.createTextNode('\n'));if(message.answer===1&&blockIndex===0&&i===0&&line.startsWith('Привет!'))paragraph.append(el('strong','','Привет!'),document.createTextNode(line.slice('Привет!'.length)));else paragraph.append(headings.has(line)?el('strong','',line):document.createTextNode(line));}node.append(paragraph);}return node;}
function chatPortraits() {
  const user = accountPortrait(state.employee?.fullName || 'Участник',state.employee?.gender);
  return {user, coach:alternatePortrait('Тренер',null,[user])};
}
function messageRow(message, label) {
  const user = message.role === 'user';
  const portraits = chatPortraits();
  const row = el('div','message-row '+(user ? 'user' : 'character'));
  const avatar = el('div','smart-message-avatar');
  avatar.append(portrait(user ? portraits.user : portraits.coach));
  const content = el('div','message-content');
  content.append(el('div','message-label',label || (user ? 'Ты' : `Твой Нейротренер · ответ ${message.answer}`)),messageText(message));
  row.append(avatar,content);
  return row;
}
function renderChat(){
  const session=state.session ?? {answers:0,history:[]};
  $('answer-count').textContent=`Ответы тренера: ${session.answers}`;
  $('person-avatar').replaceChildren(portrait(chatPortraits().coach));
  const box=$('messages');box.replaceChildren(...session.history.map(message => messageRow(message)));
  const solo=Boolean(session.practiceCase&&!session.answers);
  $('smart-layout').classList.toggle('practice-unassisted',solo);
  $('smart-layout').querySelector('.session-aside').hidden=solo;
  $('smart-regular-instructions').hidden=Boolean(session.practiceCase);
  $('smart-regular-guidance').hidden=Boolean(session.practiceCase);
  $('smart-practice-case').hidden=!session.practiceCase;
  $('smart-practice-case').querySelector('p').textContent=session.practiceCase||'';
  $('message-form').hidden = session.complete;
  $('smart-assignee-field').hidden = !!(session.practiceCase || session.answers || session.complete);
  smartAssignee.disabled = $('smart-assignee-field').hidden;
  $('chat-actions').hidden = session.complete || session.answers === 0;
  $('finish-conversation').hidden = session.complete || !session.canFinish;
  $('message-input').disabled = state.busy || !state.session;
  composerInputs.sync();
  $('message-input').placeholder = session.answers > 0
    ? 'Вставь свой последний ответ и дополни формулировку'
    : session.practiceCase?'Сформулируй задачу по условиям кейса.':initialGoalPlaceholder;
  renderCriteria(session.criteria);
  const survey = $('rating-section');
  $('smart-rating-anchor').after(survey);
  survey.hidden = !session.complete;
  if (session.complete) {
    showPracticeComparison(session.comparison);
    loadRating(session.id);
  }
}
function renderGuide(guide) {
  const box = $('chat-guide');
  box.replaceChildren();
  for (const item of guide) {
    const section = el('section','smart-guide-item');
    section.dataset.letter = item.letter;
    section.append(el('h3','',`${item.letter} - ${item.name}`),el('p','criterion-definition',item.text));
    const recommendation = el('p','criterion-recommendation');
    recommendation.hidden = true;
    recommendation.append(el('strong','','Рекомендация:'), document.createTextNode(' '), el('span'));
    const status = el('strong','criterion-status');
    status.hidden = true;
    section.append(status, el('p','criterion-reason'), recommendation);
    box.append(section);
  }
}
function renderCriteria(criteria, guide = $('chat-guide')) {
  for (const section of guide.children) {
    const item = criteria?.[section.dataset.letter];
    section.classList.toggle('smart-met',item?.met === true);
    section.classList.toggle('smart-open',item?.met === false);
    section.classList.toggle('practice-partial',item?.level==='partial');
    const status = section.querySelector('.criterion-status');
    status.hidden = !item;
    status.textContent = !item ? '' :
      ({missing:'Пропущен',partial:'Частично выполнен',complete:'Выполнен'}[item.level] || (item.met ? 'Соответствует' : 'Нужно доработать'));
    section.querySelector('.criterion-reason').textContent = item?.reason || '';
    const recommendation = section.querySelector('.criterion-recommendation');
    const advice = item?.met === false ? item.recommendation : '';
    recommendation.hidden = !advice;
    recommendation.querySelector('span').textContent = advice || '';
  }
}
const introTour = $('intro-tour');
const introTourVeil = $('intro-tour-veil');
function profileTourDescription(employee) {
  const gender = avatarGender(employee?.fullName,employee?.gender);
  const progress = gender === 'female' ? 'сколько тренировок ты завершила' :
    gender === 'male' ? 'сколько тренировок ты завершил' : 'сколько у тебя завершённых тренировок';
  return `Нажми на имя или аватар справа вверху,\nчтобы открыть личный кабинет. Там видно, ${progress}. Если хочешь задать вопрос, нажми «Написать администратору».\nЕго e-mail скопируется.`;
}

const introSteps = [
  {title:'Пожалуйста, ознакомься с проектом и навигацией.', description:'Твой Нейротренер помогает отрабатывать рабочие навыки на своих ситуациях и получать рекомендации.', navigation:'В следующих шагах покажем, как выбрать упражнение, посмотреть статистику и найти историю тренировок.'},
  {target:'.topic-card.smart', narrowTarget:'#enter-smart', offsetFromCenter:true, title:'Как открыть упражнение?', description:'На экране «Выбор навыка» нажми на карточку нужного упражнения. Например,\nчтобы потренироваться ставить задачи по SMART,\nнажми «Поставить задачу».'},
  {target:'#breadcrumb-topics', example:true, title:'Как вернуться к выбору навыка?', description:'Внутри любой тренировки нажми «Выбор навыка» вверху, чтобы вернуться к списку упражнений.'},
  {target:'#employee-profile > summary', extra:'.employee-progress', preview:'profile', title:'Где моя статистика?', description:profileTourDescription},
  {target:'.sidebar', extra:'#sidebar-toggle', preview:'history', title:'Как посмотреть полный диалог?', description:'Разверни левую панель стрелкой и найди нужную тренировку в истории. Нажми «Посмотреть диалог», чтобы прочитать все свои ответы и реплики тренера.\n\nПосле нескольких тренировок по одному упражнению в истории появятся подсказки о частых ошибках и рекомендации, что улучшить.'},
  {target:'#sign-out', preview:'signout', title:'Как выйти из Нейротренера?', description:'Разверни левую панель стрелкой и нажми «Выйти» внизу.'}
];
let introStep = 0;
let introTarget;
let introExtra;
let introPreview;
const introSpotlightObserver = new ResizeObserver(positionIntroSpotlight);

function positionIntroSpotlight() {
  if (!introTour.open || !introTarget) return;
  let {left,top,right,bottom}=introTarget.getBoundingClientRect();
  if (introExtra) {
    const extra = introExtra.getBoundingClientRect();
    left = Math.min(left,extra.left);
    top = Math.min(top,extra.top);
    right = Math.max(right,extra.right);
    bottom = Math.max(bottom,extra.bottom);
  }
  const padding = 8;
  for (const [edge,value] of Object.entries({
    left:Math.max(0,left-padding), top:Math.max(0,top-padding),
    right:Math.min(innerWidth,right+padding), bottom:Math.min(innerHeight,bottom+padding)
  })) introTourVeil.style.setProperty('--intro-'+edge,`${value}px`);
  const dialogHeight = introTour.offsetHeight;
  const centeredTop = (innerHeight-dialogHeight)/2;
  const dialogLeft = (innerWidth-introTour.offsetWidth)/2;
  const overlapsCenter = left < innerWidth-dialogLeft+padding && right > dialogLeft-padding &&
    top < centeredTop+dialogHeight+padding && bottom > centeredTop-padding;
  let offset = 0;
  let horizontalOffset = 0;
  if (introPreview === 'history' && overlapsCenter) {
    const gap = 16;
    const nextLeft = right+gap;
    if (nextLeft+introTour.offsetWidth <= innerWidth-gap) {
      horizontalOffset = nextLeft-dialogLeft;
    } else {
      const historyBottom = $('exercise-history-title').getBoundingClientRect().bottom;
      const signOutTop = $('sign-out').getBoundingClientRect().top;
      const lastTop = Math.max(4,signOutTop-dialogHeight-gap);
      offset = Math.min(Math.max(centeredTop,historyBottom+gap),lastTop)-centeredTop;
    }
  } else if (introSteps[introStep].offsetFromCenter || overlapsCenter) {
    const gap = 16;
    const above = Math.min(centeredTop-48,top-gap-dialogHeight);
    const below = Math.max(centeredTop+48,bottom+gap);
    const lastTop = innerHeight-dialogHeight-gap;
    const canPlaceAbove = above >= gap;
    const canPlaceBelow = below <= lastTop;
    if (canPlaceAbove && (!canPlaceBelow || centeredTop-above < below-centeredTop)) {
      offset = above-centeredTop;
    } else if (canPlaceBelow) {
      offset = below-centeredTop;
    } else {
      offset = (top > innerHeight-bottom ? 4 : Math.max(0,innerHeight-dialogHeight-4))-centeredTop;
    }
  }
  introTour.style.setProperty('--intro-dialog-horizontal-offset',`${horizontalOffset}px`);
  introTour.style.setProperty('--intro-dialog-offset',`${offset}px`);
}

function setSidebarExpanded(expanded) {
  const classes = document.body.classList;
  classes.toggle('sidebar-collapsed',!expanded || narrowSidebar.matches);
  classes.toggle('sidebar-mobile-open',expanded && narrowSidebar.matches);
  syncSidebarToggle();
}

function closeIntroPreview() {
  introSpotlightObserver.disconnect();
  introTarget?.classList.remove('intro-tour-target');
  if (introPreview === 'profile') employeeProfile.open = false;
  if (introPreview === 'history' || introPreview === 'signout') setSidebarExpanded(false);
  introTarget = introExtra = introPreview = null;
}

function showIntroStep() {
  closeIntroPreview();
  const {target,narrowTarget,extra,preview,example,title,description,navigation} = introSteps[introStep];
  const last = introStep === introSteps.length - 1;
  document.body.classList.add('intro-tour-active');
  introPreview = preview;
  if (preview === 'profile') {
    profileOpenedByHover = false;
    employeeProfile.open = true;
  }
  if (preview === 'history' || preview === 'signout') setSidebarExpanded(true);
  const selector = narrowSidebar.matches && narrowTarget ? narrowTarget : target;
  introTarget = selector ? document.querySelector(selector) : null;
  introExtra = extra ? document.querySelector(extra) : null;
  introTour.classList.toggle('intro-tour-overview',!target);
  introTarget?.classList.add('intro-tour-target');
  introTarget?.scrollIntoView({block:'nearest',behavior:'instant'});
  $('intro-tour-step').textContent = `Шаг ${introStep + 1} из ${introSteps.length}`;
  $('intro-tour-title').textContent = title;
  $('intro-tour-copy').textContent = typeof description === 'function' ? description(state.employee) : description;
  $('intro-tour-navigation').textContent = navigation || '';
  $('intro-tour-navigation').hidden = !navigation;
  $('intro-tour-once').hidden = Boolean(target);
  $('intro-tour-example').hidden = !example;
  $('intro-tour-next').textContent = last ? 'Понятно' : 'Далее';
  if (!introTour.open) {
    introTour.showModal();
    window.addEventListener('scroll',positionIntroSpotlight,{passive:true});
    window.addEventListener('resize',positionIntroSpotlight);
  }
  if (introTarget) introSpotlightObserver.observe(introTarget);
  if (introExtra) introSpotlightObserver.observe(introExtra);
  positionIntroSpotlight();
  introTourVeil.hidden = !introTarget;
  $('intro-tour-title').focus({preventScroll:true});
}

$('intro-tour-next').onclick = () => {
  if (introStep === introSteps.length - 1) introTour.close();
  else {
    introStep++;
    showIntroStep();
  }
};
$('intro-tour-skip').onclick = () => introTour.close();
introTour.addEventListener('close',()=>{
  introTourVeil.hidden = true;
  introTour.style.removeProperty('--intro-dialog-horizontal-offset');
  introTour.style.removeProperty('--intro-dialog-offset');
  window.removeEventListener('scroll',positionIntroSpotlight);
  window.removeEventListener('resize',positionIntroSpotlight);
  closeIntroPreview();
  document.body.classList.remove('intro-tour-active');
  $('enter-smart').focus({preventScroll:true});
});

async function claimIntroTour(key,revision) {
  const storageKey = `nt-intro-tour:${revision}:${key}`;
  let seenReset = null;
  try { seenReset = localStorage.getItem(storageKey); } catch {}
  try {
    const {show,reset} = await api('account/intro-tour',{revision,seenReset});
    if (typeof reset === 'string') {
      try { localStorage.setItem(storageKey,reset); } catch {}
    }
    return show;
  } catch {
    return false;
  }
}

async function restoreTrainerView(view,record=false) {
  if (view==='statistics') {
    await openStatistics(record);
    return true;
  }
  if (view==='skill') return Boolean(await skillUI?.restore(record,()=>record || history.state?.trainerView===view));
  if (view!=='chat') {
    showView('topics',false);
    return true;
  }
  const saved = sessionStorage.getItem('nt-current-session');
  if (saved && state.session?.id!==saved) {
    try {
      const session = await api('smart/sessions/'+saved);
      if (!record && history.state?.trainerView!==view) return true;
      acceptSession(session);
    } catch (error) {
      sessionStorage.removeItem('nt-current-session');
      toast(error.message);
      return false;
    }
  }
  if (!saved && state.connection?.configured) return false;
  renderChat();
  showView(view,record);
  drafts.restore(smartDraftScope(),smartFields);
  return true;
}

window.addEventListener('popstate',async()=>{
  if (!$('login-view').hidden || document.body.classList.contains('auth-checking')) return;
  if (blockRatingNavigation()) {
    history.pushState(activeRating.navigation.state,'',activeRating.navigation.url);
    return;
  }
  const entry = history.state;
  const view = entry?.trainerView || 'topics';
  if (!await restoreTrainerView(view) && history.state?.trainerView===view) {
    replaceNavigation('topics',entry.trainerDepth);
    showView('topics',false);
  }
});

async function init(){
  document.body.classList.add('auth-checking');
  $('nav-statistics').hidden=true;
  let showTour = false;
  try{
    const access=await api('auth/status');state.csrf=access.csrf;state.statisticsGeneration=access.statisticsGeneration;state.employee=access.employee;configureLogin(access);
    trackVisibleVisit();
    if(access.required&&!access.employee){showLogin(access.configured?'':'Список сотрудников ещё не загружен. Обратись к организатору.');$('login-submit').disabled=!access.configured;return;}
    $('login-view').hidden=true;document.body.classList.remove('auth-locked');
    $('sign-out').hidden = !access.employee;
    renderEmployeeProfile(access.employee);
    const catalog=await api('bootstrap');state.csrf=catalog.csrf;state.connection=catalog.connection;state.hosted=Boolean(catalog.hosting.managed);state.statistics=catalog.statistics;renderGuide(catalog.guide);
    $('nav-statistics').hidden=!catalog.statistics.showMenu;
    draftOwner=catalog.introTourKey || (access.required?null:'local');
    historyCache = await makeHistoryCache(catalog.introTourKey,catalog.historyCacheKey).catch(()=>null);
    historyGeneration = catalog.statistics.generation;
    if (catalog.skillProgress && !skillUI) {
      const {createSkillPractice} = await import('/skill-practice.js?v=deploy-refresh-1');
      skillUI = createSkillPractice({api, $, el, show:showView, enter:enterTrainerView, loading:busy, isBusy:()=>state.busy, toast, messageRow, renderCriteria, showSkillRating, onComplete:rememberCompletion,drafts,trainerRequest});
    }
    skillUI?.updateProgress(catalog.skillProgress);
    $('settings-open').hidden=state.hosted;$('connection-caption').textContent=state.connection.configured?'Подключено':'Нужен ключ';
    const notice = $('smart-connection-notice');
    notice.hidden = state.connection.configured;
    notice.textContent = state.connection.configured ? '' : 'Тренер пока не подключён. ' + (state.hosted ? 'Обратись к организатору.' : 'Добавь ключ в настройках ИИ.');
    const entry = history.state;
    const view = entry?.trainerView || (location.hash===trainerRoutes.statistics ? 'statistics' : 'topics');
    if (!entry?.trainerView) replaceNavigation('topics');
    showView('topics',false);
    if (exerciseHistory.hidden) void loadExerciseHistory();
    const pending = catalog.pendingSurvey;
    if (pending) {
      const currentKey=pending.scope==='smart'?'nt-current-session':'nt-current-skill';
      const currentView=pending.scope==='smart'?'chat':'skill';
      const restored=view===currentView && sessionStorage.getItem(currentKey)===pending.id && await restoreTrainerView(view);
      if (!restored) showPendingSurvey(pending);
      $('rating-title').focus();
    } else if (!await restoreTrainerView(view,!entry?.trainerView)) {
      replaceNavigation('topics',history.state?.trainerDepth);
      showView('topics',false);
    }
    if (catalog.introTourKey && !state.session && !$('topics-view').hidden) {
      showTour = await claimIntroTour(catalog.introTourKey,catalog.introTourRevision);
    }
  }catch(error){showLogin(error.message);}
  finally{$('access-loading').hidden=true;document.body.classList.remove('auth-checking');}
  if (showTour && !$('topics-view').hidden && $('login-view').hidden) {
    introStep = 0;
    showIntroStep();
  }
}
async function openSmart(transfer=false) {
  if (state.busy || blockRatingNavigation()) return;
  const entered = enterTrainerView('chat');
  busy(true);
  try {
    if (state.connection?.configured) {
      const session = await api('smart/sessions', transfer===true?{transfer:true}:{});
      if (history.state?.trainerView!=='chat') return;
      acceptSession(session);
    } else {
      state.session = null;
      sessionStorage.removeItem('nt-current-session');
    }
    skillUI?.clear();
    state.pending = null;
    $('message-input').value = '';
    smartAssignee.value = '';
    $('message-error').hidden = true;
    renderChat();
    showView('chat');
    drafts.restore(smartDraftScope(),smartFields);
    $('chat-view').querySelector('h1').focus({preventScroll:true});
  } catch (error) {
    if (entered && history.state?.trainerView==='chat') showView('topics');
    toast(error.message);
  } finally {
    busy(false);
  }
}
$('message-form').onsubmit=async event=>{
  event.preventDefault();if(state.busy||!state.session||composerInputs.isPending())return;const message=$('message-input').value.trim();if(!message)return;
  const assignee=smartAssignee.disabled ? undefined : smartAssignee.value;
  const requestId=state.pending?.message===message&&state.pending.assignee===assignee?state.pending.requestId:crypto.randomUUID();state.pending={message,assignee,requestId};busy(true);$('message-error').hidden=true;
  const scope=smartDraftScope();
  try{
    const updated=await trainerRequest(`smart/sessions/${state.session.id}/turn`,{message,assignee,requestId});
    drafts.clear(scope);state.pending=null;$('message-input').value='';
    if (updated.complete) await presentCompletedSmart(updated);
    else {acceptSession(updated);composerInputs.reset();renderChat();}
  }
  catch(error){$('message-error').textContent=error.message;$('message-error').hidden=false;toast(error.message);}
  finally{busy(false);if(state.session&&!state.session.complete)$('message-input').focus();}
};
document.addEventListener('keydown',event=>{
  if (event.defaultPrevented || event.key!=='Enter' || event.shiftKey || event.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey ||
      !event.target.matches('#message-form textarea, #skill-form textarea, #rating-form textarea')) return;
  event.preventDefault();
  const form=event.target.form;
  const submit=form.querySelector('button[type="submit"]:not([hidden]):enabled');
  if (submit && !event.repeat) form.requestSubmit(submit);
});
$('insert-last-answer').onclick = () => {
  const session = state.session;
  const lastAnswer = session?.history.findLast(message => message.role === 'user');
  if (state.busy || session?.complete || !lastAnswer) return;

  const input = $('message-input');
  if (!input.value) input.value = lastAnswer.text;
  drafts.save(smartDraftScope(),smartFields);
  if (input.value !== lastAnswer.text) toast('В поле уже есть черновик. Можешь продолжить его редактировать.');
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
};
$('new-training').onclick=newTraining;
$('another-goal-after-rating').onclick=()=>{
  if (blockRatingNavigation()) return;
  if (activeRating?.scope==='smart') return openSmart();
  return activeRating?.topic ? skillUI?.start(activeRating.topic) : skillUI?.restart();
};
$('topics-after-rating').onclick = newTraining;
$('enter-smart').onclick=openSmart;
$('breadcrumb-topics').onclick=()=>showView('topics');
document.querySelector('.sidebar .brand').addEventListener('click',event=>{
  if (blockRatingNavigation()) event.preventDefault();
});
async function presentCompletedSmart(finished) {
  acceptSession(finished);
  if (finished.skillProgress) skillUI?.updateProgress(finished.skillProgress);
  composerInputs.reset();
  renderChat();
  $('rating-title').focus();
  await rememberCompletion(finished.historyEntry);
}
$('finish-conversation').onclick = async () => {
  if ($('finish-conversation').disabled) return;
  busy(true);
  try {
    const finished = await api(`smart/sessions/${state.session.id}/finish`, {});
    drafts.clear(smartDraftScope());
    await presentCompletedSmart(finished);
  } catch (error) {
    toast(error.message);
  } finally {
    busy(false);
  }
};
function syncSidebarToggle() {
  const classes = document.body.classList;
  const expanded = narrowSidebar.matches ? classes.contains('sidebar-mobile-open') : !classes.contains('sidebar-collapsed');
  const toggle = $('sidebar-toggle');
  const label = expanded ? 'Свернуть меню' : 'Развернуть меню';
  toggle.classList.toggle('is-collapsed',!expanded);
  toggle.setAttribute('aria-expanded',String(expanded));
  toggle.setAttribute('aria-label',label);
  toggle.title = label;
  const showHistory = expanded && !employeeProfile.hidden;
  historyShortcut.hidden = expanded || employeeProfile.hidden || !$('exercise-history-items').childElementCount;
  if (exerciseHistory.hidden === showHistory) {
    exerciseHistory.hidden = !showHistory;
    if (showHistory) void loadExerciseHistory();
  }
}
$('sidebar-toggle').onclick=()=>{
  document.body.classList.toggle(narrowSidebar.matches ? 'sidebar-mobile-open' : 'sidebar-collapsed');
  syncSidebarToggle();
};
historyShortcut.onclick=()=>{
  setSidebarExpanded(true);
  $('sidebar-toggle').focus();
};
narrowSidebar.addEventListener('change',()=>{
  if (introTour.open && introSteps[introStep].narrowTarget) showIntroStep();
  if (introPreview === 'history' || introPreview === 'signout') {
    setSidebarExpanded(true);
    positionIntroSpotlight();
    return;
  }
  document.body.classList.remove('sidebar-mobile-open');
  syncSidebarToggle();
});
$('settings-open').onclick=()=>{for(const [id,value]of [['api-base',state.connection.base],['api-model',state.connection.model],['api-style',state.connection.style]])$(id).value=value;$('api-key').value='';$('settings-dialog').showModal();};
$('settings-close').onclick=()=>{$('settings-dialog').close();};
$('settings-form').onsubmit=async event=>{event.preventDefault();try{await api('settings',{base:$('api-base').value,model:$('api-model').value,style:$('api-style').value,...($('api-key').value?{key:$('api-key').value}:{})});$('settings-dialog').close();await init();}catch(error){$('connection-result').textContent=error.message;}};
$('test-connection').onclick=async()=>{const button=$('test-connection');button.disabled=true;try{await api('connection',{});$('connection-result').textContent='Соединение работает.';}catch(error){$('connection-result').textContent=error.message;}finally{button.disabled=false;}};

function showLogin(message=''){
  activeSince = undefined;
  state.employee = null;
  $('nav-statistics').hidden = true;
  draftOwner = null;
  workspaceUI?.lock();
  renderEmployeeProfile(null);
  refreshBrandAvatar();
  const choices=[...portraitFiles];for(let i=choices.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[choices[i],choices[j]]=[choices[j],choices[i]];}
  $('login-avatars').replaceChildren(...choices.slice(0,3).map((src,i)=>{const img=portrait(src);img.style.setProperty('--avatar-delay',i*100+'ms');return img;}));
  document.body.classList.add('auth-locked','sidebar-collapsed');
  document.body.classList.remove('auth-checking','sidebar-mobile-open');
  syncSidebarToggle();
  $('access-loading').hidden=true;$('login-view').hidden=false;$('login-message').textContent=message;
}
let waitingForCode=false,resendTimer;
function configureLogin(access){
  const codes=Boolean(access.codeVerification);
  for(const step of ['delivery','code'])document.querySelector('[data-login-step="'+step+'"]').hidden=!codes;
  document.querySelector('[data-login-step="access"]').hidden=codes;
  if(!codes){waitingForCode=false;clearInterval(resendTimer);$('login-code-fields').hidden=true;$('login-code').required=false;$('login-full-name').readOnly=false;}
  $('login-submit').textContent=codes?'Продолжить':'Войти';
}
function codeScreen(active){
  waitingForCode=active;$('login-code-fields').hidden=!active;$('login-full-name').readOnly=active;
  $('login-code').required=active;$('login-code').value='';$('login-submit').textContent=active?'Войти в тренажер':'Продолжить';
  renderCodeDigits(false);$('otp-entry').classList.remove('invalid','verifying','accepted');
  document.querySelectorAll('[data-login-step]').forEach(node=>{if(node.dataset.loginStep===(active?'code':'name'))node.setAttribute('aria-current','step');else node.removeAttribute('aria-current');});if(active)$('login-code').focus();else{clearInterval(resendTimer);$('login-full-name').focus();}
}
function resendCountdown(seconds=60){
  clearInterval(resendTimer);const button=$('login-resend');let left=seconds;
  const render=()=>{button.disabled=left>0;button.textContent=left>0?`Отправить снова через ${left} с`:'Отправить код снова';};
  render();resendTimer=setInterval(()=>{left--;render();if(left<=0)clearInterval(resendTimer);},1000);
}
$('login-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=$('login-submit');button.disabled=true;$('login-message').classList.remove('error');$('login-message').textContent=waitingForCode?'Проверяем код…':'Проверяем ФИО…';
  const loginStarted=performance.now();
  $('otp-entry').classList.remove('invalid');$('otp-entry').classList.toggle('verifying',waitingForCode);
  try{const result=await api(waitingForCode?'auth/verify':'auth/login',waitingForCode?{code:$('login-code').value.trim()}:{fullName:$('login-full-name').value.trim()});if(result.verificationRequired){codeScreen(true);resendCountdown(result.resendAfter);$('login-message').textContent=result.message;return;}if(waitingForCode){$('otp-entry').classList.remove('verifying');$('otp-entry').classList.add('accepted');if(!matchMedia('(prefers-reduced-motion: reduce)').matches)await new Promise(resolve=>setTimeout(resolve,180));}state.csrf=result.csrf;sessionStorage.removeItem('nt-current-session');state.session=null;$('login-full-name').value='';codeScreen(false);replaceNavigation('topics');await init();if(!$('topics-view').hidden)requestAnimationFrame(()=>performanceSample('login-to-skills',performance.now()-loginStarted));}
  catch(error){$('login-message').classList.add('error');$('login-message').textContent=error.message;if(waitingForCode)$('otp-entry').classList.add('invalid');}
  finally{button.disabled=false;$('otp-entry').classList.remove('verifying');}
});

function cleanCode(value){return value.normalize('NFKC').replace(/[^0-9]/g,'').slice(0,6);}
function renderCodeDigits(animate=true){
  const input=$('login-code'),value=cleanCode(input.value);if(value!==input.value)input.value=value;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  for(const [i,cell]of [...$('otp-cells').children].entries()){
    const digit=value[i]||'',changed=cell.textContent!==digit;
    cell.classList.toggle('filled',Boolean(digit));cell.classList.toggle('active',i===Math.min(input.selectionStart??value.length,5));
    if(changed){cell.replaceChildren();if(digit){const node=el('span','otp-digit',digit);cell.append(node);if(animate&&!reduced)node.animate([{transform:'translateY(22px) scale(.85)',opacity:0,filter:'blur(4px)'},{transform:'translateY(-3px) scale(1.03)',opacity:1,filter:'blur(0)'},{transform:'translateY(0) scale(1)',opacity:1}],{duration:340,easing:'cubic-bezier(.2,.75,.25,1)'});}}
  }
}
$('login-code').addEventListener('input',()=>{$('otp-entry').classList.remove('invalid');renderCodeDigits();});
for(const event of ['click','keyup','focus'])$('login-code').addEventListener(event,()=>renderCodeDigits(false));
$('login-code').addEventListener('paste',event=>{const text=event.clipboardData?.getData('text');if(text===undefined)return;event.preventDefault();$('login-code').value=cleanCode(text);$('login-code').setSelectionRange($('login-code').value.length,$('login-code').value.length);$('otp-entry').classList.remove('invalid');renderCodeDigits();});
$('login-change-name').addEventListener('click',()=>{codeScreen(false);$('login-message').textContent='Введите ФИО из списка сотрудников.';});
$('login-resend').addEventListener('click',async()=>{
  $('login-resend').disabled=true;
  try{const result=await api('auth/login',{fullName:$('login-full-name').value.trim()});$('login-message').textContent=result.message;$('login-code').value='';renderCodeDigits(false);$('otp-entry').classList.remove('invalid');resendCountdown(result.resendAfter);}
  catch(error){$('login-message').textContent=error.message;$('login-resend').disabled=false;}
});
$('sign-out').addEventListener('click',async()=>{
  if(blockRatingNavigation())return;
  if(state.busy)return toast('Дождитесь завершения ответа');
  composerInputs.reset();
  skillUI?.syncMedia(false);
  try{await reportSiteActivity();await api('auth/logout',{});sessionStorage.removeItem('nt-current-session');state.session=null;state.employee=null;skillUI?.clear();replaceNavigation('topics',history.state?.trainerDepth);await init();}
  catch(error){trackVisibleVisit();toast(error.message);}
});


const ratingForm = $('rating-form');
const ratingStatus = $('rating-status');
const ratingLeaveDialog = $('rating-leave-dialog');
$('rating-leave-return').onclick=()=>ratingLeaveDialog.close();
ratingLeaveDialog.addEventListener('close',()=>$('rating-title').focus());
function setRatingStatus(text,error=false) {
  ratingStatus.classList.toggle('rating-error',error);
  ratingStatus.textContent=text;
}
let activeRating;
let ratingEdited=false;
function blockRatingNavigation() {
  if (!activeRating || activeRating.saved || $('rating-section').closest('[hidden]')) return false;
  if (!ratingLeaveDialog.open) ratingLeaveDialog.showModal();
  return true;
}
const ratingScores=[['recommendation',0,10],['satisfaction',1,5],['ease',1,5]];
for (const [name,min,max] of ratingScores) {
  for (let value=min;value<=max;value++) {
    const option=el('label');
    const input=el('input');
    input.type='radio';
    input.name=name;
    input.value=String(value);
    input.required=true;
    input.setAttribute('aria-describedby',name+'-scale');
    option.append(input,el('span','',String(value)));
    $(name+'-scores').append(option);
  }
}
function showRatingNavigation(available) {
  if (activeRating) {
    activeRating.saved=available;
    if (available) activeRating.showActions=true;
  }
  const showActions = Boolean(activeRating?.showActions);
  $('rating-section').classList.toggle('rating-navigation-pending',showActions && !available);
  const retry = $('another-goal-after-rating');
  retry.textContent = activeRating?.scope === 'smart' ? 'Выбрать другую цель' : 'Попробовать ещё раз';
  $('rating-next-actions').hidden = !showActions;
  $('save-rating').hidden = available;
  $('rating-shortcuts').hidden = available;
}
function disableRatingFields(disabled) {
  for (const field of ratingForm.querySelectorAll('input[type="radio"], textarea')) field.disabled = disabled;
  $('save-rating').disabled=disabled;
}
function showPracticeComparison(comparison) {
  const node=$('practice-comparison');
  node.hidden=!comparison;
  node.textContent=comparison ? 'Первая попытка на новом кейсе - '+comparison.current.points+' из '+comparison.current.maximum+
    (comparison.baseline?' баллов. Первая попытка в тренировке - '+comparison.baseline.points+' из '+comparison.baseline.maximum+'.':' баллов.') : '';
}
function showSkillRating(id, focus, comparison) {
  const survey = $('rating-section');
  $('feedback-rating').append(survey);
  survey.hidden = false;
  showPracticeComparison(comparison);
  loadRating(id,'skills');
  if (focus) $('rating-title').focus();
}
function showPendingSurvey({id,scope,topic}) {
  const survey=$('rating-section');
  $('survey-exercise').textContent=exerciseTitles[topic] || 'Опрос по упражнению';
  $('survey-view').append(survey);
  survey.hidden=false;
  showPracticeComparison(null);
  replaceNavigation('survey',history.state?.trainerDepth);
  showView('survey',false);
  loadRating(id,scope,topic);
}
async function loadRating(id,scope='smart',topic) {
  const target = {id,scope,topic,navigation:{state:history.state,url:location.href}};
  activeRating = target;
  ratingEdited=false;
  ratingForm.reset();
  showRatingNavigation(false);
  disableRatingFields(true);
  setRatingStatus('Загружаем ответы…');
  try {
    const {rating} = await api(scope+'/ratings/'+id);
    if (activeRating !== target) return;
    setRatingStatus('');
    if (!rating) return;
    for (const [name] of ratingScores) ratingForm.elements[name].value=rating[name]==null ? '' : String(rating[name]);
    ratingForm.elements.improvement.value=rating.improvement || '';
    const complete=ratingScores.every(([name])=>rating[name]!=null);
    showRatingNavigation(complete);
    setRatingStatus(complete ? 'Анкета сохранена.' : 'Заполни недостающие оценки и сохрани ответы.');
  } catch (error) {
    if (activeRating === target) setRatingStatus(error.message,true);
  } finally {
    if (activeRating === target) disableRatingFields(false);
  }
}
ratingForm.oninput = () => {
  ratingEdited=true;
  showRatingNavigation(false);
  setRatingStatus('');
};
ratingForm.onsubmit = async event => {
  event.preventDefault();
  const target = activeRating;
  if (!target || $('rating-section').hidden || $('save-rating').hidden || $('save-rating').disabled) return;
  target.showActions=true;
  showRatingNavigation(false);
  const missing=ratingForm.querySelector('input[type="radio"]:invalid');
  if (missing) {
    setRatingStatus('Ответь на все обязательные вопросы, отмеченные *.',true);
    missing.focus({preventScroll:true});
    return;
  }
  const {id,scope} = target;
  const answers=Object.fromEntries(ratingScores.map(([name])=>[name,Number(ratingForm.elements[name].value)]));
  answers.improvement=ratingForm.elements.improvement.value.trim();
  disableRatingFields(true);
  setRatingStatus('Сохраняем…');
  try {
    const {pendingSurvey}=await api(scope+'/ratings/'+id, answers);
    if (activeRating !== target) return;
    ratingEdited=false;
    if (pendingSurvey) {
      showPendingSurvey(pendingSurvey);
      $('rating-title').focus();
      return;
    }
    showRatingNavigation(true);
    setRatingStatus('Спасибо! Ответы сохранены.');
    $('another-goal-after-rating').focus({preventScroll:true});
  } catch (error) {
    if (activeRating === target) setRatingStatus(error.message,true);
  } finally {
    if (activeRating === target) disableRatingFields(false);
  }
};
const metric=value=>value===null||value===undefined?'-':new Intl.NumberFormat('ru',{maximumFractionDigits:2}).format(value);
function formatDuration(milliseconds) {
  if (milliseconds == null) return '-';
  const seconds = Math.round(milliseconds/1000);
  const hours = Math.floor(seconds/3600);
  const minutes = Math.floor(seconds%3600/60);
  return [hours && hours+' ч', minutes && minutes+' мин', seconds%60+' с'].filter(Boolean).join(' ');
}
function renderExerciseTime(people) {
  const table = $('exercise-time-table');
  for (const body of [...table.tBodies]) body.remove();
  for (const person of people) {
    const body = el('tbody');
    const durations = Object.entries(exerciseTitles).map(([topic,title])=>[
      topic==='smart' ? 'Постановка задач' : title, person.byTopic[topic]
    ]);
    durations.push(['Всего',person.total]);
    for (const [title,duration] of durations) {
      const row = el('tr');
      if (!body.rows.length) {
        const name = el('th','',person.name);
        name.scope = 'rowgroup';
        name.rowSpan = durations.length;
        row.append(name);
      }
      const label = el('th','',title);
      label.scope = 'row';
      row.append(label,el('td','',formatDuration(duration)));
      body.append(row);
    }
    table.append(body);
  }
  $('exercise-time-table-wrap').hidden = !people.length;
  $('exercise-time-empty').hidden = Boolean(people.length);
}
const moscowDate = new Intl.DateTimeFormat('ru',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'});
function renderSiteVisits(people) {
  const rows = people.filter(person=>person.count>0).map(person=>{
    const row = el('tr');
    const name = el('th','',person.name);
    name.scope = 'row';
    row.append(name);
    for (const value of [person.lastAt==null?'-':moscowDate.format(person.lastAt),
      formatDuration(person.averageDuration),formatDuration(person.lastDuration),person.count]) {
      row.append(el('td','',String(value)));
    }
    return row;
  });
  $('site-visits-rows').replaceChildren(...rows);
  $('site-visits-empty').hidden = rows.length>0;
}
function renderAnalytics({totals,analytics,siteVisitSummary}) {
  const {completionsByTopic,byExerciseCount,participants,recommendationAverage,npsGroups} = analytics;
  const exercises = Object.entries(exerciseTitles);
  for (const [id,value,suffix,responses] of [
    ['nps',totals.nps,'',totals.npsResponses],['csi',analytics.csi,'%',analytics.csiResponses],
    ['ces',analytics.ces,' / 5',analytics.cesResponses]
  ]) {
    $('insight-'+id).textContent=value==null?'-':metric(value)+suffix;
    $('insight-'+id+'-responses').textContent=responses ? 'Ответов: '+metric(responses) : 'Пока нет ответов';
  }
  $('analytics-completion-total').replaceChildren(
    el('span','','Участники · '+metric(participants)),
    el('span','','Прохождения · '+metric(totals.completed))
  );
  $('analytics-exercise-rows').replaceChildren(...exercises.map(([topic,title])=>{
    const {people=0,completed=0} = completionsByTopic[topic] || {};
    const row = el('tr');
    const name = el('th','',title);
    name.scope = 'row';
    row.append(name,el('td','',metric(people)),el('td','',metric(completed)));
    return row;
  }));
  const details = (id,entries)=>$(id).replaceChildren(...entries.map(([label,value])=>{
    const entry = el('div');
    entry.append(el('dt','',label),el('dd','',value));
    return entry;
  }));
  details('analytics-exercise-counts',exercises.map((_,index)=>[
    (index+1)+' из '+exercises.length,metric(byExerciseCount[index+1] ?? 0)
  ]));
  const score = (value,scale)=>value==null?'-':metric(value)+' / '+scale;
  details('analytics-rating-rows',[
    ['Польза тренажёра',score(totals.usefulness,5)],
    ['Качество обратной связи',score(totals.feedbackQuality,5)],
    ['Вероятность рекомендации',score(recommendationAverage,10)]
  ]);
  $('analytics-average-duration').textContent = formatDuration(siteVisitSummary.averageDuration);
  $('analytics-duration-note').textContent = siteVisitSummary.measuredVisits
    ? 'За один визит в среднем. Визиты с записанным временем · '+metric(siteVisitSummary.measuredVisits)
    : 'За выбранный период нет визитов с записанным временем.';
  $('analytics-nps').textContent = totals.nps==null ? '-' : metric(totals.nps);
  $('analytics-nps-note').textContent = totals.npsResponses ? 'Ответы · '+metric(totals.npsResponses) : 'За выбранный период оценок нет.';
  details('analytics-nps-groups',[
    ['Сторонники · 9–10',metric(npsGroups.promoters)],
    ['Нейтральные · 7–8',metric(npsGroups.passives)],
    ['Критики · 0–6',metric(npsGroups.detractors)]
  ]);
}
function renderPerformance(measurements={}) {
  const seconds=value=>value==null?'-':metric(value/1000)+' с';
  $('performance-rows').replaceChildren(...[
    ['first-screen','Появление основного содержимого'],
    ['login-to-skills','От входа до выбора навыка'],
    ['trainer-turn','Ожидание ответа тренера']
  ].map(([kind,label])=>{
    const {median,p95,count=0}=measurements[kind]||{};
    const row=el('tr');
    const title=el('th','',label);
    title.scope='row';
    row.append(title,el('td','',seconds(median)),el('td','',seconds(p95)),el('td','',metric(count)));
    return row;
  }));
}
function renderPeople(people) {
  $('statistics-rows').replaceChildren(...people.map(item=>{
    const row=el('tr');
    const lastAt=item.lastAt?new Intl.DateTimeFormat('ru',{timeZone:'Europe/Moscow',dateStyle:'short'}).format(item.lastAt):'-';
    for (const value of [item.name,item.started,item.completed,item.accepted,item.unfinished,item.ratings,metric(item.usefulness),metric(item.feedbackQuality),lastAt]) {
      row.append(el('td','',String(value)));
    }
    return row;
  }));
  $('statistics-empty').hidden=Boolean(people.length);
}
function renderSuggestions(items) {
  $('statistics-suggestions').replaceChildren(...items.map(item=>{
    const card=el('article','employee-suggestion');
    card.append(el('h3','',item.name),el('p','small-note',moscowDate.format(item.ratedAt)),el('p','employee-suggestion-text',item.improvement));
    return card;
  }));
  $('statistics-no-suggestions').hidden=items.length>0;
}
const statisticsSections=[...document.querySelectorAll('[data-statistics-section]')];
const detailRequests=new WeakMap();
const detailRenderers={
  visits:data=>renderSiteVisits(data.siteVisits),
  people:data=>renderPeople(data.employees),
  'exercise-time':data=>renderExerciseTime(data.exerciseTime),
  suggestions:data=>renderSuggestions(data.items)
};
async function loadStatisticsSection(panel) {
  if (!panel.open || $('statistics-content').hidden) return;
  const section=panel.dataset.statisticsSection;
  const period=$('statistics-period').value;
  const request=Symbol();
  detailRequests.set(panel,request);
  const target=panel.querySelector('[data-statistics-data]');
  const status=panel.querySelector('[data-statistics-status]');
  target.hidden=true;
  status.hidden=false;
  status.textContent='Загружаем данные…';
  try {
    const data=await api('smart/statistics?period='+period+'&section='+section);
    if (detailRequests.get(panel)!==request || !panel.open || period!==$('statistics-period').value) return;
    detailRenderers[section](data);
    status.hidden=true;
    target.hidden=false;
  } catch (error) {
    if (detailRequests.get(panel)===request) status.textContent=error.message;
  }
}
for(const panel of statisticsSections) panel.addEventListener('toggle',()=>void loadStatisticsSection(panel));
async function openStatistics(record=true){if(record&&(state.busy||blockRatingNavigation()))return;showView('statistics',record);$('statistics-login').hidden=!state.statistics?.adminConfigured||Boolean(state.statistics?.adminAuthorized);$('statistics-content').hidden=true;
  for(const panel of statisticsSections) panel.open=false;
  $('statistics-status').textContent='';
  if(!state.statistics?.adminConfigured){$('statistics-status').textContent='Доступ к статистике ещё не настроен. Обратись к организатору.';return;}
  if(state.statistics.adminAuthorized)await loadStatistics();
}
let statisticsRequest = 0;
async function loadStatistics(){
  const request = ++statisticsRequest;
  $('statistics-status').textContent='Загружаем статистику…';
  try{
    const data=await api('smart/statistics?period='+$('statistics-period').value+'&section=overview');
    if (request!==statisticsRequest) return;
    $('statistics-login').hidden=true;$('statistics-content').hidden=false;
    $('statistics-status').textContent='';
    renderAnalytics(data);
    renderPerformance(data.performance);
    state.statisticsGeneration=data.generation;
    $('statistics-clear-history').disabled=false;
    const totals=$('statistics-totals');totals.replaceChildren();for(const [label,value]of [['Сотрудников',data.totals.employees],['Начато',data.totals.started],['Завершено',data.totals.completed],['Анкет',data.totals.ratings]]){const card=el('div','statistics-metric');card.append(el('span','',label),el('strong','',metric(value)));totals.append(card);}
    await Promise.all(statisticsSections.map(loadStatisticsSection));
  }catch(error){if (request===statisticsRequest) {$('statistics-status').textContent=error.message;$('statistics-content').hidden=true;}}
}
$('nav-statistics').onclick=()=>openStatistics();
$('statistics-login').onsubmit=async event=>{event.preventDefault();try{await api('smart/admin/login',{code:$('statistics-code').value});state.statistics.adminAuthorized=true;$('statistics-code').value='';await loadStatistics();}catch(error){$('statistics-status').textContent=error.message;}};
const statisticsPeriod = $('statistics-period');
function syncStatisticsPeriod() {
  $('statistics-period-text').textContent = statisticsPeriod.selectedOptions[0].textContent;
}
statisticsPeriod.onchange=()=>{
  syncStatisticsPeriod();
  void loadStatistics();
};
syncStatisticsPeriod();
async function downloadWorkbook(response,filename) {
  if (!response.ok) {
    const data = await response.json().catch(()=>null);
    throw new Error(data?.error || 'Выгрузка недоступна. Попробуй ещё раз.');
  }
  const url = URL.createObjectURL(await response.blob());
  const link = el('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('statistics-excel').onclick=async()=>{
  try {
    await downloadWorkbook(await fetch('/api/smart/statistics.xlsx?period='+statisticsPeriod.value),'training-statistics.xlsx');
  } catch (error) {
    $('statistics-status').textContent=error.message;
  }
};
$('statistics-clear-history').onclick=async()=>{
  const button=$('statistics-clear-history');
  const status=$('statistics-clear-status');
  const generation=state.statisticsGeneration;
  if (!generation || !confirm('Удалить всю историю за всё время? Исчезнут тренировки, анкеты, результаты кейсов, посещения и замеры скорости. При следующем входе участники снова увидят инструкцию. Действие необратимо.')) return;
  button.disabled=true;
  status.textContent='Очищаем историю…';
  try {
    const result=await api('smart/statistics/clear-history',{confirm:true,generation});
    state.statisticsGeneration=result.generation;
    validateHistoryGeneration(result);
    state.session=null;
    state.pending=null;
    sessionStorage.removeItem('nt-current-session');
    sessionStorage.removeItem('nt-site-visits-export');
    skillUI?.clear();
    activeRating=null;
    if (resultDialog.open) resultDialog.close();
    void loadExerciseHistory();
    await loadStatistics();
    status.textContent='Вся история и статистика очищены.';
  } catch (error) {
    status.textContent=error.message;
  } finally {
    button.disabled=false;
  }
};
$('site-visits-export-reset').onclick=async()=>{
  const button = $('site-visits-export-reset');
  const status = $('site-visits-status');
  const key = 'nt-site-visits-export';
  const pendingExport = sessionStorage.getItem(key);
  if (!pendingExport && !confirm('Скачать Excel и обнулить статистику посещений? История упражнений и оценки сохранятся.')) return;
  const requestId = pendingExport || crypto.randomUUID();
  sessionStorage.setItem(key,requestId);
  button.disabled = true;
  status.textContent = 'Готовим выгрузку…';
  try {
    await reportSiteActivity();
    trackVisibleVisit();
    const response = await fetch('/api/smart/statistics/visits/export-and-reset',{
      method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':state.csrf},body:JSON.stringify({requestId})
    });
    if (response.status===410) sessionStorage.removeItem(key);
    await downloadWorkbook(response,'site-visits.xlsx');
    sessionStorage.removeItem(key);
    await loadStatistics();
    status.textContent = 'Excel скачан. Статистика посещений сброшена.';
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
renderCodeDigits(false);
startTypography(document.body);
await init();

const loadedRevision=document.querySelector('meta[name="trainer-revision"]')?.content;
let checkingRevision=false;
let composing=false;
let lastEdit=-Infinity;
document.addEventListener('input',()=>{lastEdit=performance.now();});
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',()=>{composing=false;lastEdit=performance.now();});

function canReloadForUpdate() {
  if (document.hidden || state.busy || composing || performance.now()-lastEdit<1500 ||
      document.body.classList.contains('auth-checking') || document.querySelector('dialog[open]') ||
      composerInputs.isPending() || (!ratingForm.closest('[hidden]') && (ratingEdited || $('save-rating').disabled)) ||
      skillUI?.canUpdate()===false) return false;
  const field=document.activeElement;
  const editingOtherForm=field?.matches('input:not([type="hidden"]),textarea,select') &&
    !field.readOnly && !field.closest('#message-form,#skill-form');
  return !editingOtherForm;
}

async function checkForUpdate() {
  if (!loadedRevision || checkingRevision || !canReloadForUpdate()) return;
  checkingRevision=true;
  try {
    const response=await fetch('/healthz',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if (!response.ok) return;
    const {ok,revision}=await response.json();
    if (ok===true && typeof revision==='string' && revision && revision!==loadedRevision &&
        canReloadForUpdate() && saveDraftForUpdate()) location.reload();
  } catch {
    // A restart can briefly interrupt the health check. Keep the current page until the server answers.
  } finally {
    checkingRevision=false;
  }
}
window.addEventListener('focus',checkForUpdate);
window.addEventListener('online',checkForUpdate);
document.addEventListener('visibilitychange',checkForUpdate);
setInterval(checkForUpdate,20_000);
