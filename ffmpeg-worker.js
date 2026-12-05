// Runs ffmpeg.wasm (single-threaded core) in a Web Worker.
// The single-threaded core needs no SharedArrayBuffer, so it works on GitHub Pages
// without special COOP/COEP headers.
let core = null;

self.onmessage = async (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      if (!core) {
        let lastErr = null;
        for (const src of msg.sources) {
          try {
            self.importScripts(src.core);
            core = await self.createFFmpegCore({
              mainScriptUrlOrBlob: src.core + '#' + btoa(JSON.stringify({ wasmURL: src.wasm, workerURL: '' })),
              locateFile: (p) => (p.endsWith('.wasm') ? src.wasm : p),
            });
            break;
          } catch (err) {
            lastErr = err;
            core = null;
          }
        }
        if (!core) throw lastErr || new Error('Could not load the video engine.');
        core.setLogger(({ message }) => self.postMessage({ type: 'log', message }));
        core.setProgress(({ progress }) => self.postMessage({ type: 'progress', progress }));
      }
      self.postMessage({ type: 'loaded' });
      return;
    }

    if (msg.type === 'exec') {
      const { input, attempts, output } = msg;
      core.FS.writeFile(input.name, new Uint8Array(input.data));
      let result = null;
      for (const args of attempts) {
        try { core.FS.unlink(output); } catch (_) {}
        if (core.setTimeout) core.setTimeout(-1);
        core.exec(...args);
        const ret = core.ret;
        core.reset();
        if (ret === 0) {
          try {
            const data = core.FS.readFile(output);
            if (data && data.length) { result = data; break; }
          } catch (_) {}
        }
      }
      try { core.FS.unlink(input.name); } catch (_) {}
      try { core.FS.unlink(output); } catch (_) {}
      if (!result) throw new Error('Conversion failed – the file may be damaged or use an unsupported codec.');
      const out = (result.byteOffset === 0 && result.byteLength === result.buffer.byteLength) ? result : result.slice();
      self.postMessage({ type: 'done', data: out.buffer }, [out.buffer]);
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
