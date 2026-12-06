import assert from 'node:assert/strict';
import test from 'node:test';
import {structuredCall} from '../lib/ai.mjs';
import {reviewStream} from '../lib/response-stream.mjs';

const sse = data => 'data: '+JSON.stringify(data)+'\r\n\r\n';

test('Responses stream previews decoded review fields before the validated final response',async()=>{
  const encoder = new TextEncoder();
  let upstream;
  const response = new Response(new ReadableStream({start(controller){upstream=controller;}}),{
    headers:{'Content-Type':'text/event-stream'}
  });
  const previews=[];
  const firstPreview=Promise.withResolvers();
  const progress=reviewStream(text=>{previews.push(text);firstPreview.resolve();},fields=>{
    return fields.onTopic ? fields.steps?.opening?.observation : '';
  });
  const review={onTopic:true,steps:{opening:{observation:'Начни с «зачем».',improvement:''}}};
  const pending=structuredCall({key:'fixture',base:'http://localhost',model:'gpt-6.1-sol'},'fixture',{}, {},'trainer_test',async(_url,request)=>{
    assert.equal(JSON.parse(request.body).stream,true);
    return response;
  },progress);
  const initial=sse({type:'response.output_text.delta',delta:'{"onTopic":true,"steps":{"opening":{"observation":"Начни с «зачем».",'});
  const bytes=encoder.encode(initial);
  const split=bytes.findIndex(byte=>byte>=192)+1;
  upstream.enqueue(bytes.slice(0,split));
  upstream.enqueue(bytes.slice(split));
  await firstPreview.promise;
  assert.deepEqual(previews,['Начни с «зачем».']);
  upstream.enqueue(encoder.encode(sse({type:'response.completed',response:{status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(review)}]}]}})));
  upstream.close();
  assert.deepEqual(await pending,review);
});

test('Chat streams keep truncation handling after a preview arrives',async()=>{
  const events=sse({choices:[{delta:{content:'{"text":"Пример"'},finish_reason:null}]})+
    sse({choices:[{delta:{},finish_reason:'length'}]})+'data: [DONE]\n\n';
  const previews=[];
  await assert.rejects(structuredCall({key:'fixture',base:'http://localhost',model:'fixture',style:'chat'},'fixture',{}, {},'trainer_test',
    async()=>new Response(events,{headers:{'Content-Type':'text/event-stream'}}),reviewStream(text=>previews.push(text),fields=>fields.text)),/Ответ модели обрезан/);
  assert.deepEqual(previews,['Пример']);
});
