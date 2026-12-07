import { call } from './api.js';
import { esc } from './art.js';
import { icon } from './icons.js';
import { fullName, ordinal, spouseRole } from './layout.js';
import { readWorkbook } from './workbook.js';
const modal = document.getElementById('modal'),
  inner = document.getElementById('modal-inner');
let active = 0;
const field = (label, html, wide = false) =>
  '<label class="field ' + (wide ? 'wide' : '') + '">' + label + html + '</label>';
const input = (name, value = '', extra = '') =>
  '<input name="' + name + '" value="' + esc(value ?? '') + '" ' + extra + '>';
const area = (name, value) =>
  '<textarea name="' + name + '" rows="2">' + esc(value || '') + '</textarea>';
const buttons = (submit) =>
  '<div class="error" role="alert" hidden></div><div class="modal-footer"><button class="btn" type="button" data-dismiss>Cancel</button><button class="primary" type="submit">' +
  submit +
  '</button></div>';
function show(title, body, onSubmit) {
  const token = ++active;
  inner.innerHTML =
    '<div class="modal-heading"><h2 id="dialog-title">' +
    esc(title) +
    '</h2><button class="icon-button" type="button" data-dismiss aria-label="Close dialog">' +
    icon('x') +
    '</button></div>' +
    body;
  modal.setAttribute('aria-labelledby', 'dialog-title');
  if (!modal.open) modal.showModal();
  else modal.scrollTop = 0;
  inner.querySelectorAll('[data-dismiss]').forEach((b) => (b.onclick = () => modal.close()));
  const form = inner.querySelector('form');
  if (form && onSubmit) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const submit = form.querySelector('button[type=submit]'),
        error = form.querySelector('.error');
      submit.disabled = true;
      error.hidden = true;
      try {
        await onSubmit(new FormData(form), form);
        if (active === token) modal.close();
      } catch (e) {
        error.textContent = e.message || String(e);
        error.hidden = false;
      } finally {
        submit.disabled = false;
      }
    };
  }
  return token;
}
modal.addEventListener('click', (e) => {
  if (e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
      modal.close();
  }
});
async function reducedPhoto(file) {
  if (!file?.size) return null;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw Error('Choose a JPG, PNG, or WebP image.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const max = 520,
      scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * scale));
    c.height = Math.max(1, Math.round(img.height * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/webp', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
function makeLookup(input, list, exclude) {
  let map = new Map(),
    seq = 0;
  const update = async () => {
    const n = ++seq;
    try {
      const { persons } = await call('search', { q: input.value });
      if (n !== seq || !input.isConnected) return;
      const choices = persons.filter((p) => p.id !== exclude);
      // Keep the selected option while its full label is in the field.
      if (map.has(input.value)) return;
      map = new Map(
        choices.map((p) => [fullName(p) + ' · ' + (p.born || 'year unknown') + ' · ' + p.id, p.id])
      );
      list.innerHTML = [...map.keys()]
        .map((label) => '<option value="' + esc(label) + '"></option>')
        .join('');
    } catch {}
  };
  input.addEventListener('input', update);
  input.addEventListener('focus', update);
  update();
  return () => {
    const id = map.get(input.value);
    if (!id) throw Error('Choose a person from the matching names.');
    return id;
  };
}
const pictureInput = (label) =>
  field(label, '<input type="file" name="picture" accept="image/jpeg,image/png,image/webp">', true);
function spousePosition() {
  return '<div class="spouse-position" hidden>' +
    field(
      'Spouse order',
      '<select class="spouse-order"><option value="">Unknown</option>' +
        Array.from(
          { length: 20 },
          (_, i) => '<option value="' + (i + 1) + '"></option>'
        ).join('') +
        '<option value="custom">Another position…</option></select>'
    ) +
    field(
      'Spouse position',
      '<input class="custom-spouse-order" type="number" min="1" max="2147483647" step="1">'
    ) +
    '</div>';
}
function configureSpousePosition(controls, getRole, position) {
  const select = controls.querySelector('.spouse-order'),
    custom = controls.querySelector('.custom-spouse-order');
  select.value = position > 20 ? 'custom' : String(position ?? '');
  custom.value = position > 20 ? position : '';
  function sync() {
    const role = getRole();
    controls.hidden = select.disabled = !role;
    for (const option of [...select.options].slice(1, -1))
      option.textContent = ordinal(Number(option.value)) + ' ' + role;
    custom.closest('label').hidden = custom.disabled = !role || select.value !== 'custom';
    custom.required = !custom.disabled;
  }
  select.onchange = sync;
  sync();
  return { sync, value: () => select.value === 'custom' ? custom.value : select.value };
}
export function personForm(
  person,
  group,
  onSave,
  {
    parent = null,
    founder = false,
    reunionId = null,
    relatives = [],
    editToken = null,
    folderGroups = [],
    context = null
  } = {}
) {
  const p = person || {},
    gender = p.gender || ({ husband: 'male', wife: 'female' }[context?.spouseRole]) || 'other';
  const shared = context?.sharedParents || [];
  const choices = shared.length
    ? '<fieldset class="parent-choices wide"><legend>Shared parents</legend>' +
      shared
        .map(
          (r) =>
            '<label><input type="checkbox" name="shared_parent" value="' +
            esc(r.id) +
            '" checked> ' +
            esc(fullName(r)) +
            '</label>'
        )
        .join('') +
      '</fieldset>'
    : '';
  const controls =
    (context?.note ? '<p class="form-note wide">' + esc(context.note) + '</p>' : '') +
    choices +
    (context?.spouseRole ? spousePosition() : '') +
    (folderGroups.length
      ? field(
          'Family group',
          '<select name="assigned_group">' +
            folderGroups
              .map((g) => '<option value="' + esc(g.id) + '">' + esc(g.name) + '</option>')
              .join('') +
            '</select>',
          true
        )
      : '') +
    field(
      'Given name',
      input('given', p.given, 'required maxlength="120" autocomplete="given-name"')
    ) +
    field(
      'Middle name',
      input('middle', p.middle, 'maxlength="120" autocomplete="additional-name"')
    ) +
    field(
      'Surname',
      input('surname', p.surname, 'required maxlength="120" autocomplete="family-name"')
    ) +
    field(
      'Nickname or alternate name',
      input('nickname', p.nickname, 'maxlength="120" autocomplete="nickname"')
    ) +
    field(
      'Sibling order',
      '<select name="sibling_order"><option value="">Unknown</option>' +
        Array.from(
          { length: 20 },
          (_, i) => '<option value="' + (i + 1) + '">' + ordinal(i + 1) + '</option>'
        ).join('') +
        '<option value="custom">Another position…</option></select>'
    ) +
    field(
      'Sibling position',
      input(
        'custom_order',
        p.sibling_order > 20 ? p.sibling_order : '',
        'type="number" min="1" max="2147483647" step="1"'
      )
    ) +
    field(
      'Gender',
      '<select name="gender">' +
        ['male', 'female', 'other']
          .map(
            (g) =>
              '<option value="' +
              g +
              '" ' +
              (g === gender ? 'selected' : '') +
              '>' +
              g[0].toUpperCase() +
              g.slice(1) +
              '</option>'
          )
          .join('') +
        '</select>'
    ) +
    field('Birth year', input('born', p.born, 'type="number" min="1" max="9999"')) +
    '<label class="checkline"><input type="checkbox" name="deceased" ' +
    (p.deceased || p.died ? 'checked' : '') +
    '>Deceased</label>' +
    field('Death year', input('died', p.died, 'type="number" min="1" max="9999"')) +
    field('Place', input('place', p.place)) +
    field('Occupation', input('occupation', p.occupation)) +
    field('Biography', area('bio', p.bio), true) +
    pictureInput(p.photo ? 'Replace portrait' : 'Portrait') +
    '<div class="wide subpanel"><div class="form-line"><span class="modal-section-title">Relationships</span><button class="soft-button" id="link-person" type="button">' +
    icon('plus', 14) +
    'Add relationship</button></div><div id="link-rows"></div></div>';
  const linked = [];
  let selfPosition;
  show(
    context?.title ||
      (person
        ? 'Edit person'
        : founder
          ? 'Add a starting sibling'
          : parent
            ? 'Add a child of ' + fullName(parent)
            : 'Add person'),
    '<form><div class="form-grid">' +
      controls +
      '</div>' +
      buttons(person ? 'Save changes' : 'Add person') +
      '</form>',
    async (fd) => {
      const payload = {
        ...Object.fromEntries(fd),
        photo: (await reducedPhoto(fd.get('picture'))) || p.photo || '',
        deceased: fd.has('deceased'),
        died: fd.get('died'),
        links: [],
        removed_links: []
      };
      if (payload.sibling_order === 'custom') payload.sibling_order = payload.custom_order;
      delete payload.custom_order;
      for (const { node, original, getId, choice, position } of linked) {
        const role = ['wife', 'husband'].includes(choice.value) ? choice.value : '';
        const type = role ? 'spouse' : choice.value;
        if (original && (!node.isConnected || type !== original.type))
          payload.removed_links.push(original);
        if (!node.isConnected) continue;
        const order = role ? position.value() : '';
        if (type !== original?.type || role !== original.role || order !== original.order) {
          const link = { id: getId(), type };
          if (role) Object.assign(link, { role, order });
          payload.links.push(link);
        }
      }
      if (parent) payload.links.push({ id: parent.id, type: 'parent' });
      if (context?.link) {
        const link = { ...context.link };
        if (selfPosition)
          Object.assign(link, { self_role: context.spouseRole, self_order: selfPosition.value() });
        payload.links.push(link);
      }
      if (shared.length) {
        const selected = fd.getAll('shared_parent');
        for (const id of selected) payload.links.push({ id, type: 'parent' });
        delete payload.shared_parent;
      }
      if (founder) {
        payload.reunion_founder = true;
        payload.reunion_id = reunionId;
      }
      delete payload.picture;
      if (p.id) {
        payload.id = p.id;
        payload.edit_token = editToken;
      }
      if (!p.id && group) payload.group_id = group.id;
      if (!p.id && folderGroups.length) payload.group_id = fd.get('assigned_group');
      delete payload.assigned_group;
      const saved = await call(person ? 'update_person' : 'save_person', payload);
      await onSave(saved.id);
    }
  );
  const order = inner.querySelector('[name="sibling_order"]');
  const custom = inner.querySelector('[name="custom_order"]');
  order.value = p.sibling_order > 20 ? 'custom' : String(p.sibling_order ?? '');
  function syncOrder() {
    custom.closest('label').hidden = custom.disabled = order.value !== 'custom';
    custom.required = !custom.disabled;
  }
  order.onchange = syncOrder;
  syncOrder();
  const deceased = inner.querySelector('[name="deceased"]'),
    died = inner.querySelector('[name="died"]');
  function syncDeathYear() {
    died.closest('label').hidden = died.disabled = !deceased.checked;
  }
  deceased.onchange = syncDeathYear;
  syncDeathYear();
  if (context?.spouseRole)
    selfPosition = configureSpousePosition(
      inner.querySelector('.spouse-position'),
      () => context.spouseRole
    );
  function addRelationshipRow(relative) {
    const node = document.createElement('div');
    node.className = 'lookup-row';
    const index = linked.length;
    const label = relative ? fullName(relative) + (relative.born ? ' · ' + relative.born : '') : '';
    const target = relative
      ? '<span class="linked-name">' + esc(label) + '</span>'
      : '<input list="matches-' +
        index +
        '" placeholder="Find a person…" aria-label="Find relative" required><datalist id="matches-' +
        index +
        '"></datalist>';
    const role = relative?.relation === 'Spouse' ? spouseRole(relative) : '';
    node.innerHTML =
      '<select aria-label="' +
      esc(relative ? 'Relationship of ' + label : 'Relationship to this person') +
      '"><option value="parent">Parent</option><option value="husband">Husband</option><option value="wife">Wife</option>' +
      (relative?.relation === 'Spouse' && !role ? '<option value="spouse">Existing spouse (role unknown)</option>' : '') +
      '<option value="child">Child</option><option value="sibling">Sibling</option><option value="other">Other relative</option></select>' +
      target +
      '<button type="button" class="soft-button danger" aria-label="' +
      esc(relative ? 'Unlink ' + label : 'Remove relationship row') +
      '">' +
      (relative ? 'Unlink' : icon('x', 15)) +
      '</button>' + spousePosition();
    inner.querySelector('#link-rows').append(node);
    node.querySelector('button').onclick = () => node.remove();
    const choice = node.querySelector('select');
    const original = relative && {
      id: relative.id,
      type: relative.relation === 'Other relative' ? 'other' : relative.relation.toLowerCase(),
      role,
      order: String(relative.spouse_order ?? '')
    };
    if (relative) choice.value = role || original.type;
    const getRole = () => ['husband', 'wife'].includes(choice.value) ? choice.value : '';
    const position = configureSpousePosition(
      node.querySelector('.spouse-position'),
      getRole,
      relative?.spouse_order
    );
    choice.onchange = position.sync;
    const el = node.querySelector('input[list]');
    const getId = relative ? () => relative.id : makeLookup(el, node.querySelector('datalist'), p.id);
    linked.push({ node, original, getId, choice, position });
    el?.focus();
  }
  for (const relative of relatives) addRelationshipRow(relative);
  inner.querySelector('#link-person').onclick = () => addRelationshipRow(null);
}
export function groupForm(group, onSave) {
  const g = group || {};
  show(
    group ? 'Edit family group' : 'Create family group',
    '<form><div class="form-grid">' +
      field('Family name', input('name', g.name, 'required maxlength="120"'), true) +
      field('Description', area('description', g.description), true) +
      pictureInput(g.crest_image ? 'Replace family crest' : 'Family crest') +
      '</div>' +
      buttons(group ? 'Save changes' : 'Create family') +
      '</form>',
    async (fd) => {
      const picture = await reducedPhoto(fd.get('picture'));
      const changes = {
        id: g.id,
        name: fd.get('name'),
        description: fd.get('description'),
        crest_image: picture || g.crest_image || ''
      };
      const result = await call(group ? 'update_family' : 'create_family', changes);
      await onSave(result.id);
    }
  );
}
export function manageMembers(g, data, refresh) {
  const records = data.persons
    .map(
      (p) =>
        '<div class="member-line"><span>' +
        esc(fullName(p)) +
        ' <small>· ' +
        esc(p.role) +
        '</small></span><button type="button" class="icon-button" data-remove="' +
        esc(p.id) +
        '" aria-label="Remove ' +
        esc(fullName(p)) +
        ' from group">' +
        icon('x', 14) +
        '</button></div>'
    )
    .join('');
  show(
    'Manage members',
    '<form><div class="form-grid">' +
      field(
        'Person',
        '<input list="member-matches" name="who" placeholder="Search by name…" required><datalist id="member-matches"></datalist>',
        true
      ) +
      field(
        'Membership role',
        '<select name="role"><option value="member">Member</option><option value="in-law">In-law</option><option value="linked">Linked</option></select>',
        true
      ) +
      '</div><div class="small-members">' +
      records +
      '</div>' +
      buttons('Assign member') +
      '</form>',
    async (fd) => {
      await call('assign_member', { group_id: g.id, person_id: chosen(), role: fd.get('role') });
      await refresh();
    }
  );
  const chosen = makeLookup(inner.querySelector('[name=who]'), inner.querySelector('datalist'));
  for (const b of inner.querySelectorAll('[data-remove]'))
    b.onclick = () =>
      confirmForm(
        'Remove membership',
        'Remove this person from ' + g.name + '? Their person record stays in the whole tree.',
        'Remove member',
        async () => {
          await call('remove_member', { group_id: g.id, person_id: b.dataset.remove });
          await refresh();
        }
      );
}
export function confirmForm(title, desc, action, submit) {
  show(
    title,
    '<form><p class="modal-copy">' + esc(desc) + '</p>' + buttons(esc(action)) + '</form>',
    submit
  );
}
export function sampleForm(count, remove) {
  confirmForm(
    'Sample archive',
    'This archive includes ' +
      count +
      ' fictional people and generated portraits. Removing the sample deletes those records, their edits, and their relationships. People you added keep their own records.',
    'Remove sample records',
    remove
  );
}
export function importForm(group, onSave) {
  let book = null;
  show(
    'Import into ' + group.name,
    '<form><p class="modal-copy">Use an .xlsx workbook with a People sheet. Given name and Surname are required. Export this family for a template with all supported columns.</p>' +
      field('Excel workbook', '<input type="file" name="workbook" accept=".xlsx" required>') +
      '<p class="modal-copy" id="import-preview"></p>' +
      buttons('Import records') +
      '</form>',
    async () => {
      if (!book) throw Error('Choose a valid workbook first.');
      const r = await call('import_workbook', { ...book, group_id: group.id });
      await onSave(r.count);
    }
  );
  const file = inner.querySelector('[name=workbook]'),
    preview = inner.querySelector('#import-preview'),
    submit = inner.querySelector('button[type=submit]');
  submit.disabled = true;
  let token = 0;
  file.onchange = async () => {
    const n = ++token;
    book = null;
    submit.disabled = true;
    preview.textContent = 'Reading workbook…';
    try {
      const b = await readWorkbook(file.files[0]);
      if (n !== token) return;
      book = b;
      preview.textContent =
        b.persons.length +
        ' people · ' +
        b.relationships.length +
        ' relationships. Matching IDs update existing people in this family.';
      submit.disabled = false;
    } catch (e) {
      if (n === token) preview.textContent = e.message;
    }
  };
}

export function reunionFolderForm(folder, groups, onSave) {
  const showType = !window.KINFOLK_NATIVE;
  const selected = new Set(folder?.group_ids || []);
  const choices = groups
    .map(
      (g) =>
        '<label class="checkline"><input type="checkbox" name="group_id" value="' +
        esc(g.id) +
        '"' +
        (selected.has(g.id) ? ' checked' : '') +
        '><span>' +
        esc(g.name) +
        '</span></label>'
    )
    .join('');
  show(
    folder ? 'Edit reunion folder' : 'New reunion folder',
    '<form><div class="form-grid">' +
      field(
        'Folder name',
        input(
          'name',
          folder?.name,
          'required maxlength="100" placeholder="e.g. Summer homecoming"'
        ),
        true
      ) +
      (showType
        ? field(
            'Reunion type',
            input('kind', folder?.kind ?? 'Family reunion', 'maxlength="80" list="reunion-types"') +
              '<datalist id="reunion-types"><option>Family reunion</option><option>Sibling reunion</option><option>Clan reunion</option><option>Homecoming</option></datalist>',
            true
          )
        : '') +
      '<fieldset class="wide folder-groups"><legend>Participating families</legend><p class="form-note">Choose any family groups to include. Starting siblings and their descendants also bring their family groups.</p>' +
      (choices || '<p class="form-note">You can create family groups from the Families tab.</p>') +
      '</fieldset></div>' +
      buttons(folder ? 'Save changes' : 'Create folder') +
      '</form>',
    async (fd) => {
      const name = fd.get('name').trim();
      if (!name) throw Error('Enter a folder name.');
      const payload = {
        name,
        kind: showType ? fd.get('kind') : folder?.kind,
        group_ids: fd.getAll('group_id')
      };
      if (folder) Object.assign(payload, { id: folder.id, version: folder.version });
      const result = await call(folder ? 'update_reunion' : 'create_reunion', payload);
      await onSave(result.id);
    }
  );
}

export function chooseSiblings(founders, reunionId, onSave) {
  const expected = founders.map((p) => p.id);
  const chosen = new Map(founders.map((p) => [p.id, p]));
  const token = show(
    'Choose starting siblings',
    '<form><p class="form-note">Choose the brothers and sisters who will appear in the first row. Their descendants appear automatically.</p>' +
      '<div class="chosen-siblings" aria-label="Selected siblings"></div>' +
      field(
        'Find a person in the archive',
        '<input type="search" id="founder-search" placeholder="Name or birth year" autocomplete="off">',
        true
      ) +
      '<div class="sibling-matches" aria-label="Matching people"></div>' +
      buttons('Save starting siblings') +
      '</form>',
    async () => {
      await call('set_reunion_founders', {
        reunion_id: reunionId,
        ids: [...chosen.keys()],
        expected
      });
      await onSave();
    }
  );
  const selected = inner.querySelector('.chosen-siblings');
  const matches = inner.querySelector('.sibling-matches');
  const search = inner.querySelector('#founder-search');
  let hits = [],
    sequence = 0;
  function draw() {
    selected.replaceChildren();
    matches.replaceChildren();
    function row(p, selectedAlready) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = selectedAlready ? 'family-chip' : 'sibling-match';
      const label = fullName(p) + (p.born ? ' · ' + p.born : '');
      el.setAttribute('aria-label', (selectedAlready ? 'Remove ' : 'Choose ') + label);
      el.textContent = label + (selectedAlready ? '  ×' : '  +');
      el.onclick = () => {
        if (selectedAlready) chosen.delete(p.id);
        else chosen.set(p.id, p);
        draw();
      };
      return el;
    }
    for (const p of chosen.values()) selected.append(row(p, true));
    if (!chosen.size) selected.textContent = 'No starting siblings selected.';
    for (const p of hits) if (!chosen.has(p.id)) matches.append(row(p, false));
    if (!matches.childElementCount) matches.textContent = 'No more matching people.';
  }
  async function find() {
    const query = ++sequence;
    try {
      const data = await call('search', { q: search.value });
      if (query !== sequence || token !== active || !search.isConnected) return;
      hits = data.persons;
      draw();
    } catch (e) {
      if (query === sequence && token === active) matches.textContent = e.message;
    }
  }
  draw();
  search.addEventListener('input', find);
  find();
}

export function connectionForm(start, openRecord) {
  show(
    'Find a connection',
    '<p class="modal-copy">From <strong>' +
      esc(fullName(start)) +
      '</strong></p>' +
      field(
        'Find another person',
        '<input id="connection-search" type="search" autocomplete="off" placeholder="Name, year or place">',
        true
      ) +
      '<div id="connection-matches" class="connection-matches" aria-label="Matching people"></div>' +
      '<label class="checkline"><input id="connection-partners" type="checkbox" checked>Include partners</label>' +
      '<div id="connection-result" role="status" aria-live="polite"></div>'
  );
  const search = inner.querySelector('#connection-search'),
    matches = inner.querySelector('#connection-matches');
  const result = inner.querySelector('#connection-result'),
    toggle = inner.querySelector('#connection-partners');
  let chosen,
    searchVersion = 0,
    pathVersion = 0;
  async function trace() {
    const tick = ++pathVersion;
    if (!chosen) return;
    result.textContent = 'Finding connection…';
    try {
      const path = await call('relationship_path', {
        from_id: start.id,
        to_id: chosen.id,
        include_spouses: toggle.checked
      });
      if (tick !== pathVersion || !result.isConnected) return;
      if (!path.length) {
        result.textContent =
          'No recorded path from ' +
          fullName(start) +
          ' to ' +
          fullName(chosen) +
          (toggle.checked
            ? ' through family links or starting siblings.'
            : ' through parent, child or sibling links.');
        return;
      }
      result.innerHTML =
        '<h3 class="path-heading">' +
        (path.length - 1) +
        (path.length === 2 ? ' relationship' : ' relationships') +
        '</h3><ol class="connection-path">' +
        path
          .map(
            (p, i) =>
              '<li>' +
              (i
                ? '<small>' +
                  (p.reunion_name
                    ? 'Starting sibling · ' + esc(p.reunion_name)
                    : esc(path[i - 1].given) + '’s ' + esc(p.via)) +
                  '</small>'
                : '<small>Starting person</small>') +
              '<button type="button">' +
              esc(fullName(p)) +
              '</button></li>'
          )
          .join('') +
        '</ol>';
      [...result.querySelectorAll('button')].forEach(
        (b, i) =>
          (b.onclick = () => {
            modal.close();
            openRecord(path[i].id).catch((e) =>
              show('Could not open record', '<p class="modal-copy">' + esc(e.message) + '</p>')
            );
          })
      );
    } catch (error) {
      if (tick === pathVersion) result.textContent = error.message;
    }
  }
  async function find() {
    const tick = ++searchVersion;
    ++pathVersion;
    chosen = null;
    result.textContent = '';
    matches.replaceChildren();
    if (!search.value.trim()) return;
    try {
      const { persons } = await call('search', { q: search.value });
      if (tick !== searchVersion || !search.isConnected) return;
      const found = persons.filter((p) => p.id !== start.id).slice(0, 8);
      if (!found.length) {
        matches.textContent = 'No matching people.';
        return;
      }
      for (const p of found) {
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML =
          '<strong>' +
          esc(fullName(p)) +
          '</strong><small>' +
          esc([p.born, p.family, p.place].filter(Boolean).join(' · ') || 'Year unknown') +
          '</small>';
        b.onclick = () => {
          search.value = fullName(p);
          matches.replaceChildren();
          chosen = p;
          trace();
        };
        matches.append(b);
      }
    } catch (error) {
      if (tick === searchVersion) matches.textContent = error.message;
    }
  }
  search.oninput = find;
  toggle.onchange = trace;
  search.onkeydown = (e) => {
    if (e.key === 'ArrowDown' && matches.firstElementChild) {
      e.preventDefault();
      matches.firstElementChild.focus();
    }
    if (e.key === 'Enter' && matches.childElementCount === 1) {
      e.preventDefault();
      matches.firstElementChild.click();
    }
  };
  search.focus();
}

export function gedcomForm(onSave) {
  let ready,
    version = 0;
  show(
    'Import a GEDCOM file',
    '<form><p class="modal-copy">Choose a UTF-8 GEDCOM 5.5 or 5.5.1 file. Its people will form a new family group in this archive.</p>' +
      '<div class="form-grid">' +
      field('GEDCOM file', '<input name="file" type="file" accept=".ged,.gedcom" required>', true) +
      field('Family group name', input('name', '', 'required maxlength="120"'), true) +
      '</div>' +
      '<div id="ged-preview" class="ged-preview" role="status" aria-live="polite">Choose a file to preview its records.</div>' +
      '<p class="form-note">This transfer includes names, years, places, occupations, notes and family links. Detailed dates are kept in notes. Photos, sources, relationship subtypes and reunion folders are omitted. Different files add separate people.</p>' +
      buttons('Import people') +
      '</form>',
    async (fd, form) => {
      if (!ready) throw Error('Choose a valid GEDCOM file and wait for its preview.');
      const { persons, relationships, digest } = ready;
      form.elements.file.disabled = true;
      form.elements.name.disabled = true;
      try {
        await onSave(
          await call('import_gedcom', { persons, relationships, digest, name: fd.get('name') })
        );
      } finally {
        form.elements.file.disabled = false;
        form.elements.name.disabled = false;
      }
    }
  );
  const form = inner.querySelector('form'),
    file = form.elements.file,
    name = form.elements.name;
  const preview = inner.querySelector('#ged-preview'),
    submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  file.onchange = async () => {
    const tick = ++version,
      selected = file.files[0];
    ready = null;
    submit.disabled = true;
    form.querySelector('.error').hidden = true;
    preview.textContent = selected ? 'Reading file…' : 'Choose a file to preview its records.';
    if (!selected) return;
    name.value = selected.name.replace(/\.(ged|gedcom)$/i, '').slice(0, 120) || 'Imported family';
    try {
      const { parseGedcom } = await import('./gedcom.js');
      const bytes = await selected.arrayBuffer();
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        throw Error('Use a GEDCOM exported with UTF-8 encoding.');
      }
      const parsed = parseGedcom(text);
      if (!crypto.subtle) throw Error('Open the app over HTTPS or localhost to import securely.');
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (tick !== version || !file.isConnected) return;
      ready = {
        ...parsed,
        digest: Array.from(hash, (n) => n.toString(16).padStart(2, '0')).join('')
      };
      preview.innerHTML =
        '<strong>' +
        parsed.persons.length +
        (parsed.persons.length === 1 ? ' person' : ' people') +
        ' · ' +
        parsed.relationships.length +
        (parsed.relationships.length === 1 ? ' relationship' : ' relationships') +
        '</strong><span>' +
        esc(parsed.persons.slice(0, 3).map(fullName).join(', ')) +
        (parsed.persons.length > 3 ? '…' : '') +
        '</span>' +
        (parsed.unknownNames
          ? '<span>Missing name parts will appear as “Unknown” on ' +
            parsed.unknownNames +
            ' record(s).</span>'
          : '');
      submit.disabled = false;
    } catch (error) {
      if (tick === version) preview.textContent = error.message || String(error);
    }
  };
}
