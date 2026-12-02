import {createApi} from '/api.js';
import {accountPortrait,alternatePortrait} from '/avatars.js';
const $=id=>document.getElementById(id);
const state={csrf:'',session:null,busy:false,employee:null,connection:null,pending:null,hosted:false};
const workspaceUI=null;
const el=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
function uiIcon(){const span=el('span','',' →');span.setAttribute('aria-hidden','true');return span;}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,7500);}
function showView(name){$('setup-view').hidden=name!=='setup';$('chat-view').hidden=name!=='chat';document.body.classList.remove('sidebar-mobile-open');window.scrollTo({top:0});}
function newTraining(){if(state.busy)return;state.session=null;state.pending=null;sessionStorage.removeItem('nt-current-session');$('message-input').value='';showView('setup');}
const api=createApi({getCsrf:()=>state.csrf,setCsrf:value=>state.csrf=value,onExpired:({login,message})=>{
  state.pending=null;sessionStorage.removeItem('nt-current-session');if(login){codeScreen(false);showLogin(message);}else{state.session=null;showView('setup');}toast(message);
}});
function portrait(src){const img=el('img');img.src=src;img.alt='';img.width=48;img.height=48;return img;}
function busy(value){state.busy=value;document.body.classList.toggle('busy',value);for(const id of ['start-session','send-message','message-input','new-training','another-goal'])$(id).disabled=value;$('send-message').textContent=value?'Тренер отвечает…':'Отправить →';}
function acceptSession(session){state.session=session;sessionStorage.setItem('nt-current-session',session.id);}
function renderChat(){
  const session=state.session;if(!session)return;
  $('answer-count').textContent=`Ответы тренера: ${session.answers} из ${session.maxAnswers}`;
  const userPortrait=accountPortrait(state.employee?.fullName||'Участник');
  const coachPortrait=alternatePortrait('Тренер',null,[userPortrait]);$('person-avatar').replaceChildren(portrait(coachPortrait));
  const box=$('messages');box.replaceChildren();
  for(const message of session.history){const user=message.role==='user',row=el('div','message-row '+(user?'user':'character'));
    const avatar=el('div','smart-message-avatar');avatar.append(portrait(user?userPortrait:coachPortrait));
    const content=el('div','message-content');content.append(el('div','message-label',user?(state.employee?.fullName?.split(/\s+/).slice(0,2).join(' ')||'Ты'):`Тренер · ответ ${message.answer} из 3`),el('div','message-text',message.text));row.append(avatar,content);box.append(row);
  }
  $('message-form').hidden=session.complete;$('chat-complete').hidden=!session.complete;
  $('completion-text').textContent=session.accepted?'Цель сформулирована корректно по SMART. Можно перейти к другой цели.':'Разговор завершён. Используй рекомендации тренера для самостоятельной доработки или попробуй другую цель.';
}
function renderGuide(guide){for(const id of ['setup-guide','chat-guide']){const box=$(id);box.replaceChildren();for(const item of guide){const section=el('section','smart-guide-item');section.append(el('h3','',`${item.letter} — ${item.name}`),el('p','',item.text));box.append(section);}}}
async function init(){
  try{
    const access=await api('auth/status');state.csrf=access.csrf;state.employee=access.employee;configureLogin(access);
    $('access-loading').hidden=true;document.body.classList.remove('auth-checking');
    if(access.required&&!access.employee){showLogin(access.configured?'':'Список сотрудников ещё не загружен. Обратись к организатору.');$('login-submit').disabled=!access.configured;return;}
    $('login-view').hidden=true;document.body.classList.remove('auth-locked');$('employee-account').hidden=!access.employee;
    const name=access.employee?.fullName?.split(/\s+/).slice(0,2).join(' ')||'Ты';$('signed-in-name').textContent=name;$('employee-top-name').textContent=name;
    $('employee-top-avatar').replaceChildren(portrait(accountPortrait(access.employee?.fullName||'Участник')));
    const catalog=await api('bootstrap');state.csrf=catalog.csrf;state.connection=catalog.connection;state.hosted=Boolean(catalog.hosting.managed);renderGuide(catalog.guide);
    $('settings-open').hidden=state.hosted;$('connection-caption').textContent=state.connection.configured?'Подключено':'Нужен ключ';
    $('setup-mode-notice').textContent=state.connection.configured?'':'Тренер пока не подключён. '+(state.hosted?'Обратись к организатору.':'Добавь ключ в настройках ИИ.');
    $('start-session').disabled=!state.connection.configured;showView('setup');
    const saved=sessionStorage.getItem('nt-current-session');if(saved){try{acceptSession(await api('smart/sessions/'+saved));renderChat();showView('chat');}catch(error){sessionStorage.removeItem('nt-current-session');toast(error.message);}}
  }catch(error){$('access-loading').hidden=true;document.body.classList.remove('auth-checking');showLogin(error.message);}
}
$('start-session').onclick=async()=>{if(state.busy)return;busy(true);try{acceptSession(await api('smart/sessions',{}));state.pending=null;$('message-input').value='';$('message-error').hidden=true;renderChat();showView('chat');}catch(error){toast(error.message);}finally{busy(false);if(state.session&&!state.session.complete)$('message-input').focus();}};
$('message-form').onsubmit=async event=>{
  event.preventDefault();if(state.busy||!state.session)return;const message=$('message-input').value.trim();if(!message)return;
  const requestId=state.pending?.message===message?state.pending.requestId:crypto.randomUUID();state.pending={message,requestId};busy(true);$('message-error').hidden=true;
  try{acceptSession(await api(`smart/sessions/${state.session.id}/turn`,{message,requestId}));state.pending=null;$('message-input').value='';renderChat();}
  catch(error){$('message-error').textContent=error.message;$('message-error').hidden=false;toast(error.message);}
  finally{busy(false);if(state.session&&!state.session.complete)$('message-input').focus();}
};
$('message-input').onkeydown=event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();$('message-form').requestSubmit();}};
$('new-training').onclick=$('another-goal').onclick=newTraining;
$('sidebar-toggle').replaceChildren(document.createTextNode('‹'));
$('sidebar-toggle').onclick=()=>{const mobile=matchMedia('(max-width:960px)').matches;document.body.classList.toggle(mobile?'sidebar-mobile-open':'sidebar-collapsed');const expanded=mobile?document.body.classList.contains('sidebar-mobile-open'):!document.body.classList.contains('sidebar-collapsed');$('sidebar-toggle').setAttribute('aria-expanded',String(expanded));$('sidebar-toggle').setAttribute('aria-label',expanded?'Свернуть меню':'Развернуть меню');$('sidebar-toggle').textContent=expanded?'‹':'›';};
$('settings-open').onclick=()=>{for(const [id,value]of [['api-base',state.connection.base],['api-model',state.connection.model],['api-style',state.connection.style]])$(id).value=value;$('api-key').value='';$('settings-dialog').showModal();};
$('settings-close').onclick=()=>{$('settings-dialog').close();};
$('settings-form').onsubmit=async event=>{event.preventDefault();try{await api('settings',{base:$('api-base').value,model:$('api-model').value,style:$('api-style').value,...($('api-key').value?{key:$('api-key').value}:{})});$('settings-dialog').close();await init();}catch(error){$('connection-result').textContent=error.message;}};
$('test-connection').onclick=async()=>{const button=$('test-connection');button.disabled=true;try{await api('connection',{});$('connection-result').textContent='Соединение работает.';}catch(error){$('connection-result').textContent=error.message;}finally{button.disabled=false;}};

function showLogin(message=''){
  workspaceUI?.lock();
  document.body.classList.add('auth-locked');document.body.classList.remove('auth-checking');
  $('access-loading').hidden=true;$('login-view').hidden=false;$('login-message').textContent=message;
}
let waitingForCode=false,resendTimer;
function configureLogin(access){
  const codes=Boolean(access.codeVerification);
  for(const step of ['delivery','code'])document.querySelector('[data-login-step="'+step+'"]').hidden=!codes;
  document.querySelector('[data-login-step="access"]').hidden=codes;
  if(!codes){waitingForCode=false;clearInterval(resendTimer);$('login-code-fields').hidden=true;$('login-code').required=false;$('login-full-name').readOnly=false;}
  $('login-submit').replaceChildren(document.createTextNode(codes?'Продолжить':'Войти'),uiIcon('arrow'));
}
function codeScreen(active){
  waitingForCode=active;$('login-code-fields').hidden=!active;$('login-full-name').readOnly=active;
  $('login-code').required=active;$('login-code').value='';$('login-submit').textContent=active?'Войти в тренажер →':'Продолжить →';
  $('login-submit').replaceChildren(document.createTextNode(active?'Войти в тренажер':'Продолжить'),uiIcon('arrow'));renderCodeDigits(false);$('otp-entry').classList.remove('invalid','verifying','accepted');
  document.querySelectorAll('[data-login-step]').forEach(node=>{if(node.dataset.loginStep===(active?'code':'name'))node.setAttribute('aria-current','step');else node.removeAttribute('aria-current');});if(active)$('login-code').focus();else{clearInterval(resendTimer);$('login-full-name').focus();}
}
function resendCountdown(seconds=60){
  clearInterval(resendTimer);const button=$('login-resend');let left=seconds;
  const render=()=>{button.disabled=left>0;button.textContent=left>0?`Отправить снова через ${left} с`:'Отправить код снова';};
  render();resendTimer=setInterval(()=>{left--;render();if(left<=0)clearInterval(resendTimer);},1000);
}
$('login-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=$('login-submit');button.disabled=true;$('login-message').classList.remove('error');$('login-message').textContent=waitingForCode?'Проверяем код…':'Проверяем ФИО…';
  $('otp-entry').classList.remove('invalid');$('otp-entry').classList.toggle('verifying',waitingForCode);
  try{const result=await api(waitingForCode?'auth/verify':'auth/login',waitingForCode?{code:$('login-code').value.trim()}:{fullName:$('login-full-name').value.trim()});if(result.verificationRequired){codeScreen(true);resendCountdown(result.resendAfter);$('login-message').textContent=result.message;return;}if(waitingForCode){$('otp-entry').classList.remove('verifying');$('otp-entry').classList.add('accepted');if(!matchMedia('(prefers-reduced-motion: reduce)').matches)await new Promise(resolve=>setTimeout(resolve,180));}state.csrf=result.csrf;sessionStorage.removeItem('nt-current-session');state.session=null;$('login-full-name').value='';codeScreen(false);await init();}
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
  if(state.busy)return toast('Дождитесь завершения ответа');
  try{await api('auth/logout',{});sessionStorage.removeItem('nt-current-session');state.session=null;state.employee=null;await init();}
  catch(error){toast(error.message);}
});


renderCodeDigits(false);
await init();
