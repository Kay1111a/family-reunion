import { Tree } from './tree.js';
const status = document.querySelector('#results');
const grid = 24;
const persons = [],
  relationships = [];
const family = {
  id: 'benchmark',
  name: 'Archive',
  member_count: grid * grid,
  generation_count: grid,
  mode: 'manual'
};
for (let row = 0; row < grid; row++)
  for (let column = 0; column < grid; column++) {
    const id = 'p' + row + '-' + column;
    persons.push({
      id,
      given: 'Person ' + row + '-' + column,
      surname: 'Archive',
      born: 1150 + row * 25,
      gender: ['male', 'female', 'other'][column % 3],
      generation: row,
      home_group: family.id,
      photo: 'assets/portrait-' + (1 + ((row + column) % 12)) + '.webp'
    });
    if (row) relationships.push({ kind: 'parent', a: 'p' + (row - 1) + '-' + column, b: id });
    if (column % 2 === 1)
      relationships.push({ kind: 'spouse', a: 'p' + row + '-' + (column - 1), b: id });
  }
const tree = new Tree(document.querySelector('#bench'), document.querySelector('#mini'), {
  zoom() {},
  person() {},
  family() {},
  fold() {}
});
const tick = () => new Promise((r) => requestAnimationFrame(r));
async function main() {
  tree.load({ persons, relationships }, { family });
  tree.resize();
  tree.paint();
  await Promise.all([...tree.imageCache.values()].map((img) => img.decode()));
  await document.fonts.ready;
  tree.paint();
  const button = document.createElement('button');
  button.textContent = 'Measure pan and zoom';
  status.after(button);
  status.textContent = 'Ready · ' + persons.length + ' visible people';
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = 'Measuring foreground animation…';
    const idle = [],
      interval = [],
      cpu = [],
      z = tree.z;
    let prev = await tick(),
      min = persons.length;
    for (let i = 0; i < 14; i++) {
      const now = await tick();
      idle.push(now - prev);
      prev = now;
    }
    for (let i = 0; i < 180; i++) {
      const now = await tick();
      interval.push(now - prev);
      prev = now;
      const start = performance.now();
      tree.z = z * (1 + 0.03 * Math.sin(i * 0.1));
      tree.x = (tree.width - tree.scene.w * tree.z) / 2 + Math.sin(i * 0.08) * 5;
      tree.y = (tree.height - tree.scene.h * tree.z) / 2 + Math.cos(i * 0.08) * 4;
      tree.paint();
      cpu.push(performance.now() - start);
      const count = tree.scene.cards.filter(
        (c) =>
          c.x * tree.z + tree.x >= 0 &&
          c.y * tree.z + tree.y >= 0 &&
          (c.x + c.w) * tree.z + tree.x <= tree.width &&
          (c.y + c.h) * tree.z + tree.y <= tree.height
      ).length;
      min = Math.min(min, count);
    }
    const fps = (list) => (1000 * list.length) / list.reduce((a, b) => a + b, 0);
    cpu.sort((a, b) => a - b);
    interval.sort((a, b) => a - b);
    status.textContent =
      'Measured ' +
      min +
      ' fully visible portrait cards · ' +
      interval.length +
      ' frames · idle ' +
      fps(idle).toFixed(1) +
      ' fps · moving ' +
      fps(interval).toFixed(1) +
      ' fps · median ' +
      interval[90].toFixed(2) +
      ' ms · p95 ' +
      interval[171].toFixed(2) +
      ' ms · p95 renderer ' +
      cpu[171].toFixed(2) +
      ' ms';
    button.disabled = false;
  };
}
main().catch((e) => {
  status.textContent = e.message;
});
