import {readWorkbookFile} from '/composer-inputs.js';

const afterFeedback = 'Откроется после двух завершённых тренировок по обратной связи.';
const topics = {
  feedback: {
    title: 'Обратная связь',
    situation: 'С кем предстоит разговор, что произошло и чего ты хочешь добиться?',
    firstMessage: 'Предоставь обратную связь. Шпаргалка справа поможет это сделать.',
    submit: 'Дать обратную связь',
    nextMessage: 'Попробуешь еще раз?',
    unlockHint: 'Откроется после двух завершённых разговоров по SMART.'
  },
  time: {
    title: 'Управление временем',
    submit: 'Получить рекомендации',
    situation: 'Твои задачи на день, неделю и месяц',
    firstMessage: 'Какие инструменты будешь использовать и как?',
    nextMessage: 'Как ты доработаешь план?',
    reply: 'Проверка плана',
    unlockHint: afterFeedback
  },
  goals: {
    title: 'Целеполагание',
    situation: 'Какой результат команды ты хочешь изменить за квартал и зачем?',
    firstMessage: 'Сформулируй одну цель, три ключевых результата и запланируй проверку прогресса.',
    submit: 'Получить рекомендации',
    nextMessage: 'Как ты доработаешь свой OKR?',
    unlockHint: afterFeedback
  }
};
const storageKey = 'nt-current-skill';

export function createSkillPractice({api, $, el, show, loading, isBusy, toast, messageRow, renderCriteria, showSkillRating}) {
  let session;
  let progress;
  let pending;
  let fileJob;
  const form = $('skill-form');
  const context = $('skill-context');
  const message = $('skill-message');
  const error = $('skill-error');
  const copyAnswer = $('copy-feedback-answer');
  const periods = {"day":"ДЕНЬ","week":"НЕДЕЛЯ","month":"МЕСЯЦ"};
  const periodInputs = Object.entries(periods).map(([key,label]) => ({label,input:$('time-'+key)}));
  const periodField = $('time-file-period');
  const fileInput = $('time-file');
  const attachFile = $('attach-time-file');
  const fileStatus = $('time-file-status');
  const submit = $('skill-submit');
  const isPreparing = () => session?.topic === 'feedback' && !session.ready;
  function focusInput() {
    const input = session?.topic === 'time'
      ? session.context ? message : periodInputs[0].input
      : $('skill-context-field').hidden ? message : context;
    input.focus();
  }

  function timeContext(replacement, value) {
    return periodInputs.map(({label,input}) => {
      const tasks = (input === replacement ? value : input.value).trim();
      return tasks ? label + ':\n' + tasks : '';
    }).filter(Boolean).join('\n\n');
  }

  function syncButtons() {
    for (const id of Object.keys(topics)) $('enter-'+id).disabled = !progress?.[id]?.unlocked || isBusy();
  }

  function updateProgress(value) {
    progress = value;
    for (const [id, topic] of Object.entries(topics)) {
      const card = $(id+'-card');
      const item = progress?.[id];
      card.hidden = !item;
      if (!item) continue;
      card.classList.toggle('skill-locked', !item.unlocked);
      const note = $(id+'-unlock');
      note.hidden = item.unlocked;
      note.textContent = item.unlocked ? '' : `${topic.unlockHint} Завершено ${item.completed} из ${progress.required}.`;
    }
    syncButtons();
  }

  function setFileStatus(text = '') {
    fileStatus.textContent = text;
    fileStatus.hidden = !text;
  }

  function syncAttachment() {
    attachFile.disabled = isBusy() || Boolean(fileJob);
    periodField.disabled = attachFile.disabled;
    submit.disabled = attachFile.disabled;
  }

  function resetAttachment() {
    const job = fileJob;
    fileJob = undefined;
    job?.cancel?.();
    fileInput.value = '';
    setFileStatus();
    syncAttachment();
  }

  attachFile.onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file || fileJob || isBusy() || session?.topic !== 'time' || session.context || $('skill-view').hidden) return;
    const type = file.name.split('.').at(-1).toLowerCase();
    if (!['xls','xlsx','csv','txt'].includes(type)) return setFileStatus('Выбери файл Excel, CSV или TXT.');
    if (!file.size || file.size > 5 * 1024 * 1024) return setFileStatus('Выбери непустой файл размером до 5 МБ.');
    const period = periodField.value;
    const target = $('time-'+period);
    const job = {session:session.id};
    fileJob = job;
    syncAttachment();
    setFileStatus('Читаем список задач…');
    const isCurrent = current => fileJob === current && session?.id === current.session && !$('skill-view').hidden;
    try {
      const imported = type === 'xls' || type === 'xlsx'
        ? (await readWorkbookFile(file,type,job,isCurrent,'tasks')).map(item => item.text).join('\n')
        : await file.text();
      if (!isCurrent(job)) return;
      const tasks = imported.trim();
      if (!tasks) return setFileStatus('В файле нет текста. Выбери другой файл или введи задачи вручную.');
      if (tasks.includes('\uFFFD')) return setFileStatus('Сохрани CSV или TXT в UTF-8 и прикрепи файл ещё раз.');
      const draft = [target.value.trim(),tasks].filter(Boolean).join('\n\n');
      if (timeContext(target,draft).length > context.maxLength) return setFileStatus('Сократи список в файле или плане. Вместе они должны занимать до 4000 символов.');
      target.value = draft;
      target.focus();
      target.setSelectionRange(draft.length,draft.length);
      setFileStatus('Список добавлен в раздел «'+periods[period]+'».');
    } catch (failure) {
      if (isCurrent(job)) setFileStatus(failure.message || 'Не удалось прочитать файл.');
    } finally {
      if (fileJob === job) {
        fileJob = undefined;
        syncAttachment();
      }
    }
  };

  function setBusy(value) {
    loading(value);
    for (const control of [context, message, ...periodInputs.map(({input})=>input), copyAnswer, submit, $('skill-back'), $('skill-finish')]) control.disabled = value;
    syncAttachment();
    updateSubmit(value);
  }

  function updateSubmit(value) {
    let label = topics[session?.topic]?.submit || 'Получить разбор →';
    if (isPreparing()) {
      label = session.context ? 'Дополнить контекст разговора' : 'Дать контекст разговора';
    }
    $('skill-submit').textContent = value ? 'Тренер отвечает…' : label;
  }

  function renderDialogue(history, topic) {
    const messages = [];
    const coach = (text, label = 'Твой Нейротренер', kind) => messages.push(messageRow({role:'coach',text,kind},label));
    const user = text => messages.push(messageRow({role:'user',text}));
    coach(topic.situation);
    if (session.context) user(session.context);
    for (const {question, answer} of session.clarifications || []) {
      coach(question);
      user(answer);
    }
    if (!session.ready && session.question) coach(session.question);
    if (session.ready && (session.topic !== 'goals' || session.context)) coach(topic.firstMessage);
    for (const {message, review} of session.history) {
      user(message);
      coach(review,'Твой Нейротренер · рекомендации','feedback-review');
    }
    history.replaceChildren(...messages);
    renderCriteria(session.history.at(-1)?.criteria, $(session.topic === 'feedback' ? 'feedback-criteria' : 'goals-criteria'));
  }

  function render() {
    const topic = topics[session.topic];
    const showFeedbackGuide = session.topic === 'feedback';
    const showGoalsGuide = session.topic === 'goals';
    $('skill-layout').classList.toggle('goals-layout',showGoalsGuide);
    const dialogue = showFeedbackGuide || showGoalsGuide;
    const canRetry = dialogue && session.history.length > 0 && !session.complete;
    $('time-guide').hidden = dialogue;
    $('time-plan-fields').hidden = dialogue || Boolean(session.context);
    $('feedback-guide').hidden = !showFeedbackGuide;
    $('goals-guide').hidden = !showGoalsGuide;
    $('feedback-instructions').hidden = !showFeedbackGuide;
    $('goals-instructions').hidden = !showGoalsGuide;
    $('goals-checklist').hidden = !showGoalsGuide;
    $('time-instructions').hidden = dialogue;
    $('time-attachment').hidden = dialogue || Boolean(session.context);
    $('feedback-rating').hidden = !dialogue || !session.complete;
    const work = $('skill-work');
    work.classList.toggle('chat-column', dialogue);
    work.classList.toggle('aside-card', !dialogue);
    form.classList.toggle('composer', dialogue);
    $('skill-context-editor').classList.toggle('composer-editor',showGoalsGuide);
    $('skill-message-editor').classList.toggle('composer-editor',showGoalsGuide);
    const inlinePrompt = showGoalsGuide && !session.context;
    const prompt = $('goals-compose-prompt');
    prompt.hidden = !inlinePrompt;
    prompt.replaceChildren(...(inlinePrompt ? [messageRow({role:'coach',text:topic.firstMessage},'Твой Нейротренер')] : []));
    $('feedback-retry').hidden = !canRetry;
    $('skill-context-label').classList.toggle('sr-only',dialogue);
    $('skill-message-label').classList.toggle('sr-only',dialogue && !canRetry);
    $('skill-title').textContent = topic.title;
    $('skill-instruction').hidden = !topic.instruction;
    $('skill-instruction').textContent = topic.instruction || '';
    $('skill-context-label').textContent = topic.situation;
    $('skill-message-label').textContent = isPreparing()
      ? session.question
      : session.history.length ? topic.nextMessage : topic.firstMessage;
    $('skill-context-field').hidden = !dialogue || Boolean(session.context);
    context.required = dialogue && !session.context;
    $('skill-message-field').hidden = isPreparing() && !session.context;
    message.required = !$('skill-message-field').hidden;
    $('skill-situation').hidden = dialogue || !session.context;
    $('skill-situation-title').textContent = session.topic === 'time' ? 'Задачи и ограничения' : 'Твоя рабочая ситуация';
    $('skill-situation-text').textContent = session.context;
    const history = $('skill-history');
    history.classList.toggle('messages',dialogue);
    if (dialogue) renderDialogue(history,topic);
    else {
      renderPlan(history,topic);
      renderTimeTools(session.history.at(-1)?.used);
    }
    updateSubmit(isBusy());
    form.hidden = session.complete;
    $('skill-finish').hidden = session.complete || session.history.length === 0;
    $('skill-complete').hidden = !session.complete;
    $('skill-return').hidden = !session.complete || dialogue;
  }

  function renderTimeTools(used) {
    for (const card of $('time-guide').querySelectorAll('[data-time-tool]')) {
      const status = used?.[card.dataset.timeTool];
      card.classList.toggle('smart-open',status === false);
      if (card.classList.contains('time-tool-state')) card.hidden = status === undefined;
      const label = card.querySelector('.criterion-status');
      label.hidden = status === undefined;
      label.textContent = status === true ? 'Использован' : 'Не использован';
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

  function open(value) {
    session = value;
    pending = undefined;
    error.hidden = true;
    form.reset();
    resetAttachment();
    sessionStorage.setItem(storageKey, session.id);
    sessionStorage.removeItem('nt-current-session');
    render();
    show('skill');
    if (!session.complete) focusInput();
    else if (session.topic !== 'time') showSkillRating(session.id,false);
  }

  for (const id of Object.keys(topics)) {
    $('enter-'+id).onclick = async () => {
      if (isBusy() || !progress?.[id]?.unlocked) return;
      setBusy(true);
      try { open(await api('skills/sessions', {topic:id})); }
      catch (failure) { toast(failure.message); }
      finally {
        setBusy(false);
        if (session?.topic === id && !$('skill-view').hidden && !session.complete) focusInput();
      }
    };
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
    message.focus();
    message.setSelectionRange(previous.length,previous.length);
  };

  form.onsubmit = async event => {
    event.preventDefault();
    if (isBusy() || fileJob || !session || session.complete) return;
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
    try {
      session = await api(`skills/sessions/${session.id}/${step}`, {...input, requestId});
      pending = undefined;
      form.reset();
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
    if (isBusy() || !session || session.complete) return;
    setBusy(true);
    error.hidden = true;
    try {
      session = await api(`skills/sessions/${session.id}/finish`, {});
      updateProgress(session.progress);
      render();
      if (session.topic !== 'time') showSkillRating(session.id,true);
      else $('skill-return').focus();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { setBusy(false); }
  };
  $('skill-back').onclick = $('skill-return').onclick = () => {
    resetAttachment();
    show('topics');
  };

  return {
    updateProgress,
    syncButtons,
    title: () => topics[session?.topic]?.title || '',
    clear() {
      session = pending = undefined;
      resetAttachment();
      sessionStorage.removeItem(storageKey);
    },
    async restore() {
      const saved = sessionStorage.getItem(storageKey);
      if (!progress || !saved) return;
      try { open(await api('skills/sessions/'+saved)); }
      catch (failure) { sessionStorage.removeItem(storageKey); toast(failure.message); }
    }
  };
}
