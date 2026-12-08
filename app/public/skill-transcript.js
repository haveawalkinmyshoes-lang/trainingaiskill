export const topics = {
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

export function skillTranscript(session) {
  const topic=topics[session.topic];
  const messages=[];
  const push=(role,text,label,kind)=>{
    if (text) messages.push({role,text,...(label?{label}:{}),...(kind?{kind}:{})});
  };
  const coach=(text,label='Твой Нейротренер',kind)=>push('assistant',text,label,kind);
  const user=text=>push('user',text);
  if (session.practiceCase) push('case',session.practiceCase,'Учебный кейс');
  else {
    coach(topic.situation);
    user(session.context);
  }
  for (const {question,answer} of session.clarifications || []) {
    coach(question);
    user(answer);
  }
  if (!session.ready) coach(session.question);
  if (!session.practiceCase && session.ready && (!topic.inlinePrompt || session.context)) coach(topic.firstMessage);
  for (const {message,question,reply,review} of session.history || []) {
    user(message);
    coach(question,'Коллега');
    coach(reply,topic.reply);
    coach(review,'Твой Нейротренер · рекомендации','feedback-review');
  }
  if (session.topic==='feedback' && session.complete) {
    coach('Обратная связь готова. Если уместно, начни разговор с короткой фразы о том, что хочешь обсудить. В конце можешь сказать, чем готов помочь собеседнику.');
  }
  return messages;
}
