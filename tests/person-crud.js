// Run against a separate IndexedDB archive shared only by these two test windows.
const store = 'qa-crud-' + crypto.randomUUID();
const output = document.querySelector('#results');
let count = 0;
function check(value, label) {
  if (!value) throw Error(label);
  output.textContent += '\nPASS  ' + label;
  count++;
}
async function until(test, label) {
  const deadline = performance.now() + 20000;
  while (!test()) {
    if (performance.now() > deadline) throw Error('Timed out: ' + label);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}
async function openApp(hash) {
  const frame = document.createElement('iframe');
  frame.title = 'Person records test';
  frame.width = '1160';
  frame.height = '740';
  frame.src = 'qa-app.html?store=' + encodeURIComponent(store) + hash;
  document.body.append(frame);
  await until(() => frame.contentDocument?.querySelector('.top-tabs .active'), 'app navigation');
  return frame;
}
const click = (doc, selector) => doc.querySelector(selector).click();
const action = (doc, name) => click(doc, '[data-action="' + name + '"]');
const save = (doc) => click(doc, '#modal button[type="submit"]');
async function newLink(doc, id, type) {
  click(doc, '#link-person');
  const row = doc.querySelector('#link-rows .lookup-row:last-child');
  const input = row.querySelector('input');
  const choice = () =>
    [...row.querySelectorAll('option')].find((o) => o.value.endsWith(' · ' + id));
  await until(choice, 'person lookup ' + id);
  input.value = choice().value;
  const select = row.querySelector('select');
  select.value = type;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
async function search(doc, name) {
  const nav = doc.defaultView.matchMedia('(max-width:767px)').matches
    ? '.bottom-tabs'
    : '.top-tabs';
  click(doc, nav + ' [data-tab=search]');
  await until(() => doc.querySelector('#query'), 'search field');
  const input = doc.querySelector('#query');
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await until(
    () =>
      doc.querySelector('#results .result')?.textContent.includes(name) ||
      doc.querySelector('.empty-search'),
    'search result for ' + name
  );
}
async function openPerson(doc, name) {
  await search(doc, name);
  await until(
    () => doc.querySelector('#results .result')?.textContent.includes(name),
    'find ' + name
  );
  click(doc, '.result');
  await until(() => doc.querySelector('.record-name')?.textContent === name, 'open ' + name);
}
async function run() {
  const frame = await openApp('#whole'),
    doc = frame.contentDocument;
  await until(() => doc.querySelector('.record-name'), 'initial record');
  action(doc, 'add');
  doc.querySelector('[name=given]').value = 'Mara';
  doc.querySelector('[name=surname]').value = 'Testfamily';
  await newLink(doc, 'p05', 'parent');
  await newLink(doc, 'p08', 'wife');
  save(doc);
  await until(
    () =>
      doc.querySelector('.record-name')?.textContent === 'Mara Testfamily' &&
      !doc.querySelector('#modal').open,
    'new person'
  );
  check(
    doc.querySelectorAll('.relative').length === 2,
    'Create and read a person with two relatives'
  );
  action(doc, 'edit-person');
  await until(() => doc.querySelector('#modal').open, 'open editor');
  const rows = [...doc.querySelectorAll('#link-rows .lookup-row')];
  const relationship = rows.find((el) => el.textContent.includes('Andrés')).querySelector('select');
  relationship.value = 'husband';
  relationship.dispatchEvent(new Event('change', { bubbles: true }));
  rows
    .find((el) => el.textContent.includes('Clara'))
    .querySelector('button')
    .click();
  doc.querySelector('[name=given]').value = 'Maria';
  save(doc);
  await until(
    () =>
      doc.querySelector('.record-name')?.textContent === 'Maria Testfamily' &&
      !doc.querySelector('#modal').open,
    'edit person'
  );
  check(
    doc.querySelectorAll('.relative').length === 1 &&
      doc.querySelector('.relative').textContent.includes('Husband'),
    'Rename, change a relationship, and unlink another relative in one save'
  );

  const second = await openApp('#whole'),
    other = second.contentDocument;
  await openPerson(other, 'Maria Testfamily');
  action(other, 'edit-person');
  await until(() => other.querySelector('#modal').open, 'open editor in second window');
  frame.width = '390';
  await openPerson(doc, 'Maria Testfamily');
  await until(() => doc.querySelector('.inspector.open'), 'mobile detail sheet');
  check(
    doc.querySelector('[data-action=delete-person]').getBoundingClientRect().width > 0,
    'Delete person is available in the mobile record'
  );
  action(doc, 'delete-person');
  check(
    doc.querySelector('#dialog-title').textContent === 'Delete Maria Testfamily?',
    'Confirmation identifies the selected person'
  );
  click(doc, '#modal .modal-footer [data-dismiss]');
  check(
    doc.querySelector('.record-name').textContent === 'Maria Testfamily' &&
      !doc.querySelector('#modal').open,
    'Cancel keeps the record'
  );
  action(doc, 'delete-person');
  save(doc);
  await until(
    () =>
      !doc.querySelector('#modal').open &&
      doc.querySelector('.record-name')?.textContent !== 'Maria Testfamily',
    'delete person'
  );
  save(other);
  await until(() => !other.querySelector('#modal .error').hidden, 'reject stale edit');
  check(
    other.querySelector('#modal .error').textContent.includes('deleted'),
    'A second editor cannot recreate a deleted record'
  );
  click(other, '#modal .modal-footer [data-dismiss]');
  second.remove();
  await search(doc, 'Maria Testfamily');
  await until(() => doc.querySelector('.empty-search'), 'deleted name disappears from search');
  await openPerson(doc, 'Andrés Santos');
  check(
    ![...doc.querySelectorAll('.relative')].some((el) => el.textContent.includes('Testfamily')),
    'The surviving relative has no link to the deleted person'
  );
  frame.width = '1160';
  if (doc.querySelector('.top-tabs [data-tab=reunions]')) {
    click(doc, '.top-tabs [data-tab=reunions]');
    await until(() => doc.querySelector('#folder-page [data-open-folder=original]'), 'reunion folders');
    click(doc, '#folder-page [data-open-folder=original]');
    await until(() => doc.querySelector('[data-founder=p08]'), 'reunion directory');
    click(doc, '[data-founder=p08]');
    await until(
      () => doc.querySelector('.record-name')?.textContent === 'Clara Santos',
      'starting sibling'
    );
    action(doc, 'delete-person');
    check(
      doc.querySelector('.modal-copy').textContent.includes('reunion branch'),
      'Deleting a starting sibling explains what happens to the branch'
    );
    save(doc);
    await until(
      () => !doc.querySelector('#modal').open && !doc.querySelector('[data-founder=p08]'),
      'remove founder'
    );
    check(
      doc.querySelector('#title').textContent === 'Family reunion' &&
        doc.querySelector('#stats').textContent.includes('1 starting sibling'),
      'Deleting the open founding sibling returns to the remaining branches'
    );
    await openPerson(doc, 'Teresa Flores');
    check(
      doc.querySelector('.record-name').textContent === 'Teresa Flores',
      'A deleted starting sibling’s child remains in the whole archive'
    );
  }
  const reopened = new Promise((resolve) =>
    frame.addEventListener('load', resolve, { once: true })
  );
  frame.contentWindow.location.reload();
  await reopened;
  await until(() => frame.contentDocument.querySelector('.top-tabs .active'), 'reopen app');
  await search(frame.contentDocument, 'Maria Testfamily');
  await until(() => frame.contentDocument.querySelector('.empty-search'), 'persistent deletion');
  check(true, 'Deleted person stays deleted after the browser reopens the archive');
  frame.remove();
  indexedDB.deleteDatabase(store);
  output.textContent += '\nComplete. ' + count + ' checks passed.';
  document.title = 'Passed · Person records';
}
run().catch((e) => {
  output.textContent += '\nFAIL  ' + (e.stack || e);
  document.title = 'Failed · Person records';
});
