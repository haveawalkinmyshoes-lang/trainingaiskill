const openCriteria = {
  M: ['Неясно, как проверить скорость ответа.', 'Укажи максимальное время ответа клиенту.'],
  A: ['Не описан способ ускорить ответы.', 'Добавь действие, которое поможет быстрее замечать новые обращения.'],
  R: ['Неясна польза для работы.', 'Уточни, какую проблему клиентов решат более быстрые ответы.'],
  T: ['Нет срока достижения цели.', 'Укажи дату, к которой ответы должны стать быстрее.']
};
export const criteria = (all = false) => Object.fromEntries(['S','M','A','R','T'].map(letter => {
  const met = all || letter === 'S';
  const [reason, recommendation] = met
    ? [all ? 'Критерий достаточно выполнен.' : 'Понятен рабочий результат.', '']
    : openCriteria[letter];
  return [letter, {met, reason, recommendation}];
}));
export const feedback=(accepted=false)=>({onTopic:true,good:'Ты обозначил рабочий результат.',improve:accepted?'':'Добавь срок и способ проверки результата.',recommendation:'Определи дату проверки результата.',criteria:criteria(accepted)});
