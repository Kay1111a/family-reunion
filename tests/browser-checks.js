import { Tree } from './tree.js';
import { exportWorkbook, readWorkbook } from './workbook.js';
const output = document.getElementById('results'),
  lines = [],
  checks = [];
function note(text) {
  lines.push(text);
  output.textContent = lines.join('\n');
}
function check(value, name) {
  if (!value) throw Error(name);
  checks.push(name);
  note('PASS  ' + name);
}
function openWorker(name) {
  const worker = new Worker('qa-worker.js?store=' + encodeURIComponent(name)),
    waiting = new Map();
  let serial = 0;
  worker.onmessage = ({ data }) => {
    const p = waiting.get(data.id);
    waiting.delete(data.id);
    data.error ? p.reject(Error(data.error)) : p.resolve(data.value);
  };
  worker.onerror = (e) => {
    for (const p of waiting.values()) p.reject(Error(e.message));
  };
  return {
    worker,
    call: (cmd, payload = {}) =>
      new Promise((resolve, reject) => {
        const id = ++serial;
        waiting.set(id, { resolve, reject });
        worker.postMessage({ id, cmd, payload });
      })
  };
}
const tick = () => new Promise((r) => requestAnimationFrame(r));
async function captureDownload(action) {
  const click = HTMLAnchorElement.prototype.click;
  let blob;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) blob = fetch(this.href).then((r) => r.blob());
    else click.call(this);
  };
  try {
    await action();
    if (!blob) throw Error('No downloadable file was produced');
    return await blob;
  } finally {
    HTMLAnchorElement.prototype.click = click;
  }
}
async function main() {
  note('Browser tab: ' + document.visibilityState);
  const key = 'qa-' + crypto.randomUUID(),
    first = openWorker(key);
  let core = first.call;
  await core('initialize');
  const data = await core('get_whole_tree');
  check(
    data.persons.length === 16 && data.clusters.length === 4 && data.bridges.length === 1,
    'Whole tree has unique people, four lineages and a marriage bridge'
  );
  const reunion = await core('get_reunion_tree');
  await core('add_relationship', {
    kind: 'spouse', a: 'p05', b: 'p06',
    a_role: 'husband', a_order: 2, b_role: 'wife', b_order: 3
  });
  const family = await core('get_family_tree', { group_id: 'line-p01' });
  check(
    family.persons.length === 7 && family.persons.filter((p) => p.role === 'in-law').length === 1,
    'Scoped family includes its direct spouse'
  );
  const g = data.clusters[0];
  const tree = new Tree(document.getElementById('bench'), document.getElementById('mini'), {
    zoom() {},
    person() {},
    family() {},
    fold() {}
  });
  tree.resize();
  tree.load(reunion, {});
  const at = (id) => tree.scene.byId.get(id);
  check(
    at('p05').y === at('p08').y &&
      at('p08').y < at('p13').y &&
      at('p13').y < at('p14').y &&
      at('p15').y < at('p16').y,
    'Starting siblings align above children, grandchildren and great-grandchildren'
  );
  check(
    reunion.stats.descendants === 6 && tree.scene.cards.length === 8 && !at('p01'),
    'Reunion excludes older ancestors and includes both surname branches'
  );
  const reunionSvg = await captureDownload(() => tree.export('svg', 'Reunion'));
  check(
    (await reunionSvg.text()).includes('Great-grandchildren'),
    'Reunion SVG includes relative generation labels'
  );
  tree.load(data, {});
  tree.select('p05');
  tree.paint();
  await Promise.all([...tree.imageCache.values()].map((img) => img.decode()));
  tree.paint();
  check(
    [...tree.imageCache.values()].length === 12 &&
      [...tree.imageCache.values()].every((img) => img.naturalWidth > 0),
    'All twelve node portraits decode'
  );
  const old = tree.scene.byId.get('p01'),
    young = tree.scene.byId.get('p09');
  check(old.y > young.y, 'Ancestors render below their descendants');
  tree.load(data, { folds: new Set(['p05']) });
  check(
    tree.scene.byId.get('p05').hiddenCount === 4 &&
      !tree.scene.byId.has('p09') &&
      tree.scene.cards.length === 12,
    'Leaf cluster counts four distinct hidden descendants'
  );
  tree.load(data, {});
  const svg = await captureDownload(() => tree.export('svg', 'QA'));
  const svgText = await svg.text(),
    parsed = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  check(
    !parsed.querySelector('parsererror') &&
      parsed.querySelectorAll('image').length === 12 &&
      ['#FAF7F2', '#DCE9F7', '#FBE4EC', '#C9A96A', '#B8B0A5'].every((c) => svgText.includes(c)),
    'SVG is valid and embeds portraits, colors and links'
  );
  const png = await captureDownload(() => tree.export('png', 'QA'));
  const pngImage = await createImageBitmap(png);
  const cv = document.createElement('canvas');
  cv.width = pngImage.width;
  cv.height = pngImage.height;
  const cx = cv.getContext('2d');
  cx.drawImage(pngImage, 0, 0);
  const pixels = cx.getImageData(0, 0, cv.width, cv.height).data,
    match = new Set();
  for (let i = 0; i < pixels.length; i += 4) {
    const a = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
    if ([0xfaf7f2, 0xdce9f7, 0xfbe4ec, 0xc9a96a, 0xb8b0a5].includes(a)) match.add(a);
  }
  check(
    png.type === 'image/png' && pngImage.width > tree.scene.w && match.size === 5,
    'PNG preserves the exact filled card, canvas and link colors'
  );
  tree.load(reunion, {});
  const pending = captureDownload(() => tree.export('svg', 'Snapshot'));
  tree.load(data, {});
  const snapshot = await (await pending).text();
  check(
    snapshot.includes('Great-grandchildren') && !snapshot.includes('Rivera family'),
    'In-flight SVG keeps the original branch when the active tree changes'
  );
  const file = await captureDownload(() => exportWorkbook(g, family));
  const roundTrip = await readWorkbook(file);
  check(
    roundTrip.persons.length === 7 &&
      roundTrip.relationships.length === family.relationships.length &&
      roundTrip.persons.some((p) => p.role === 'in-law'),
    'Excel export and import round-trip the scoped people, roles and links'
  );
  await core('import_workbook', { group_id: g.id, ...roundTrip });
  check((await core('archive')).stats.people === 16, 'Reimport preserves person identity');
  const pair = roundTrip.relationships.find((r) => r.kind === 'spouse' && r.a === 'p05');
  check(
    pair?.a_role === 'husband' && pair.a_order === 2 && pair.b_role === 'wife' && pair.b_order === 3,
    'Excel preserves both spouse roles and positions'
  );
  const manual = await core('create_family', { name: 'QA Group' });
  const second = openWorker(key);
  await second.call('initialize');
  await Promise.all([
    core('assign_member', { group_id: manual.id, person_id: 'p09', role: 'linked' }),
    second.call('assign_member', { group_id: manual.id, person_id: 'p10', role: 'member' })
  ]);
  check(
    (await core('get_family_tree', { group_id: manual.id })).persons.length === 2,
    'Concurrent browser transactions retain both memberships'
  );
  first.worker.terminate();
  const reopened = openWorker(key);
  core = reopened.call;
  await core('initialize');
  check(
    (await core('list_families')).some((g) => g.id === manual.id),
    'A fresh browser worker reopens the saved SQLite archive'
  );
  const bulk = await core('create_family', { name: 'Scale test' });
  const cols = 24,
    rows = 24,
    people = [],
    relationships = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const id = 's' + r + '-' + c;
      people.push({
        id,
        given: 'Person ' + r + '-' + c,
        surname: 'Archive',
        gender: ['male', 'female', 'other'][c % 3],
        born: 1000 + r * 25,
        photo: 'assets/portrait-' + (1 + ((r + c) % 12)) + '.webp',
        role: 'member'
      });
      if (r) relationships.push({ kind: 'parent', a: 's' + (r - 1) + '-' + c, b: id });
      if (c % 2 === 1) relationships.push({ kind: 'spouse', a: 's' + r + '-' + (c - 1), b: id });
    }
  await core('import_workbook', { group_id: bulk.id, persons: people, relationships });
  const compact = await core('get_whole_tree', { compact: true, focus_id: manual.id });
  check(
    compact.compact &&
      compact.persons.length === compact.clusters.find((g) => g.id === manual.id).primary_count &&
      compact.persons.every((p) => p.home_group === manual.id) &&
      compact.clusters.length > 2,
    'Above 300 people the master query fetches only the focused canopy'
  );
  if (!new URL(location.href).searchParams.has('quick')) {
    const big = await core('get_family_tree', { group_id: bulk.id });
    tree.load(big, { family: bulk });
    tree.resize();
    tree.paint();
    await Promise.all([...tree.imageCache.values()].map((img) => img.decode()));
    // Calibrate the same visible page with the same loaded scene and no movement.
    let idlePrev = await tick();
    const idle = [];
    for (let i = 0; i < 25; i++) {
      const now = await tick();
      idle.push(now - idlePrev);
      idlePrev = now;
    }
    idle.sort((a, b) => a - b);
    note(
      'Loaded idle control · ' +
        (25000 / idle.reduce((a, b) => a + b, 0)).toFixed(1) +
        ' fps · ' +
        idle[12].toFixed(2) +
        ' ms median'
    );
    note('Measuring 180 pan and zoom frames in ' + document.visibilityState + ' tab…');
    for (let i = 0; i < 12; i++) {
      tree.paint();
      await tick();
    }
    const bx = tree.x,
      by = tree.y,
      bz = tree.z,
      intervals = [],
      times = [];
    let minVisible = 10000,
      prev = await tick();
    for (let i = 0; i < 180; i++) {
      const now = await tick();
      intervals.push(now - prev);
      prev = now;
      const t = performance.now(),
        factor = 1 + 0.018 * Math.sin(i * 0.051);
      tree.z = bz * factor;
      tree.x = (tree.width - tree.scene.w * tree.z) / 2 + Math.cos(i * 0.072) * 3;
      tree.y = (tree.height - tree.scene.h * tree.z) / 2 + Math.sin(i * 0.07) * 3;
      tree.paint();
      times.push(performance.now() - t);
      if (i === 60 || i === 120) note('Measured ' + i + ' of 180 frames.');
      const n = tree.scene.cards.filter(
        (c) =>
          c.x * tree.z + tree.x >= 0 &&
          c.y * tree.z + tree.y >= 0 &&
          (c.x + c.w) * tree.z + tree.x <= tree.width &&
          (c.y + c.h) * tree.z + tree.y <= tree.height
      ).length;
      minVisible = Math.min(minVisible, n);
    }
    tree.x = bx;
    tree.y = by;
    tree.z = bz;
    tree.paint();
    times.sort((a, b) => a - b);
    intervals.sort((a, b) => a - b);
    const fps = (1e3 * intervals.length) / intervals.reduce((a, b) => a + b, 0);
    check(
      minVisible > 500,
      'Over 500 portrait cards remain fully on screen throughout the pan/zoom benchmark'
    );
    note(
      'BENCHMARK  ' +
        minVisible +
        ' visible cards · ' +
        intervals.length +
        ' animated frames · ' +
        fps.toFixed(1) +
        ' fps average · ' +
        intervals[90].toFixed(2) +
        ' ms median frame interval · ' +
        times[171].toFixed(2) +
        ' ms p95 renderer CPU time · ' +
        intervals[171].toFixed(2) +
        ' ms p95 frame interval'
    );
  }
  const viewport = document.createElement('iframe');
  viewport.title = 'Responsive checks';
  viewport.style.cssText = 'display:block;border:0;width:390px;height:760px';
  const uiKey = 'qa-ui-' + crypto.randomUUID();
  viewport.src = 'qa-app.html?store=' + encodeURIComponent(uiKey) + '#reunion';
  document.body.append(viewport);
  const until = async (predicate) => {
    for (let i = 0; i < 180; i++) {
      if (predicate()) return;
      await tick();
    }
    throw Error('Timed out waiting for the responsive interface.');
  };
  await until(() =>
    viewport.contentDocument?.querySelector('#stats')?.textContent.includes('6 descendants')
  );
  const sub = viewport.contentDocument,
    win = viewport.contentWindow,
    visible = (q) => sub.querySelector(q)?.getBoundingClientRect().width > 0;
  await until(() => sub.querySelector('.record-name'));
  check(
    visible('.bottom-tabs') &&
      !visible('.top-tabs') &&
      !visible('.inspector') &&
      sub.documentElement.scrollWidth <= 390,
    '390 px mobile layout has a bottom tab bar and full canvas'
  );
  sub.querySelector('.bottom-tabs [data-tab=search]').click();
  await until(() => sub.querySelector('.result'));
  sub.querySelector('.result').click();
  await until(() => sub.querySelector('.inspector.open'));
  check(
    sub.querySelector('.inspector').getBoundingClientRect().width >= 385 &&
      win.getComputedStyle(sub.querySelector('.inspector')).position === 'fixed',
    'Search on mobile opens the person record in a bottom sheet'
  );
  sub.querySelector('[data-action=close-detail]').click();
  viewport.style.width = '850px';
  await tick();
  await tick();
  sub.querySelector('[data-action=open-side]').click();
  check(
    visible('.directory.open') && !visible('.bottom-tabs') && visible('.top-tabs'),
    '850 px tablet layout has a collapsible directory'
  );
  sub.querySelector('[data-action=close-side]').click();
  viewport.style.width = '1160px';
  await tick();
  await tick();
  check(
    visible('.directory') &&
      visible('.inspector') &&
      win.getComputedStyle(sub.querySelector('.workspace')).display === 'grid',
    '1160 px desktop layout displays sidebar, canvas and record together'
  );
  sub.querySelector('.top-tabs [data-tab=reunions]').click();
  await until(() => sub.querySelector('#folder-page [data-open-folder=original]'));
  sub.querySelector('#folder-page [data-open-folder=original]').click();
  await until(() => sub.querySelector('#stats')?.textContent.includes('6 descendants'));
  sub.querySelector('[data-founder=p08]').click();
  await until(
    () =>
      sub.querySelector('.record-name')?.textContent === 'Clara Santos' &&
      sub.querySelector('#title').textContent.includes('Clara')
  );
  check(
    sub.querySelector('#stats').textContent.includes('2 descendants'),
    'Sister branch opens with her children and grandchildren'
  );
  sub.querySelector('[data-action=add-child]').click();
  sub.querySelector('#modal [name=given]').value = 'Noel';
  sub.querySelector('#modal [name=surname]').value = 'Delgado';
  sub.querySelector('#modal button[type=submit]').click();
  await until(
    () =>
      sub.querySelector('.record-name')?.textContent === 'Noel Delgado' &&
      !sub.querySelector('#modal').open
  );
  check(
    sub.querySelector('#stats').textContent.includes('3 descendants'),
    'Adding a child through a selected sister updates her branch'
  );
  sub.querySelector('[data-action=choose-siblings]').click();
  await until(() => sub.querySelector('.chosen-siblings button'));
  sub.querySelector('.chosen-siblings button[aria-label*="Clara"]').click();
  sub.querySelector('#modal button[type=submit]').click();
  await until(
    () =>
      sub.querySelector('#stats')?.textContent.includes('1 starting sibling') &&
      !sub.querySelector('#modal').open
  );
  check(
    !sub.querySelector('[data-founder=p08]') &&
      sub.querySelector('#title').textContent === 'Family reunion',
    'Changing the roster returns an obsolete branch to the reunion overview'
  );
  sub.querySelector('[data-action=add-founder]').click();
  sub.querySelector('#modal [name=given]').value = 'Nora';
  sub.querySelector('#modal [name=surname]').value = 'Cruz';
  sub.querySelector('#modal button[type=submit]').click();
  await until(
    () =>
      sub.querySelector('.record-name')?.textContent === 'Nora Cruz' &&
      !sub.querySelector('#modal').open
  );
  check(
    sub.querySelector('#stats').textContent.includes('2 starting siblings'),
    'Starting sibling can be added without parents'
  );
  const ready = new Promise((resolve) =>
    viewport.addEventListener('load', resolve, { once: true })
  );
  viewport.contentWindow.location.reload();
  await ready;
  await until(() =>
    viewport.contentDocument?.querySelector('#groups')?.textContent.includes('Nora Cruz')
  );
  check(true, 'Reunion selections and new people persist after reload');
  viewport.remove();
  indexedDB.deleteDatabase(uiKey);
  localStorage.removeItem('reunion-qa-prefs:' + uiKey);
  second.worker.terminate();
  reopened.worker.terminate();
  indexedDB.deleteDatabase(key);
  note('Complete. ' + checks.length + ' checks passed.');
  document.title = 'Passed · Family Reunion verification';
}
main().catch((e) => {
  note('FAIL  ' + (e.stack || e.message));
  document.title = 'Failed · Family Reunion verification';
});
