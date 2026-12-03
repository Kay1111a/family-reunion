let serial = 0,
  worker;
const tasks = new Map();
export async function call(cmd, payload = {}) {
  if (window.KINFOLK_NATIVE) {
    const response = await fetch('./api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Kinfolk-Key': window.KINFOLK_NATIVE },
      body: JSON.stringify({ cmd, payload })
    });
    const value = await response.json();
    if (!response.ok || value.error)
      throw Error(value.error || 'Could not open the desktop archive.');
    return value.value;
  }
  if (!worker) {
    worker = window.familyReunionAndroid
      ? window.familyReunionAndroid.createWorker()
      : new Worker('worker.js');
    worker.onmessage = ({ data }) => {
      const task = tasks.get(data.id);
      if (!task) return;
      tasks.delete(data.id);
      if (data.error) task.reject(Error(data.error));
      else task.resolve(data.value);
    };
    worker.onerror = (e) => {
      for (const task of tasks.values())
        task.reject(Error(e.message || 'The archive could not start.'));
      tasks.clear();
      worker.terminate();
      worker = null;
    };
  }
  const id = ++serial;
  return new Promise((resolve, reject) => {
    tasks.set(id, { resolve, reject });
    worker.postMessage({ id, cmd, payload });
  });
}
