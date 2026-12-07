import {createAdditionalMedia,readWorkbookFile} from '/composer-inputs.js';

const topics = {
  feedback: {
    title: 'Обратная связь',
    situation: 'С кем предстоит разговор, что произошло и чего ты хочешь добиться?',
    firstMessage: 'Предоставь обратную связь. Шпаргалка справа поможет это сделать.',
    submit: 'Дать обратную связь',
    nextMessage: 'Попробуешь еще раз?'
  },
  time: {
    title: 'Управление временем',
    submit: 'Получить рекомендации',
    situation: 'Твои задачи на день, неделю и месяц',
    firstMessage: 'Какие инструменты будешь использовать и как?',
    nextMessage: 'Как ты доработаешь план?',
    reply: 'Проверка плана'
  },
  goals: {
    title: 'Целеполагание',
    inlinePrompt: true,
    situation: 'Какой результат команды ты хочешь изменить за квартал и зачем?',
    firstMessage: 'Сформулируй одну цель, три ключевых результата и запланируй проверку прогресса.',
    submit: 'Получить рекомендации',
    nextMessage: 'Как ты доработаешь цель и ключевые результаты?'
  },
  pdca: {
    title: 'Улучшение рабочих процессов',
    inlinePrompt: true,
    situation: 'Какой рабочий процесс ты хочешь улучшить и что в нём регулярно идёт не так?',
    firstMessage: 'Опиши проверку одного изменения по шагам Plan, Do, Check и Act.',
    submit: 'Получить рекомендации',
    nextMessage: 'Как ты доработаешь свой цикл?'
  },
  delegation: {
    title: 'Делегирование',
    inlinePrompt: true,
    situation: 'Какую задачу ты хочешь передать, кому и какой результат нужен?',
    firstMessage: 'Представь, что коллега перед тобой. Как ты передашь ему задачу?',
    submit: 'Передать задачу',
    nextMessage: 'Как ты уточнишь договорённость с коллегой?'
  }
};
const storageKey = 'nt-current-skill';
const periods = {day:'ДЕНЬ', week:'НЕДЕЛЯ', month:'МЕСЯЦ'};

function periodHeading(value) {
  const match = /^(?:#{1,6}\s+)?(?:план\s+на\s+)?(день|недел[яю]|месяц)\s*(?::\s*(.*))?$/iu.exec(value.trim());
  if (!match) return {};
  const heading = match[1].toUpperCase().replace(/Ю$/, 'Я');
  return {period:Object.keys(periods).find(key => periods[key] === heading), task:match[2]};
}

function readPlan(sheets) {
  const tasks = {day:[], week:[], month:[]};
  for (const {name, rows} of sheets) {
    const columnHeadings = rows.findIndex(row => new Set(row.map(cell => {
      const {period,task} = periodHeading(cell);
      return task ? undefined : period;
    }).filter(Boolean)).size >= 2);
    if (columnHeadings >= 0) {
      const columns = rows[columnHeadings].map(cell => periodHeading(cell).period);
      for (const row of rows.slice(columnHeadings + 1)) {
        columns.forEach((period, index) => {
          const task = row[index]?.trim();
          if (period && task) tasks[period].push(task);
        });
      }
      continue;
    }
    let active = periodHeading(name).period;
    for (const row of rows) {
      const cells = row.map(cell => cell.trim()).filter(Boolean);
      if (!cells.length) continue;
      const {period, task} = periodHeading(cells[0]);
      if (period) {
        active = period;
        cells.splice(0, 1, task || '');
      }
      const text = cells.filter(Boolean).join(' · ');
      if (active && text) tasks[active].push(text);
    }
  }
  return Object.fromEntries(Object.entries(tasks).map(([period, rows]) => [period, rows.join('\n')]));
}

export function createSkillPractice({api, $, el, show, enter, loading, isBusy, toast, messageRow, renderCriteria, showSkillRating, onComplete,drafts,trainerRequest}) {
  let session;
  let progress;
  let pending;
  let fileJob;
  const form = $('skill-form');
  const context = $('skill-context');
  const message = $('skill-message');
  const error = $('skill-error');
  const copyAnswer = $('copy-feedback-answer');
  const periodInputs = Object.entries(periods).map(([key,label]) => ({key,label,input:$('time-'+key)}));
  const periodField = $('time-file-period');
  const fileInput = $('time-file');
  const attachFile = $('attach-time-file');
  const fileStatus = $('time-file-status');
  const submit = $('skill-submit');
  const draftFields=[context,message,...periodInputs.map(({input})=>input)];
  const draftScope=()=>session && (!session.history.length && (!session.context||session.practiceCase) ?
    'skill:'+session.topic+':first:'+Boolean(session.practiceCase) :
    'skill:'+session.id+':'+session.history.length+':'+session.preparationStage+':'+session.clarifications.length);
  const saveDraft=()=>drafts.save(draftScope(),draftFields);
  form.addEventListener('input',event=>{if(draftFields.includes(event.target))saveDraft();});
  const media = createAdditionalMedia({
    api,fields:[context,message,...periodInputs.map(({input})=>input)],
    activeSession:()=>!isBusy() && !fileJob && !session?.complete ? session?.id : null,
    onSync:syncAttachment
  });
  const isPreparing = () => session?.topic === 'feedback' && !session.ready;
  function focusInput() {
    const input = session?.topic === 'time'
      ? session.context ? message : periodInputs[0].input
      : $('skill-context-field').hidden ? message : context;
    input.focus();
  }

  function timeContext(drafts = {}) {
    return periodInputs.map(({key,label,input}) => {
      const tasks = (drafts[key] ?? input.value).trim();
      return tasks ? label + ':\n' + tasks : '';
    }).filter(Boolean).join('\n\n');
  }

  function syncButtons() {
    for (const id of Object.keys(topics)) $('enter-'+id).disabled = !progress?.[id]?.unlocked || isBusy();
  }

  function updateProgress(value) {
    progress = value;
    for (const id of Object.keys(topics)) {
      const card = $(id+'-card');
      card.hidden = !progress?.[id];
    }
    syncButtons();
  }

  function setFileStatus(text = '') {
    fileStatus.textContent = text;
    fileStatus.hidden = !text;
  }

  function syncAttachment() {
    attachFile.disabled = isBusy() || Boolean(fileJob) || media.isPending();
    periodField.disabled = attachFile.disabled;
    submit.disabled = attachFile.disabled;
    $('skill-finish').disabled = attachFile.disabled;
  }

  function resetAttachment() {
    const job = fileJob;
    fileJob = undefined;
    job?.cancel?.();
    fileInput.value = '';
    setFileStatus();
    media.reset();
  }

  attachFile.onclick = () => fileInput.click();
  periodField.onchange = () => {
    $('time-file-all-hint').hidden = periodField.value !== 'all';
    setFileStatus();
  };
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file || fileJob || media.isPending() || isBusy() || session?.topic !== 'time' || session.context || $('skill-view').hidden) return;
    const type = file.name.split('.').at(-1).toLowerCase();
    if (!['xls','xlsx','csv','txt'].includes(type)) return setFileStatus('Выбери файл Excel, CSV или TXT.');
    if (!file.size || file.size > 5 * 1024 * 1024) return setFileStatus('Выбери непустой файл размером до 5 МБ.');
    const period = periodField.value;
    const allPeriods = period === 'all';
    const job = {session:session.id};
    fileJob = job;
    media.sync();
    setFileStatus('Читаем список задач…');
    const isCurrent = current => fileJob === current && session?.id === current.session && !$('skill-view').hidden;
    try {
      const workbook = type === 'xls' || type === 'xlsx';
      const imported = workbook || (allPeriods && type === 'csv')
        ? await readWorkbookFile(file,type,job,isCurrent,allPeriods ? 'plan' : 'tasks')
        : await file.text();
      if (!isCurrent(job)) return;
      if (typeof imported === 'string' && imported.includes('\uFFFD')) return setFileStatus('Сохрани CSV или TXT в UTF-8 и прикрепи файл ещё раз.');
      const tasks = allPeriods
        ? readPlan(typeof imported === 'string' ? [{name:'', rows:imported.split(/\r?\n/).map(line => [line])}] : imported)
        : {[period]: (workbook ? imported.map(item => item.text).join('\n') : imported).trim()};
      const missing = Object.keys(tasks).filter(key => !tasks[key]);
      if (missing.length) {
        const detail = allPeriods
          ? 'Не найдены задачи для разделов: '+missing.map(key => periods[key].toLowerCase()).join(', ')+'. Проверь названия и содержание разделов.'
          : 'В файле нет текста. Выбери другой файл или введи задачи вручную.';
        return setFileStatus(detail);
      }
      const fields = periodInputs.filter(({key}) => tasks[key]);
      const importedDrafts = Object.fromEntries(fields.map(({key,input}) => [key, [input.value.trim(),tasks[key]].filter(Boolean).join('\n\n')]));
      if (timeContext(importedDrafts).length > context.maxLength) return setFileStatus('Сократи список в файле или плане. Вместе они должны занимать до 4000 символов.');
      for (const {key,input} of fields) input.value = importedDrafts[key];
      saveDraft();
      const target = fields[0].input;
      target.focus();
      target.setSelectionRange(target.value.length,target.value.length);
      setFileStatus(allPeriods ? 'Задачи добавлены на день, неделю и месяц.' : 'Список добавлен в раздел «'+periods[period]+'».');
    } catch (failure) {
      if (isCurrent(job)) setFileStatus(failure.message || 'Не удалось прочитать файл.');
    } finally {
      if (fileJob === job) {
        fileJob = undefined;
        media.sync();
      }
    }
  };

  function setBusy(value) {
    loading(value);
    for (const control of [context, message, ...periodInputs.map(({input})=>input), copyAnswer, submit, $('skill-finish')]) control.disabled = value;
    media.sync();
    updateSubmit(value);
  }

  function updateSubmit(value) {
    let label = topics[session?.topic]?.submit || 'Получить разбор';
    if (isPreparing()) {
      label = session.context ? 'Дополнить контекст разговора' : 'Дать контекст разговора';
    } else if (session?.topic === 'delegation' && session.history.length) {
      label = session.history.at(-1)?.question ? 'Ответить коллеге' : 'Отправить доработку';
    }
    $('skill-submit').textContent = value ? 'Тренер отвечает…' : label;
  }

  function renderDialogue(history, topic) {
    const messages = [];
    const coach = (text, label = 'Твой Нейротренер', kind) => messages.push(messageRow({role:'coach',text,kind},label));
    const user = text => messages.push(messageRow({role:'user',text}));
    if (!session.practiceCase) {
      coach(topic.situation);
      if (session.context) user(session.context);
    }
    for (const {question, answer} of session.clarifications || []) {
      coach(question);
      user(answer);
    }
    if (!session.ready && session.question) coach(session.question);
    if (!session.practiceCase && session.ready && (!topic.inlinePrompt || session.context)) coach(topic.firstMessage);
    for (const {message, question, review} of session.history) {
      user(message);
      if (question) coach(question,'Коллега');
      if (review) coach(review,'Твой Нейротренер · рекомендации','feedback-review');
    }
    if (session.topic === 'feedback' && session.complete) {
      coach('Обратная связь готова. Если уместно, начни разговор с короткой фразы о том, что хочешь обсудить. В конце можешь сказать, чем готов помочь собеседнику.');
    }
    history.replaceChildren(...messages);
    renderCriteria(session.history.at(-1)?.criteria, $(session.topic+'-criteria'));
  }

  function render() {
    const topic = topics[session.topic];
    const dialogue = session.topic !== 'time';
    $('skill-view').dataset.topic = session.topic;
    $('skill-layout').classList.toggle('goals-layout',session.topic === 'goals');
    const hasReview = Boolean(session.history.at(-1)?.review);
    const colleagueQuestion = session.topic === 'delegation' && session.history.at(-1)?.question;
    const canRetry = hasReview && !session.complete;
    const solo=Boolean(session.practiceCase&&!hasReview);
    $('skill-layout').classList.toggle('practice-unassisted',solo);
    $('skill-regular-instructions').hidden=Boolean(session.practiceCase);
    $('skill-practice-case').hidden=!session.practiceCase;
    $('skill-practice-case').querySelector('p').textContent=session.practiceCase||'';
    for (const id of Object.keys(topics)) {
      $(id+'-guide').hidden = solo || id !== session.topic;
      $(id+'-instructions').hidden = id !== session.topic;
    }
    $('time-plan-fields').hidden = dialogue || Boolean(session.context);
    $('goals-checklist').hidden = session.topic !== 'goals' || solo;
    $('pdca-example').hidden = session.topic !== 'pdca' || Boolean(session.context);
    $('time-attachment').hidden = dialogue || Boolean(session.context);
    $('feedback-rating').hidden = !session.complete;
    const work = $('skill-work');
    work.classList.toggle('chat-column', dialogue);
    work.classList.toggle('aside-card', !dialogue);
    const inlinePrompt = topic.inlinePrompt && !session.context && !session.practiceCase;
    const prompt = $('skill-compose-prompt');
    prompt.hidden = !inlinePrompt;
    prompt.replaceChildren(...(inlinePrompt ? [messageRow({role:'coach',text:topic.firstMessage},'Твой Нейротренер')] : []));
    $('feedback-retry').hidden = !canRetry;
    $('skill-context-label').classList.toggle('sr-only',dialogue);
    $('skill-message-label').classList.toggle('sr-only',dialogue && !canRetry && !colleagueQuestion);
    $('skill-title').textContent = topic.title;
    $('skill-instruction').hidden = !topic.instruction;
    $('skill-instruction').textContent = topic.instruction || '';
    $('skill-context-label').textContent = topic.situation;
    $('skill-message-label').textContent = isPreparing()
      ? session.question
      : colleagueQuestion ? 'Что ты ответишь коллеге?' : solo ? 'Напиши свой ответ на кейс.' :
        session.history.length ? topic.nextMessage : topic.firstMessage;
    $('skill-context-field').hidden = !dialogue || Boolean(session.context);
    context.required = dialogue && !session.context;
    $('skill-message-field').hidden = isPreparing() && !session.context;
    message.required = !$('skill-message-field').hidden;
    $('skill-situation').hidden = dialogue || !session.context || Boolean(session.practiceCase);
    $('skill-situation-title').textContent = session.topic === 'time' ? 'Задачи и ограничения' : 'Твоя рабочая ситуация';
    $('skill-situation-text').textContent = session.context;
    const history = $('skill-history');
    history.classList.toggle('messages',dialogue);
    if (dialogue) renderDialogue(history,topic);
    else {
      renderPlan(history,topic);
      renderTimeTools(session.history.at(-1)?.used,session.history.at(-1)?.toolLevels);
    }
    updateSubmit(isBusy());
    form.hidden = session.complete;
    $('skill-finish').hidden = session.complete || !hasReview;
    $('skill-complete').hidden = !session.complete;
  }

  function renderTimeTools(used,levels) {
    for (const card of $('time-guide').querySelectorAll('[data-time-tool]')) {
      const status = used?.[card.dataset.timeTool];
      const level = levels?.[card.dataset.timeTool];
      card.classList.toggle('smart-open',status === false);
      card.classList.toggle('practice-partial',level==='partial');
      card.classList.toggle('smart-met',status===true);
      if (card.classList.contains('time-tool-state')) card.hidden = status === undefined;
      const label = card.querySelector('.criterion-status');
      label.hidden = status === undefined;
      label.textContent = status === undefined ? '' :
        level==='partial' ? 'Применён частично' : status ? 'Использован' : 'Не использован';
    }
  }

  function renderPlan(history,topic) {
    history.replaceChildren();
    for (const turn of session.history) {
      const entry = el('article','skill-turn');
      for (const [label, text] of [['Твой ответ',turn.message], [topic.reply,turn.reply], ['Разбор тренера',turn.review]]) {
        if (text) entry.append(el('h3','',label), el('p','',text));
      }
      history.append(entry);
    }
  }

  function open(value,record=true) {
    session = value;
    pending = undefined;
    error.hidden = true;
    form.reset();
    $('pdca-example').open = false;
    resetAttachment();
    sessionStorage.setItem(storageKey, session.id);
    sessionStorage.removeItem('nt-current-session');
    render();
    show('skill',record);
    if (!session.complete) {
      drafts.restore(draftScope(),draftFields);
      focusInput();
    } else showSkillRating(session.id,false,session.comparison);
  }

  async function start(id,transfer=false) {
    if (isBusy() || !progress?.[id]?.unlocked) return;
    const entered = enter('skill',id);
    setBusy(true);
    try {
      const value = await api('skills/sessions', {topic:id,...(transfer?{transfer:true}:{})});
      if (window.history.state?.trainerView==='skill') open(value);
    } catch (failure) {
      if (entered && window.history.state?.trainerView==='skill') show('topics');
      toast(failure.message);
    } finally {
      setBusy(false);
      if (session?.topic === id && !$('skill-view').hidden && !session.complete) focusInput();
    }
  }
  for (const id of Object.keys(topics)) {
    $('enter-'+id).onclick = () => start(id);
  }
  copyAnswer.onclick = () => {
    const previous = session?.history.at(-1)?.message;
    if (!previous || session.complete || isBusy()) return;
    if (message.value && message.value !== previous) {
      toast('Очисти поле, чтобы вставить прошлый ответ.');
      message.focus();
      return;
    }
    message.value = previous;
    saveDraft();
    message.focus();
    message.setSelectionRange(previous.length,previous.length);
  };
  $('use-pdca-example').onclick = () => {
    if (isBusy()) return;
    if (!context.value.trim()) {
      context.value = $('pdca-example-text').textContent.trim();
      saveDraft();
    }
    else toast('В поле уже есть описание ситуации.');
    context.focus();
  };

  form.onsubmit = async event => {
    event.preventDefault();
    if (isBusy() || fileJob || media.isPending() || !session || session.complete) return;
    const preparing = isPreparing();
    const step = preparing ? 'prepare' : 'turn';
    const input = preparing
      ? {message:(session.context ? message : context).value.trim()}
      : {message:message.value.trim(), ...(!session.context ? {context:session.topic === 'time' ? timeContext() : context.value.trim()} : {})};
    if (!session.context && !preparing && (!input.context || input.context.length > context.maxLength)) {
      error.textContent = session.topic === 'time' ? 'Опиши задачи в разделах плана. Всего можно ввести до 4000 символов.' : 'Опиши рабочий контекст до 4000 символов.';
      error.hidden = false;
      focusInput();
      return;
    }
    const requestId = pending?.step === step && pending.message === input.message && pending.context === input.context
      ? pending.requestId : crypto.randomUUID();
    pending = {...input, requestId, step};
    error.hidden = true;
    setBusy(true);
    const scope=draftScope();
    try {
      session = await trainerRequest(`skills/sessions/${session.id}/${step}`, {...input, requestId});
      drafts.clear(scope);
      pending = undefined;
      form.reset();
      media.reset();
      render();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      setBusy(false);
      if (!$('skill-view').hidden) focusInput();
    }
  };
  $('skill-finish').onclick = async () => {
    if (isBusy() || media.isPending() || fileJob || !session || session.complete) return;
    setBusy(true);
    error.hidden = true;
    const scope=draftScope();
    try {
      session = await api(`skills/sessions/${session.id}/finish`, {});
      drafts.clear(scope);
      await onComplete(session.historyEntry);
      updateProgress(session.progress);
      render();
      showSkillRating(session.id,true,session.comparison);
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { setBusy(false); }
  };

  return {
    start,
    updateProgress,
    syncButtons,
    canUpdate:()=>!fileJob && !media.isPending(),
    saveDraftForUpdate:()=>drafts.save(draftScope(),draftFields,true),
    syncMedia(active) {
      if (active) media.sync();
      else resetAttachment();
    },
    restart:()=>start(session?.topic),
    title: () => topics[session?.topic]?.title || '',
    clear() {
      session = pending = undefined;
      resetAttachment();
      sessionStorage.removeItem(storageKey);
    },
    async restore(record=true,isCurrent=()=>true) {
      const saved = sessionStorage.getItem(storageKey);
      if (!progress || !saved) return false;
      if (session?.id===saved) {
        show('skill',record);
        return true;
      }
      try {
        const value = await api('skills/sessions/'+saved);
        if (isCurrent()) open(value,record);
        return true;
      } catch (failure) {
        sessionStorage.removeItem(storageKey);
        toast(failure.message);
        return false;
      }
    }
  };
}
