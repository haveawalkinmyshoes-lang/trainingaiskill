import test from 'node:test';
import assert from 'node:assert/strict';
import {accountPortrait,alternatePortrait,avatarGender,portraitFiles} from '../public/avatars.js';
test('Пол портрета: имя, отчество, явное значение; неоднозначные имена и должности нейтральны',()=>{
  for(const name of ['Сидоров Антон','Антон Сидоров','Петр','Сергей','Артём'])assert.equal(avatarGender(name),'male');
  for(const name of ['Иванова Анна','Юлия','Любовь','Елена, коллега','Саша Сергеевна'])assert.equal(avatarGender(name),'female');
  assert.equal(avatarGender('Женя Петрович'),'male');assert.equal(avatarGender('Alex','F'),'female');
  for(const name of ['Саша','Женя','Непосредственный руководитель','Тренер по SMART','Неизвестное имя'])assert.equal(avatarGender(name),null);
  assert(portraitFiles.includes(accountPortrait('Саша')));assert.match(accountPortrait('Иванова Анна'),/female-/);assert.match(accountPortrait('Сидоров Антон'),/male-/);
  for(const [name,gender]of [['Сидоров Антон','male'],['Иванова Анна','female']]){const top=accountPortrait(name),other=alternatePortrait(name,gender,[top]),self=alternatePortrait(name,gender,[top,other]);assert.equal(new Set([top,other,self]).size,3);assert(self.includes('/'+gender+'-'));}
});
