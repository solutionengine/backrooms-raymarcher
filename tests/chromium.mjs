// Starts a headless Chromium and talks to it over the DevTools protocol.
// Needs Node 22+ (global WebSocket). Set CHROME to the browser binary.
//
//   import { launch } from './launch-chromium.mjs';
//   const { run, send, open, close, problems } = await launch('swiftshader', [1000, 560]);
//   try {
//     await open('file:///abs/path/app.html', 'window.app?.frameDone === true');
//     const results = await run('app.runChecks()');
//   } finally { await close(); }
//
// `backend` is a value of Chromium's --use-angle: swiftshader, gl-egl (native
// OpenGL / Mesa), vulkan, or d3d11 on Windows. Different back ends mean
// different shader compilers, so run at least two.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function launch(backend = 'swiftshader', [width, height] = [1000, 560], extra = []) {
  const profile = mkdtempSync(join(tmpdir(), 'webgl-test-'));
  const browser = spawn(process.env.CHROME ?? 'google-chrome', [
    '--headless=new', '--no-first-run', '--no-sandbox', `--user-data-dir=${profile}`,
    '--remote-debugging-port=0', `--window-size=${width},${height}`, '--ignore-gpu-blocklist',
    '--use-gl=angle', `--use-angle=${backend}`, '--enable-unsafe-swiftshader', ...extra, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const endpoint = await new Promise((ok, fail) => {
    let text = '';
    browser.stderr.on('data', (d) => {
      text += d;
      const m = /DevTools listening on (ws:\S+)/.exec(text);
      if (m) ok(m[1]);
    });
    browser.on('error', fail);
    browser.on('exit', () => fail(new Error(`browser exited:\n${text}`)));
    setTimeout(() => fail(new Error(`no browser after 30 s:\n${text}`)), 30000).unref();
  });

  const { port } = new URL(endpoint);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok) => { ws.onopen = ok; });

  // Uncaught exceptions, GL errors and console errors seen since launch.
  const waiting = new Map(), problems = [];
  let id = 0;
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description);
    if (m.method === 'Log.entryAdded' && /INVALID|error/i.test(m.params.entry.text)) problems.push(m.params.entry.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(JSON.stringify(m.params.args));
  };
  const send = (method, params = {}) => new Promise((ok) => {
    waiting.set(++id, ok);
    ws.send(JSON.stringify({ id, method, params }));
  });
  /** Evaluate an expression in the page; promises are awaited. */
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
    return result.result.value;
  };
  await send('Runtime.enable');
  await send('Log.enable');

  return {
    run, send, problems,
    /** Open a page and wait until the JS expression `ready` is true. */
    async open(url, ready = "document.readyState === 'complete'", seconds = 60) {
      // A URL that differs only in its hash would not reload the page.
      await send('Page.navigate', { url: 'about:blank' });
      await send('Page.navigate', { url });
      const t0 = Date.now();
      while (Date.now() - t0 < seconds * 1000) {
        await new Promise((r) => { setTimeout(r, 100); });
        if (await run(`!!(${ready})`)) return;
      }
      throw new Error(`not ready after ${seconds} s: ${url}`);
    },
    async close() {
      browser.removeAllListeners('exit');
      const gone = new Promise((r) => { browser.on('exit', r); });
      browser.kill();
      await gone;
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
