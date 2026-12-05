const maxFileSize = 5 * 1024 * 1024;
const recordingTime = 45000;
const workbookTime = 12000;
const imageTypes = {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};

export function createComposerInputs({api, activeSession}) {
  const $ = id => document.getElementById(id);
  const send = $('send-message');
  return fieldMedia({
    api, activeSession, smart:true, input:$('message-input'), fileInput:$('goal-file'),
    attach:$('attach-goal'), dictate:$('dictate-goal'), status:$('composer-input-status'),
    panel:$('imported-goals'), select:$('imported-goal'), preview:$('imported-goal-preview'), use:$('use-imported-goal'),
    onSync(blocked) { send.disabled = $('finish-conversation').disabled = blocked; }
  });
}

export function createAdditionalMedia({api, fields, activeSession, onSync}) {
  const toolbar = document.querySelector('#message-form .composer-tools');
  const controllers = fields.map(input=>{
    let editor = input.closest('.composer-editor');
    if (!editor) {
      editor = document.createElement('div');
      editor.className = 'composer-editor';
      input.before(editor);
      editor.append(input);
    }
    const tools = toolbar.cloneNode(true);
    const attach = tools.querySelector('#attach-goal');
    const dictate = tools.querySelector('#dictate-goal');
    attach.removeAttribute('id');
    dictate.removeAttribute('id');
    attach.title = 'Прикрепить файл';
    const label = input.labels[0];
    attach.setAttribute('aria-label',input.id.startsWith('time-') && label ? 'Прикрепить файл в раздел «'+label.textContent.replace(/:$/,'')+'»' : attach.title);
    attach.disabled = dictate.disabled = true;
    const fileInput = document.getElementById('goal-file').cloneNode();
    fileInput.removeAttribute('id');
    fileInput.accept += ',.txt,.csv';
    editor.prepend(tools,fileInput);
    const status = document.getElementById('composer-input-status').cloneNode();
    status.removeAttribute('id');
    status.hidden = true;
    status.classList.add('composer-input-status');
    const panel = document.getElementById('imported-goals').cloneNode(true);
    panel.removeAttribute('id');
    panel.hidden = true;
    const select = panel.querySelector('select');
    const preview = panel.querySelector('p');
    const use = panel.querySelector('button');
    select.id = input.id+'-import';
    preview.id = input.id+'-preview';
    use.removeAttribute('id');
    panel.querySelector('label').htmlFor = select.id;
    panel.querySelector('label').textContent = 'Выбери текст из файла';
    select.setAttribute('aria-describedby',preview.id);
    editor.after(status,panel);
    return fieldMedia({api,input,fileInput,attach,dictate,status,panel,select,preview,use,onSync,
      activeSession:()=>input.disabled || input.closest('[hidden]') ? null : activeSession()});
  });
  return {
    sync:()=>controllers.forEach(controller=>controller.sync()),
    reset:()=>controllers.forEach(controller=>controller.reset()),
    isPending:()=>controllers.some(controller=>controller.isPending())
  };
}

function fieldMedia({api,activeSession,smart=false,input,fileInput,attach,dictate,status,panel,select,preview,use,onSync}) {
  let choices = [];
  let pending;

  function showStatus(text = '') {
    status.hidden = !text;
    status.textContent = text;
  }

  function sync() {
    const active = Boolean(activeSession());
    const recording = Boolean(pending?.stopRecording);
    attach.disabled = !active || Boolean(pending);
    dictate.disabled = !active || (Boolean(pending) && !recording);
    onSync?.(!active || Boolean(pending));
    use.disabled = !active || Boolean(pending);
    dictate.classList.toggle('recording', recording);
    const label = recording ? 'Остановить запись и распознать' : 'Начать диктовку';
    dictate.setAttribute('aria-label', label);
    dictate.title = label;
  }

  function clearChoices() {
    choices = [];
    panel.hidden = true;
    select.replaceChildren();
    preview.textContent = '';
  }

  function reset() {
    const cancelled = pending;
    pending = undefined;
    cancelled?.cancel?.();
    clearChoices();
    showStatus();
    sync();
  }

  function begin(message) {
    clearChoices();
    const job = {session:activeSession()};
    pending = job;
    showStatus(message);
    sync();
    return job;
  }

  function isCurrent(job) {
    return pending === job && activeSession() === job.session;
  }

  function finish(job) {
    if (pending !== job) return;
    pending = undefined;
    sync();
  }

  function showChoices(items) {
    choices = items;
    select.replaceChildren(...choices.map(({label,text}, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      const summary = text.replace(/\s+/g,' ');
      option.textContent = `${label} - ${summary.length > 78 ? summary.slice(0,77) + '…' : summary}`;
      return option;
    }));
    panel.hidden = false;
    select.onchange();
  }
  select.onchange = () => { preview.textContent = choices[Number(select.value)]?.text || ''; };

  function insert(text) {
    const draft = input.value;
    const result = draft.trim() ? draft + '\n' + text : text;
    if (result.length > input.maxLength) {
      showStatus('Чтобы вставить текст, сократи содержимое поля до '+input.maxLength+' символов вместе с новым текстом.');
      return false;
    }
    input.value = result;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
    input.setSelectionRange(result.length, result.length);
    showStatus('Проверь формулировку в поле и отправь, когда будешь готов.');
    return true;
  }
  use.onclick = () => {
    const selected = choices[Number(select.value)];
    if (selected && activeSession() && !pending && insert(selected.text)) clearChoices();
  };

  attach.onclick = () => { if (!pending && activeSession()) fileInput.click(); };
  function mediaPath(job,operation) {
    return smart ? `smart/sessions/${job.session}/${operation}` :
      'account/media/'+(operation==='image-goals'?'image-text':operation);
  }
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file || pending || !activeSession()) return;
    const extension = file.name.split('.').at(-1).toLowerCase();
    const isWorkbook = extension === 'xls' || extension === 'xlsx';
    const isText = !smart && ['txt','csv'].includes(extension);
    const mime = Object.hasOwn(imageTypes, extension) ? imageTypes[extension] : '';
    if (!mime && !isWorkbook && !isText) return showStatus(smart ? 'Выбери изображение JPG, PNG, WebP или Excel (.xls, .xlsx).' :
      'Выбери изображение JPG, PNG, WebP, Excel, CSV или TXT.');
    if (file.size === 0 || file.size > maxFileSize) return showStatus('Выбери непустой файл размером до 5 МБ.');
    const job = begin(mime ? 'Распознаём текст на изображении…' : 'Читаем файл…');
    try {
      const items = isWorkbook ? await readWorkbookFile(file, extension, job, isCurrent, smart ? undefined : 'tasks') :
        isText ? [{label:file.name,text:(await file.text()).trim()}] :
        (await api(mediaPath(job,'image-goals'), file.slice(0,file.size,mime))).goals.map((text,index) => ({label:smart?`Цель ${index + 1}`:`Текст ${index + 1}`, text}));
      if (!isCurrent(job)) return;
      if (isText && items[0].text.includes('\uFFFD')) return showStatus('Сохрани файл в UTF-8 и прикрепи его ещё раз.');
      if (!smart) {
        const text = items.map(item=>item.text).filter(Boolean).join('\n');
        if (text) {
          if (!insert(text)) showChoices([{label:file.name,text}]);
        }
        else showStatus('В файле нет читаемого текста.');
      } else if (items.length) {
        showChoices(items);
        showStatus('Выбери цель, которую хочешь разобрать.');
        select.focus();
      } else {
        showStatus(isWorkbook ? 'В Excel не найден текст. Проверь, что цели находятся на видимом листе.' : 'На изображении не найдено читаемой рабочей цели.');
      }
    } catch (error) {
      if (isCurrent(job)) showStatus(error.message);
    } finally { finish(job); }
  };

  dictate.onclick = async () => {
    if (pending?.stopRecording) return pending.stopRecording();
    if (pending || !activeSession()) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') {
      return showStatus('Этот браузер не поддерживает диктовку. Введи текст вручную.');
    }
    const format = ['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus','audio/ogg'].find(type => MediaRecorder.isTypeSupported(type));
    if (!format) return showStatus('В этом браузере нет подходящего формата для записи звука.');
    const job = begin('Разреши доступ к микрофону, чтобы начать диктовку.');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({audio:true});
      if (!isCurrent(job)) return stream.getTracks().forEach(track => track.stop());
      const recorder = new MediaRecorder(stream, {mimeType:format});
      const chunks = [];
      let timer;
      const release = () => { clearTimeout(timer); stream.getTracks().forEach(track => track.stop()); };
      recorder.ondataavailable = ({data}) => { if (data.size) chunks.push(data); };
      job.stopRecording = () => {
        if (recorder.state === 'recording') recorder.stop();
        job.stopRecording = undefined;
        showStatus('Распознаём запись…');
        sync();
      };
      job.cancel = () => { if (recorder.state !== 'inactive') recorder.stop(); release(); };
      recorder.onerror = () => {
        release();
        if (isCurrent(job)) showStatus('Не удалось записать звук. Проверь микрофон.');
        finish(job);
      };
      recorder.onstop = async () => {
        release();
        if (!isCurrent(job)) return;
        job.stopRecording = undefined;
        showStatus('Распознаём запись…');
        sync();
        try {
          const audio = new Blob(chunks, {type:(recorder.mimeType || format).split(';')[0]});
          if (!audio.size) return showStatus('Запись пуста. Попробуй надиктовать текст ещё раз.');
          if (audio.size > maxFileSize) return showStatus('Запись слишком большая. Попробуй диктовать короче.');
          const {text} = await api(mediaPath(job,'dictation'), audio);
          if (!isCurrent(job)) return;
          if (!text) showStatus('Речь не распознана. Попробуй ещё раз.');
          else if (!insert(text)) showChoices([{label:'Диктовка', text}]);
        } catch (error) {
          if (isCurrent(job)) showStatus(error.message);
        } finally { finish(job); }
      };
      recorder.start();
      showStatus('Запись идёт. Нажми микрофон ещё раз, чтобы завершить. Максимум 45 секунд.');
      timer = setTimeout(job.stopRecording, recordingTime);
      sync();
    } catch (error) {
      stream?.getTracks().forEach(track => track.stop());
      if (isCurrent(job)) showStatus(error.name === 'NotAllowedError' ? 'Разреши доступ к микрофону в браузере или введи текст вручную.' : 'Микрофон недоступен. Проверь подключение.');
      finish(job);
    }
  };

  return {sync, reset, isPending:() => Boolean(pending)};
}

export async function readWorkbookFile(file, extension, job, isCurrent, mode) {
  const buffer = await file.arrayBuffer();
  if (!isCurrent(job)) return [];
  const worker = new Worker('/workbook-reader.js');
  return new Promise((resolve,reject) => {
    function stop() { clearTimeout(timer); worker.terminate(); }
    const timer = setTimeout(() => {
      stop();
      reject(new Error('Excel не удалось прочитать вовремя. Попробуй файл с меньшим числом строк.'));
    }, workbookTime);
    job.cancel = () => { stop(); resolve([]); };
    worker.onmessage = ({data}) => { stop(); if (data.error) reject(new Error(data.error)); else resolve(data.choices); };
    worker.onerror = () => { stop(); reject(new Error('Не удалось открыть Excel. Проверь файл и попробуй снова.')); };
    worker.postMessage({buffer,extension,mode}, [buffer]);
  });
}
