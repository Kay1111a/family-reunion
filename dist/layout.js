export const palette = {
  male: '#DCE9F7',
  female: '#FBE4EC',
  other: '#E8E4F7',
  spouse: '#C9A96A',
  branch: '#B8B0A5',
  accent: '#6B8E5A',
  canvas: '#FAF7F2'
};
export const tints = [
  ['#E7EFDF', '#B4C3A6', '#52694B'],
  ['#F3E9DC', '#CBB8A1', '#795F4A'],
  ['#E9E6F1', '#BFB7CA', '#635780'],
  ['#E3EBEB', '#A6BEC1', '#456C73']
];
export const CW = 176,
  CH = 66;
export function ordinal(n) {
  const suffix =
    n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return n + suffix;
}
export const spouseRole = (r) =>
  r.spouse_role || ({ male: 'husband', female: 'wife' }[r.gender] ?? '');
export function relativeLabel(r) {
  const role = r.relation === 'Spouse' && spouseRole(r);
  if (!role) return r.relation;
  return r.spouse_order
    ? ordinal(r.spouse_order) + ' ' + role
    : role[0].toUpperCase() + role.slice(1);
}
export const fullName = (p) =>
  [p.given, p.middle, p.nickname && '“' + p.nickname + '”', p.surname].filter(Boolean).join(' ');
export const lifespan = (p) =>
  p.died
    ? (p.born || '?') + ' – ' + p.died
    : p.deceased
      ? (p.born || '?') + ' – ?'
      : p.born
        ? p.born + ' – present'
        : 'Dates unrecorded';
export const initials = (p) => ((p.given || '')[0] || '') + ((p.surname || '')[0] || '');
export function descendants(id, children) {
  const result = new Set(),
    stack = [...(children.get(id) || [])];
  while (stack.length) {
    const c = stack.pop();
    if (!result.has(c)) {
      result.add(c);
      for (const d of children.get(c) || []) stack.push(d);
    }
  }
  result.delete(id);
  return result;
}
export function layout(
  data,
  { family = null, folds = new Set(), groupIndex = new Map(), showKinship = false } = {}
) {
  const all = data.persons,
    relationships = data.relationships,
    persons = new Map(all.map((p) => [p.id, p]));
  const children = new Map(),
    parents = new Map(),
    partners = new Map(),
    recordedSpouses = new Set();
  const add = (m, k, v) => {
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(v);
  };
  for (const r of relationships) {
    if (r.kind === 'parent') {
      add(children, r.a, r.b);
      add(parents, r.b, r.a);
    } else if (r.kind === 'spouse') {
      add(partners, r.a, { id: r.b, spouse_role: r.b_role, spouse_order: r.b_order });
      add(partners, r.b, { id: r.a, spouse_role: r.a_role, spouse_order: r.a_order });
      if (r.a_role) recordedSpouses.add(r.a);
      if (r.b_role) recordedSpouses.add(r.b);
    }
  }
  const isInLaw = (p) => !!p.partner_only || p.role === 'in-law';
  const siblingRank = (p) => (isInLaw(p) ? Infinity : (p.sibling_order ?? Infinity));
  const compareMembers = (a, b) =>
    Number(isInLaw(a)) - Number(isInLaw(b)) ||
    siblingRank(a) - siblingRank(b) ||
    Number(recordedSpouses.has(a.id)) - Number(recordedSpouses.has(b.id));
  const unitOrder = (unit) =>
    showKinship ? siblingRank(unit[0]) : Math.min(...unit.map((p) => p.sibling_order ?? Infinity));
  const hidden = new Set(),
    counts = new Map();
  for (const id of folds) {
    const below = descendants(id, children);
    counts.set(id, below.size);
    for (const c of below) hidden.add(c);
  }
  const visible = all.filter((p) => !hidden.has(p.id));
  const groupOf = (p) => (family ? family.id : p.home_group || '__ungrouped');
  let groups = family ? [family] : [...(data.clusters || [])];
  if (!family && (data.ungrouped?.n || visible.some((p) => !p.home_group)))
    groups.push({
      id: '__ungrouped',
      name: 'Ungrouped',
      member_count: data.ungrouped?.n || 0,
      generation_count: data.ungrouped?.g || 0
    });
  const groupPos = new Map(groups.map((g, i) => [g.id, i]));
  const inGroup = new Map();
  for (const p of visible) add(inGroup, groupOf(p), p);
  const rankValues = [...new Set(visible.map((p) => p.generation))].sort((a, b) => b - a);
  if (!rankValues.length) rankValues.push(0);
  const top = 65,
    step = 145,
    start = data.reunion ? 125 : 54,
    bottom = 32;
  // Align sibling branches and family canopies to common generation bands.
  // Rust assigns genealogical levels; marriage partners share a level whenever possible.
  const ranks = new globalThis.dagre.graphlib.Graph()
    .setGraph({ rankdir: data.reunion ? 'TB' : 'BT', ranker: 'longest-path', ranksep: step - CH })
    .setDefaultEdgeLabel(() => ({}));
  for (let i = 0; i < rankValues.length; i++) {
    ranks.setNode(String(rankValues[i]), { width: 1, height: CH });
    if (i) ranks.setEdge(String(rankValues[i]), String(rankValues[i - 1]));
  }
  globalThis.dagre.layout(ranks);
  const bandY = (rank) => top + ranks.node(String(rank)).y - CH / 2;
  const H = top + rankValues.length * step + bottom;
  const cards = [],
    byId = new Map(),
    canopies = [],
    summaries = [],
    edges = [],
    byGroup = new Map();
  const relativeNames = ['Starting siblings', 'Children', 'Grandchildren', 'Great-grandchildren'];
  const bands = rankValues.map((gen) => ({
    gen,
    y: bandY(gen),
    h: step,
    label: data.reunion ? relativeNames[gen] || gen - 2 + '× great-grandchildren' : null
  }));
  let left = start;
  for (let groupNo = 0; groupNo < groups.length; groupNo++) {
    const g = groups[groupNo],
      members = inGroup.get(g.id) || [],
      rows = new Map();
    for (const p of members) add(rows, p.generation, p);
    const summary =
      !family &&
      ((data.compact && g.id !== data.focus_id) || (!members.length && g.primary_count === 0));
    const widest = Math.max(1, ...[...rows.values()].map((row) => row.length));
    const gap = 29,
      w = summary ? 220 : Math.max(226, widest * CW + (widest - 1) * gap + 38);
    const tones = tints[(groupIndex.get(g.id) ?? groupNo) % tints.length];
    const canopy = {
      id: g.id,
      name: g.name,
      x: left,
      y: 8,
      w,
      h: H - 24,
      tones,
      index: groupIndex.get(g.id) ?? groupNo,
      crest: g.crest_image,
      mode: g.mode
    };
    canopies.push(canopy);
    byGroup.set(g.id, canopy);
    if (summary) {
      const item = { id: g.id, x: left + 10, y: H / 2 - 43, w: w - 20, h: 86, g, tones };
      summaries.push(item);
    } else {
      for (const [rank, row] of rows) {
        const side = (p) =>
          (partners.get(p.id) || []).reduce((sum, { id }) => {
            const mate = persons.get(id);
            return mate ? sum + Math.sign((groupPos.get(groupOf(mate)) ?? groupNo) - groupNo) : sum;
          }, 0);
        const rowIds = new Set(row.map((p) => p.id)),
          taken = new Set(),
          spouseLabels = new Map(),
          units = [];
        for (const p of showKinship ? [...row].sort(compareMembers) : row) {
          if (taken.has(p.id)) continue;
          const unit = [p];
          taken.add(p.id);
          const links = partners.get(p.id) || [];
          const orderedLinks = showKinship
            ? [...links].sort((a, b) => (a.spouse_order ?? Infinity) - (b.spouse_order ?? Infinity))
            : links;
          for (const link of orderedLinks) {
            if (!rowIds.has(link.id) || taken.has(link.id)) continue;
            const mate = persons.get(link.id);
            unit.push(mate);
            taken.add(mate.id);
            if (showKinship) {
              spouseLabels.set(
                mate.id,
                relativeLabel({ ...link, gender: mate.gender, relation: 'Spouse' })
              );
            }
          }
          units.push(unit);
        }
        units.sort(
          (a, b) =>
            unitOrder(a) - unitOrder(b) ||
            side(a[0]) - side(b[0]) ||
            (a[0].born ?? 9999) - (b[0].born ?? 9999) ||
            a[0].id.localeCompare(b[0].id)
        );
        const sorted = units.flat(),
          rowWidth = sorted.length * CW + (sorted.length - 1) * gap;
        sorted.forEach((p, i) => {
          const card = {
            p,
            x: left + (w - rowWidth) / 2 + i * (CW + gap),
            y: bandY(rank) + (step - CH) / 2,
            w: CW,
            h: CH,
            spouseLabel: spouseLabels.get(p.id),
            childLabel:
              showKinship && !isInLaw(p) && p.sibling_order ? ordinal(p.sibling_order) + ' child' : '',
            hasChildren: !!children.get(p.id)?.length,
            hiddenCount: counts.get(p.id) || 0
          };
          cards.push(card);
          byId.set(p.id, card);
        });
      }
    }
    left += w + 26;
  }
  const W = Math.max(340, left - 10),
    couple = new Map(),
    key = (a, b) => [a, b].sort().join('|');
  const center = (c) => ({ x: c.x + c.w / 2, y: c.y + c.h / 2 });
  function spouseEdge(a, b, bridge = false) {
    let first = center(a),
      second = center(b);
    if (first.x > second.x) {
      [a, b] = [b, a];
      [first, second] = [second, first];
    }
    const adjacent = Math.abs(first.y - second.y) < 2 && second.x - first.x <= CW * 1.78;
    const rail = adjacent ? first.y : Math.max(a.y + a.h, b.y + b.h) + 13;
    const x1 = adjacent ? a.x + a.w : first.x,
      x2 = adjacent ? b.x : second.x;
    if (!adjacent) {
      edges.push({
        kind: 'stem',
        d: 'M ' + x1 + ' ' + (a.y + a.h) + ' V ' + rail,
        box: [x1 - 2, a.y, x1 + 2, rail + 3]
      });
      edges.push({
        kind: 'stem',
        d: 'M ' + x2 + ' ' + (b.y + b.h) + ' V ' + rail,
        box: [x2 - 2, b.y, x2 + 2, rail + 3]
      });
    }
    for (const offset of [-2, 2])
      edges.push({
        kind: 'spouse',
        bridge,
        d: 'M ' + x1 + ' ' + (rail + offset) + ' H ' + x2,
        box: [x1, rail - 4, x2, rail + 4]
      });
    return { x: (x1 + x2) / 2, y: rail };
  }
  for (const r of relationships.filter((r) => r.kind === 'spouse')) {
    const a = byId.get(r.a),
      b = byId.get(r.b);
    if (a && b) couple.set(key(r.a, r.b), spouseEdge(a, b, groupOf(a.p) !== groupOf(b.p)));
  }
  for (const r of relationships) {
    if (r.kind !== 'sibling' && r.kind !== 'other') continue;
    const a = byId.get(r.a),
      b = byId.get(r.b);
    if (!a || !b) continue;
    const x1 = a.x + CW / 2,
      x2 = b.x + CW / 2,
      rail = Math.min(a.y, b.y) - 9;
    edges.push({
      kind: r.kind,
      d: `M ${x1} ${a.y} C ${x1} ${rail} ${x2} ${rail} ${x2} ${b.y}`,
      box: [Math.min(x1, x2) - 2, rail - 3, Math.max(x1, x2) + 2, Math.max(a.y, b.y) + 2]
    });
  }
  const summaryById = new Map(summaries.map((s) => [s.id, s])),
    drawn = new Set();
  for (const r of data.bridges || []) {
    if (byId.has(r.a) && byId.has(r.b)) continue;
    const a = byId.get(r.a) || summaryById.get(r.ga),
      b = byId.get(r.b) || summaryById.get(r.gb);
    if (!a || !b) continue;
    const k = key(a.p?.id || a.id, b.p?.id || b.id);
    if (!drawn.has(k)) {
      spouseEdge(a, b, true);
      drawn.add(k);
    }
  }
  const branches = [];
  for (const [id, allParents] of parents) {
    const child = byId.get(id);
    if (!child) continue;
    const available = allParents.filter((x) => byId.has(x)),
      used = new Set(),
      anchors = [];
    for (const a of available) {
      if (used.has(a)) continue;
      const b = available.find((b) => !used.has(b) && b !== a && couple.has(key(a, b)));
      if (b) {
        anchors.push(couple.get(key(a, b)));
        used.add(a);
        used.add(b);
      } else {
        const c = byId.get(a);
        anchors.push({ x: c.x + CW / 2, y: data.reunion ? c.y + CH : c.y });
      }
    }
    for (const { x, y } of anchors) {
      const tx = child.x + CW / 2,
        ty = data.reunion ? child.y : child.y + CH,
        mid = (ty + y) / 2;
      branches.push({
        kind: 'parent',
        d: 'M ' + x + ' ' + y + ' C ' + x + ' ' + mid + ' ' + tx + ' ' + mid + ' ' + tx + ' ' + ty,
        box: [Math.min(x, tx) - 2, Math.min(ty, y) - 2, Math.max(x, tx) + 2, Math.max(ty, y) + 2]
      });
    }
  }
  return {
    w: W,
    h: H,
    cards,
    byId,
    canopies,
    bands,
    edges: [...branches, ...edges],
    summaries,
    children,
    hidden
  };
}
