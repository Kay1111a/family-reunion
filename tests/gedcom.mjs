import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGedcom, writeGedcom } from '../dist/gedcom.js';

const head = '0 HEAD\n1 GEDC\n2 VERS 5.5.1\n1 CHAR UTF-8\n';
const wrap = (s) => head + s + '\n0 TRLR\n';
test('Family Echo-style families, pointers, qualified dates, shared notes and Unicode', () => {
  const data = parseGedcom('\uFEFF' + wrap([
    '0 @I1@ INDI','1 NAME Rosa /Sáez/','1 SEX F','1 BIRT','2 DATE ABT 1950','2 PLAC Vigan',
    '1 NOTE @N1@','1 FAMS @F1@','1 DEAT N','0 @I2@ INDI','1 NAME /Sáez/','1 BIRT',
    '2 DATE 4 FEB 1980','1 FAMC @F1@','0 @F1@ FAM','1 CHIL @I2@','0 @N1@ NOTE Family',
    '1 CONT Lane @@ 2'].join('\n')));
  assert.equal(data.persons[0].born,null);
  assert.equal(data.persons[0].deceased,false);
  assert.match(data.persons[0].bio,/Family\nLane @ 2/);
  assert.match(data.persons[0].bio,/ABT 1950/);
  assert.equal(data.persons[0].place,'Vigan');
  assert.equal(data.persons[1].born,1980);
  assert.equal(data.unknownNames,1);
  assert.deepEqual(data.relationships,[{kind:'parent',a:'@I1@',b:'@I2@'}]);
});
test('export round-trip preserves all parent links, independent couples, notes and sex', () => {
  const persons = ['a','b','c','d','e'].map((id,i) => ({id,given:'Jo '+id,surname:'Ng',gender:i<2?'female':'other',
    born:i===4?2000:null,died:null,deceased:i===2,place:'Vigan',occupation:'Artist',bio:'Pine 🌲 '.repeat(110)+'\n\nEmail @@ a@b.example'}));
  const relationships = [{kind:'spouse',a:'a',b:'b'},{kind:'spouse',a:'c',b:'d'},
    ...['a','b','c'].map((a)=>({kind:'parent',a,b:'e'}))];
  const out=writeGedcom({persons,relationships});
  assert.ok(out.split('\r\n').every((l)=>Buffer.byteLength(l) <= 253));
  const imported=parseGedcom(out), ref=new Map(imported.persons.map((p,i)=>[p.xref,persons[i].id]));
  for (const [i,{xref,...record}] of imported.persons.entries()) {
    const {id,...p}=persons[i]; assert.deepEqual(record,p);
  }
  const edges=(rows)=>rows.map(({kind,a,b})=>[kind,...(kind==='spouse'?[a,b].sort():[a,b])].join('|')).sort();
  assert.deepEqual(edges(imported.relationships.map(({kind,a,b})=>({kind,a:ref.get(a),b:ref.get(b)}))),edges(relationships));
});
test('incomplete transfers, broken links and conflicting pointers are rejected before import', () => {
  for(const s of [wrap('0 @I1@ INDI\n0 @I1@ INDI'),wrap('0 @I1@ INDI\n1 FAMC @F2@'),
    wrap('0 @I1@ INDI\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I1@'),head+'0 @I1@ INDI',
    wrap('0 @I1@ INDI\n2 NAME A'), wrap('0 @I1@ INDI').replace('1 CHAR UTF-8','1 CHAR ANSEL')])
    assert.throws(()=>parseGedcom(s));
});

test('preserves middle and alternate names, numeric order, and independent sibling and other links', () => {
  const people = ['a','b','c'].map(id=>({id,given:'Jo Lee',surname:'Demo'}));
  Object.assign(people[0],{middle:'De Vera',nickname:'Jay',sibling_order:23});
  const edges = [{kind:'sibling',a:'b',b:'a'},{kind:'other',a:'a',b:'c'}];
  const text = writeGedcom({persons:people,relationships:edges});
  const result = parseGedcom(text);
  assert.equal(result.persons[0].given,'Jo Lee');
  assert.equal(result.persons[0].middle,'De Vera');
  assert.equal(result.persons[0].nickname,'Jay');
  assert.equal(result.persons[0].sibling_order,23);
  assert.deepEqual(result.relationships.map(r=>r.kind).sort(), ['other','sibling']);
  assert.throws(()=>parseGedcom(text.replace('_SIBORDER 23','_SIBORDER 0')),/sibling order/);
});

test('round-trip preserves each partner’s recorded role and order', () => {
  const persons = [
    {id:'a',given:'Emery',surname:'Visit',gender:'male'},
    {id:'b',given:'Mira',surname:'Visit',gender:'female'}
  ];
  const edge = {kind:'spouse',a:'a',b:'b',a_role:'husband',a_order:2,b_role:'wife',b_order:3};
  const imported = parseGedcom(writeGedcom({persons,relationships:[edge]}));
  assert.deepEqual(imported.relationships,[{...edge,a:'@I1@',b:'@I2@'}]);
});
