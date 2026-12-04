importScripts('/vendor/sheetjs-0.20.3.js');

const goalHeader = /^(?:(?:рабочая|smart)[\s-]+)?(?:цель|задача|цели|формулировка цели|наименование цели)$/iu;

function readWorkbook(buffer, extension, mode) {
  if (extension === 'csv' && mode === 'plan') {
    const text = new TextDecoder('utf-8', {fatal:true}).decode(buffer);
    const workbook = XLSX.read(text, {type:'string', raw:true, sheetRows:201});
    return workbook.SheetNames.map(name => ({
      name, rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], {header:1, raw:false, defval:''})
    }));
  }
  const bytes = new Uint8Array(buffer);
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const ole = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  const biff = bytes[0] === 0x09 && [0,2,4,8].includes(bytes[1]);
  if (extension === 'xlsx' ? !zip : !ole && !biff) throw new Error('Invalid workbook');

  const {SheetNames} = XLSX.read(buffer, {type:'array', bookSheets:true});
  const workbook = XLSX.read(buffer, {type:'array', sheets:SheetNames.slice(0,8), sheetRows:201, cellFormula:false});
  const choices = [];
  for (const [index, sheetName] of workbook.SheetNames.entries()) {
    if (workbook.Workbook?.Sheets?.[index]?.Hidden) continue;
    const sheet = workbook.Sheets[sheetName];
    if (!sheet?.['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']);
    range.e.r = Math.min(range.e.r, range.s.r + 200);
    range.e.c = Math.min(range.e.c, range.s.c + 29);
    const rows = XLSX.utils.sheet_to_json(sheet, {header:1, raw:false, range, defval:'', blankrows:true});
    if (mode === 'plan') {
      choices.push({name:sheetName, rows});
      continue;
    }
    const headerRow = rows.slice(0, 5).findIndex(row => row.some(cell => goalHeader.test(String(cell).trim())));
    const goalColumns = mode === 'tasks' || headerRow < 0 ? [] : rows[headerRow].flatMap((cell, column) => goalHeader.test(String(cell).trim()) ? [column] : []);
    for (let rowIndex = mode === 'tasks' ? 0 : headerRow + 1; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const texts = goalColumns.length ? goalColumns.map(column => row[column]) : [row.filter(Boolean).join(' · ')];
      for (const value of texts) {
        const text = String(value ?? '').trim().slice(0, 6000);
        if (text) choices.push({label:`${sheetName}, строка ${range.s.r + rowIndex + 1}`, text});
        if (choices.length === 150) {
          if (mode === 'tasks') throw new Error('Too many task rows');
          return choices;
        }
      }
    }
  }
  return choices;
}

self.onmessage = ({data}) => {
  try { self.postMessage({choices:readWorkbook(data.buffer, data.extension, data.mode)}); }
  catch { self.postMessage({error:data.extension === 'csv' ? 'Проверь, что CSV сохранён в UTF-8.' : data.mode === 'tasks' || data.mode === 'plan' ? 'Не удалось прочитать список. Проверь Excel или сохрани нужные задачи в меньшем файле.' : 'Не удалось прочитать Excel. Проверь файл или сохрани его в формате .xlsx.'}); }
};
