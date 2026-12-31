// Saves pictures of chosen places and moments as PNG files.
//   CHROME=/path/to/chrome node tests/shots.mjs folder '[{"name":"start","cell":[54,-24],"pos":[2,2],"clock":2}]'
// Optional for each picture: w, h (pixels), yaw, pitch (radians), steady (true = no flicker).
import { launch } from './chromium.mjs';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const page = 'file://' + fileURLToPath(new URL('../index.html', import.meta.url));
const [, , folder, list] = process.argv;
const b = await launch('swiftshader', [640, 360], ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--hide-scrollbars', '--disable-gpu-watchdog', '--enable-features=Vulkan', '--use-vulkan=swiftshader']);
try {
  // Stop the page's own loop; every picture below is drawn on request.
  await b.send('Page.enable');
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = () => 0;' });
  await b.open(page, `(typeof gpu!=='undefined' && gpu) || !document.getElementById('failure').hidden`, 120);
  console.log('failure text:', await b.run(`document.getElementById('failure').hidden ? 'none' : document.getElementById('reason').textContent`));
  for (const s of JSON.parse(list)) {
    // Render one exact frame off-screen at a fixed size and time, read it back as PNG.
    const url = await b.run(`(async () => {
      const s = ${JSON.stringify(s)}, w = s.w ?? 640, h = s.h ?? 360, d = gpu.device;
      const fmt = navigator.gpu.getPreferredCanvasFormat();
      const tex = d.createTexture({ size: [w, h], format: fmt, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
      const fb = d.createBuffer({ size: 40, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const pb = d.createBuffer({ size: 24, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(fb, 0, new Float32Array([w, h, s.clock ?? 1, 0, s.yaw ?? 0, s.pitch ?? 0, 0, 0, s.steady ? 1 : 0, 0]));
      d.queue.writeBuffer(pb, 0, new Int32Array(s.cell ?? [0, 0])); d.queue.writeBuffer(pb, 8, new Float32Array(s.pos ?? [2, 2]));
      const bind = d.createBindGroup({ layout: gpu.painter.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: fb } }, { binding: 1, resource: { buffer: pb } }] });
      const stride = Math.ceil(w * 4 / 256) * 256, out = d.createBuffer({ size: stride * h, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      for (let y = 0; y < h; y += 24) {
        const e = d.createCommandEncoder(), r = e.beginRenderPass({ colorAttachments: [{ view: tex.createView(), loadOp: y ? 'load' : 'clear', storeOp: 'store' }] });
        r.setPipeline(gpu.painter); r.setBindGroup(0, bind); r.setScissorRect(0, y, w, Math.min(24, h - y)); r.draw(3); r.end();
        d.queue.submit([e.finish()]); await d.queue.onSubmittedWorkDone();
      }
      const c = d.createCommandEncoder();
      c.copyTextureToBuffer({ texture: tex }, { buffer: out, bytesPerRow: stride }, [w, h]); d.queue.submit([c.finish()]);
      await out.mapAsync(GPUMapMode.READ);
      const src = new Uint8Array(out.getMappedRange()), img = new ImageData(w, h), bgr = fmt.startsWith('bgra');
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * stride + x * 4, o = (y * w + x) * 4;
        img.data[o] = src[i + (bgr ? 2 : 0)]; img.data[o + 1] = src[i + 1]; img.data[o + 2] = src[i + (bgr ? 0 : 2)]; img.data[o + 3] = 255; }
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').putImageData(img, 0, 0);
      return cv.toDataURL('image/png'); })()`);
    writeFileSync(`${folder}/${s.name}.png`, Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log('problems:', b.problems);
} finally { await b.close(); }
