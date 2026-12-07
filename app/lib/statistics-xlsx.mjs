import {deflateRawSync,crc32} from 'node:zlib';
const xml=value=>String(value??'').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function column(n){let out='';for(n++;n;n=Math.floor((n-1)/26))out=String.fromCharCode(65+(n-1)%26)+out;return out;}
function sheet(rows){return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+rows.map((row,i)=>`<row r="${i+1}">`+row.map((v,j)=>typeof v==='number'?`<c r="${column(j)}${i+1}"><v>${v}</v></c>`:`<c r="${column(j)}${i+1}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join('')+'</row>').join('')+'</sheetData></worksheet>';}
function zip(files){const local=[],central=[];let offset=0;
  for(const [name,text]of files){const filename=Buffer.from(name),raw=Buffer.from(text),data=deflateRawSync(raw),crc=crc32(raw),header=Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(8,8);header.writeUInt32LE(crc,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(raw.length,22);header.writeUInt16LE(filename.length,26);
    const entry=Buffer.alloc(46);entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(8,10);entry.writeUInt32LE(crc,16);entry.writeUInt32LE(data.length,20);entry.writeUInt32LE(raw.length,24);entry.writeUInt16LE(filename.length,28);entry.writeUInt32LE(offset,42);
    local.push(header,filename,data);central.push(entry,filename);offset+=header.length+filename.length+data.length;
  }
  const directory=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,directory,end]);
}
const date=value=>value?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'}).format(value):'';
export function siteVisitsXlsx(people) {
  const rows = [['ФИО','Последний вход (Москва)','Среднее время (сек.)','Время последнего посещения (сек.)','Всего входов'],
    ...people.map(row=>[row.name,date(row.lastAt),row.averageDuration==null?'':Math.round(row.averageDuration/1000),
      row.lastDuration==null?'':Math.round(row.lastDuration/1000),row.count])];
  return workbookXlsx([['Посещаемость',rows]]);
}
export function statisticsXlsx(report){
  const employees=[['Фамилия Имя','Открыто','Начато','Завершено','Цель корректна','Не завершено','Анкет','Польза (средняя)','Качество ОС (среднее)'],...report.employees.map(e=>[e.name,e.opened,e.started,e.completed,e.accepted,e.unfinished,e.ratings,e.usefulness,e.feedbackQuality])];
  const status={opened:'Открыта',in_progress:'Не завершена',abandoned:'Не завершена',completed:'Завершена'};
  const topics={smart:'Постановка задач',feedback:'Обратная связь',time:'Управление временем',goals:'Целеполагание',pdca:'Улучшение рабочих процессов',delegation:'Делегирование'};
  const attempts=[['Фамилия Имя','Упражнение','Начало (Москва)','Ответов тренера','Статус','Цель корректна','Окончание (Москва)','Польза (1-5)','Качество ОС (1-5)','Вероятность рекомендации (0–10)','Оценки сохранены (Москва)','ID попытки','Что стоит улучшить в работе Твоего Нейротренера','Удовлетворённость (1–5)','Лёгкость прохождения (1–5)'],...report.items.map(i=>[i.name,topics[i.topic],date(i.startedAt),i.answers,status[i.status],i.accepted==null?'':i.accepted?'Да':'Нет',date(i.finishedAt),i.usefulness,i.feedbackQuality,i.recommendation,date(i.ratedAt),i.id,i.improvement,i.satisfaction,i.ease])];
  const notes=[['Статистика упражнений'],['Период',report.period],['Выгружено (Москва)',date(Date.now())],['Начато','Получена хотя бы одна рекомендация тренера.'],['Завершено','Сотрудник закончил тренировку.'],['Цель корректна','Показатель относится к постановке задач.'],['Анкета','Оценки и необязательный комментарий на завершённую тренировку.'],['Шкала','1 - совсем не понравилось; 2 - скорее не понравилось; 3 - удовлетворительно; 4 - хорошо; 5 - прекрасно.'],['Период отчёта','Попытки отобраны по дате начала, либо по дате завершения, если дата начала не записана. Оценки относятся к этим попыткам.'],['Хранение','Выгрузка является снимком на указанное время, а не автоматической резервной копией.']];
  notes.push(['NPS',report.totals.nps],['Ответов на вопрос NPS',report.totals.npsResponses],
    ['CSI (%)',report.analytics.csi],['Ответов на вопрос CSI',report.analytics.csiResponses],
    ['CES (1–5)',report.analytics.ces],['Ответов на вопрос CES',report.analytics.cesResponses]);
  return workbookXlsx([['Сотрудники',employees],['Попытки и оценки',attempts],['Описание',notes]]);
}
function workbookXlsx(sheets) {
  const numbers = sheets.map((_,index)=>index+1);
  return zip([
    ['[Content_Types].xml','<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+numbers.map(n=>`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>'],
    ['_rels/.rels','<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml','<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'+sheets.map(([name],i)=>`<sheet name="${xml(name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels','<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+numbers.map(n=>`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`).join('')+'</Relationships>'],
    ...sheets.map(([,rows],i)=>[`xl/worksheets/sheet${i+1}.xml`,sheet(rows)])
  ]);
}
