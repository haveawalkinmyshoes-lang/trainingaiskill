import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import path from 'node:path';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const average=values=>values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length*100)/100:null;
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
      usefulness INTEGER NOT NULL CHECK(usefulness BETWEEN 1 AND 5),
      feedback_quality INTEGER NOT NULL CHECK(feedback_quality BETWEEN 1 AND 5),
      improvement TEXT NOT NULL DEFAULT '',
      saved_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skill_completions (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, topic TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS skill_ratings (
      session_id TEXT PRIMARY KEY REFERENCES skill_completions(id),
      usefulness INTEGER NOT NULL CHECK(usefulness BETWEEN 1 AND 5),
      feedback_quality INTEGER NOT NULL CHECK(feedback_quality BETWEEN 1 AND 5),
      improvement TEXT NOT NULL DEFAULT '',
      saved_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS skill_completions_by_employee ON skill_completions(employee_id, topic);
    CREATE INDEX IF NOT EXISTS smart_trainings_by_employee ON trainings(employee_id, status);`);
    if(!this.db.prepare('PRAGMA table_info(ratings)').all().some(column=>column.name==='improvement'))this.db.exec("ALTER TABLE ratings ADD COLUMN improvement TEXT NOT NULL DEFAULT ''");
  }
  storage(){return {kind:'sqlite',persistent:this.persistent};}
  identity(employee,owner){const fullName=(employee?.fullName||'Локальный участник').normalize('NFKC').trim().replace(/\s+/g,' ');return {id:employee?.fullName?fullName.toLowerCase().replaceAll('ё','е'):'local:'+owner,name:fullName.split(' ').slice(0,2).join(' ')};}
  hasTraining(employee, owner) {
    const {id} = this.identity(employee, owner);
    return Boolean(this.db.prepare('SELECT 1 FROM trainings WHERE employee_id = ? LIMIT 1').get(id));
  }
  completedCount(topic, employee, owner) {
    const {id} = this.identity(employee, owner);
    if (topic === 'smart') return this.db.prepare("SELECT COUNT(*) AS count FROM trainings WHERE employee_id = ? AND status = 'completed'").get(id).count;
    return this.db.prepare('SELECT COUNT(*) AS count FROM skill_completions WHERE employee_id = ? AND topic = ?').get(id, topic).count;
  }
  completeSkill(session) {
    const {id} = this.identity(session.employee, session.progressOwner);
    this.db.prepare('INSERT INTO skill_completions VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').run(session.id, id, session.topic);
  }
  capture(s){
    const person=this.identity(s.employee,s.owner),completed=s.finishedByUser===true;
    const status=completed?'completed':s.complete?'abandoned':s.answers?'in_progress':'opened';
    this.db.prepare(`INSERT INTO trainings(id,employee_id,name,started_at,answers,status,accepted,finished_at) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET answers=excluded.answers,status=excluded.status,accepted=excluded.accepted,finished_at=COALESCE(trainings.finished_at,excluded.finished_at)`)
      .run(s.id,person.id,person.name,s.createdAt,s.answers,status,s.accepted?1:0,s.complete?Date.now():null);
  }
  own(id,employee,owner,scope){
    const query = scope === 'skills'
      ? "SELECT 'completed' AS status FROM skill_completions WHERE id=? AND employee_id=? AND topic IN ('feedback','goals','pdca')"
      : 'SELECT * FROM trainings WHERE id=? AND employee_id=?';
    const record = this.db.prepare(query).get(id,this.identity(employee,owner).id);
    if (!record) throw fail('Тренировка не найдена',404);
    return record;
  }
  rating(id,employee,owner,scope){
    this.own(id,employee,owner,scope);
    const table = scope === 'skills' ? 'skill_ratings' : 'ratings';
    return this.db.prepare(`SELECT usefulness,feedback_quality AS feedbackQuality,improvement,saved_at AS savedAt FROM ${table} WHERE session_id=?`).get(id)||null;
  }
  rate(id,employee,owner,input,scope){
    const record=this.own(id,employee,owner,scope);
    if(record.status!=='completed')throw fail('Оцени тренажёр после завершения тренировки',409);
    if(['usefulness','feedbackQuality'].some(k=>!Number.isInteger(input?.[k])||input[k]<1||input[k]>5))throw fail('Выбери оценку от 1 до 5 для каждого вопроса');
    const improvement = input.improvement;
    if (typeof improvement !== 'string' || !improvement.trim() || improvement.length > 3000) {
      throw fail('Напиши ответ на третий вопрос. До 3000 символов.');
    }
    const table = scope === 'skills' ? 'skill_ratings' : 'ratings';
    this.db.prepare(`INSERT INTO ${table}(session_id,usefulness,feedback_quality,improvement,saved_at) VALUES(?,?,?,?,?)
      ON CONFLICT(session_id) DO UPDATE SET usefulness=excluded.usefulness,feedback_quality=excluded.feedback_quality,improvement=excluded.improvement,saved_at=excluded.saved_at`).run(id,input.usefulness,input.feedbackQuality,improvement.trim(),Date.now());
    return {ok:true,rating:this.rating(id,employee,owner,scope)};
  }
  report(period='all'){
    if(!['7','30','90','all'].includes(period))throw fail('Неизвестный период');
    const after=period==='all'?0:Date.now()-Number(period)*86400000;
    const items=this.db.prepare(`SELECT t.id,t.name,t.employee_id AS employeeId,t.started_at AS startedAt,t.answers,t.status,t.accepted,t.finished_at AS finishedAt,
      r.usefulness,r.feedback_quality AS feedbackQuality,r.improvement,r.saved_at AS ratedAt FROM trainings t LEFT JOIN ratings r ON r.session_id=t.id WHERE t.started_at>=? ORDER BY t.started_at DESC,t.id`).all(after);
    const groups=new Map();
    for(const item of items){let group=groups.get(item.employeeId);if(!group){group={name:item.name,opened:0,started:0,completed:0,accepted:0,unfinished:0,ratings:0,usefulness:[],feedbackQuality:[],lastAt:0};groups.set(item.employeeId,group);}
      group.opened++;if(item.answers>0)group.started++;if(item.status==='completed')group.completed++;else if(item.answers>0)group.unfinished++;if(item.accepted&&item.status==='completed')group.accepted++;
      group.lastAt=Math.max(group.lastAt,item.startedAt);if(item.usefulness!==null){group.ratings++;group.usefulness.push(item.usefulness);group.feedbackQuality.push(item.feedbackQuality);}
    }
    const ratings=items.filter(i=>i.usefulness!==null),employees=[...groups.values()].map(g=>({...g,usefulness:average(g.usefulness),feedbackQuality:average(g.feedbackQuality)})).sort((a,b)=>b.completed-a.completed||a.name.localeCompare(b.name,'ru'));
    return {storage:this.storage(),period,totals:{employees:employees.length,opened:items.length,started:items.filter(i=>i.answers>0).length,completed:items.filter(i=>i.status==='completed').length,accepted:items.filter(i=>i.accepted&&i.status==='completed').length,ratings:ratings.length,usefulness:average(ratings.map(i=>i.usefulness)),feedbackQuality:average(ratings.map(i=>i.feedbackQuality))},employees,items:items.map(({employeeId,...i})=>i)};
  }
  csv(period){
    const report=this.report(period),cell=value=>'"'+String(value??'').replaceAll('"','""').replace(/^[=+@\-\t\r]/,"'$&")+'"';
    const rows=[['Сотрудник','Открыто','Начато','Завершено','Цель корректна','Не завершено','Анкет','Польза (средняя)','Качество ОС (среднее)'],...report.employees.map(e=>[e.name,e.opened,e.started,e.completed,e.accepted,e.unfinished,e.ratings,e.usefulness,e.feedbackQuality])];
    return '\uFEFF'+rows.map(row=>row.map(cell).join(';')).join('\r\n');
  }
  close(){this.db.close();}
}
