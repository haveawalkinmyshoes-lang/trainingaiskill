import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {createApp} from '../server.mjs';

test('Media is scoped to an active conversation and recognition limits follow the employee across logins', async t => {
  const png = Buffer.from('89504e470d0a1a0a','hex');
  const ogg = Buffer.from('OggS fixture');
  let images = 0, audio = 0, offTopic = 0;
  const app = await createApp({
    statsPath:':memory:', accessRequired:true,
    employeeAllowlist:[{fullName:'Тестов Тест'}], connection:{key:'fixture'},
    call:async (_connection,_instructions,_input,_schema,name) => {
      if (name === 'smart_image_goals') { images++; return {goals:['Проверить заявки до пятницы']}; }
      offTopic++;
      return {onTopic:false};
    },
    transcribeSmartAudio:async (_connection,file) => {
      assert.equal(file.extension,'ogg');audio++;return 'Подготовить отчёт';
    }
  });
  app.server.listen(0,'127.0.0.1');
  await once(app.server,'listening');
  t.after(() => { app.server.closeAllConnections(); app.server.close(); });

  const base = 'http://127.0.0.1:' + app.server.address().port;
  let cookie = '', csrf = '';
  async function request(route, data, mime = 'application/json') {
    const response = await fetch(base+'/api/'+route, {
      method:data === undefined ? 'GET' : 'POST',
      headers:{Cookie:cookie,Origin:base,...(data === undefined ? {} : {'X-CSRF-Token':csrf,'Content-Type':mime})},
      body:mime === 'application/json' ? JSON.stringify(data) : data
    });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';',1)[0];
    const value = await response.json();
    if (value.csrf) csrf = value.csrf;
    return {status:response.status,value};
  }
  async function loginAndStart() {
    await request('auth/status');
    assert.equal((await request('auth/login',{fullName:'Тестов Тест'})).status,200);
    const {value} = await request('smart/sessions',{});
    return 'smart/sessions/' + value.id;
  }

  const session = await loginAndStart();
  assert.equal((await request(session+'/image-goals',png,'image/gif')).status,415);
  assert.equal((await request(session+'/image-goals',Buffer.from('not PNG'),'image/png')).status,400);
  assert.equal((await request(session+'/dictation',ogg,'audio/ogg')).value.text,'Подготовить отчёт');
  for (let i=0;i<9;i++) assert.equal((await request(session+'/image-goals',png,'image/png')).status,200);
  assert.equal((await request(session+'/image-goals',png,'image/png')).status,429);
  for (let i=0;i<40;i++) assert.equal((await request(session+'/turn',{message:'Посторонний запрос',requestId:String(i)})).status,422);
  assert.equal((await request(session+'/turn',{message:'Посторонний запрос',requestId:'blocked'})).status,429);
  assert.deepEqual((await request(session)).value.history,[]);
  assert.equal((await request('auth/logout',{})).status,200);
  const next = await loginAndStart();
  assert.equal((await request(session+'/image-goals',png,'image/png')).status,404);
  assert.equal((await request(next+'/image-goals',png,'image/png')).status,429);
  assert.deepEqual({images,audio,offTopic},{images:9,audio:1,offTopic:40});
});
