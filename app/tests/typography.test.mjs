import test from 'node:test';
import assert from 'node:assert/strict';
import {typographicText} from '../public/typography.js';
const plain=text=>text.replaceAll('\u00a0',' ');
test('Russian short words, SMART, brand and quantities stay together without changing wording',()=>{
  for(const text of ['Поговорим по SMART и о результате.','Твой Нейротренер поможет в работе.','До 3000 символов. Оцени от 1 до 5 звёзд.','S - Конкретность','Что хорошо:','Что стоит доработать:']){
    const formatted=typographicText(text);assert.equal(plain(formatted),text);assert.equal(typographicText(formatted),formatted);
  }
  assert(typographicText('Рассмотрим по SMART.').includes('по\u00a0SMART'));
  assert(typographicText('Твой Нейротренер').includes('Твой\u00a0Нейротренер'));
  assert(typographicText('До 3000 символов.').includes('3000\u00a0символов'));
});
test('Short tails stay paired; paragraphs, ordinary hyphens and long words are preserved',()=>{
  assert.equal(typographicText('Проверим результат сегодня.'),'Проверим результат\u00a0сегодня.');
  const text='Первый абзац.\n\nТвой Нейротренер - помощник.';assert.equal(plain(typographicText(text)),text);assert.equal(typographicText(text).split('\n').length,3);
  assert.equal(plain(typographicText('Цель - результат.')),'Цель - результат.');
});
