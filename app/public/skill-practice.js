const topics = {
  feedback: {
    title: 'Обратная связь',
    situation: 'С кем предстоит разговор, что произошло и чего ты хочешь добиться?',
    firstMessage: 'Предоставь обратную связь. Шпаргалка справа поможет это сделать.',
    submit: 'Дать обратную связь',
    nextMessage: 'Попробуй ещё раз дать обратную связь.',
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

export function createSkillPractice({api, $, el, show, loading, isBusy, toast, messageRow, renderCriteria, showFeedbackRating}) {
  let session;
  let progress;
  let pending;
  const form = $('skill-form');
  const context = $('skill-context');
  const message = $('skill-message');
  const error = $('skill-error');
  const copyAnswer = $('copy-feedback-answer');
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
    for (const control of [context, message, copyAnswer, $('skill-submit'), $('skill-back'), $('skill-finish')]) control.disabled = value;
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
    if (session.ready) coach(topic.firstMessage);
    for (const {message, review} of session.history) {
      user(message);
      coach(review,'Твой Нейротренер · рекомендации','feedback-review');
    }
    history.replaceChildren(...messages);
    renderCriteria(session.history.at(-1)?.criteria, $('feedback-criteria'));
  }

  function render() {
    const topic = topics[session.topic];
    const showFeedbackGuide = session.topic === 'feedback';
    const canRetry = showFeedbackGuide && session.history.length > 0 && !session.complete;
    $('skill-layout').classList.toggle('chat-layout', showFeedbackGuide);
    $('feedback-guide').hidden = !showFeedbackGuide;
    $('feedback-instructions').hidden = !showFeedbackGuide;
    $('feedback-rating').hidden = !showFeedbackGuide || !session.complete;
    const work = $('skill-work');
    work.classList.toggle('chat-column', showFeedbackGuide);
    work.classList.toggle('aside-card', !showFeedbackGuide);
    form.classList.toggle('composer', showFeedbackGuide);
    $('feedback-retry').hidden = !canRetry;
    $('skill-context-label').classList.toggle('sr-only',showFeedbackGuide);
    $('skill-message-label').classList.toggle('sr-only',showFeedbackGuide && !canRetry);
    $('skill-title').textContent = topic.title;
    $('skill-instruction').hidden = showFeedbackGuide;
    $('skill-instruction').textContent = topic.instruction || '';
    $('skill-context-label').textContent = topic.situation;
    $('skill-message-label').textContent = isPreparing()
      ? session.question
      : session.history.length ? topic.nextMessage : topic.firstMessage;
    $('skill-context-field').hidden = Boolean(session.context);
    context.required = !session.context;
    $('skill-message-field').hidden = isPreparing() && !session.context;
    message.required = !$('skill-message-field').hidden;
    $('skill-situation').hidden = showFeedbackGuide || !session.context;
    $('skill-situation-title').textContent = session.topic === 'time' ? 'Задачи и ограничения' : 'Твоя рабочая ситуация';
    $('skill-situation-text').textContent = session.context;
    const history = $('skill-history');
    history.classList.toggle('messages',showFeedbackGuide);
    if (showFeedbackGuide) renderDialogue(history,topic);
    else renderPlan(history,topic);
    updateSubmit(isBusy());
    form.hidden = session.complete;
    $('skill-finish').hidden = session.complete || session.history.length === 0;
    $('skill-complete').hidden = !session.complete;
    $('skill-return').hidden = !session.complete || showFeedbackGuide;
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
    sessionStorage.setItem(storageKey, session.id);
    sessionStorage.removeItem('nt-current-session');
    render();
    show('skill');
    if (!session.complete) focusInput();
    else if (session.topic === 'feedback') showFeedbackRating(session.id,false);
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
      if (session.topic === 'feedback') showFeedbackRating(session.id,true);
      else $('skill-return').focus();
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
