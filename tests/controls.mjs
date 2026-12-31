// Uses the live page the way a visitor would: real clicks, keys and mouse moves.
import { launch } from './chromium.mjs';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const page = 'file://' + fileURLToPath(new URL('../index.html', import.meta.url));
const shots = process.argv[2];                           // optional folder for screenshots
const b = await launch('swiftshader', [900, 700], ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
  '--disable-gpu-watchdog', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--autoplay-policy=user-gesture-required']);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); if (!ok) failed++; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const size = (width, height) => b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const mouse = (type, x, y, buttons = 0) => b.send('Input.dispatchMouseEvent', { type, x, y, buttons, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', clickCount: 1 });
const key = (type, code, k) => b.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : { Escape: 27, Shift: 16 }[k] });
const picture = async (name) => { if (!shots) return; const { result } = await b.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${shots}/ui-${name}.png`, Buffer.from(result.data, 'base64')); };
// Position, meters walked and the page's clock, all from the same frame.
const place = () => b.run(`(async () => { const t = clock, d = gpu.device, r = d.createBuffer({ size: 24, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), c = d.createCommandEncoder();
  c.copyBufferToBuffer(gpu.playerBuffer, 0, r, 0, 24); d.queue.submit([c.finish()]); await r.mapAsync(GPUMapMode.READ); const m = r.getMappedRange(), i = new Int32Array(m), f = new Float32Array(m);
  return [i[0] * 4 + f[2], i[1] * 4 + f[3], f[4], t]; })()`);
try {
  await b.send('Page.enable'); await b.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await size(900, 560);
  await b.open(page, `(typeof gpu !== 'undefined' && gpu && clock > 0.1) || !document.getElementById('failure').hidden`, 120);
  await wait(1500); await picture('intro');
  const box = await b.run(`(() => { const r = $('enter').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);

  const p0 = await place(); await key('keyDown', 'KeyW', 'w'); await wait(800); const p1 = await place(); await key('keyUp', 'KeyW', 'w');
  check('keys do nothing before Enter', p1[2] === p0[2]);

  await mouse('mousePressed', ...box, 1); await mouse('mouseReleased', ...box); await wait(400);
  check('Enter hides the intro and starts the sound', await b.run(`inside && $('intro').hidden && hum.context.state === 'running'`));
  console.log('      mouse captured:', await b.run('document.pointerLockElement === canvas'));

  // Software rendering is slow and each step is capped, so speed is measured on the page's own clock.
  const hold = async (codes, ms) => { const a = await place(); for (const [c, k] of codes) await key('keyDown', c, k); await wait(300);
    const from = await place(); await wait(ms); const to = await place();
    for (const [c, k] of codes) await key('keyUp', c, k); await wait(300); return { dx: to[0] - from[0], dz: to[1] - from[1], speed: Math.hypot(to[0] - from[0], to[1] - from[1]) / (to[3] - from[3]) }; };
  const near = (v, want) => Math.abs(v - want) < want * 0.03;
  const w = await hold([['KeyW', 'w']], 4000); check('W walks forward (+Z at yaw 0) at 1.9 m/s', w.dz > 0.1 && Math.abs(w.dx) < 0.02 && near(w.speed, 1.9), `${w.speed.toFixed(2)} m/s`);
  const s = await hold([['KeyS', 's']], 3000); check('S walks back', s.dz < -0.1 && Math.abs(s.dx) < 0.02);
  const r = await hold([['ShiftLeft', 'Shift'], ['KeyW', 'w']], 4000); check('Shift runs at 4.2 m/s', near(r.speed, 4.2), `${r.speed.toFixed(2)} m/s`);
  const d = await hold([['KeyD', 'd']], 2000); check('D steps right (+X at yaw 0)', d.dx > 0.05 && Math.abs(d.dz) < 0.02);
  const a = await hold([['KeyA', 'a']], 2000); check('A steps left', a.dx < -0.05 && Math.abs(a.dz) < 0.02);

  const y0 = await b.run('[look.yaw, look.pitch]');
  await mouse('mousePressed', 400, 250, 1); for (let i = 1; i <= 10; i++) await mouse('mouseMoved', 400 + i * 20, 250 - i * 5, 1); await mouse('mouseReleased', 600, 200);
  const y1 = await b.run('[look.yaw, look.pitch]'); check('mouse right and up turns right and up', y1[0] > y0[0] + 0.2 && y1[1] > y0[1] + 0.05, y1.map((v) => v.toFixed(2)).join(', '));

  await key('keyDown', 'KeyF', 'f'); await key('keyUp', 'KeyF', 'f'); await key('keyDown', 'KeyM', 'm'); await key('keyUp', 'KeyM', 'm');
  check('F and M toggle', await b.run('steady && muted')); await wait(500); await picture('inside');
  await key('keyDown', 'Escape', 'Escape'); await key('keyUp', 'Escape', 'Escape'); await b.run('document.exitPointerLock()'); await wait(500);
  check('Esc brings the intro back and silences the hum', await b.run(`!inside && !$('intro').hidden && hum.context.state === 'suspended'`));

  await size(360, 640); await wait(1500); await picture('narrow');
  check('no sideways overflow at 360 px', await b.run('document.documentElement.scrollWidth <= 360'));
  await size(900, 260); await wait(800);
  check('Enter is reachable in a very short window', await b.run(`(() => { const s = $('intro'); s.scrollTop = 1e4; const r = $('enter').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`));

  await b.run(`gpu.device.destroy()`); await wait(800);
  check('losing the GPU shows a message, not an error loop', await b.run(`!$('failure').hidden && gpu === null`) && b.problems.length === 0, b.problems.slice(0, 2).join('; '));
} finally { await b.close(); }
console.log(failed ? `${failed} FAILED` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
