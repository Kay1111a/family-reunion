// GEDCOM 5.x interchange for the genealogy fields represented by the archive.
const children = (node, tag) => node?.children.filter((row) => row.tag === tag) || [];
const child = (node, tag) => children(node, tag)[0];
function value(node) {
  if (!node) return '';
  let text = node.raw;
  for (const part of node.children) {
    if (part.tag === 'CONT') text += '\n' + part.raw;
    if (part.tag === 'CONC') text += part.raw;
  }
  return text.replaceAll('@@', '@');
}
const field = (node, tag) => value(child(node, tag));
const pointer = /^@[^@\s]+@$/;

function records(text) {
  const roots = [],
    stack = [],
    byId = new Map();
  for (const [i, line] of text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .entries()) {
    if (!line.trim()) continue;
    const match = /^(\d{1,2}) +(?:(@[^@\s]+@) +)?([A-Za-z0-9_]+)(?: (.*))?$/.exec(line);
    if (!match) throw Error('Invalid GEDCOM syntax on line ' + (i + 1) + '.');
    const level = Number(match[1]);
    if (level > stack.length) throw Error('Missing parent record on line ' + (i + 1) + '.');
    const node = { ref: match[2], tag: match[3].toUpperCase(), raw: match[4] || '', children: [] };
    if (node.ref) {
      if (byId.has(node.ref)) throw Error('Duplicate GEDCOM identifier ' + node.ref + '.');
      byId.set(node.ref, node);
    }
    (level ? stack[level - 1].children : roots).push(node);
    stack.length = level;
    stack.push(node);
  }
  if (roots[0]?.tag !== 'HEAD' || roots.at(-1)?.tag !== 'TRLR')
    throw Error('Choose a complete GEDCOM file with a header and trailer.');
  const version = field(child(roots[0], 'GEDC'), 'VERS');
  if (version && !/^5\.5(?:\.1)?$/.test(version))
    throw Error(
      'This importer reads GEDCOM 5.5 and 5.5.1. Export a 5.5.1 copy from the source app.'
    );
  const encoding = field(roots[0], 'CHAR').toUpperCase();
  if (encoding && !['UTF-8', 'UTF8', 'ASCII'].includes(encoding))
    throw Error('Export the GEDCOM with UTF-8 encoding and try again.');
  return { roots, byId };
}

export function parseGedcom(text) {
  const { roots, byId } = records(text);
  const persons = [],
    families = new Map(),
    relationships = [],
    seen = new Map();
  let unknownNames = 0;
  function lookup(ref, tag) {
    const record = byId.get(ref);
    if (record?.tag !== tag) throw Error('Missing ' + tag + ' record for ' + ref + '.');
    return record;
  }
  function eventYear(event, label, notes) {
    const date = field(event, 'DATE').trim();
    if (!date) return null;
    if (!/^\d{1,4}$/.test(date)) notes.push(label + ': ' + date);
    // Qualifiers, ranges, dual years and other calendars cannot be exact archive years.
    const exact =
      /^(?:(?:\d{1,2} )?(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC) )?(\d{1,4})$/i.exec(
        date
      );
    return exact ? Number(exact[1]) || null : null;
  }
  for (const row of roots) {
    if (row.tag !== 'INDI' && row.tag !== 'FAM') continue;
    if (!row.ref) throw Error('A person or family is missing a file identifier.');
    if (row.tag === 'FAM') {
      families.set(row.ref, { partners: new Set(), kids: new Set(), spouseDetails: new Map() });
      continue;
    }
    const name = child(row, 'NAME'),
      parts = value(name).split('/');
    const given = (field(name, '_GIVEN') || field(name, 'GIVN') || parts[0] || '').trim();
    const surname = (field(name, 'SURN') || parts[1] || '').trim();
    if (!given || !surname) unknownNames++;
    const notes = children(row, 'NOTE')
      .map((n) => (pointer.test(n.raw) ? value(lookup(n.raw, 'NOTE')) : value(n)))
      .filter(Boolean);
    const birth = child(row, 'BIRT'),
      death = child(row, 'DEAT');
    const born = eventYear(birth, 'Birth date', notes),
      died = eventYear(death, 'Death date', notes);
    const residences = children(row, 'RESI')
      .map((r) => field(r, 'PLAC') || value(r))
      .filter(Boolean);
    const birthPlace = field(birth, 'PLAC'),
      deathPlace = field(death, 'PLAC');
    if (birthPlace) notes.push('Birthplace: ' + birthPlace);
    if (deathPlace) notes.push('Place of death: ' + deathPlace);
    for (const residence of residences.slice(1)) notes.push('Residence: ' + residence);
    const occupations = children(row, 'OCCU').map(value).filter(Boolean);
    if (occupations.length > 1) notes.push('Other occupations: ' + occupations.slice(1).join(', '));
    const order = field(row, '_SIBORDER');
    if (order && (!/^\d+$/.test(order) || Number(order) < 1 || Number(order) > 2147483647))
      throw Error('Invalid sibling order for ' + row.ref + '.');
    persons.push({
      xref: row.ref,
      given: given || 'Unknown',
      surname: surname || 'Unknown',
      ...(field(name, '_MIDDLE') && { middle: field(name, '_MIDDLE') }),
      ...(field(name, 'NICK') && { nickname: field(name, 'NICK') }),
      ...(field(row, '_SIBORDER') && { sibling_order: Number(field(row, '_SIBORDER')) }),
      gender: { M: 'male', F: 'female' }[field(row, 'SEX').toUpperCase()] || 'other',
      born,
      died,
      deceased: !!death && death.raw.toUpperCase() !== 'N',
      place: residences[0] || birthPlace,
      occupation: occupations[0] || '',
      bio: notes.join('\n\n')
    });
  }
  if (!persons.length) throw Error('No individual records were found in this file.');
  for (const row of roots) {
    if (row.tag === 'INDI') {
      for (const association of children(row, 'ASSO')) {
        const kind = { sibling: 'sibling', 'other relative': 'other' }[
          field(association, 'RELA').toLowerCase()
        ];
        if (kind) {
          lookup(association.raw, 'INDI');
          link(kind, row.ref, association.raw);
        }
      }
      for (const link of row.children.filter((n) => ['FAMS', 'FAMC'].includes(n.tag))) {
        lookup(link.raw, 'FAM');
        families.get(link.raw)[link.tag === 'FAMS' ? 'partners' : 'kids'].add(row.ref);
      }
    } else if (row.tag === 'FAM') {
      const family = families.get(row.ref);
      for (const link of row.children.filter((n) => ['HUSB', 'WIFE', 'CHIL'].includes(n.tag))) {
        lookup(link.raw, 'INDI');
        family[link.tag === 'CHIL' ? 'kids' : 'partners'].add(link.raw);
        if (link.tag === 'CHIL') continue;
        const role = field(link, '_SPOUSE_ROLE').trim().toLowerCase(),
          order = field(link, '_SPOUSE_ORDER').trim();
        if (role || order) {
          if (!['husband', 'wife'].includes(role))
            throw Error('Invalid spouse role for ' + link.raw + '.');
          if (order && (!/^\d+$/.test(order) || Number(order) < 1 || Number(order) > 2147483647))
            throw Error('Invalid spouse order for ' + link.raw + '.');
          family.spouseDetails.set(link.raw, { role, order: order ? Number(order) : null });
        }
      }
    }
  }
  function link(kind, a, b) {
    if (a === b) throw Error('A person cannot be their own parent or partner (' + a + ').');
    if (kind !== 'parent' && a > b) [a, b] = [b, a];
    const key = JSON.stringify([kind, a, b]);
    if (!seen.has(key)) {
      const edge = { kind, a, b };
      seen.set(key, edge);
      relationships.push(edge);
    }
    return seen.get(key);
  }
  for (const [ref, family] of families) {
    const partners = [...family.partners];
    if (partners.length > 2)
      throw Error('Family ' + ref + ' contains more than two partner slots.');
    if (partners.length === 2) {
      const edge = link('spouse', ...partners);
      for (const side of ['a', 'b']) {
        const details = family.spouseDetails.get(edge[side]);
        if (details) {
          edge[side + '_role'] = details.role;
          edge[side + '_order'] = details.order;
        }
      }
    }
    for (const parent of partners) for (const kid of family.kids) link('parent', parent, kid);
  }
  return { persons, relationships, unknownNames };
}

const utf8 = new TextEncoder();
export function writeGedcom({ persons, relationships }) {
  const ids = new Map(persons.map((p, i) => [p.id, '@I' + (i + 1) + '@']));
  const people = new Map(persons.map((p) => [p.id, p]));
  const unions = new Map(),
    parents = new Map(),
    paired = new Map(),
    pointers = new Map();
  function family(adults) {
    const key = JSON.stringify([...adults].sort());
    if (!unions.has(key))
      unions.set(key, { ref: '@F' + (unions.size + 1) + '@', adults, kids: [] });
    return unions.get(key);
  }
  for (const edge of relationships) {
    if (edge.kind === 'spouse') {
      family([edge.a, edge.b]).spouse = edge;
      for (const [a, b] of [
        [edge.a, edge.b],
        [edge.b, edge.a]
      ]) {
        if (!paired.has(a)) paired.set(a, []);
        paired.get(a).push(b);
      }
    } else if (edge.kind === 'sibling' || edge.kind === 'other') {
      addPointer(edge.a, '1 ASSO ' + ids.get(edge.b));
      addPointer(edge.a, '2 RELA ' + (edge.kind === 'sibling' ? 'sibling' : 'other relative'));
    } else if (edge.kind === 'parent') {
      if (!parents.has(edge.b)) parents.set(edge.b, new Set());
      parents.get(edge.b).add(edge.a);
    }
  }
  for (const [kid, adults] of parents) {
    const remaining = new Set(adults);
    for (const adult of adults) {
      if (!remaining.delete(adult)) continue;
      const partner = (paired.get(adult) || []).find((id) => remaining.has(id));
      if (partner) remaining.delete(partner);
      family(partner ? [adult, partner] : [adult]).kids.push(kid);
    }
  }
  function addPointer(id, line) {
    if (!pointers.has(id)) pointers.set(id, []);
    pointers.get(id).push(line);
  }
  for (const f of unions.values()) {
    for (const a of f.adults) addPointer(a, '1 FAMS ' + f.ref);
    for (const k of f.kids) addPointer(k, '1 FAMC ' + f.ref);
  }
  const lines = [
    '0 HEAD',
    '1 SOUR FAMILY_REUNION',
    '1 SUBM @S1@',
    '1 GEDC',
    '2 VERS 5.5.1',
    '2 FORM LINEAGE-LINKED',
    '1 CHAR UTF-8',
    '0 @S1@ SUBM',
    '1 NAME Family Reunion'
  ];
  function emit(level, tag, text) {
    if (text === undefined || text === null || text === '') return;
    const segments = String(text).replace(/\r\n?/g, '\n').split('\n');
    segments.forEach((segment, i) => {
      let line = i ? level + 1 + ' CONT' : level + ' ' + tag;
      let bytes = line.length;
      if (segment) {
        line += ' ';
        bytes++;
      }
      for (const char of segment) {
        const escaped = char === '@' ? '@@' : char;
        const width = utf8.encode(escaped).length;
        if (bytes + width > 245) {
          lines.push(line);
          line = level + 1 + ' CONC ';
          bytes = line.length;
        }
        line += escaped;
        bytes += width;
      }
      lines.push(line);
    });
  }
  for (const p of persons) {
    lines.push('0 ' + ids.get(p.id) + ' INDI');
    const given = [p.given, p.middle].filter(Boolean).join(' ');
    emit(1, 'NAME', given + ' /' + p.surname + '/');
    emit(2, 'GIVN', given);
    if (p.middle) {
      emit(2, '_GIVEN', p.given);
      emit(2, '_MIDDLE', p.middle);
    }
    emit(2, 'NICK', p.nickname);
    emit(2, 'SURN', p.surname);
    emit(1, '_SIBORDER', p.sibling_order);
    emit(1, 'SEX', { male: 'M', female: 'F' }[p.gender] || 'U');
    if (p.born) {
      lines.push('1 BIRT');
      emit(2, 'DATE', p.born);
    }
    if (p.died || p.deceased) {
      lines.push(p.died ? '1 DEAT' : '1 DEAT Y');
      emit(2, 'DATE', p.died);
    }
    if (p.place) {
      lines.push('1 RESI');
      emit(2, 'PLAC', p.place);
    }
    emit(1, 'OCCU', p.occupation);
    emit(1, 'NOTE', p.bio);
    lines.push(...(pointers.get(p.id) || []));
  }
  for (const f of unions.values()) {
    lines.push('0 ' + f.ref + ' FAM');
    // GEDCOM 5.x uses gendered slot names even for same-sex or unknown-sex partners.
    const [a, b] = f.adults;
    const firstWife =
      people.get(a).gender === 'female' ||
      (b && people.get(b).gender === 'male' && people.get(a).gender !== 'male');
    for (const [id, tag] of [[a, firstWife ? 'WIFE' : 'HUSB'], [b, firstWife ? 'HUSB' : 'WIFE']]) {
      if (!id) continue;
      lines.push('1 ' + tag + ' ' + ids.get(id));
      if (f.spouse) {
        const side = f.spouse.a === id ? 'a' : 'b';
        emit(2, '_SPOUSE_ROLE', f.spouse[side + '_role']);
        emit(2, '_SPOUSE_ORDER', f.spouse[side + '_order']);
      }
    }
    for (const k of f.kids) lines.push('1 CHIL ' + ids.get(k));
  }
  lines.push('0 TRLR');
  return lines.join('\r\n') + '\r\n';
}
