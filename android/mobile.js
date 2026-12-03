// WebView serves every asset from the APK. The worker receives its engines from the document.
async function start() {
  const get = async (path, read) => {
    const response = await fetch(path);
    if (!response.ok) throw Error('Could not open ' + path);
    return response[read]();
  };
  const [source, sql, core] = await Promise.all([
    get('worker.js', 'text'),
    get('vendor/sql-wasm.wasm', 'arrayBuffer'),
    get('vendor/kinfolk-core.wasm', 'arrayBuffer')
  ]);
  const workerUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  let completion;
  window.familyReunionAndroid = {
    createWorker() {
      const worker = new Worker(workerUrl);
      worker.postMessage({ buffers: { sql, core } });
      return worker;
    },
    async saveFile(blob, name) {
      const bridge = window.ReunionDocuments;
      if (completion || !bridge.begin(name, blob.type.split(';')[0], blob.size))
        throw Error('The document could not be prepared for export.');
      try {
        for (let offset = 0; offset < blob.size; offset += 32768) {
          const bytes = new Uint8Array(await blob.slice(offset, offset + 32768).arrayBuffer());
          if (!bridge.append(btoa(String.fromCharCode(...bytes))))
            throw Error('Could not prepare the file.');
        }
        await new Promise((resolve, reject) => {
          completion = { resolve, reject };
          if (!bridge.choose()) reject(Error('The Android file picker could not open.'));
        });
      } finally {
        completion = null;
        bridge.discard();
      }
    },
    finished(result) {
      if (result === 'saved') completion?.resolve();
      else
        completion?.reject(
          result === 'cancel' ? new DOMException('Canceled', 'AbortError') : Error(result)
        );
    },
    back() {
      const modal = document.querySelector('dialog[open]');
      if (modal) {
        modal.close();
        return true;
      }
      const dropdown = document.querySelector('details.dropdown[open]');
      if (dropdown) {
        dropdown.open = false;
        return true;
      }
      if (document.querySelector('#directory.open,#inspector.open')) {
        document.getElementById('scrim').click();
        return true;
      }
      return false;
    }
  };
  await import('./app.js');
}
start().catch((error) => {
  const box = document.getElementById('tree-empty');
  box.hidden = false;
  box.textContent = 'The archive could not open. ' + error.message;
});
