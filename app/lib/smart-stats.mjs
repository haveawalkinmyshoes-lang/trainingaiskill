import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {skillTranscript} from '../public/skill-transcript.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const average=values=>values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length*100)/100:null;
const statisticsTables=['ratings','skill_ratings','rating_alerts','practice_checks','trainings','skill_attempts',
  'skill_completions','required_surveys','intro_tour_visits','site_visits','site_visit_exports','performance_samples'];
function periodStart(period) {
  if (!['7','30','90','all'].includes(period)) throw fail('Неизвестный период');
  return period === 'all' ? 0 : Date.now()-Number(period)*86400000;
}
export class SmartStats{
  constructor(filename){
    this.persistent=filename!==':memory:';
    if(this.persistent)mkdirSync(path.dirname(filename),{recursive:true});
    this.db=new DatabaseSync(filename);this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
    this.db.exec(`CREATE TABLE IF NOT EXISTS trainings (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, name TEXT NOT NULL,
      started_at INTEGER NOT NULL, answers INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0, finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS ratings (
      session_id TEXT PRIMARY KEY REFERENCES trainings(id),
      usefulness INTEGER CHECK(usefulness BETWEEN 1 AND 5),
      feedback_quality INTEGER CHECK(feedback_quality BETWEEN 1 AND 5),
      improvement TEXT NOT NULL DEFAULT '',
      saved_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skill_completions (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, topic TEXT NOT NULL,
      name TEXT, started_at INTEGER, finished_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS skill_attempts (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, topic TEXT NOT NULL,
      name TEXT NOT NULL, started_at INTEGER NOT NULL, answers INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skill_ratings (
      session_id TEXT PRIMARY KEY REFERENCES skill_completions(id),
      usefulness INTEGER CHECK(usefulness BETWEEN 1 AND 5),
      feedback_quality INTEGER CHECK(feedback_quality BETWEEN 1 AND 5),
      improvement TEXT NOT NULL DEFAULT '',
      saved_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rating_alerts (
      scope TEXT NOT NULL, session_id TEXT NOT NULL, topic TEXT NOT NULL,
      usefulness INTEGER NOT NULL, feedback_quality INTEGER NOT NULL,
      next_attempt_at INTEGER NOT NULL, sent_at INTEGER,
      PRIMARY KEY (scope, session_id)
    );
    CREATE TABLE IF NOT EXISTS required_surveys (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, scope TEXT NOT NULL, topic TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS required_surveys_employee ON required_surveys(employee_id);
    CREATE TABLE IF NOT EXISTS intro_tour_visits (
      employee_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS site_visits (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, started_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL, active_ms INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS site_visits_by_employee ON site_visits(employee_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS site_visit_exports (
      id TEXT PRIMARY KEY, workbook BLOB
    );
    CREATE TABLE IF NOT EXISTS practice_checks (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, topic TEXT NOT NULL,
      transfer INTEGER NOT NULL, points INTEGER NOT NULL, maximum INTEGER NOT NULL, finished_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS practice_checks_by_employee ON practice_checks(employee_id, topic, transfer, finished_at);
    CREATE UNIQUE INDEX IF NOT EXISTS one_transfer_check_per_topic ON practice_checks(employee_id, topic) WHERE transfer=1;
    CREATE TABLE IF NOT EXISTS performance_samples (
      kind TEXT NOT NULL, milliseconds INTEGER NOT NULL, recorded_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS performance_samples_by_date ON performance_samples(recorded_at);
    CREATE INDEX IF NOT EXISTS skill_completions_by_employee ON skill_completions(employee_id, topic);
    CREATE INDEX IF NOT EXISTS smart_trainings_by_employee ON trainings(employee_id, status);
    CREATE TABLE IF NOT EXISTS statistics_state (
      id INTEGER PRIMARY KEY CHECK(id=1), generation TEXT NOT NULL, intro_tour_reset TEXT NOT NULL DEFAULT '1'
    );`);
    this.db.prepare('INSERT OR IGNORE INTO statistics_state(id,generation) VALUES (1,?)').run(randomUUID());
    if(!this.db.prepare('PRAGMA table_info(ratings)').all().some(column=>column.name==='improvement'))this.db.exec("ALTER TABLE ratings ADD COLUMN improvement TEXT NOT NULL DEFAULT ''");
    for (const table of ['ratings','skill_ratings']) {
      const columns=new Set(this.db.prepare(`PRAGMA table_info(${table})`).all().map(column=>column.name));
      for (const [column,min,max] of [['recommendation',0,10],['satisfaction',1,5],['ease',1,5]]) {
        if (!columns.has(column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER CHECK(${column} BETWEEN ${min} AND ${max})`);
      }
      if (this.db.prepare(`PRAGMA table_info(${table})`).all().some(column=>
        column.notnull && ['usefulness','feedback_quality'].includes(column.name))) {
        const parent=table==='ratings'?'trainings':'skill_completions';
        const reference=this.db.prepare(`PRAGMA foreign_key_list(${table})`).all().length ? ` REFERENCES ${parent}(id)` : '';
        const fields='session_id,usefulness,feedback_quality,recommendation,satisfaction,ease,improvement,saved_at';
        this.db.exec(`BEGIN IMMEDIATE;
          CREATE TABLE ${table}_updated (
            session_id TEXT PRIMARY KEY${reference},
            usefulness INTEGER CHECK(usefulness BETWEEN 1 AND 5),
            feedback_quality INTEGER CHECK(feedback_quality BETWEEN 1 AND 5),
            recommendation INTEGER CHECK(recommendation BETWEEN 0 AND 10),
            satisfaction INTEGER CHECK(satisfaction BETWEEN 1 AND 5),
            ease INTEGER CHECK(ease BETWEEN 1 AND 5),
            improvement TEXT NOT NULL DEFAULT '',
            saved_at INTEGER NOT NULL
          );
          INSERT INTO ${table}_updated(${fields}) SELECT ${fields} FROM ${table};
          DROP TABLE ${table};
          ALTER TABLE ${table}_updated RENAME TO ${table};
          COMMIT;`);
      }
    }
    const completionColumns = new Set(this.db.prepare('PRAGMA table_info(skill_completions)').all().map(column=>column.name));
    for (const [column,type] of [['name','TEXT'],['started_at','INTEGER'],['finished_at','INTEGER'],['result','TEXT']]) {
      if (!completionColumns.has(column)) this.db.exec(`ALTER TABLE skill_completions ADD COLUMN ${column} ${type}`);
    }
    if (!this.db.prepare('PRAGMA table_info(trainings)').all().some(column=>column.name==='result')) {
      this.db.exec('ALTER TABLE trainings ADD COLUMN result TEXT');
    }
    if (!this.db.prepare('PRAGMA table_info(intro_tour_visits)').all().some(column=>column.name==='revision')) {
      this.db.exec('ALTER TABLE intro_tour_visits ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
    }
    if (!this.db.prepare('PRAGMA table_info(statistics_state)').all().some(column=>column.name==='intro_tour_reset')) {
      this.db.exec("ALTER TABLE statistics_state ADD COLUMN intro_tour_reset TEXT NOT NULL DEFAULT '1'");
    }
  }
  storage(){return {kind:'sqlite',persistent:this.persistent};}
  isEmpty() {
    return !this.db.prepare(statisticsTables.map(table=>'SELECT 1 FROM '+table).join(' UNION ALL ')+' LIMIT 1').get();
  }
  generation() {
    return this.db.prepare('SELECT generation FROM statistics_state WHERE id=1').get().generation;
  }
  introTourReset() {
    return this.db.prepare('SELECT intro_tour_reset FROM statistics_state WHERE id=1').get().intro_tour_reset;
  }
  clearHistory(expectedGeneration) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.generation()!==expectedGeneration) throw fail('Статистика уже изменилась. Обнови страницу перед повтором.',409);
      this.db.exec(statisticsTables.map(table=>'DELETE FROM '+table+';').join('\n'));
      const generation=randomUUID();
      this.db.prepare('UPDATE statistics_state SET generation=?,intro_tour_reset=? WHERE id=1').run(generation,generation);
      this.db.exec('COMMIT');
      return generation;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  identity(employee,owner){const fullName=(employee?.fullName||'Локальный участник').normalize('NFKC').trim().replace(/\s+/g,' ');return {id:employee?.fullName?fullName.toLowerCase().replaceAll('ё','е'):'local:'+owner,name:fullName.split(' ').slice(0,2).join(' ')};}
  recordSiteLogin(visitId, employee, now=Date.now()) {
    this.db.prepare('INSERT INTO site_visits(id,employee_id,started_at,last_seen_at) VALUES (?,?,?,?)')
      .run(visitId,this.identity(employee).id,now,now);
  }
  recordSiteActivity(visitId, elapsed, now=Date.now()) {
    if (!Number.isInteger(elapsed) || elapsed<0 || elapsed>30_000) throw fail('Некорректная длительность посещения');
    this.db.prepare(`UPDATE site_visits SET active_ms=active_ms+MAX(0,MIN(?,?-last_seen_at)),
      last_seen_at=MAX(last_seen_at,?) WHERE id=?`).run(elapsed,now,now,visitId);
  }
  siteVisits(people) {
    const rows = this.db.prepare(`WITH ranked AS (SELECT employee_id AS employeeId, started_at AS lastAt, active_ms AS lastDuration,
      COUNT(*) OVER (PARTITION BY employee_id) AS count, AVG(active_ms) OVER (PARTITION BY employee_id) AS averageDuration,
      ROW_NUMBER() OVER (PARTITION BY employee_id ORDER BY started_at DESC,rowid DESC) AS position FROM site_visits)
      SELECT * FROM ranked WHERE position=1`).all();
    const byEmployee = new Map(rows.map(row=>[row.employeeId,row]));
    return [...people].map(employee=>{
      const {lastAt=null,lastDuration=null,count=0,averageDuration=null} = byEmployee.get(this.identity(employee).id) || {};
      return {name:employee.fullName,lastAt,lastDuration,count,averageDuration};
    }).sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  }
  siteVisitSummary(period) {
    return this.db.prepare(`SELECT COUNT(*) AS measuredVisits, AVG(active_ms) AS averageDuration
      FROM site_visits WHERE started_at>=? AND last_seen_at>started_at`).get(periodStart(period));
  }
  recordPerformance(kind,milliseconds) {
    this.db.prepare('INSERT INTO performance_samples(kind,milliseconds,recorded_at) VALUES (?,?,?)')
      .run(kind,milliseconds,Date.now());
  }
  performanceSummary(period) {
    const groups=new Map();
    const rows=this.db.prepare('SELECT kind,milliseconds FROM performance_samples WHERE recorded_at>=? ORDER BY milliseconds')
      .all(periodStart(period));
    for (const {kind,milliseconds} of rows) {
      if (!groups.has(kind)) groups.set(kind,[]);
      groups.get(kind).push(milliseconds);
    }
    return Object.fromEntries([...groups].map(([kind,times])=>[kind,{
      count:times.length,median:times[Math.ceil(times.length*.5)-1],p95:times[Math.ceil(times.length*.95)-1]
    }]));
  }
  exportAndResetSiteVisits(requestId, buildWorkbook) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const previous = this.db.prepare('SELECT workbook FROM site_visit_exports WHERE id=?').get(requestId);
      if (previous) {
        if (!previous.workbook) throw fail('Эта выгрузка устарела. Начни новую выгрузку.',410);
        this.db.exec('COMMIT');
        return Buffer.from(previous.workbook);
      }
      const workbook = buildWorkbook();
      this.db.prepare('INSERT INTO site_visit_exports(id,workbook) VALUES (?,?)').run(requestId,workbook);
      this.db.exec(`DELETE FROM site_visits;
        UPDATE site_visit_exports SET workbook=NULL WHERE workbook IS NOT NULL AND rowid NOT IN
          (SELECT rowid FROM site_visit_exports ORDER BY rowid DESC LIMIT 10);
        COMMIT;`);
      return workbook;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  recordIntroTourVisit(employee,owner,revision){
    const {id} = this.identity(employee,owner);
    return this.db.prepare(`INSERT INTO intro_tour_visits(employee_id,revision) VALUES (?,?)
      ON CONFLICT(employee_id) DO UPDATE SET revision=excluded.revision
      WHERE intro_tour_visits.revision < excluded.revision`).run(id,revision).changes === 1;
  }
  hasTraining(employee, owner) {
    const {id} = this.identity(employee, owner);
    return Boolean(this.db.prepare('SELECT 1 FROM trainings WHERE employee_id = ? LIMIT 1').get(id));
  }
  completedCount(topic, employee, owner) {
    const {id} = this.identity(employee, owner);
    if (topic === 'smart') return this.db.prepare("SELECT COUNT(*) AS count FROM trainings WHERE employee_id = ? AND status = 'completed'").get(id).count;
    return this.db.prepare('SELECT COUNT(*) AS count FROM skill_completions WHERE employee_id = ? AND topic = ?').get(id, topic).count;
  }
  practiceCheckpoints(employee,owner,now=Date.now()) {
    const {id} = this.identity(employee,owner);
    const first = this.db.prepare(`SELECT 'smart' AS topic, MIN(COALESCE(finished_at,started_at)) AS firstAt
      FROM trainings WHERE employee_id=? AND status='completed' HAVING firstAt IS NOT NULL
      UNION ALL SELECT topic, MIN(COALESCE(finished_at,started_at)) FROM skill_completions WHERE employee_id=?
      GROUP BY topic HAVING MIN(COALESCE(finished_at,started_at)) IS NOT NULL`).all(id,id);
    const transfers = new Set(this.db.prepare('SELECT DISTINCT topic FROM practice_checks WHERE employee_id=? AND transfer=1').all(id).map(row=>row.topic));
    return Object.fromEntries(first.map(({topic,firstAt})=>{
      const availableAt=firstAt+3*86400000;
      return [topic,{availableAt,ready:availableAt<=now,completed:transfers.has(topic)}];
    }));
  }
  recordPracticeCheck(session,topic) {
    if (!session.firstScore) return null;
    const {id} = this.identity(session.employee,session.progressOwner || session.owner);
    const {points,maximum}=session.firstScore;
    const transfer=Boolean(session.practiceCase);
    this.db.prepare(`INSERT INTO practice_checks(id,employee_id,topic,transfer,points,maximum,finished_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`).run(session.id,id,topic,Number(transfer),points,maximum,Date.now());
    if (!transfer) return null;
    const baseline=this.db.prepare(`SELECT points,maximum FROM practice_checks
      WHERE employee_id=? AND topic=? AND transfer=0 ORDER BY finished_at,id LIMIT 1`).get(id,topic);
    const current=this.db.prepare('SELECT points,maximum FROM practice_checks WHERE id=?').get(session.id);
    return current ? {baseline:baseline || null,current} : null;
  }
  completeSkill(session) {
    const {id,name} = this.identity(session.employee, session.progressOwner);
    const last = session.history?.at(-1);
    const submission = session.topic==='delegation' && last && session.history[0].question
      ? session.history.map(turn=>[turn.message,turn.question && 'Коллега: '+turn.question].filter(Boolean).join('\n\n')).join('\n\n')
      : last?.message;
    const result = last ? JSON.stringify({
      context:session.context,
      submission,
      review:[last.reply,last.review].filter(Boolean).join('\n\n'),
      dialogue:skillTranscript({...session,complete:true}),
      firstAssessment:session.firstAssessment
    }) : null;
    this.db.prepare(`INSERT INTO skill_completions(id, employee_id, topic, name, started_at, finished_at, result)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`)
      .run(session.id,id,session.topic,session.employee?.fullName || name,session.createdAt ?? null,Date.now(),result);
  }
  captureSkillAttempt(session) {
    const {id,name} = this.identity(session.employee,session.progressOwner);
    this.db.prepare(`INSERT INTO skill_attempts(id,employee_id,topic,name,started_at,answers)
      VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET answers=excluded.answers`)
      .run(session.id,id,session.topic,name,session.createdAt,session.history.filter(turn=>turn.review).length);
  }
  completedExercises(employee,owner){
    const {id} = this.identity(employee,owner);
    return this.db.prepare(`
      SELECT * FROM (
        SELECT id, 'smart' AS topic, finished_at AS finishedAt, started_at AS startedAt,
          json_extract(result,'$.firstAssessment') AS assessment
        FROM trainings WHERE employee_id=? AND status='completed'
        UNION ALL
        SELECT id, topic, finished_at AS finishedAt, started_at AS startedAt,
          json_extract(result,'$.firstAssessment') AS assessment
        FROM skill_completions WHERE employee_id=?
      )
      ORDER BY COALESCE(finishedAt, startedAt) DESC, id DESC`).all(id,id).map(({assessment,...entry})=>
      assessment ? {...entry,firstAssessment:JSON.parse(assessment)} : entry);
  }
  exerciseResult(sessionId,employee,owner){
    const {id} = this.identity(employee,owner);
    const row = this.db.prepare(`
      SELECT 'smart' AS topic, finished_at AS finishedAt, result
      FROM trainings WHERE id=? AND employee_id=? AND status='completed'
      UNION ALL
      SELECT topic, finished_at AS finishedAt, result
      FROM skill_completions WHERE id=? AND employee_id=?`).get(sessionId,id,sessionId,id);
    if (!row) throw fail('Тренировка не найдена',404);
    return {...row, result:row.result ? JSON.parse(row.result) : null};
  }
  exerciseTime(period='all'){
    const after = periodStart(period);
    const rows = this.db.prepare(`WITH timed AS (
      SELECT employee_id, name, 'smart' AS topic, finished_at-started_at AS duration
      FROM trainings WHERE status='completed' AND started_at>=? AND finished_at>=started_at
      UNION ALL
      SELECT employee_id, name, topic, finished_at-started_at
      FROM skill_completions WHERE started_at>=? AND finished_at>=started_at
    )
    SELECT employee_id, COALESCE(MAX(name),employee_id) AS name, topic, SUM(duration) AS duration
    FROM timed GROUP BY employee_id, topic`).all(after,after);
    const people = new Map();
    for (const {employee_id:id,name,topic,duration} of rows) {
      let person = people.get(id);
      if (!person) {
        person = {name, byTopic:{}, total:0};
        people.set(id,person);
      }
      if (name.length > person.name.length) person.name = name;
      person.byTopic[topic] = duration;
      person.total += duration;
    }
    return [...people.values()].sort((a,b)=>a.name.localeCompare(b.name,'ru'));
  }
  capture(s){
    const person=this.identity(s.employee,s.owner),completed=s.finishedByUser===true;
    const status=completed?'completed':s.complete?'abandoned':s.answers?'in_progress':'opened';
    const result = completed && s.history?.length ? JSON.stringify({
      submission:s.history.findLast(item=>item.role==='user')?.text,
      review:s.history.findLast(item=>item.role==='assistant')?.text,
      firstAssessment:s.firstAssessment,
      dialogue:[
        ...(s.practiceCase?[{role:'case',label:'Учебный кейс',text:s.practiceCase}]:[]),
        ...s.history.map(({role,text,answer})=>({role,text,...(answer?{answer}:{})}))
      ]
    }) : null;
    this.db.prepare(`INSERT INTO trainings(id,employee_id,name,started_at,answers,status,accepted,finished_at,result) VALUES(?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET answers=excluded.answers,status=excluded.status,accepted=excluded.accepted,
        finished_at=COALESCE(trainings.finished_at,excluded.finished_at),result=COALESCE(trainings.result,excluded.result)`)
      .run(s.id,person.id,person.name,s.createdAt,s.answers,status,s.accepted?1:0,s.complete?Date.now():null,result);
  }
  own(id,employee,owner,scope){
    const query = scope === 'skills'
      ? "SELECT 'completed' AS status, topic FROM skill_completions WHERE id=? AND employee_id=?"
      : 'SELECT * FROM trainings WHERE id=? AND employee_id=?';
    const record = this.db.prepare(query).get(id,this.identity(employee,owner).id);
    if (!record) throw fail('Тренировка не найдена',404);
    return record;
  }
  rating(id,employee,owner,scope){
    this.own(id,employee,owner,scope);
    const table = scope === 'skills' ? 'skill_ratings' : 'ratings';
    return this.db.prepare(`SELECT usefulness,feedback_quality AS feedbackQuality,recommendation,satisfaction,ease,improvement,saved_at AS savedAt FROM ${table} WHERE session_id=?`).get(id)||null;
  }
  requireSurvey(id,employee,owner,scope,topic){
    const table = scope==='smart' ? 'ratings' : 'skill_ratings';
    this.db.prepare(`INSERT OR IGNORE INTO required_surveys(id,employee_id,scope,topic)
      SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE session_id=?
        AND recommendation IS NOT NULL AND satisfaction IS NOT NULL AND ease IS NOT NULL)`)
      .run(id,this.identity(employee,owner).id,scope,topic,id);
  }
  pendingSurvey(employee,owner){
    return this.db.prepare('SELECT id,scope,topic FROM required_surveys WHERE employee_id=? ORDER BY rowid LIMIT 1')
      .get(this.identity(employee,owner).id) || null;
  }
  rate(id,employee,owner,input,scope='smart'){
    const record=this.own(id,employee,owner,scope);
    if(record.status!=='completed')throw fail('Оцени тренажёр после завершения тренировки',409);
    const {usefulness,feedbackQuality,satisfaction,ease,recommendation,improvement}=input ?? {};
    const legacy=usefulness!==undefined || feedbackQuality!==undefined;
    const validFive=value=>Number.isInteger(value) && value>=1 && value<=5;
    if (legacy && ![usefulness,feedbackQuality].every(validFive)) throw fail('Выбери оценку от 1 до 5 для каждого вопроса');
    if ([satisfaction,ease].some(value=>!(legacy && value===undefined) && !validFive(value))) {
      throw fail('Выбери оценки от 1 до 5 для удовлетворённости и лёгкости прохождения.');
    }
    if (!Number.isInteger(recommendation) || recommendation<0 || recommendation>10) {
      throw fail('Выбери оценку от 0 до 10 в вопросе о рекомендации тренажёра.');
    }
    if (improvement!=null && (typeof improvement !== 'string' || improvement.length > 3000)) {
      throw fail('Комментарий может содержать до 3000 символов.');
    }
    const table = scope === 'skills' ? 'skill_ratings' : 'ratings';
    const savedAt=Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`INSERT INTO ${table}(session_id,usefulness,feedback_quality,recommendation,satisfaction,ease,improvement,saved_at) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(session_id) DO UPDATE SET usefulness=COALESCE(excluded.usefulness,usefulness),
          feedback_quality=COALESCE(excluded.feedback_quality,feedback_quality),
          recommendation=excluded.recommendation,satisfaction=COALESCE(excluded.satisfaction,satisfaction),
          ease=COALESCE(excluded.ease,ease),improvement=CASE WHEN ? THEN excluded.improvement ELSE improvement END,saved_at=excluded.saved_at`)
        .run(id,usefulness??null,feedbackQuality??null,recommendation,satisfaction??null,ease??null,improvement?.trim()??'',savedAt,improvement!=null?1:0);
      if (legacy && Math.min(usefulness,feedbackQuality)<=3) {
        this.db.prepare(`INSERT INTO rating_alerts(scope,session_id,topic,usefulness,feedback_quality,next_attempt_at)
          VALUES(?,?,?,?,?,?) ON CONFLICT(scope,session_id) DO NOTHING`)
          .run(scope,id,record.topic||'smart',input.usefulness,input.feedbackQuality,savedAt);
      }
      this.db.prepare(`DELETE FROM required_surveys WHERE id=? AND scope=? AND EXISTS
        (SELECT 1 FROM ${table} WHERE session_id=? AND recommendation IS NOT NULL AND satisfaction IS NOT NULL AND ease IS NOT NULL)`)
        .run(id,scope,id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return {ok:true,rating:this.rating(id,employee,owner,scope)};
  }
  claimRatingAlert(now){
    return this.db.prepare(`UPDATE rating_alerts SET next_attempt_at=?
      WHERE rowid=(SELECT rowid FROM rating_alerts
        WHERE sent_at IS NULL AND next_attempt_at<=? ORDER BY next_attempt_at LIMIT 1)
      RETURNING scope, session_id AS id, topic, usefulness, feedback_quality AS feedbackQuality`)
      .get(now+15*60_000,now);
  }
  markRatingAlertSent({scope,id},now){
    this.db.prepare('UPDATE rating_alerts SET sent_at=? WHERE scope=? AND session_id=?').run(now,scope,id);
  }
  report(period='all',{includeComments=true}={}){
    const after=periodStart(period);
    const comment=includeComments?'r.improvement':'NULL';
    const items=this.db.prepare(`WITH other_attempts AS (
      SELECT id, employee_id, topic, name, started_at, answers FROM skill_attempts
      UNION ALL
      SELECT c.id,c.employee_id,c.topic,COALESCE(c.name,c.employee_id),
        COALESCE(c.started_at,c.finished_at,0),NULL
      FROM skill_completions c WHERE NOT EXISTS (SELECT 1 FROM skill_attempts a WHERE a.id=c.id)
    )
    SELECT t.id,t.name,t.employee_id AS employeeId,'smart' AS topic,t.started_at AS startedAt,t.answers,t.status,t.accepted,t.finished_at AS finishedAt,
      r.usefulness,r.feedback_quality AS feedbackQuality,r.recommendation,r.satisfaction,r.ease,${comment} AS improvement,r.saved_at AS ratedAt
    FROM trainings t LEFT JOIN ratings r ON r.session_id=t.id WHERE t.started_at>=?
    UNION ALL
    SELECT a.id,a.name,a.employee_id,a.topic,a.started_at,a.answers,
      CASE WHEN c.id IS NOT NULL THEN 'completed' WHEN a.answers>0 THEN 'in_progress' ELSE 'opened' END,
      NULL,c.finished_at,r.usefulness,r.feedback_quality,r.recommendation,r.satisfaction,r.ease,${comment},r.saved_at
    FROM other_attempts a LEFT JOIN skill_completions c ON c.id=a.id LEFT JOIN skill_ratings r ON r.session_id=a.id
    WHERE a.started_at>=? ORDER BY startedAt DESC,id`).all(after,after);
    const groups=new Map();
    for(const item of items){let group=groups.get(item.employeeId);if(!group){group={name:item.name,opened:0,started:0,completed:0,accepted:0,unfinished:0,ratings:0,usefulness:[],feedbackQuality:[],lastAt:0};groups.set(item.employeeId,group);}
      group.opened++;if(item.answers>0||item.status==='completed')group.started++;if(item.status==='completed')group.completed++;else if(item.answers>0)group.unfinished++;if(item.accepted&&item.status==='completed')group.accepted++;
      group.lastAt=Math.max(group.lastAt,item.startedAt);
      if(item.ratedAt!==null)group.ratings++;
      if(item.usefulness!==null)group.usefulness.push(item.usefulness);
      if(item.feedbackQuality!==null)group.feedbackQuality.push(item.feedbackQuality);
    }
    const ratings=items.filter(i=>i.ratedAt!==null),employees=[...groups.values()].map(g=>({...g,usefulness:average(g.usefulness),feedbackQuality:average(g.feedbackQuality)})).sort((a,b)=>b.completed-a.completed||a.name.localeCompare(b.name,'ru'));
    const recommendations=ratings.map(i=>i.recommendation).filter(value=>value!==null);
    const satisfaction=ratings.map(i=>i.satisfaction).filter(value=>value!==null);
    const ease=ratings.map(i=>i.ease).filter(value=>value!==null);
    const promoters = recommendations.filter(value=>value>=9).length;
    const detractors = recommendations.filter(value=>value<=6).length;
    const nps = recommendations.length ? Math.round(100*(promoters-detractors)/recommendations.length) : null;
    const completionsByTopic = new Map(), topicsByEmployee = new Map();
    let completed = 0;
    for (const item of items) {
      if (item.status!=='completed') continue;
      completed++;
      if (!completionsByTopic.has(item.topic)) completionsByTopic.set(item.topic,{completed:0,people:new Set()});
      const topic = completionsByTopic.get(item.topic);
      topic.completed++;
      topic.people.add(item.employeeId);
      if (!topicsByEmployee.has(item.employeeId)) topicsByEmployee.set(item.employeeId,new Set());
      topicsByEmployee.get(item.employeeId).add(item.topic);
    }
    const byExerciseCount = {};
    for (const topics of topicsByEmployee.values()) byExerciseCount[topics.size] = (byExerciseCount[topics.size] ?? 0)+1;
    const analytics = {
      completionsByTopic:Object.fromEntries([...completionsByTopic].map(([topic,row])=>[topic,{completed:row.completed,people:row.people.size}])),
      byExerciseCount,
      participants:topicsByEmployee.size,
      recommendationAverage:average(recommendations),
      csi:satisfaction.length ? Math.round(100*satisfaction.reduce((total,value)=>total+value,0)/(5*satisfaction.length)) : null,
      csiResponses:satisfaction.length,
      ces:average(ease),
      cesResponses:ease.length,
      npsGroups:{promoters,passives:recommendations.length-promoters-detractors,detractors}
    };
    return {storage:this.storage(),period,totals:{employees:employees.length,opened:items.length,started:items.filter(i=>i.answers>0||i.status==='completed').length,completed,accepted:items.filter(i=>i.accepted&&i.status==='completed').length,ratings:ratings.length,usefulness:average(ratings.map(i=>i.usefulness).filter(value=>value!==null)),feedbackQuality:average(ratings.map(i=>i.feedbackQuality).filter(value=>value!==null)),nps,npsResponses:recommendations.length},analytics,employees,items:items.map(({employeeId,...i})=>i)};
  }
  csv(period){
    const report=this.report(period),cell=value=>'"'+String(value??'').replaceAll('"','""').replace(/^[=+@\-\t\r]/,"'$&")+'"';
    const rows=[['Сотрудник','Открыто','Начато','Завершено','Цель корректна','Не завершено','Анкет','Польза (средняя)','Качество ОС (среднее)'],...report.employees.map(e=>[e.name,e.opened,e.started,e.completed,e.accepted,e.unfinished,e.ratings,e.usefulness,e.feedbackQuality])];
    return '\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
  }
  close(){this.db.close();}
}
