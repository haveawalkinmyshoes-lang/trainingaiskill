import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { safeConnection, structuredCall, schemas, safeAIFailure } from './lib/ai.mjs';
import {SmartTrainer,loadSmartInstruction,smartGuide} from './lib/smart-trainer.mjs';
import {SmartStats} from './lib/smart-stats.mjs';
import {goalReviewText,loadDelegationInstruction,loadOkrInstruction,loadPdcaInstruction,SkillPractice} from './lib/skill-practice.mjs';
import {readSmartMedia,extractImageGoals,transcribeSmartAudio} from './lib/smart-media.mjs';
import {siteVisitsXlsx,statisticsXlsx} from './lib/statistics-xlsx.mjs';
import {EmployeeAccess,loadEmployeeAllowlist,normalizeFullName} from './lib/access.mjs';
import {LoginCodes} from './lib/login-code.mjs';
import {BitrixMcp,createBitrixLoginSender} from './lib/bitrix-mcp.mjs';
import {codeException,exemptBitrixId} from './lib/code-exceptions.mjs';
import {bridgeSettings,createAdminBridge} from './lib/admin-bridge.mjs';
import {PracticeJournal} from './lib/practice-journal.mjs';
import {withStoredRoles} from './lib/stored-roles.mjs';
import {transferCases} from './lib/practice-feedback.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
const introTourRevision = 2;
function httpError(message,status=400){return Object.assign(new Error(message),{status});}
const siteVisitId = owner => createHash('sha256').update('site-visit:'+owner).digest('hex');
function sendWorkbook(res,filename,workbook) {
  res.writeHead(200,{'Content-Type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','Content-Disposition':`attachment; filename="${filename}"`});
  res.end(workbook);
}
async function body(req){
  if(!req.headers['content-type']?.startsWith('application/json'))throw httpError('Ожидается JSON',415);
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>48000)throw httpError('Слишком большой запрос',413);chunks.push(chunk);}
  try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw httpError('Некорректный JSON');}
}
async function loadFeedbackInstruction(hosted, filename) {
  const configured = filename || process.env.FEEDBACK_INSTRUCTION_FILE;
  const source = configured || (hosted ? '/etc/secrets/feedback.txt' : path.join(here, 'feedback.txt'));
  let instruction;
  try {
    instruction = (await readFile(source, 'utf8')).trim();
  } catch (error) {
    if (error.code === 'ENOENT' && !configured) return '';
    throw error;
  }
  if (!instruction) throw new Error('Файл инструкции по обратной связи пуст.');
  return instruction;
}

async function envFile(){
  try{const text=await readFile(path.join(here,'.env'),'utf8');for(const line of text.split(/\r?\n/)){
    const match=line.match(/^([A-Z_]+)=(.*)$/);if(match&&!process.env[match[1]])process.env[match[1]]=match[2].trim().replace(/^['"]|['"]$/g,'');
  }}catch(error){if(error.code!=='ENOENT')throw error;}
}
export async function createApp(options={}){
  const hosted=options.hosted??process.env.NODE_ENV==='production';
  const adminConfig=options.bridgeSettings??await bridgeSettings();
  const historySecret=process.env.TRAINER_HISTORY_KEY || adminConfig.token || process.env.MCP_AUTH_TOKEN;
  const records=options.employeeAllowlist??await loadEmployeeAllowlist();
  const access=new EmployeeAccess(await withStoredRoles(records,adminConfig.token),{required:options.accessRequired??hosted});
  const statisticsProfiles=access.nameIndex.get(normalizeFullName('Грачев Антон'));
  const authMode=options.authMode??process.env.AUTH_MODE??'allowlist';
  if(!['allowlist','bitrix'].includes(authMode))throw new Error('AUTH_MODE должен быть allowlist или bitrix');
  const codeVerification=options.codeVerification??(authMode==='bitrix');
  const sendCode=codeVerification?(options.sendCode??createBitrixLoginSender()):null;
  const codes=new LoginCodes(sendCode);
  const bypassCode=options.codeBypass??codeException,lookupEmployee=options.lookupEmployee??sendCode?.lookupEmployee;
  const connection={key:process.env.OPENAI_API_KEY||'',model:process.env.OPENAI_MODEL||'gpt-6.1-sol',
    base:process.env.OPENAI_BASE_URL||'https://api.openai.com/v1',style:process.env.AI_API_STYLE||'responses',...options.connection};
  let usageStart=Date.now(),aiCalls=0,lastAIFailure=null,lastAISuccessAt=null;
  const provider=options.call||structuredCall;
  const runModel=async operation=>{
    if(hosted){
      if(Date.now()-usageStart>=86400000){usageStart=Date.now();aiCalls=0;}
      if(aiCalls>=Number(process.env.MAX_AI_CALLS_PER_DAY||200))throw httpError('Лимит запросов пилота исчерпан. Попробуйте позже.',429);
      aiCalls++;
    }
    try{const result=await operation();lastAISuccessAt=new Date().toISOString();return result;}
    catch(error){lastAIFailure={at:new Date().toISOString(),...safeAIFailure(error)};throw error;}
  };
  const call = (...args) => runModel(() => provider(...args));
  const owners=new Map();
  const performanceLimits=new Map();
  const staticCache=new Map();
  const smartInstruction = await loadSmartInstruction(options.smartPromptPath);
  const feedbackInstruction = await loadFeedbackInstruction(hosted, options.feedbackInstructionFile);
  const journal=new PracticeJournal({secret:adminConfig.token,local:!hosted&&!access.required});
  if(process.env.SMART_STATS_ADMIN_CODE){if(process.env.SMART_STATS_ADMIN_CODE.length<12)throw new Error('SMART_STATS_ADMIN_CODE должен содержать минимум 12 символов');journal.adminCode=process.env.SMART_STATS_ADMIN_CODE;}
  const statsFile=options.statsPath??process.env.SMART_STATS_DB_FILE;
  const stats=new SmartStats(statsFile||path.join(here,'..','.data','smart-stats.sqlite'));
  const statisticsEmptyAtStartup = stats.isEmpty();
  const alertRecipient=process.env.LOW_RATING_BITRIX_EMAIL?.trim();
  const adminEmail=(options.adminContactEmail??process.env.ADMIN_CONTACT_EMAIL)?.trim()||alertRecipient||null;
  let sendRatingAlert=options.sendRatingAlert;
  if (!sendRatingAlert && alertRecipient && process.env.BITRIX_MCP_URL?.trim() && process.env.MCP_AUTH_TOKEN?.trim()) {
    try {
      const bitrix=new BitrixMcp({url:process.env.BITRIX_MCP_URL,token:process.env.MCP_AUTH_TOKEN});
      sendRatingAlert=text=>bitrix.sendDirectMessage(alertRecipient,text);
    } catch {
      console.error('Уведомления об оценках: проверьте BITRIX_MCP_URL.');
    }
  }
  const alertTopics={
    smart:'Постановка задач по SMART', feedback:'Обратная связь', time:'Управление временем',
    goals:'Целеполагание', pdca:'Улучшение рабочих процессов', delegation:'Делегирование'
  };
  let sendingAlerts=false, closing=false;
  async function deliverRatingAlerts(){
    if (!sendRatingAlert || sendingAlerts || closing) return;
    sendingAlerts=true;
    try {
      while (!closing) {
        const alert=stats.claimRatingAlert(Date.now());
        if (!alert) break;
        try {
          await sendRatingAlert(`Твой Нейротренер. Низкая оценка за упражнение «${alertTopics[alert.topic]}».\nПольза: ${alert.usefulness}/5. Качество обратной связи: ${alert.feedbackQuality}/5.`);
          if (!closing) stats.markRatingAlertSent(alert,Date.now());
        } catch {
          console.error('Уведомления об оценках: доставка в Битрикс24 не подтверждена. Повторим позже.');
        }
      }
    } catch {
      console.error('Уведомления об оценках: очередь временно недоступна.');
    } finally {
      sendingAlerts=false;
    }
  }
  const practiceRequestsByEmployee = new Map();
  let practiceRequestHour;
  function countPracticeRequest(session, type) {
    const hour = Math.floor(Date.now() / 3600000);
    if (hour !== practiceRequestHour) {
      practiceRequestsByEmployee.clear();
      practiceRequestHour = hour;
    }
    const {id} = stats.identity(session.employee, session.owner);
    const usage = practiceRequestsByEmployee.get(id) || {text:0, media:0};
    if (type === 'media' && usage.media >= 10) {
      throw httpError('Достигнут лимит распознавания за час. Пока можно ввести текст вручную или загрузить Excel.',429);
    }
    if (type === 'text' && usage.text >= 40) {
      throw httpError('Достигнут лимит ответов тренера за час. Попробуй чуть позже.',429);
    }
    usage[type]++;
    practiceRequestsByEmployee.set(id, usage);
  }
  const smartTrainer = new SmartTrainer(call, session => countPracticeRequest(session, 'text'), smartInstruction);
  const okrInstruction = await loadOkrInstruction(options.okrInstructionFile ?? (hosted ? '/etc/secrets/okr-coach.txt' : undefined));
  const {text:pdcaInstruction, source:pdcaInstructionSource} = await loadPdcaInstruction(
    options.pdcaInstructionFile ?? (hosted ? '/etc/secrets/pdca-coach.txt' : undefined)
  );
  const {text:delegationInstruction, source:delegationInstructionSource} = await loadDelegationInstruction(
    options.delegationInstructionFile ?? (hosted ? '/etc/secrets/delegation-coach.txt' : undefined)
  );
  const skillPractice = new SkillPractice(call, session => countPracticeRequest(session, 'text'), stats, {
    feedbackInstruction, okrInstruction, pdcaInstruction, delegationInstruction, timeEnabled:Boolean(feedbackInstruction)
  });
  const statsStorage=()=>({...stats.storage(),durableAcrossDeploys:stats.persistent&&!hosted});
  async function recognizeComposerMedia(req,type,session,goalsOnly=false) {
    if (!session.connection.key) throw httpError('Тренер пока не подключён.',503);
    const image = type !== 'dictation';
    const media = await readSmartMedia(req,image?'image':'audio');
    countPracticeRequest(session,'media');
    if (image) return {goals:await extractImageGoals(session.connection, media, call, goalsOnly)};
    const transcribe = options.transcribeSmartAudio || transcribeSmartAudio;
    return {text:await runModel(() => transcribe(session.connection, media))};
  }
  const bridge=createAdminBridge({settings:adminConfig,
    status:()=>({ok:true,revision:process.env.RENDER_GIT_COMMIT||'local',hosting:hosted?'production':'local',
      topics:feedbackInstruction ? [alertTopics.smart,alertTopics.feedback,'Управление временем',alertTopics.goals,alertTopics.pdca,alertTopics.delegation] : [alertTopics.smart],
      ai:{configured:Boolean(connection.key),model:connection.model,style:connection.style,callsInCurrentWindow:aiCalls,windowStartedAt:new Date(usageStart).toISOString(),limitPerDay:Number(process.env.MAX_AI_CALLS_PER_DAY||200),lastFailure:lastAIFailure,lastSuccessAt:lastAISuccessAt},
      access:{required:access.required,allowlistConfigured:access.people.size>0,codeVerification,bitrixConfigured:Boolean(sendCode)},
      dataStorage:statsStorage(),ratingAlertsConfigured:Boolean(sendRatingAlert)}),
    checkAI:async(args={})=>{const tested={...connection,...(args.model?{model:args.model}:{})};const result=await call(tested,'Верни JSON {"ok":true}. Это проверка соединения.',{},schemas.connection,'trainer_bridge_connection');if(result.ok!==true)throw httpError('ИИ не подтвердил соединение',502);return {ok:true,model:tested.model};},
    ...(options.bridgeFetch?{fetchImpl:options.bridgeFetch}:{})});
  const server=http.createServer(async(req,res)=>{
    if(String(req.url||'').split('?')[0]==='/mcp')bridge.observe(req,res);
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    const send=(value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
    let trainerStreamStarted = false;
    async function sendTrainerTurn(run) {
      const wantsStream = req.headers.accept?.includes('application/x-ndjson');
      const preview = wantsStream ? text => {
        if (res.destroyed) return;
        if (!trainerStreamStarted) {
          res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'});
          trainerStreamStarted = true;
        }
        res.write(JSON.stringify({preview:text})+'\n');
      } : undefined;
      const result = await run(preview);
      if (res.destroyed) return;
      if (trainerStreamStarted) return res.end(JSON.stringify({result})+'\n');
      return send(result);
    }
    try{
      if(req.method==='GET'&&req.url==='/healthz')return send({
        ok:true, revision:process.env.RENDER_GIT_COMMIT||'local',
        pdcaInstructionSource, delegationInstructionSource, statisticsEmptyAtStartup
      });
      const host=req.headers.host||'';
      const publicUrl=hosted&&(process.env.PUBLIC_URL||process.env.RENDER_EXTERNAL_URL);
      if(hosted&&!publicUrl)throw httpError('Администратору нужно настроить PUBLIC_URL',503);
      if(!hosted&&!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))throw httpError('Недопустимый адрес приложения',403);
      const origin=hosted?new URL(publicUrl).origin:`http://${host}`;
      if(hosted&&host!==new URL(origin).host)throw httpError('Недопустимый адрес приложения',403);
      if(req.headers.origin&&req.headers.origin!==origin)throw httpError('Запрос разрешен только из интерфейса приложения',403);
      const url=new URL(req.url,origin);
      if(url.pathname==='/mcp')return await bridge.handle(req,res,body);
      if(url.pathname.startsWith('/api/')){
        let owner=req.headers.cookie?.match(/(?:^|;\s*)nt_owner=([a-f0-9]{48})(?:;|$)/)?.[1];
        if(!owner||!owners.has(owner)){
          if(req.method!=='GET')throw httpError('Откройте приложение перед отправкой запроса',403);
          if(owners.size>=5000)throw httpError('Слишком много подключений. Попробуйте позже.',429);
          owner=randomBytes(24).toString('hex');owners.set(owner,randomBytes(24).toString('hex'));
          res.setHeader('Set-Cookie',`nt_owner=${owner}; HttpOnly; SameSite=Strict; Path=/${hosted?'; Secure':''}`);
        }
        if(req.method!=='GET'&&req.headers['x-csrf-token']!==owners.get(owner))throw httpError('Обновите страницу: истек токен запроса',403);
        if (req.method==='POST' && url.pathname==='/api/account/performance') {
          const {kind,milliseconds,generation}=await body(req);
          if (!['first-screen','login-to-skills','trainer-turn'].includes(kind) || !Number.isSafeInteger(milliseconds) ||
              milliseconds<0 || milliseconds>180_000) throw httpError('Некорректный замер');
          if (generation!==stats.generation()) return send({ok:true});
          const count=performanceLimits.get(owner) || 0;
          if (count<120) {
            stats.recordPerformance(kind,milliseconds);
            performanceLimits.set(owner,count+1);
          }
          return send({ok:true});
        }
        const accessStatus=()=>({required:access.required,configured:access.people.size>0,codeVerification,employee:access.current(owner),csrf:owners.get(owner),statisticsGeneration:stats.generation()});
        if(req.method==='GET'&&url.pathname==='/api/auth/status')return send(accessStatus());
        if(req.method==='POST'&&['/api/auth/login','/api/auth/verify'].includes(url.pathname)){
          const input=await body(req);let person;
          if(url.pathname==='/api/auth/verify'){
            if(!codeVerification)throw httpError('Проверка кода не включена',400);
            person=codes.verify(owner,input.code);
          }else if(codeVerification){
            try{person=access.login(owner,input.fullName);}catch(error){if(error.status!==401)throw error;}
            if(person&&bypassCode(person)){
              if(!lookupEmployee)throw httpError('Организатору нужно проверить подключение Битрикс24.',503);
              const identity=await lookupEmployee(person.email);
              if(identity.id!==exemptBitrixId)throw httpError('Учетная запись Битрикс24 не соответствует исключению входа.',403);
              person={fullName:person.fullName,position:identity.position||person.position||''};codes.cancel(owner);
            }else{
              // Use the actual socket address; do not trust client-supplied forwarding headers.
              return send(await codes.request(owner,person,req.socket.remoteAddress||'unknown'));
            }
          }else person=access.login(owner,input.fullName);
          const oldOwner=owner;smartTrainer.logout(oldOwner);skillPractice.logout(oldOwner);
          performanceLimits.delete(oldOwner);
          access.logout(oldOwner);journal.logout(oldOwner);owners.delete(oldOwner);
          owner=randomBytes(24).toString('hex');owners.set(owner,randomBytes(24).toString('hex'));access.grant(owner,person);
          stats.recordSiteLogin(siteVisitId(owner),person);
          res.setHeader('Set-Cookie',`nt_owner=${owner}; HttpOnly; SameSite=Strict; Path=/${hosted?'; Secure':''}`);
          return send(accessStatus());
        }
        if(req.method==='POST'&&url.pathname==='/api/auth/logout'){
          performanceLimits.delete(owner);
          await body(req);smartTrainer.logout(owner);skillPractice.logout(owner);access.logout(owner);codes.cancel(owner);journal.logout(owner);owners.delete(owner);
          res.setHeader('Set-Cookie',`nt_owner=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${hosted?'; Secure':''}`);
          return send({ok:true});
        }
        if(access.required&&!access.current(owner))throw httpError('Для доступа войдите по ФИО из списка сотрудников.',401);
        const getTransferCase = (topic,requested) => {
          if (requested!==true) return undefined;
          const checkpoint=stats.practiceCheckpoints(access.current(owner),owner)[topic];
          if (!Object.hasOwn(transferCases,topic) || !checkpoint?.ready) {
            throw httpError('Новый кейс откроется через три дня после первого завершённого упражнения.',409);
          }
          if (checkpoint.completed) throw httpError('Этот кейс уже пройден.',409);
          return transferCases[topic];
        };
        if (req.method==='GET' && url.pathname==='/api/account/practice-checkpoints') {
          return send(stats.practiceCheckpoints(access.current(owner),owner));
        }
        if (req.method==='POST' && url.pathname==='/api/account/activity') {
          if (!access.current(owner)) throw httpError('Войдите, чтобы продолжить.',401);
          const {elapsed} = await body(req);
          stats.recordSiteActivity(siteVisitId(owner),elapsed);
          return send({ok:true});
        }
        if (req.method==='POST' && ['/api/account/media/image-text','/api/account/media/dictation'].includes(url.pathname)) {
          return send(await recognizeComposerMedia(req,url.pathname.split('/').at(-1),{connection,owner,employee:access.current(owner)}));
        }
        const historyEntry = (id,employee) => {
          const item = stats.exerciseResult(id,employee,owner);
          if (item.topic==='goals' && item.result?.review) item.result.review = goalReviewText(item.result.review);
          return {id,...item};
        };
        const historyMatch = url.pathname.match(/^\/api\/account\/history(?:\/([a-z0-9-]+))?$/i);
        if (req.method === 'GET' && historyMatch) {
          const employee = access.current(owner);
          if (!employee) throw httpError('Войдите, чтобы посмотреть историю тренировок.',401);
          const sessionId = historyMatch[1];
          if (!sessionId) return send({items:stats.completedExercises(employee,owner),generation:stats.generation()});
          return send(historyEntry(sessionId,employee));
        }
        if (req.method === 'POST' && url.pathname === '/api/account/intro-tour') {
          const employee = access.current(owner);
          if (!employee) throw httpError('Войдите, чтобы пройти экскурсию.',401);
          const input = await body(req);
          if (input?.revision !== introTourRevision) return send({show:false});
          const reset = stats.introTourReset();
          const firstVisit = stats.recordIntroTourVisit(employee,owner,introTourRevision);
          const seenReset = input.seenReset ?? (input.seenInBrowser === true ? '1' : null);
          const alreadySeen = reset === '1' ? typeof seenReset === 'string' && seenReset.length > 0 : seenReset === reset;
          return send({show:firstVisit && !alreadySeen,reset});
        }
        if (req.method === 'GET' && url.pathname === '/api/account/progress') {
          const employee = access.current(owner);
          if (!employee) throw httpError('Войдите, чтобы посмотреть личную статистику.',401);
          const topics = ['smart','feedback','time','goals','pdca','delegation'];
          return send({completed:Object.fromEntries(topics.map(topic => [topic,stats.completedCount(topic,employee,owner)])),adminEmail});
        }
        if (req.method === 'GET' && url.pathname === '/api/bootstrap') {
          const employee = access.current(owner);
          const employeeId = employee ? stats.identity(employee,owner).id : null;
          const statisticsGeneration=stats.generation();
          return send({
            concept: 'smart-goal', guide: smartGuide, csrf: owners.get(owner),
            connection: safeConnection(connection), hosting: {managed: hosted},
            hasSmartTraining: stats.hasTraining(employee, owner),
            ...(employeeId ? {introTourKey:createHash('sha256').update(employeeId).digest('hex'),introTourRevision} : {}),
            ...(employeeId && historySecret ? {historyCacheKey:createHmac('sha256',historySecret).update('neurotrainer:history-cache:v2:'+statisticsGeneration+':'+employeeId).digest('base64url')} : {}),
            ...(feedbackInstruction ? {skillProgress:skillPractice.progress()} : {}),
            statistics: {
              storage: statsStorage(), adminAuthorized: journal.authorized(owner),
              adminConfigured: Boolean(journal.adminCode) || journal.local, generation:statisticsGeneration,
              showMenu: Boolean(employee && statisticsProfiles?.size === 1 && statisticsProfiles.has(normalizeFullName(employee.fullName)))
            }
          });
        }
        if (feedbackInstruction) {
          const employee = access.current(owner);
          if (req.method === 'POST' && url.pathname === '/api/skills/sessions') {
            const input = await body(req);
            const result = skillPractice.start(input?.topic, owner, employee, owner, connection,getTransferCase(input?.topic,input?.transfer));
            stats.captureSkillAttempt(skillPractice.get(result.id,owner));
            return send(result, 201);
          }
          const skillMatch = url.pathname.match(/^\/api\/skills\/sessions\/([a-f0-9-]+)(?:\/(prepare|turn|finish))?$/);
          if (skillMatch) {
            const session = skillPractice.get(skillMatch[1], owner);
            if (req.method === 'GET' && !skillMatch[2]) return send(skillPractice.view(session));
            if (req.method === 'POST' && skillMatch[2]) {
              const input = await body(req);
              if (!skillPractice.sessions.has(session.id)) throw httpError('Тренировка больше недоступна.',404);
              if (skillMatch[2] === 'finish') {
                const finished=skillPractice.finish(session);
                const comparison=stats.recordPracticeCheck(session,session.topic);
                if (comparison) session.comparison=finished.comparison=comparison;
                return send(employee ? {...finished,historyEntry:historyEntry(session.id,employee)} : finished);
              }
              if (skillMatch[2] === 'prepare') return send(await skillPractice.prepare(session, input));
              return await sendTrainerTurn(async preview => {
                const reviewed = await skillPractice.turn(session,input,preview);
                if (!skillPractice.sessions.has(session.id)) throw httpError('Тренировка больше недоступна.',404);
                stats.captureSkillAttempt(session);
                return reviewed;
              });
            }
          }
        }
        if(req.method==='POST'&&url.pathname==='/api/smart/admin/login'){const input=await body(req);return send(journal.loginAdmin(owner,input.code));}
        if (req.method==='POST' && url.pathname==='/api/smart/statistics/clear-history') {
          if (!journal.authorized(owner)) throw httpError('Для очистки статистики нужен код администратора',403);
          const {confirm,generation}=await body(req);
          if (confirm!==true || typeof generation!=='string') throw httpError('Подтверди полную очистку истории.');
          const nextGeneration=stats.clearHistory(generation);
          smartTrainer.sessions.clear();
          skillPractice.sessions.clear();
          journal.records.clear();
          journal.reviews.clear();
          performanceLimits.clear();
          return send({ok:true,generation:nextGeneration});
        }
        if (req.method==='POST' && url.pathname==='/api/smart/statistics/visits/export-and-reset') {
          if (!journal.authorized(owner)) throw httpError('Для просмотра статистики нужен код администратора',403);
          const {requestId} = await body(req);
          if (typeof requestId!=='string' || !/^[a-f0-9-]{36}$/.test(requestId)) throw httpError('Некорректный запрос выгрузки');
          const workbook = stats.exportAndResetSiteVisits(requestId,()=>siteVisitsXlsx(stats.siteVisits(access.people.values())));
          return sendWorkbook(res,'site-visits.xlsx',workbook);
        }
        if(req.method==='GET'&&['/api/smart/statistics','/api/smart/statistics.csv','/api/smart/statistics.xlsx'].includes(url.pathname)){
          if(!journal.authorized(owner))throw httpError('Для просмотра статистики нужен код администратора',403);
          const period=url.searchParams.get('period')||'all';
          if(url.pathname.endsWith('.csv')){res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="training-statistics.csv"'});res.end(stats.csv(period));return;}
          const section=url.searchParams.get('section');
          if (section==='visits') return send({siteVisits:stats.siteVisits(access.people.values())});
          if (section==='exercise-time') return send({exerciseTime:stats.exerciseTime(period)});
          const report=stats.report(period,{includeComments:section!=='overview'&&section!=='people'});report.storage=statsStorage();
          if (section==='overview') return send({period,generation:stats.generation(),totals:report.totals,analytics:report.analytics,
            siteVisitSummary:stats.siteVisitSummary(period),performance:stats.performanceSummary(period)});
          if (section==='people') return send({employees:report.employees});
          if (section==='suggestions') return send({items:report.items.filter(item=>item.improvement?.trim())});
          if(url.pathname.endsWith('.xlsx'))return sendWorkbook(res,'training-statistics.xlsx',statisticsXlsx(report));
          return send({...report, exerciseTime:stats.exerciseTime(report.period),
            siteVisits:stats.siteVisits(access.people.values()), siteVisitSummary:stats.siteVisitSummary(report.period)});
        }
        const ratingMatch=url.pathname.match(/^\/api\/(smart|skills)\/ratings\/([a-f0-9-]+)$/);
        if(ratingMatch){
          const [,scope,id] = ratingMatch;
          if(req.method==='GET')return send({rating:stats.rating(id,access.current(owner),owner,scope)});
          if(req.method==='POST'){
            send(stats.rate(id,access.current(owner),owner,await body(req),scope));
            void deliverRatingAlerts();
            return;
          }
        }
        if(req.method==='POST'&&url.pathname==='/api/smart/sessions'){
          const input=await body(req);
          const result=smartTrainer.start(owner,connection,getTransferCase('smart',input?.transfer));
          smartTrainer.get(result.id,owner).employee=access.current(owner);
          for(const session of smartTrainer.sessions.values())if(session.owner===owner)stats.capture(session);
          return send(result,201);
        }
        const smartMatch=url.pathname.match(/^\/api\/smart\/sessions\/([a-f0-9-]+)(?:\/(turn|finish|image-goals|dictation))?$/);
        if(smartMatch){const session=smartTrainer.get(smartMatch[1],owner);
          if(req.method==='GET'&&!smartMatch[2])return send(smartTrainer.view(session));
          if (req.method === 'POST' && ['image-goals','dictation'].includes(smartMatch[2])) {
            if (session.complete || session.busy) throw httpError('Сейчас нельзя добавить текст в этот разговор.',409);
            session.busy = true;
            try {
              return send(await recognizeComposerMedia(req,smartMatch[2],session,true));
            } finally {
              session.busy = false;
            }
          }
          if(req.method==='POST'&&smartMatch[2]){
            const input=await body(req);
            if (!smartTrainer.sessions.has(session.id)) throw httpError('Тренировка больше недоступна.',404);
            if (smartMatch[2]==='turn') return await sendTrainerTurn(async preview => {
              const reviewed=await smartTrainer.turn(session,input.message,input.requestId,preview);
              if (!smartTrainer.sessions.has(session.id)) throw httpError('Тренировка больше недоступна.',404);
              stats.capture(session);
              return reviewed;
            });
            const result=smartTrainer.finish(session);
            if (!smartTrainer.sessions.has(session.id)) throw httpError('Тренировка больше недоступна.',404);
            stats.capture(session);
            const comparison=stats.recordPracticeCheck(session,'smart');
            if (comparison) session.comparison=result.comparison=comparison;
            if (feedbackInstruction) result.skillProgress=skillPractice.progress();
            if (session.employee) result.historyEntry=historyEntry(session.id,session.employee);
            return send(result);
          }
        }
        if(req.method==='POST'&&url.pathname==='/api/settings'){
          if(hosted)throw httpError('Настройки ИИ задает администратор в Render',403);
          const input=await body(req);let parsed;
          try{parsed=new URL(input.base);}catch{throw httpError('Укажите адрес API');}
          if(parsed.username||parsed.password||parsed.search||parsed.hash||!(parsed.protocol==='https:'||(parsed.protocol==='http:'&&['localhost','127.0.0.1'].includes(parsed.hostname))))throw httpError('API требует HTTPS; HTTP разрешен только для локальной модели');
          if(typeof input.model!=='string'||!input.model.trim()||input.model.length>120||/[\r\n]/.test(input.model))throw httpError('Укажите название модели');
          if(!['responses','chat'].includes(input.style))throw httpError('Неизвестный протокол API');
          if(input.key!==undefined&&(typeof input.key!=='string'||input.key.length>2000||/[\r\n]/.test(input.key)))throw httpError('Некорректный ключ');
          connection.base=parsed.toString().replace(/\/$/,'');connection.model=input.model.trim();connection.style=input.style;
          if(input.clearKey)connection.key='';else if(input.key?.trim())connection.key=input.key.trim();
          return send(safeConnection(connection));
        }
        if(req.method==='POST'&&url.pathname==='/api/connection'){
          if(hosted)throw httpError('Проверка подключения доступна администратору',403);
          await body(req);const check=await call({...connection},'Верни JSON {"ok":true}. Это проверка соединения, без иных действий.',{},schemas.connection,'trainer_connection');
          if(check.ok!==true)throw httpError('ИИ не подтвердил соединение');
          return send({ok:true});
        }
        throw httpError('Маршрут не найден',404);
      }
      const assets={'/':['index.html','text/html'],'/index.html':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/styles.css':['styles.css','text/css'],'/favicon.svg':['favicon.svg','image/svg+xml']};
      assets['/workspace.css']=['workspace.css','text/css'];assets['/avatars.js']=['avatars.js','text/javascript'];assets['/api.js']=['api.js','text/javascript'];assets['/smart.css']=['smart.css','text/css'];assets['/typography.js']=['typography.js','text/javascript'];
      for (const script of ['composer-inputs.js','history-cache.js','skill-practice.js','workbook-reader.js','vendor/sheetjs-0.20.3.js']) assets['/'+script] = [script,'text/javascript'];
      assets['/vendor/SHEETJS-LICENSE.txt'] = ['vendor/SHEETJS-LICENSE.txt','text/plain'];
      assets['/login-background.webp'] = ['login-background.webp','image/webp'];
      assets['/exercise-backgrounds/feedback.webp'] = ['exercise-backgrounds/feedback.webp','image/webp'];
      for (const topic of ['smart','time','goals','pdca','delegation']) {
        const image = 'exercise-backgrounds/'+topic+'-dialogue.webp';
        assets['/'+image] = [image,'image/webp'];
      }
      for (const topic of ['smart','feedback','time','goals','pdca','delegation']) {
        const image = 'skill-backgrounds/'+topic+'.webp';
        assets['/'+image] = [image,'image/webp'];
      }
      // Only the eight packaged portraits are public; no arbitrary file paths.
      for(const gender of ['female','male'])for(let i=1;i<=4;i++){
        const portrait=gender+'-0'+i;
        for(const name of [portrait+'.webp',portrait+'-favicon.webp'])assets['/avatars/'+name]=['avatars/'+name,'image/webp'];
      }
      if(req.method!=='GET'&&req.method!=='HEAD')throw httpError('Метод не поддерживается',405);
      const asset=assets[url.pathname];if(!asset)throw httpError('Файл не найден',404);
      let resource=staticCache.get(asset[0]);
      if (!resource) {
        const content=await readFile(path.join(here,'public',asset[0]));
        resource={content,etag:'"'+createHash('sha256').update(content).digest('base64url')+'"'};
        if (hosted) staticCache.set(asset[0],resource);
      }
      if (asset[1]!=='text/html') {
        res.setHeader('ETag',resource.etag);
        res.setHeader('Cache-Control',asset[0]==='vendor/sheetjs-0.20.3.js'?
          'public, max-age=31536000, immutable':'public, max-age=0, must-revalidate');
        if ((req.headers['if-none-match']||'').split(',').some(tag=>tag.trim().replace(/^W\//,'')===resource.etag||tag.trim()==='*')) {
          res.writeHead(304);return res.end();
        }
      }
      res.writeHead(200,{'Content-Type':asset[1]+'; charset=utf-8'});res.end(req.method==='HEAD'?undefined:resource.content);
    }catch(error){
      bridge.recordError(error,req);
      if (res.destroyed) return;
      const failure={error:error.message||'Не удалось обработать запрос'};
      if (!res.headersSent) send(failure,error.status||400);
      else if (trainerStreamStarted) {
        res.end(JSON.stringify({...failure,status:error.status||400})+'\n');
      } else res.end();
    }
  });
  const alertTimer=sendRatingAlert ? setInterval(deliverRatingAlerts,60_000).unref() : null;
  if (sendRatingAlert) server.once('listening',deliverRatingAlerts);
  server.once('close',()=>{
    closing=true;
    clearInterval(alertTimer);
    stats.close();
  });
  return {server,smartTrainer,access,journal,stats};
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  await envFile();
  const port=Number(process.env.PORT||8765),{server}=await createApp();
  server.on('error',error=>{console.error(error.code==='EADDRINUSE'?`Порт ${port} занят. Откройте http://127.0.0.1:${port} или задайте другой PORT.`:error.message);process.exitCode=1;});
  const bind=process.env.NODE_ENV==='production'?'0.0.0.0':'127.0.0.1';
  server.listen(port,bind,()=>console.log(`Нейротренер запущен: ${bind}:${port}`));
}
