import { call } from './api.js';
import { icon, crest, brandMark } from './icons.js';
import { esc } from './art.js';
import { Tree, download } from './tree.js';
import { fullName, lifespan, initials, ordinal, relativeLabel } from './layout.js';
import {
  personForm,
  reunionFolderForm,
  chooseSiblings,
  groupForm,
  manageMembers,
  confirmForm,
  sampleForm,
  importForm,
  gedcomForm,
  connectionForm
} from './forms.js';
import { exportWorkbook } from './workbook.js';
const $ = (q) => document.querySelector(q),
  $$ = (q) => Array.from(document.querySelectorAll(q));
const webOrWindows = !window.familyReunionAndroid;
const windowsApp = !!window.KINFOLK_NATIVE;
const tabs = [
  ['reunions', 'folder', 'Reunions'],
  ['whole', 'network', 'Whole family'],
  ['families', 'people', 'Families'],
  ['search', 'search', 'Search']
];
const state = {
  tab: 'reunions',
  folders: [],
  folderId: null,
  reunionBranch: null,
  founders: [],
  group: null,
  lastGroup: null,
  focus: null,
  meta: { families: [], stats: {} },
  data: null,
  treeError: null,
  detail: null,
  selected: null,
  folds: new Map(),
  epoch: 0,
  detailEpoch: 0,
  searchEpoch: 0,
  query: '',
  searchOffset: 0
};
const small = matchMedia('(max-width:1023px)'),
  phone = matchMedia('(max-width:767px)');
let toastTimer,
  globalTick = 0;
const insideFolder = (tab = state.tab) => tab === 'reunion' || tab === 'folder-families';
const currentFolder = () => state.folders.find((f) => f.id === state.folderId);
const currentGroup = () => state.meta.families.find((g) => g.id === state.group);
const groupName = (g) =>
  g?.mode === 'manual' || g?.name === 'Ungrouped' ? g.name : (g?.name || '') + ' family';
const groupIndex = (id) =>
  Math.max(
    0,
    state.meta.families.findIndex((g) => g.id === id)
  );
const plural = (n, s) => n + ' ' + s + (n === 1 ? '' : 's');
const groupCount = (n) => n + ' ' + (n === 1 ? 'family' : 'families');
const button = (action, label, key, cls = 'btn', extra = '') =>
  '<button type="button" class="' +
  cls +
  '" data-action="' +
  action +
  '" ' +
  extra +
  '>' +
  icon(key, 15) +
  '<span>' +
  esc(label) +
  '</span></button>';
const menu = (label, items, cls = 'btn') =>
  '<details class="dropdown"><summary class="' +
  cls +
  '">' +
  label +
  '</summary><div class="pop">' +
  items +
  '</div></details>';
const item = (action, label, key, extra = '') =>
  '<button data-action="' + action + '" ' + extra + '>' + icon(key, 15) + esc(label) + '</button>';
const emblem = (g) =>
  g?.crest_image ? '<img src="' + esc(g.crest_image) + '" alt="">' : crest(groupIndex(g?.id));
function avatar(p) {
  return p.photo
    ? '<img class="avatar" src="' + esc(p.photo) + '" alt="">'
    : '<span class="avatar ' + esc(p.gender) + '">' + esc(initials(p)) + '</span>';
}
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 3600);
}
function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem('family-reunion-preferences') || '{}');
  } catch {
    return {};
  }
}
let prefs = readPrefs();
function savePrefs() {
  try {
    localStorage.setItem('family-reunion-preferences', JSON.stringify(prefs));
  } catch {}
  if (window.KINFOLK_NATIVE) call('save_preferences', prefs).catch(fail);
}
function theme() {
  document.documentElement.dataset.theme = prefs.theme || 'light';
  const dark = prefs.theme === 'dark';
  const b = $('.theme-button');
  b.innerHTML = icon(dark ? 'sun' : 'moon', 16);
  b.ariaLabel = 'Switch to ' + (dark ? 'light' : 'dark') + ' theme';
  b.title = b.ariaLabel;
}
function chrome() {
  $('#downloads').hidden =
    !!window.KINFOLK_NATIVE ||
    !!window.familyReunionAndroid ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';
  const logo = windowsApp
    ? '<img class="brandmark" src="assets/reunion-icon.svg" alt="">'
    : brandMark;
  $('#brand').innerHTML = logo + '<span>Family Reunion</span>';
  $('.add-main').innerHTML = icon('plus', 17) + '<span>Add person</span>';
  $('.new-family').innerHTML = icon('plus', 15) + 'New family group';
  $('.side-close').innerHTML = icon('x', 15);
  $('.directory-toggle').innerHTML = icon('menu', 19);
  $('#map-label').innerHTML = icon('network', 16) + 'Lineage map';
  $('#gesture-hint').innerHTML =
    icon('hand', 13) +
    (phone.matches ? 'Pinch to zoom · Drag to pan' : 'Drag to pan · Scroll to zoom');
  orientation();
  for (const [action, key] of [
    ['minus', 'minus'],
    ['plus', 'plus'],
    ['fit', 'fit']
  ])
    $('[data-action=' + action + ']').innerHTML = icon(key, 15);
  theme();
}
function orientation() {
  $('#orientation').innerHTML =
    icon('sprig', 14) + (state.tab === 'reunion' ? 'Starting siblings at top' : 'Roots at bottom');
}
const activeScope = () => (state.tab === 'reunion' ? state.reunionBranch : state.group);
const tree = new Tree($('#tree'), $('#mini'), {
  person: (id) => select(id, true).catch(fail),
  family: (id) => {
    if (state.tab === 'reunion') {
      go('reunion', id).catch(fail);
      return;
    }
    if (state.tab === 'folder-families' && state.data?.compact) {
      state.focus = id;
      go('folder-families', null, true).catch(fail);
      return;
    }
    if (id === '__ungrouped') {
      state.focus = id;
      go('whole', null, true);
    } else go('families', id);
  },
  fold: (id) => {
    const f = folds();
    if (f.has(id)) f.delete(id);
    else f.add(id);
    draw(false);
  },
  zoom: (p) => {
    $('#zoom').textContent = p + '%';
  }
});
Object.assign(tree.settings, prefs.display || {});
function folds() {
  const k = insideFolder()
    ? state.folderId + '/' + state.tab + '/' + (state.reunionBranch || '')
    : state.tab === 'whole'
      ? 'whole'
      : state.group;
  if (!state.folds.has(k)) state.folds.set(k, new Set());
  return state.folds.get(k);
}
function nav() {
  const activeTab = insideFolder() ? 'reunions' : state.tab;
  const html = tabs
    .map(
      ([key, ic, label]) =>
        '<button class="tab ' +
        (activeTab === key ? 'active' : '') +
        '" data-tab="' +
        key +
        '" ' +
        (activeTab === key ? 'aria-current="page"' : '') +
        '>' +
        icon(ic, 18) +
        esc(label) +
        '</button>'
    )
    .join('');
  $('.top-tabs').innerHTML = html;
  $('.bottom-tabs').innerHTML = html;
  $('#directory .side-head h2').textContent =
    state.tab === 'reunion'
      ? 'Sibling branches'
      : state.tab === 'reunions'
        ? 'Reunion folders'
        : state.tab === 'folder-families'
          ? 'Participating families'
          : 'Family directory';
  $('.new-family').hidden = state.tab === 'reunions' || insideFolder();
  if (state.tab === 'reunions') {
    $('#groups').innerHTML = state.folders
      .map(
        (f) =>
          '<button class="group-row" data-open-folder="' +
          esc(f.id) +
          '">' +
          icon('folder', 20) +
          '<span><span class="group-name">' +
          esc(f.name) +
          '</span><span class="group-count">' +
          esc(windowsApp ? plural(f.member_count, 'member') : f.kind) +
          '</span></span></button>'
      )
      .join('');
  } else if (state.tab === 'reunion') {
    $('#groups').innerHTML =
      '<button class="group-row all ' +
      (state.reunionBranch ? '' : 'active') +
      '" data-tab="reunion">' +
      icon('network', 17) +
      '<span>All siblings</span></button>' +
      state.founders
        .map(
          (p, i) =>
            '<button class="group-row ' +
            (state.reunionBranch === p.id ? 'active' : '') +
            '" data-founder="' +
            esc(p.id) +
            '"><span class="group-crest ' +
            (i % 2 ? 'second' : '') +
            '">' +
            crest(i) +
            '</span><span><span class="group-name">' +
            esc(fullName(p)) +
            '</span><span class="group-count">' +
            (p.sibling_order ? ordinal(p.sibling_order) + ' sibling · ' : '') +
            (p.born ? 'Born ' + esc(p.born) : 'Birth year unknown') +
            '</span></span></button>'
        )
        .join('');
  } else
    $('#groups').innerHTML =
      '<button class="group-row all ' +
      (state.tab === 'whole' ? 'active' : '') +
      '" data-tab="whole">' +
      icon('network', 17) +
      '<span>All families</span>' +
      icon('right', 13) +
      '</button>' +
      (state.tab === 'folder-families' ? state.data?.clusters || [] : state.meta.families)
        .map(
          (g, i) =>
            '<button class="group-row ' +
            (state.tab === 'families' && state.group === g.id ? 'active' : '') +
            '" data-family="' +
            esc(g.id) +
            '"><span class="group-crest ' +
            (i % 2 ? 'second' : '') +
            '">' +
            emblem(g) +
            '</span><span><span class="group-name">' +
            esc(groupName(g)) +
            '</span><span class="group-count">' +
            plural(g.member_count, 'member') +
            '</span></span></button>'
        )
        .join('');
  $('#sample-button').hidden = !state.meta.stats.sample_count;
  const version = $('#app-version');
  version.hidden = !webOrWindows || !state.meta.version;
  if (!version.hidden) version.textContent = 'Version ' + state.meta.version;
}
function gedcomMenu() {
  return menu(
    icon('sheet', 15) + '<span>GEDCOM</span>' + icon('down', 12),
    item('import-gedcom', 'Import a GEDCOM file', 'upload') +
      item('export-gedcom', 'Export whole archive', 'download'),
    'btn'
  );
}
function renderFolderHome() {
  const count = state.folders.length;
  $('#title').textContent = 'Reunions';
  $('#stats').innerHTML =
    '<span>' + icon('folder', 14) + plural(count, 'reunion folder') + '</span>';
  $('#heading-actions').innerHTML = webOrWindows ? gedcomMenu() : '';
  $('#family-kicker').hidden = true;
  $('#family-tools').hidden = true;
  $('#map-panel').hidden = true;
  $('#search-page').hidden = true;
  $('#folder-page').innerHTML =
    (count
      ? '<div class="folder-grid">' +
        state.folders
          .map(
            (f) =>
              '<article class="folder-tile"><button class="folder-card" data-open-folder="' +
              esc(f.id) +
              '"><span class="folder-spine"></span>' +
              '<span class="folder-kind">' +
              icon('folder', 19) +
              (windowsApp ? '' : esc(f.kind)) +
              '</span>' +
              '<strong>' +
              esc(f.name) +
              '</strong><span class="folder-figures">' +
              groupCount(f.family_count) +
              ' · ' +
              plural(f.member_count, 'member') +
              '</span>' +
              '<span class="folder-open">' +
              icon('right', 16) +
              '</span></button>' +
              button('delete-folder', 'Delete folder', 'trash', 'soft-button danger folder-delete',
                'data-folder-id="' + esc(f.id) + '" aria-label="Delete folder ' + esc(f.name) + '"') +
              '</article>'
          )
          .join('') +
        '</div>'
      : '<section class="folder-empty">' +
        icon('folder', 36) +
        '<h2>Your first reunion</h2><p>Create a folder to choose the relatives and families taking part.</p></section>') +
    '<button class="archive-link" data-tab="whole">' +
    icon('network', 22) +
    '<span><strong>Whole family archive</strong><small>See everyone across your family groups.</small></span>' +
    icon('right', 17) +
    '</button>';
}
function head() {
  const home = state.tab === 'reunions',
    folder = currentFolder();
  $('.workspace').classList.toggle('folder-home', home);
  $('#folder-page').hidden = !home;
  $('#folder-nav').hidden = !insideFolder();
  $('.add-main').dataset.action = home ? 'create-folder' : 'add';
  if (home) {
    $('.add-main').disabled = false;
    $('.add-main').innerHTML = icon('plus', 17) + '<span>New folder</span>';
    renderFolderHome();
    return;
  }
  if (folder && insideFolder()) {
    $('#folder-nav').innerHTML =
      '<button class="soft-button folder-back" data-tab="reunions">' +
      icon('folder', 15) +
      'All reunions</button>' +
      '<nav class="folder-switch" aria-label="Reunion views">' +
      [
        ['reunion', 'Sibling branches'],
        ['folder-families', 'Whole families']
      ]
        .map(
          ([key, label]) =>
            '<button data-folder-view="' +
            key +
            '"' +
            (state.tab === key ? ' aria-current="page"' : '') +
            '>' +
            label +
            '</button>'
        )
        .join('') +
      '</nav>' +
      (state.data || state.treeError
        ? menu(
            icon('more', 18) + '<span class="sr-only">Folder settings</span>',
            item('edit-folder', 'Edit folder', 'edit') +
              item('delete-folder', 'Delete folder', 'trash', 'class="danger"'),
            'soft-button'
          )
        : '');
  }
  orientation();
  const reunion = state.tab === 'reunion',
    founder = state.founders.find((p) => p.id === state.reunionBranch);
  const g = currentGroup(),
    family = state.tab === 'families' && g,
    search = state.tab === 'search';
  const waitingForTree = !search && !state.data;
  $('.add-main').disabled = waitingForTree;
  $('#stage').classList.toggle('stage-loading', waitingForTree);
  $('#map-settings').hidden = waitingForTree;
  if (waitingForTree) {
    const box = $('#tree-empty');
    box.innerHTML = state.treeError
      ? '<p role="alert">Could not open this tree. ' + esc(state.treeError) + '</p>' +
        button('retry-tree', 'Retry', 'right')
      : '<div id="tree-loading" role="status">Loading family tree…</div>';
    box.hidden = false;
  }
  $('#title').textContent = reunion
    ? founder
      ? fullName(founder) + '’s branch'
      : folder.name
    : state.tab === 'folder-families'
      ? folder.name
      : search
        ? 'Search the archive'
        : family
          ? groupName(g)
          : state.tab === 'families'
            ? 'Families'
            : 'Whole family';
  $('.add-main').innerHTML =
    icon('plus', 17) + '<span>' + (reunion ? 'Add relative' : 'Add person') + '</span>';
  const showFolderContext = insideFolder() && (!windowsApp || founder);
  $('#family-kicker').hidden = !family && !showFolderContext;
  if (showFolderContext) {
    $('#family-kicker').className = 'family-kicker';
    $('#family-kicker').innerHTML = icon('folder', 14) + esc(founder ? folder.name : folder.kind);
  }
  if (family) {
    $('#family-kicker').className = 'family-kicker';
    $('#family-kicker').innerHTML =
      '<span class="family-emblem">' +
      emblem(g) +
      '</span>' +
      esc(g.mode === 'auto' ? 'Surname lineage' : 'Family group');
  }
  const stats = state.meta.stats;
  const r = state.data?.stats || {
    founders: founder ? 1 : state.founders.length,
    descendants: 0,
    generations: 0
  };
  const fields = reunion
    ? [
        [plural(r.founders, 'starting sibling'), 'people'],
        [plural(r.descendants, 'descendant'), 'sprig'],
        [plural(r.generations, 'generation'), 'generations']
      ]
    : state.tab === 'folder-families'
      ? [
          [plural(folder.member_count, 'member'), 'people'],
          [groupCount(folder.family_count), 'shield']
        ]
      : family
        ? [
            [plural(g.member_count, 'member'), 'people'],
            [plural(g.generation_count, 'generation'), 'generations']
          ]
        : [
            [plural(stats.people ?? 0, 'person').replace(/persons$/, 'people'), 'people'],
            [groupCount(stats.families ?? 0), 'shield'],
            [plural(stats.generations ?? 0, 'generation'), 'generations']
          ];
  $('#stats').innerHTML = fields
    .map(([name, k]) => '<span>' + icon(k, 13) + name + '</span>')
    .join('');
  $('#heading-actions').innerHTML = search || waitingForTree
    ? ''
    : menu(
        icon('download', 15) +
          '<span>Export<span class="export-word"> tree</span></span>' +
          icon('down', 12),
        item('export-svg', 'SVG vector', 'vector') + item('export-png', 'PNG image', 'picture'),
        'btn heading-export'
      );
  if (webOrWindows && state.tab === 'whole' && !waitingForTree)
    $('#heading-actions').insertAdjacentHTML('afterbegin', gedcomMenu());
  $('#map-panel').hidden = search;
  $('#search-page').hidden = !search;
  $('#family-tools').hidden = waitingForTree || (!family && !reunion);
  $('#family-tools').className = 'family-tools';
  if (reunion) {
    $('#family-tools').innerHTML =
      button('choose-siblings', 'Choose siblings', 'people') +
      button('add-founder', 'Add starting sibling', 'plus') +
      (founder
        ? '<button class="soft-button" data-tab="reunion">' +
          icon('network', 14) +
          'All branches</button>'
        : '') +
      '<label class="reunion-partners"><input type="checkbox" data-partners ' +
      (prefs.reunionPartners ? 'checked' : '') +
      '>Show spouses</label>';
  }
  if (family) {
    const linked = state.data?.linked_families || [];
    $('#family-tools').innerHTML =
      (g.description ? '<div class="family-desc wide">' + esc(g.description) + '</div>' : '') +
      button('add', 'Add person', 'plus') +
      button('import', 'Import Excel', 'upload') +
      button('excel', 'Export Excel', 'sheet') +
      '<div class="more-tools">' +
      menu(
        icon('more', 18) + '<span class="sr-only">Family actions</span>',
        item('manage', 'Manage members', 'people') +
          item('edit-family', 'Edit family group', 'edit') +
          item('delete-family', 'Delete family group', 'trash'),
        'soft-button'
      ) +
      '</div>' +
      (linked.length
        ? '<div class="linked-line"><span>Linked</span>' +
          linked
            .map(
              (c) =>
                '<button class="family-chip" data-family="' +
                esc(c.id) +
                '">' +
                icon('link', 12) +
                esc(c.name) +
                '</button>'
            )
            .join('') +
          '</div>'
        : '');
  }
  if (!search) {
    const controls = [
      ['bands', 'Generation bands'],
      ['canopies', 'Family canopies'],
      ['photos', 'Portraits']
    ]
      .map(
        ([k, v]) =>
          '<label><input type="checkbox" data-setting="' +
          k +
          '" ' +
          (tree.settings[k] ? 'checked' : '') +
          '>' +
          v +
          '</label>'
      )
      .join('');
    const focus =
      state.data?.compact && (state.tab === 'whole' || state.tab === 'folder-families')
        ? '<label class="focus-select">Expanded family<select aria-label="Expanded family">' +
          [
            ...state.data.clusters.filter((g) =>
              state.tab === 'folder-families' ? g.home_count > 0 : g.primary_count > 0
            ),
            ...(state.data.ungrouped?.n ? [{ id: '__ungrouped', name: 'Ungrouped' }] : [])
          ]
            .map(
              (g) =>
                '<option value="' +
                esc(g.id) +
                '" ' +
                (g.id === state.data.focus_id ? 'selected' : '') +
                '>' +
                esc(g.name) +
                '</option>'
            )
            .join('') +
          '</select></label>'
        : '';
    $('#map-settings').innerHTML = menu(
      icon('filter', 15) + 'Display' + icon('down', 12),
      controls + focus,
      ''
    );
  }
}
function draw(reset = true) {
  if (!state.data || state.tab === 'search') return;
  const g = state.tab === 'families' ? currentGroup() : null;
  tree.load(
    state.data,
    {
      family: g,
      folds: folds(),
      showKinship: windowsApp,
      groupIndex: new Map(
        (state.tab === 'reunion' ? state.founders : state.meta.families).map((g, i) => [g.id, i])
      )
    },
    reset
  );
  tree.select(state.selected);
  const empty = tree.scene.cards.length === 0 && tree.scene.summaries.length === 0;
  const el = $('#tree-empty');
  el.hidden = !empty;
  if (empty && state.tab === 'reunion') {
    el.innerHTML =
      icon('sprig', 25) +
      '<h3>Who starts your reunion tree?</h3><p>Add the first brother or sister, or choose siblings already in the archive.</p>' +
      button('add-founder', 'Add starting sibling', 'plus', 'primary');
    return;
  }
  if (empty && state.tab === 'folder-families') {
    el.innerHTML =
      icon('shield', 25) +
      '<h3>No family members in this folder yet</h3><p>Choose a participating family group or add a starting sibling.</p>' +
      button('edit-folder', 'Choose families', 'people', 'primary');
    return;
  }
  if (empty) {
    el.innerHTML =
      icon('sprig', 25) +
      '<h3>' +
      (!g && state.tab === 'families' ? 'Create a family group' : 'This tree is empty') +
      '</h3><p>' +
      (g
        ? 'Add a person or assign an existing member.'
        : 'Start a family group or add your first person.') +
      '</p>' +
      button(
        g || state.tab === 'whole' ? 'add' : 'new-family',
        g || state.tab === 'whole' ? 'Add person' : 'New family group',
        'plus',
        'primary'
      );
  }
}
function showSide() {
  closeDetail(false);
  $('#directory').classList.add('open');
  syncScrim();
}
function closeSide() {
  $('#directory').classList.remove('open');
  syncScrim();
}
function syncScrim() {
  $('#scrim').hidden =
    !small.matches ||
    !($('#directory').classList.contains('open') || $('#inspector').classList.contains('open'));
}
function closeDetail(desktop = true) {
  $('#inspector').classList.remove('open');
  if (!small.matches && desktop) {
    $('.workspace').classList.add('no-inspector');
    $('#inspector').hidden = true;
  }
  syncScrim();
}
function renderDetails() {
  const d = state.detail,
    el = $('#inspector');
  el.innerHTML =
    '<div class="inspector-top">' +
    icon('book', 15) +
    'Person record<button class="icon-button" data-action="close-detail" aria-label="Close person record">' +
    icon('x', 15) +
    '</button></div>';
  if (!d) {
    el.innerHTML +=
      '<div class="inspector-blank">' +
      icon('book', 31) +
      '<h2>Person record</h2><p>Select a person on the tree.</p></div>';
    return;
  }
  const p = d.person,
    home = d.memberships.find((g) => g.id === p.home_group) || d.memberships[0];
  const img = p.photo
    ? '<img src="' + esc(p.photo) + '" alt="Portrait of ' + esc(fullName(p)) + '">'
    : '<div class="record-initials">' + esc(initials(p)) + '</div>';
  const facts = [
    ['people', 'Sibling order', p.sibling_order && ordinal(p.sibling_order)],
    ['calendar', 'Lifespan', (p.deceased ? '†  ' : '') + lifespan(p)],
    ['location', 'Place', p.place],
    ['work', 'Occupation', p.occupation]
  ].filter((x) => x[2]);
  el.innerHTML +=
    '<div class="record-image">' +
    img +
    '</div><h2 class="record-name">' +
    esc(fullName(p)) +
    '</h2>' +
    (home
      ? '<button data-family="' +
        esc(home.id) +
        '" class="family-chip">' +
        icon('shield', 12) +
        esc(groupName(state.meta.families.find((g) => g.id === home.id) || home)) +
        '</button>'
      : '') +
    '<div class="record-actions">' +
    button('edit-person', 'Edit person', 'edit') +
    button('delete-person', 'Delete person', 'trash', 'btn danger') +
    '</div>' +
    (webOrWindows
      ? '<div class="relative-tools">' +
        menu(
          icon('plus', 15) + '<span>Add relative</span>' + icon('down', 12),
          item('add-parent', 'Parent', 'people') +
            item('add-husband', 'Husband', 'people') +
            item('add-wife', 'Wife', 'people') +
            item('add-child', 'Child', 'people') +
            item('add-sibling', 'Sibling', 'people')
        ) +
        button('connection', 'Find connection', 'network') +
        '</div>'
      : '') +
    '<dl class="facts">' +
    facts
      .map(
        ([k, t, v]) =>
          '<div class="fact">' +
          icon(k, 15) +
          '<div><dt>' +
          t +
          '</dt><dd>' +
          esc(v) +
          '</dd></div></div>'
      )
      .join('') +
    '</dl>' +
    '<div class="rel-title"><h3>Immediate family</h3><span>' +
    d.relatives.length +
    '</span></div>' +
    (d.relatives.length
      ? d.relatives
          .map(
            (r) =>
              '<button class="relative" data-relative="' +
              esc(r.id) +
              '">' +
              avatar(r) +
              '<span><strong>' +
              esc(fullName(r)) +
              '</strong><small>' +
              esc(relativeLabel(r)) +
              '</small></span>' +
              icon('right', 13) +
              '</button>'
          )
          .join('')
      : '<p class="form-note">No relationships recorded.</p>') +
    (p.bio
      ? '<details class="biography"><summary>Biography</summary><p>' + esc(p.bio) + '</p></details>'
      : '') +
    (!webOrWindows &&
    state.tab === 'reunion' &&
    !state.data?.persons.find((x) => x.id === p.id)?.partner_only
      ? button('add-child', 'Add child', 'plus', 'btn edit-record')
      : '');
}
async function select(id, open = false) {
  const ticket = ++state.detailEpoch;
  const d = await call('get_person', { id });
  if (ticket !== state.detailEpoch) return;
  state.detail = d;
  state.selected = id;
  tree.select(id);
  renderDetails();
  if (open) {
    const el = $('#inspector');
    el.hidden = false;
    $('.workspace').classList.remove('no-inspector');
    if (small.matches) {
      closeSide();
      el.classList.add('open');
      el.scrollTop = 0;
      syncScrim();
    }
  }
}
async function metadata() {
  [state.meta, state.folders] = await Promise.all([call('archive'), call('list_reunions')]);
}
function route() {
  const [tab, path, view, branch] = location.hash
    .slice(1)
    .split('/')
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return '';
      }
    });
  if (tab === 'reunions' && path)
    return {
      tab: view === 'families' ? 'folder-families' : 'reunion',
      folderId: path,
      group: branch || null
    };
  if (tab === 'reunion') return { tab: 'reunion', folderId: 'original', group: path || null };
  return { tab: tabs.some((t) => t[0] === tab) ? tab : 'reunions', group: path || null };
}
function urlFor(tab, group) {
  if (insideFolder(tab))
    return (
      '#reunions/' +
      encodeURIComponent(state.folderId) +
      '/' +
      (tab === 'folder-families'
        ? 'families'
        : 'siblings' + (group ? '/' + encodeURIComponent(group) : ''))
    );
  return '#' + tab + (tab === 'families' && group ? '/' + encodeURIComponent(group) : '');
}
async function go(tab, group = null, force = false, settings = {}) {
  const openingBranch = tab === 'reunion' && group && (!force || state.reunionBranch !== group);
  const epoch = ++state.epoch;
  closeSide();
  if (small.matches) closeDetail(false);
  if (tab === 'families' && group && !state.meta.families.some((g) => g.id === group)) {
    tab = 'whole';
    group = null;
  }
  let folder = insideFolder(tab)
    ? state.folders.find((f) => f.id === (settings.folderId || state.folderId || 'original'))
    : null;
  if (insideFolder(tab) && !folder) tab = 'reunions';
  const founders =
    tab === 'reunion' ? await call('get_reunion_founders', { reunion_id: folder.id }) : [];
  if (epoch !== state.epoch) return;
  ++state.detailEpoch;
  if ((folder?.id || null) !== state.folderId) {
    state.focus = null;
    state.selected = null;
  }
  state.founders = founders;
  state.folderId = folder?.id || null;
  state.tab = tab;
  if (tab === 'families') {
    const wanted = group || state.lastGroup;
    state.group =
      state.meta.families.find((g) => g.id === wanted)?.id || state.meta.families[0]?.id || null;
    state.lastGroup = state.group;
  } else state.group = null;
  state.reunionBranch =
    tab === 'reunion' && state.founders.some((p) => p.id === group) ? group : null;
  const url = urlFor(tab, activeScope());
  if (!settings.history && location.hash !== url) history.pushState(null, '', url);
  if (settings.history && location.hash && location.hash !== url)
    history.replaceState(null, '', url);
  state.data = null;
  state.treeError = null;
  state.detail = null;
  renderDetails();
  nav();
  head();
  if (tab === 'reunions' || tab === 'search') {
    state.detailEpoch++;
    state.selected = null;
    if (tab === 'search') await searchPage();
    return;
  }
  const load =
    tab === 'reunion'
      ? call('get_reunion_tree', {
          reunion_id: state.folderId,
          founder_id: state.reunionBranch,
          show_partners: !!prefs.reunionPartners
        })
      : tab === 'folder-families'
        ? call('get_reunion_families', {
            reunion_id: state.folderId,
            compact: true,
            focus_id: state.focus
          })
        : tab === 'whole'
          ? call('get_whole_tree', { compact: true, focus_id: state.focus })
          : state.group
            ? call('get_family_tree', { group_id: state.group })
            : { persons: [], relationships: [], linked_families: [] };
  let data;
  try {
    data = await load;
  } catch (error) {
    if (epoch !== state.epoch) return;
    state.treeError = error.message || String(error);
    head();
    return;
  }
  if (epoch !== state.epoch) return;
  state.data = data;
  if (tab === 'folder-families') nav();
  if (data.compact) state.focus = data.focus_id;
  let picked = settings.pick || (openingBranch ? state.reunionBranch : state.selected);
  if (!data.persons.some((p) => p.id === picked))
    picked =
      (tab === 'reunion' ? data.clusters[0]?.id : data.persons.find((p) => p.id === 'p05')?.id) ||
      data.persons[0]?.id ||
      null;
  state.selected = picked;
  head();
  draw();
  tree.resize();
  if (picked) {
    await select(picked, !!settings.open);
    if (epoch !== state.epoch) return;
    if (settings.center || (settings.first && phone.matches && tab !== 'reunion'))
      tree.center(picked, true);
  } else {
    state.detail = null;
    state.detailEpoch++;
    renderDetails();
  }
}
async function jump(id) {
  const d = await call('get_person', { id });
  const g = d.person.home_group || d.memberships[0]?.id;
  if (g) {
    state.folds.delete(g);
    await go('families', g, true, { pick: id, open: true, center: true });
  } else {
    state.focus = '__ungrouped';
    state.folds.delete('whole');
    await go('whole', null, true, { pick: id, open: true, center: true });
  }
}
async function refresh(pick, open = false) {
  ++globalTick;
  await metadata();
  await go(state.tab, activeScope(), true, { pick, open, history: true });
  signal();
}
const channel =
  'BroadcastChannel' in window ? new BroadcastChannel('family-reunion-updates') : null;
function signal() {
  channel?.postMessage('changed');
}
if (channel)
  channel.onmessage = async () => {
    try {
      await metadata();
      await go(state.tab, activeScope(), true, { history: true });
    } catch (e) {
      fail(e);
    }
  };
window.addEventListener('focus', async () => {
  if (!state.meta.stats.revision || document.getElementById('modal').open) return;
  const t = ++globalTick;
  try {
    const meta = await call('archive');
    if (t === globalTick && meta.stats.revision !== state.meta.stats.revision) {
      state.meta = meta;
      state.folders = await call('list_reunions');
      await go(state.tab, activeScope(), true, { history: true });
    }
  } catch {}
});
async function searchPage() {
  const page = $('#search-page');
  page.innerHTML =
    '<label class="search-input">' +
    icon('search', 19) +
    '<input type="search" id="query" autocomplete="off" placeholder="Name, year, place, or occupation" aria-label="Search all family members" value="' +
    esc(state.query) +
    '"></label><div class="results-count" id="results-count"></div><div id="results"></div><div id="more-results"></div>';
  const input = $('#query');
  input.oninput = () => {
    state.query = input.value;
    state.searchOffset = 0;
    searchResults().catch(fail);
  };
  state.searchOffset = 0;
  await searchResults();
  if (!phone.matches) input.focus();
}
async function searchResults(append = false) {
  const ticket = ++state.searchEpoch,
    offset = append ? state.searchOffset : 0,
    query = state.query;
  if (!append) $('#more-results').replaceChildren();
  const r = await call('search', { q: query, offset });
  if (ticket !== state.searchEpoch || state.tab !== 'search') return;
  state.searchOffset = offset + r.persons.length;
  $('#results-count').textContent = plural(r.total, query ? 'result' : 'person').replace(
    /persons$/,
    'people'
  );
  const html = r.persons
    .map(
      (p) =>
        '<button class="result" data-jump="' +
        esc(p.id) +
        '">' +
        avatar(p) +
        '<span><strong>' +
        esc(fullName(p)) +
        '</strong><small>' +
        esc((p.deceased ? '†  ' : '') + lifespan(p) + (p.place ? ' · ' + p.place : '')) +
        '</small></span><span class="result-family">' +
        esc(p.family || 'Ungrouped') +
        '</span>' +
        icon('right', 15) +
        '</button>'
    )
    .join('');
  if (append) $('#results').insertAdjacentHTML('beforeend', html);
  else
    $('#results').innerHTML =
      html ||
      '<div class="empty-search">' + icon('search', 25) + '<p>No matching people.</p></div>';
  $('#more-results').innerHTML =
    state.searchOffset < r.total
      ? button('more-results', 'More results', 'down', 'soft-button')
      : '';
}
async function saveFolder(id, edited) {
  await metadata();
  const f = state.folders.find((item) => item.id === id);
  const tab =
    edited && insideFolder() ? state.tab : f?.group_ids.length ? 'folder-families' : 'reunion';
  await go(tab, edited ? state.reunionBranch : null, true, { folderId: id });
  signal();
  toast(edited ? 'Reunion folder updated.' : 'Reunion folder created.');
}
function addRelative(role) {
  const detail = state.detail;
  if (!detail) return;
  const anchor = detail.person,
    sharedParents = detail.relatives.filter((r) => r.relation === 'Parent');
  const founder =
    role === 'sibling' && state.tab === 'reunion' && state.founders.some((p) => p.id === anchor.id);
  const spouseRole = role === 'husband' || role === 'wife' ? role : null;
  const context = { title: 'Add a ' + role + ' of ' + fullName(anchor), spouseRole };
  if (role === 'sibling') {
    context.link = { id: anchor.id, type: 'sibling' };
    context.sharedParents = sharedParents;
    if (founder)
      context.note = 'This person will also be a starting sibling in ' + currentFolder().name + '.';
  } else {
    context.link = {
      id: anchor.id,
      type: spouseRole ? 'spouse' : { parent: 'child', child: 'parent' }[role]
    };
  }
  personForm(
    null,
    state.tab === 'families' ? currentGroup() : null,
    async (id) => {
      folds().clear();
      if (founder && state.reunionBranch) {
        await metadata();
        await go('reunion', null, true, { pick: id, open: true, center: true });
        signal();
      } else await refresh(id, true);
      if (state.selected !== id) await jump(id);
      else tree.center(id, true);
      toast(role[0].toUpperCase() + role.slice(1) + ' added.');
    },
    { context, founder, reunionId: state.folderId }
  );
}
const actions = {
  'add-parent': () => addRelative('parent'),
  'add-husband': () => addRelative('husband'),
  'add-wife': () => addRelative('wife'),
  'add-sibling': () => addRelative('sibling'),
  connection() {
    if (state.detail) connectionForm(state.detail.person, jump);
  },
  'import-gedcom'() {
    gedcomForm(async (result) => {
      await metadata();
      if (result.group_id) await go('families', result.group_id, true);
      else await go('whole', null, true);
      signal();
      toast(
        result.already_imported
          ? 'This file was already imported.'
          : plural(result.count, 'person').replace(/persons$/, 'people') + ' imported.'
      );
    });
  },
  async 'export-gedcom'() {
    const { writeGedcom } = await import('./gedcom.js');
    const archive = await call('get_gedcom_tree');
    if (!archive.persons.length) return toast('Add a person before exporting the archive.');
    await download(
      new Blob([writeGedcom(archive)], { type: 'application/octet-stream' }),
      'Family-Reunion.ged'
    );
    toast('GEDCOM export ready.');
  },
  'create-folder'() {
    reunionFolderForm(null, state.meta.families, (id) => saveFolder(id, false));
  },
  'edit-folder'() {
    reunionFolderForm(currentFolder(), state.meta.families, (id) => saveFolder(id, true));
  },
  'delete-folder'(trigger) {
    const f = trigger.dataset.folderId
      ? state.folders.find((folder) => folder.id === trigger.dataset.folderId)
      : currentFolder();
    if (!f) return;
    confirmForm(
      'Delete ' + f.name + '?',
      'This removes the reunion folder and its starting-sibling list. Its people, relationships and family groups stay in the archive.',
      'Delete folder',
      async () => {
        await call('delete_reunion', { id: f.id });
        await metadata();
        await go('reunions');
        signal();
        toast('Reunion folder deleted.');
      }
    );
  },
  theme() {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
    savePrefs();
    theme();
  },
  'choose-siblings'() {
    chooseSiblings(state.founders, state.folderId, async () => {
      await refresh();
      toast('Starting siblings updated.');
    });
  },
  'add-founder'() {
    personForm(
      null,
      null,
      async (id) => {
        await metadata();
        await go('reunion', null, true, { pick: id, open: true, center: true });
        signal();
        toast('Starting sibling added.');
      },
      { founder: true, reunionId: state.folderId }
    );
  },
  'add-child'() {
    if (webOrWindows) return addRelative('child');
    const parent = state.detail?.person;
    if (!parent) return;
    personForm(
      null,
      null,
      async (id) => {
        folds().clear();
        await refresh(id, true);
        tree.center(id, true);
        toast('Child added.');
      },
      { parent }
    );
  },
  'open-side': showSide,
  async 'retry-tree'() {
    await metadata();
    await go(state.tab, activeScope(), true, { history: true });
  },
  'close-side': closeSide,
  'close-detail': () => closeDetail(),
  plus: () => tree.zoom(1.24),
  minus: () => tree.zoom(1 / 1.24),
  fit: () => tree.fit(),
  add() {
    if (state.tab === 'folder-families') {
      const groups = state.data?.clusters || [];
      if (!groups.length) return actions['add-founder']();
      personForm(
        null,
        null,
        async (id) => {
          await refresh(id, true);
          toast('Person added.');
        },
        { folderGroups: groups }
      );
      return;
    }
    if (state.tab === 'reunion') {
      if (!state.founders.length) return actions['add-founder']();
      if (
        state.detail &&
        !state.data?.persons.find((p) => p.id === state.detail.person.id)?.partner_only
      )
        return actions['add-child']();
      return actions['add-founder']();
    }
    const group = currentGroup();
    personForm(null, group, async (id) => {
      if (windowsApp && !group) {
        await metadata();
        await jump(id);
        signal();
      } else {
        await refresh(id, true);
        if (state.tab === 'search') await jump(id);
      }
      toast('Person added.');
    });
  },
  async 'edit-person'() {
    const id = state.detail?.person.id;
    if (!id) return;
    const { epoch, detailEpoch } = state;
    const detail = await call('get_person', { id });
    if (epoch !== state.epoch || detailEpoch !== state.detailEpoch || $('#modal').open) return;
    personForm(
      detail.person,
      null,
      async (id) => {
        await refresh(id, true);
        toast('Person updated.');
      },
      { relatives: detail.relatives, editToken: detail.edit_token }
    );
  },
  'delete-person'() {
    const person = state.detail?.person;
    if (!person) return;
    let message =
      'This removes their record, family memberships, and relationship links. Their relatives keep their own records.';
    if (state.detail.reunions?.length)
      message +=
        ' This starting sibling’s reunion branch will close in each affected folder. Descendants remain in the whole family tree.';
    confirmForm('Delete ' + fullName(person) + '?', message, 'Delete person', async () => {
      await call('delete_person', { id: person.id });
      for (const folded of state.folds.values()) folded.delete(person.id);
      if (state.detail?.person.id === person.id) {
        state.detailEpoch++;
        state.detail = null;
        state.selected = null;
        renderDetails();
      }
      await refresh();
      toast(fullName(person) + ' deleted.');
    });
  },
  'new-family'() {
    groupForm(null, async (id) => {
      await metadata();
      await go('families', id);
      signal();
      toast('Family group created.');
    });
  },
  'edit-family'() {
    groupForm(currentGroup(), async () => {
      await refresh();
      toast('Family group updated.');
    });
  },
  'delete-family'() {
    const g = currentGroup();
    confirmForm(
      'Delete family group',
      'Delete ' +
        g.name +
        ' and its memberships? Its people and relationships stay in the whole tree.',
      'Delete group',
      async () => {
        await call('delete_family', { id: g.id });
        await metadata();
        await go('whole');
        signal();
        toast('Family group deleted.');
      }
    );
  },
  manage() {
    manageMembers(currentGroup(), state.data, async () => {
      await refresh();
      toast('Membership updated.');
    });
  },
  import() {
    importForm(currentGroup(), async (n) => {
      await refresh();
      toast(plural(n, 'record') + ' imported.');
    });
  },
  async excel() {
    await exportWorkbook(currentGroup(), state.data);
    toast('Family workbook exported.');
  },
  async 'export-svg'() {
    await tree.export('svg', $('#title').textContent);
    toast('SVG tree exported.');
  },
  async 'export-png'() {
    await tree.export('png', $('#title').textContent);
    toast('PNG tree exported.');
  },
  async 'more-results'(trigger) {
    if (trigger.disabled) return;
    trigger.disabled = true;
    try {
      await searchResults(true);
    } finally {
      trigger.disabled = false;
    }
  },
  sample() {
    sampleForm(state.meta.stats.sample_count, async () => {
      await call('remove_sample');
      state.selected = null;
      state.detail = null;
      await metadata();
      await go('reunions');
      signal();
      toast('Sample records removed.');
    });
  }
};
function fail(e) {
  if (e?.name === 'AbortError') return;
  console.error(e);
  toast(e.message || String(e));
}
document.addEventListener('click', async (e) => {
  try {
    const el = e.target.closest('button,a');
    for (const d of $$('details.dropdown[open]'))
      if (!d.contains(e.target) || (el && d.contains(el))) d.open = false;
    if (!el) return;
    if (el.id === 'brand') {
      e.preventDefault();
      await go('reunions');
    } else if (el.dataset.openFolder) {
      const f = state.folders.find((item) => item.id === el.dataset.openFolder);
      if (f)
        await go(!f.founder_count && f.family_count ? 'folder-families' : 'reunion', null, false, {
          folderId: f.id
        });
    } else if (el.dataset.folderView) await go(el.dataset.folderView);
    else if (el.dataset.tab) await go(el.dataset.tab);
    else if (el.dataset.founder) await go('reunion', el.dataset.founder);
    else if (el.dataset.family) await go('families', el.dataset.family);
    else if (el.dataset.jump) await jump(el.dataset.jump);
    else if (el.dataset.relative) {
      const id = el.dataset.relative;
      if (tree.scene?.byId.has(id)) {
        await select(id, true);
        tree.center(id, true);
      } else await jump(id);
    } else if (el.dataset.action && actions[el.dataset.action]) await actions[el.dataset.action](el);
  } catch (e) {
    fail(e);
  }
});
document.addEventListener('change', (e) => {
  if (e.target.hasAttribute('data-partners')) {
    prefs.reunionPartners = e.target.checked;
    savePrefs();
    go('reunion', state.reunionBranch, true, { history: true }).catch(fail);
  } else if (e.target.dataset.setting) {
    tree.settings[e.target.dataset.setting] = e.target.checked;
    prefs.display = { ...tree.settings };
    savePrefs();
    tree.request();
  } else if (e.target.closest('.focus-select')) {
    state.focus = e.target.value;
    go(state.tab, null, true).catch(fail);
  }
});
$('#scrim').onclick = () => {
  closeSide();
  closeDetail(false);
};
window.addEventListener('popstate', () => {
  const { tab, group, folderId } = route();
  go(tab, group, true, { history: true, folderId }).catch(fail);
});
small.addEventListener('change', () => {
  $('#inspector').hidden = false;
  $('.workspace').classList.remove('no-inspector');
  closeSide();
  closeDetail(false);
  tree.resize();
});
phone.addEventListener('change', () => {
  chrome();
  head();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#modal').open) {
    closeSide();
    closeDetail(false);
    for (const d of $$('details.dropdown[open]')) d.open = false;
  }
});
async function start() {
  chrome();
  await call('initialize');
  if (window.KINFOLK_NATIVE) {
    prefs = await call('get_preferences');
    Object.assign(tree.settings, prefs.display || {});
    theme();
  }
  await metadata();
  const r = route();
  await go(r.tab, r.group, false, { first: true, history: true, folderId: r.folderId });
}
start().catch((e) => {
  const box = $('#tree-empty');
  box.hidden = false;
  box.textContent = 'The archive could not open. ' + e.message;
  fail(e);
});
