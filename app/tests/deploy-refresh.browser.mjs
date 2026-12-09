import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {createApp} from '../server.mjs';
import {feedback} from './smart-fixtures.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const revisions=['a','b','c'].map(letter=>letter.repeat(40));
let app;
let port=0;
const employee={fullName:'Петров Иван Сергеевич'};
async function start(revision) {
  process.env.RENDER_GIT_COMMIT=revision;
  app=await createApp({
    accessRequired:true,employeeAllowlist:[employee],statsPath:':memory:',
    connection:{key:'fixture-not-real'},call:async()=>feedback()
  });
  app.server.listen(port,'127.0.0.1');
  await once(app.server,'listening');
  port=app.server.address().port;
}
async function stop() {
  if (!app?.server.listening) return;
  const closed=once(app.server,'close');
  app.server.close();
  app.server.closeAllConnections();
  await closed;
}

const browser=await chromium.launch({channel:'msedge'});
try {
  await start(revisions[0]);
  const page=await browser.newPage();
  await page.clock.install();
  const origin='http://127.0.0.1:'+port;
  const draft=page.locator('#message-input');
  await page.goto(origin);
  const login=async()=>{
    await page.locator('#login-full-name').fill('Иван Петров');
    await page.locator('#login-submit').click();
    await page.locator('#topics-view').waitFor();
  };
  await login();
  await page.locator('#intro-tour-skip').click();
  await page.locator('#enter-smart').click();
  await page.locator('#smart-assignee').selectOption('self');
  await draft.fill('Сократить время подготовки отчёта.');

  await page.route(origin+'/healthz',route=>route.fulfill({json:{ok:true,revision:revisions[1]}}));
  await page.route(origin+'/',async route=>{
    const response=await route.fetch();
    const body=(await response.text()).replace(revisions[0],revisions[1]);
    await route.fulfill({response,body});
  });
  const reloaded=page.waitForEvent('load');
  await page.clock.fastForward(21_000);
  await reloaded;
  await draft.waitFor();
  assert.equal(await draft.inputValue(),'Сократить время подготовки отчёта.');
  assert.equal(await page.locator('#smart-assignee').inputValue(),'self');
  assert(await page.locator('#recovered-draft').isHidden());

  await page.locator('#send-message').click();
  await page.locator('#chat-guide .criterion-status:visible').first().waitFor();
  const continuation='Проверять время по отчёту CRM.';
  await draft.fill(continuation);
  await page.unroute(origin+'/healthz');
  await page.unroute(origin+'/');
  await stop();
  await start(revisions[2]);

  await page.clock.fastForward(21_000);
  await page.locator('#login-view').waitFor();
  assert.equal(await page.locator('meta[name="trainer-revision"]').getAttribute('content'),revisions[2]);
  await login();
  const recovered=page.locator('#recovered-draft textarea');
  await recovered.waitFor();
  assert.equal(await recovered.inputValue(),continuation);
  console.log('The open tab updated automatically and preserved drafts with and without a server restart.');
} finally {
  await browser.close();
  await stop();
}
