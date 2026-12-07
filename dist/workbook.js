import { download } from './tree.js';
let loading;
function excel() {
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'vendor/exceljs.min.js';
      script.onload = () => resolve(window.ExcelJS);
      script.onerror = () => {
        loading = null;
        reject(Error('Could not open the Excel tools.'));
      };
      document.head.append(script);
    });
  return loading;
}
const columns = [
  ['id', 'ID', 25],
  ['given', 'Given name', 19],
  ['middle', 'Middle name', 19],
  ['nickname', 'Nickname or alternate name', 23],
  ['sibling_order', 'Sibling order', 14],
  ['surname', 'Surname', 19],
  ['gender', 'Gender', 12],
  ['born', 'Birth year', 12],
  ['died', 'Death year', 12],
  ['deceased', 'Deceased', 12],
  ['place', 'Place', 25],
  ['occupation', 'Occupation', 23],
  ['bio', 'Biography', 48],
  ['photo', 'Photo', 28],
  ['role', 'Role', 14]
];
function sheet(book, name, cols) {
  const s = book.addWorksheet(name);
  s.columns = cols.map(([key, header, width]) => ({ key, header, width }));
  s.views = [{ state: 'frozen', ySplit: 1 }];
  s.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF34533E' } };
  });
  return s;
}
export async function exportWorkbook(group, data) {
  const X = await excel(),
    book = new X.Workbook();
  book.creator = 'Family Reunion';
  book.title = group.name + ' family archive';
  const people = sheet(book, 'People', columns);
  const rels = sheet(book, 'Relationships', [
    ['kind', 'Type', 18],
    ['a', 'From ID', 26],
    ['b', 'To ID', 26],
    ['a_role', 'From spouse role', 20],
    ['a_order', 'From spouse order', 20],
    ['b_role', 'To spouse role', 20],
    ['b_order', 'To spouse order', 20]
  ]);
  const photos = sheet(book, 'Photos', [
    ['id', 'Person ID', 25],
    ['part', 'Part', 10],
    ['data', 'Image data', 36]
  ]);
  for (const p of data.persons) {
    const row = { ...p, deceased: !!p.deceased };
    if ((p.photo || '').startsWith('data:')) {
      row.photo = '@photo:' + p.id;
      for (let i = 0; i < p.photo.length; i += 24000)
        photos.addRow({ id: p.id, part: i / 24000 + 1, data: p.photo.slice(i, i + 24000) });
    }
    people.addRow(row);
  }
  for (const r of data.relationships) rels.addRow(r);
  const file = new Blob([await book.xlsx.writeBuffer()], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  await download(file, group.name.replace(/[^\p{L}\p{N}-]+/gu, '-') + '-family.xlsx');
}
function value(cell) {
  const v = cell.value;
  if (v == null) return '';
  if (typeof v !== 'object') return v;
  if (v instanceof Date) return v.getUTCFullYear();
  if (v.richText) return v.richText.map((t) => t.text).join('');
  return v.result ?? v.text ?? '';
}
function rows(sheet) {
  if (!sheet) return [];
  const keys = {};
  sheet.getRow(1).eachCell((c, n) => {
    keys[n] = String(value(c)).toLowerCase().trim();
  });
  const result = [];
  sheet.eachRow((row, n) => {
    if (n < 2) return;
    const obj = {};
    row.eachCell((c, i) => {
      if (keys[i]) obj[keys[i]] = value(c);
    });
    if (Object.values(obj).some((v) => v !== '')) result.push(obj);
  });
  return result;
}
export async function readWorkbook(file) {
  const X = await excel(),
    book = new X.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const people =
    book.worksheets.find((s) => s.name.toLowerCase() === 'people') || book.worksheets[0];
  if (!people) throw Error('The workbook is empty.');
  const list = rows(people),
    photos = new Map();
  for (const r of rows(book.getWorksheet('Photos'))) {
    const id = String(r['person id']);
    if (!photos.has(id)) photos.set(id, []);
    photos.get(id).push([Number(r.part), String(r['image data'])]);
  }
  if (!list.length) throw Error('The People sheet has no records.');
  const headers = new Set(
    people
      .getRow(1)
      .values.filter(Boolean)
      .map((h) => String(h).trim().toLowerCase())
  );
  const persons = list.map((r, i) => {
    const p = {};
    for (const [key, title] of columns) {
      if (
        ['middle', 'nickname', 'sibling_order'].includes(key) &&
        !headers.has(title.toLowerCase()) &&
        !headers.has(key)
      )
        continue;
      p[key] = r[title.toLowerCase()] ?? r[key] ?? '';
    }
    p.id = String(p.id).trim();
    p.given = String(p.given).trim();
    p.surname = String(p.surname).trim();
    p.gender = String(p.gender || 'other')
      .toLowerCase()
      .trim();
    p.role = String(p.role || 'member')
      .toLowerCase()
      .trim();
    p.deceased = ['1', 'true', 'yes', 'y'].includes(String(p.deceased).toLowerCase());
    if (!p.given || !p.surname)
      throw Error('People row ' + (i + 2) + ' needs a given name and surname.');
    if (String(p.photo).startsWith('@photo:')) {
      const parts = photos.get(p.id);
      if (!parts) throw Error('Photo data is missing for ' + p.given + '.');
      p.photo = parts
        .sort((a, b) => a[0] - b[0])
        .map((x) => x[1])
        .join('');
    }
    return p;
  });
  const relationships = rows(
    book.worksheets.find((s) => s.name.toLowerCase() === 'relationships')
  ).map((r) => ({
    kind: String(r.type || '')
      .trim()
      .toLowerCase(),
    a: String(r['from id'] || '').trim(),
    b: String(r['to id'] || '').trim(),
    ...spouseFields(r, 'from', 'a'),
    ...spouseFields(r, 'to', 'b')
  }));
  return { persons, relationships };
}

function spouseFields(row, prefix, side) {
  const role = String(row[prefix + ' spouse role'] ?? '').trim().toLowerCase();
  const order = row[prefix + ' spouse order'] ?? '';
  return role !== '' || order !== '' ? { [side + '_role']: role, [side + '_order']: order } : {};
}
