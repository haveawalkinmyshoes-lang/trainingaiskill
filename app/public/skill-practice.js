const topics = {
  feedback: {
    title: 'Обратная связь',
    instruction: 'Опиши предстоящий разговор. Тренер уточнит детали, а после твоей реплики даст разбор по пяти шагам.',
    situation: 'С кем предстоит разговор, что произошло и чего ты хочешь добиться?',
    firstMessage: 'Предоставь обратную связь. Шпаргалка справа поможет это сделать.',
    firstSubmit: 'Дать обратную связь',
    nextMessage: 'Как ты доработаешь свою реплику?',
    prerequisite: 'по SMART'
  },
  time: {
    title: 'Управление временем',
    instruction: 'Выбери 3–7 реальных задач. Составь план на день, затем проверь его с тренером и при необходимости доработай.',
    situation: 'Какие задачи предстоят, сколько времени есть и какие сроки уже известны?',
    firstMessage: 'Что ты сделаешь сегодня и в каком порядке?',
    nextMessage: 'Как ты уточнишь свой план?',
    reply: 'Проверка плана',
    prerequisite: 'по обратной связи'
  }
};
const storageKey = 'nt-current-skill';

export function createSkillPractice({api, $, el, show, loading, isBusy, toast}) {
  let session;
  let progress;
  let pending;
  const form = $('skill-form');
  const context = $('skill-context');
  const message = $('skill-message');
  const error = $('skill-error');
  const isPreparing = () => session?.topic === 'feedback' && !session.ready;
  const focusInput = () => ($('skill-context-field').hidden ? message : context).focus();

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
      note.textContent = item.unlocked ? '' : `Откроется после ${progress.required} тренировок ${topic.prerequisite}. Завершено ${item.completed} из ${progress.required}.`;
    }
    syncButtons();
  }

  function setBusy(value) {
    loading(value);
    for (const control of [context, message, $('skill-submit'), $('skill-back'), $('skill-finish')]) control.disabled = value;
    updateSubmit(value);
  }

  function updateSubmit(value) {
    const firstSubmit = session && !session.history.length && topics[session.topic].firstSubmit;
    const label = isPreparing() ? 'Продолжить →' : firstSubmit || 'Получить разбор →';
    $('skill-submit').textContent = value ? 'Тренер отвечает…' : label;
  }

  function render() {
    const topic = topics[session.topic];
    const showFeedbackGuide = session.topic === 'feedback';
    $('skill-layout').classList.toggle('chat-layout', showFeedbackGuide);
    $('feedback-guide').hidden = !showFeedbackGuide;
    $('skill-title').textContent = topic.title;
    $('skill-instruction').textContent = topic.instruction;
    $('skill-context-label').textContent = topic.situation;
    $('skill-message-label').textContent = isPreparing()
      ? session.question
      : session.history.length ? topic.nextMessage : topic.firstMessage;
    $('skill-context-field').hidden = Boolean(session.context);
    context.required = !session.context;
    $('skill-message-field').hidden = isPreparing() && !session.context;
    message.required = !$('skill-message-field').hidden;
    $('skill-situation').hidden = !session.context;
    $('skill-situation-title').textContent = session.topic === 'time' ? 'Задачи и ограничения' : 'Твоя рабочая ситуация';
    $('skill-situation-text').textContent = session.context;
    const history = $('skill-history');
    history.replaceChildren();
    for (const {question, answer, stage} of session.clarifications || []) {
      const entry = el('article','skill-turn');
      entry.append(el('h3','',stage === 'confirm' ? 'Как тренер понял ситуацию' : 'Уточнение тренера'), el('p','',question), el('h3','','Твой ответ'), el('p','',answer));
      history.append(entry);
    }
    for (const turn of session.history) {
      const entry = el('article','skill-turn');
      for (const [label, text] of [['Твой ответ',turn.message], [topic.reply,turn.reply], ['Разбор тренера',turn.review]]) {
        if (text) entry.append(el('h3','',label), el('p','',text));
      }
      history.append(entry);
    }
    updateSubmit(isBusy());
    form.hidden = session.complete;
    $('skill-finish').hidden = session.complete || session.history.length === 0;
    $('skill-return').hidden = $('skill-complete').hidden = !session.complete;
  }

  function open(value) {
    session = value;
    pending = undefined;
    error.hidden = true;
    form.reset();
    sessionStorage.setItem(storageKey, session.id);
    sessionStorage.removeItem('nt-current-session');
    render();
    show('skill');
    if (!session.complete) focusInput();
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
  form.onsubmit = async event => {
    event.preventDefault();
    if (isBusy() || !session || session.complete) return;
    const preparing = isPreparing();
    const step = preparing ? 'prepare' : 'turn';
    const input = preparing
      ? {message:(session.context ? message : context).value.trim()}
      : {message:message.value.trim(), ...(!session.context ? {context:context.value.trim()} : {})};
    const requestId = pending?.step === step && pending.message === input.message && pending.context === input.context
      ? pending.requestId : crypto.randomUUID();
    pending = {...input, requestId, step};
    error.hidden = true;
    setBusy(true);
    try {
      session = await api(`skills/sessions/${session.id}/${step}`, {...input, requestId});
      pending = undefined;
      context.value = message.value = '';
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
      $('skill-return').focus();
    } catch (failure) {
      error.textContent = failure.message;
      error.hidden = false;
    } finally { setBusy(false); }
  };
  $('skill-back').onclick = $('skill-return').onclick = () => show('topics');

  return {
    updateProgress,
    syncButtons,
    title: () => topics[session?.topic]?.title || '',
    clear() {
      session = pending = undefined;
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
