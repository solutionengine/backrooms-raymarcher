// Runs the shader from index.html on test inputs and checks the numbers.
//   CHROME=/path/to/chrome node tests/checks.mjs
import { launch } from './chromium.mjs';
import { fileURLToPath } from 'node:url';
const page = 'file://' + fileURLToPath(new URL('../index.html', import.meta.url));
const b = await launch('swiftshader', [900, 700], ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
  '--disable-gpu-watchdog', '--enable-features=Vulkan', '--use-vulkan=swiftshader']);
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); if (!ok) failed++; };

try {
  await b.send('Page.enable');
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.requestAnimationFrame = () => 0;' });
  await b.open(page, `(typeof gpu !== 'undefined' && gpu) || !document.getElementById('failure').hidden`, 120);
  if (!await b.run('!!gpu')) throw new Error(await b.run(`document.getElementById('reason').textContent`));

  // probe(body, inputs, edit): runs `body` once per input vec4f a[i], b[i] and returns a vec4f each.
  await b.run(`window.probe = async (body, a, bb, edit = (x) => x) => {
    const d = gpu.device, n = a.length / 4, U = GPUBufferUsage;
    const code = edit(document.getElementById('shader').textContent) + \`
      @group(1) @binding(0) var<storage, read> inA: array<vec4f>;
      @group(1) @binding(1) var<storage, read> inB: array<vec4i>;
      @group(1) @binding(2) var<storage, read_write> result: array<vec4f>;
      @compute @workgroup_size(64) fn probe(@builtin(global_invocation_id) g: vec3u) {
        if (g.x >= arrayLength(&inA)) { return; }
        let a = inA[g.x]; let b = inB[g.x]; origin = b.xy;
        var r = vec4f(0.0); \${body} result[g.x] = r; }\`;
    const module = d.createShaderModule({ code });
    const bad = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
    if (bad.length) throw new Error(bad[0].message);
    const pipe = await d.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'probe' } });
    const make = (data) => { const x = d.createBuffer({ size: data.byteLength, usage: U.STORAGE | U.COPY_DST }); d.queue.writeBuffer(x, 0, data); return x; };
    const out = d.createBuffer({ size: n * 16, usage: U.STORAGE | U.COPY_SRC }), read = d.createBuffer({ size: n * 16, usage: U.MAP_READ | U.COPY_DST });
    const bind = d.createBindGroup({ layout: pipe.getBindGroupLayout(1), entries: [make(new Float32Array(a)), make(new Int32Array(bb)), out].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const c = d.createCommandEncoder(), s = c.beginComputePass(); s.setPipeline(pipe); s.setBindGroup(1, bind); s.dispatchWorkgroups(Math.ceil(n / 64)); s.end();
    c.copyBufferToBuffer(out, 0, read, 0, n * 16); d.queue.submit([c.finish()]); await read.mapAsync(GPUMapMode.READ);
    return [...new Float32Array(read.getMappedRange())]; }; 0`);
  const probe = (body, a, bb, edit = '(x) => x') => b.run(`probe(${JSON.stringify(body)}, ${JSON.stringify(a)}, ${JSON.stringify(bb)}, ${edit})`);
  let seed = 12345; const rnd = (lo, hi) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return lo + (hi - lo) * (seed / 2 ** 32); };

  // 1. Primitives and operators at points whose answer follows from geometry.
  {
    const cases = [
      ['sphere outside', 'sdSphere(vec3f(3.0, 4.0, 0.0), 2.0)', 3], ['sphere inside', 'sdSphere(vec3f(0.0), 2.0)', -2],
      ['box face', 'sdBox(vec3f(5.0, 0.0, 0.0), vec3f(1.0, 2.0, 3.0))', 4], ['box corner', 'sdBox(vec3f(4.0, 6.0, 3.0), vec3f(1.0, 2.0, 3.0))', 5],
      ['box inside', 'sdBox(vec3f(0.5, 0.0, 0.0), vec3f(1.0, 2.0, 3.0))', -0.5],
      ['torus center', 'sdTorus(vec3f(0.0), 2.0, 0.5)', 1.5], ['torus above ring', 'sdTorus(vec3f(2.0, 3.0, 0.0), 2.0, 0.5)', 2.5],
      ['union', 'opUnion(2.0, 1.0)', 1], ['subtract', 'opSubtract(-1.0, -0.25)', 0.25],
      ['smooth union, equal', 'opSmoothUnion(1.0, 1.0, 0.4)', 0.9], ['smooth union, far apart', 'opSmoothUnion(1.0, 2.0, 0.4)', 1],
    ];
    const r = await probe(cases.map((c, i) => `if (b.z == ${i}) { r.x = ${c[1]}; }`).join('\n'), cases.flatMap(() => [0, 0, 0, 0]), cases.flatMap((_, i) => [0, 0, i, 0]));
    const wrong = cases.filter((c, i) => Math.abs(r[i * 4] - c[2]) > 1e-5);
    check('primitives match geometry', !wrong.length, `${cases.length} cases ${wrong.map((w) => w[0])}`);
  }

  // 2. No step may jump over a surface: the ball of the allowed step around p must be empty.
  const starts = [], cells = [];
  for (let i = 0; i < 6000; i++) {
    // Half anywhere, half in the risky spot: beside a cell border at mid height, where steps are longest.
    if (i % 2) starts.push(rnd(-8, 8), rnd(0.02, 2.58), rnd(-8, 8), i);
    else { const q = [4 * Math.round(rnd(-2, 2)) + rnd(-0.3, 0.3), 4 * Math.round(rnd(-2, 2)) + rnd(1.3, 2.7)]; if (i % 4) q.reverse(); starts.push(q[0], rnd(1.0, 1.6), q[1], i); }
    cells.push(Math.round(rnd(-1000, 1000)), Math.round(rnd(-1000, 1000)), i, 0); }
  const steps = (limit) => `
    let p = a.xyz; let d = map(p).d; r.x = d; r.y = 1.0;
    if (d > 0.0) { let far = ${limit};
      for (var i = 0; i < 160; i++) {
        let h = hash(vec3i(b.z, i, 99)); let y = 2.0 * h.x - 1.0; let u = 6.2831853 * h.y;
        let v = vec3f(cos(u) * sqrt(1.0 - y * y), y, sin(u) * sqrt(1.0 - y * y));
        r.y = min(r.y, map(p + v * far * (0.4 + 0.59 * h.z)).d); } }`;
  const holes = (r) => { let n = 0; for (let i = 0; i < r.length; i += 4) if (r[i] > 0 && r[i + 1] < -1e-4) n++; return n; };
  {
    const good = holes(await probe(steps('min(d, cellLimit(p))'), starts, cells));
    check('no ray step can pass through a surface', good === 0, `${good} of 6000 points`);
    // The low ceiling hides mistakes here, so repeat it under a 6 m ceiling, with and without the limit.
    const high = starts.map((v, i) => (i % 4 === 1 ? v * 1.8 : v)), raise = `(x) => x.replace('const CEILING = 2.6', 'const CEILING = 6.0')`;
    const tall = holes(await probe(steps('min(d, cellLimit(p))'), high, cells, raise));
    const control = holes(await probe(steps('d'), high, cells, raise));
    check('  nor under a 6 m ceiling', tall === 0, `${tall} points`);
    check('  control: without cellLimit() that test fails', control > 0, `${control} points`);
  }

  // 3. The same place described from two neighboring cells must look the same.
  {
    const body = (dx, dz) => `
      let p = a.xyz; let d0 = map(p); let n0 = noise(p.xz, 48.0, origin) + noise(p.xz, 0.5, origin);
      origin = b.xy + vec2i(${dx}, ${dz}); let s = p - vec3f(${dx}.0, 0.0, ${dz}.0) * CELL;
      r.x = abs(map(s).d - d0.d); r.y = abs(noise(s.xz, 48.0, origin) + noise(s.xz, 0.5, origin) - n0);`;
    let d = 0, n = 0;
    for (const [dx, dz] of [[1, 0], [0, 1], [-1, 2]]) {
      const r = await probe(body(dx, dz), starts, cells);
      for (let i = 0; i < r.length; i += 4) { d = Math.max(d, r[i]); n = Math.max(n, r[i + 1]); }
    }
    check('crossing a cell border changes nothing', d < 1e-5 && n < 2e-3, `distance ${d.toExponential(1)} m, pattern ${n.toExponential(1)}`);
  }

  // 4. Two billion cells out, steps are still safe and walls still exist.
  {
    const away = cells.map((c, i) => (i % 4 === 0 ? 2147480000 - (c & 1023) : i % 4 === 1 ? -2147480000 + (c & 1023) : c));
    const r = await probe(steps('min(d, cellLimit(p))'), starts, away);
    const inWall = r.filter((x, i) => i % 4 === 0 && x < 0).length;
    check('the maze is intact 2 billion cells from zero', holes(r) === 0 && inWall > 100, `${inWall} of 6000 points in walls`);
  }

  // 5. Flood fill of the space a player's body fits into, 64 x 64 cells around the start.
  {
    const N = 1024, half = 128, open = new Uint8Array(N * N);
    const start = await b.run('START');
    for (let row = 0; row < N; row += 128) {
      const free = await b.run(`(async () => { const a = [], c = [];
        for (let z = ${row}; z < ${row + 128}; z++) for (let x = 0; x < ${N}; x++) { const wx = x * 0.25 - ${half} + 0.125, wz = z * 0.25 - ${half} + 0.125, cx = Math.floor(wx / 4), cz = Math.floor(wz / 4);
          a.push(wx - cx * 4, 0, wz - cz * 4, 0); c.push(cx + ${start.cell[0]}, cz + ${start.cell[1]}, 0, 0); }
        const r = await probe('r.x = f32(atKnee(a.xz) > BODY);', a, c); let t = ''; for (let i = 0; i < r.length; i += 4) t += r[i]; return t; })()`);
      for (let i = 0; i < free.length; i++) open[row * N + i] = +free[i];
    }
    const at = (v) => Math.floor((v + half) / 0.25), s = at(start.pos[1]) * N + at(start.pos[0]);
    const seen = new Uint8Array(N * N), queue = [s]; seen[s] = 1; let count = 0, sides = new Set();
    while (queue.length) { const i = queue.pop(), x = i % N, z = (i / N) | 0; count++;
      if (!x) sides.add('W'); if (x === N - 1) sides.add('E'); if (!z) sides.add('S'); if (z === N - 1) sides.add('N');
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + dx, Z = z + dz, j = Z * N + X;
        if (X >= 0 && Z >= 0 && X < N && Z < N && open[j] && !seen[j]) { seen[j] = 1; queue.push(j); } } }
    const total = open.reduce((t, v) => t + v, 0);
    check('the start is free and leads out in all 4 directions', open[s] === 1 && sides.size === 4, `${(100 * count / total).toFixed(1)}% of a 256 m square is reachable`);
  }

  // 6. Drive the real walking shader into walls at running speed, at the longest time step.
  {
    const r = await b.run(`(async () => {
      const d = gpu.device; let yaw = 0.3, least = 9, jump = 0, walked = 0, last = null, visited = new Set(), light = [];
      for (let i = 0; i < 3000; i++) {
        if (i % 40 === 0) yaw += 0.7 + (i * 7919 % 13) / 5;
        d.queue.writeBuffer(gpu.frameBuffer, 0, new Float32Array([1, 1, i / 20, 0.05, 0, 0, 4.2 * Math.sin(yaw), 4.2 * Math.cos(yaw), 0, 0]));
        const c = d.createCommandEncoder(), s = c.beginComputePass(); s.setPipeline(gpu.walker); s.setBindGroup(0, gpu.walkerBinding); s.dispatchWorkgroups(1); s.end();
        c.copyBufferToBuffer(gpu.playerBuffer, 0, gpu.readBuffer, 0, 24); d.queue.submit([c.finish()]); await gpu.readBuffer.mapAsync(GPUMapMode.READ);
        const m = gpu.readBuffer.getMappedRange().slice(0); gpu.readBuffer.unmap();
        const [cx, cz] = new Int32Array(m), f = new Float32Array(m); (window.trail ??= []).push([cx, cz, f[2], f[3]]);
        const w = [cx * 4 + f[2], cz * 4 + f[3]]; if (last) jump = Math.max(jump, Math.hypot(w[0] - last[0], w[1] - last[1])); last = w; visited.add(cx + ',' + cz); walked = f[4]; }
      const a = trail.flatMap((t) => [t[2], 0, t[3], 0]), c = trail.flatMap((t) => [t[0], t[1], 0, 0]);
      const k = await probe('r.x = atKnee(a.xz);', a, c); for (let i = 0; i < k.length; i += 4) least = Math.min(least, k[i]);
      return { least, jump, cells: visited.size, walked }; })()`);
    check('running into walls never puts the player inside one', r.least > 0.25 && r.jump < 0.45, `closest ${r.least.toFixed(3)} m, body radius 0.32 m, ${r.walked.toFixed(0)} m through ${r.cells} cells`);
  }

  // 7. Lamps: how many are lit, and does "steady" really stop the flicker?
  {
    const lamp = (steady) => `var on = 0.0; var changes = 0.0; var before = -1.0; frame2.time = 0.0;
      for (var i = 0; i < 1500; i++) { frame2.time = f32(i) * 0.05; let v = lampPower(b.xy); on += v; if (before >= 0.0 && abs(v - before) > 0.5) { changes += 1.0; } before = v; }
      r = vec4f(on / 1500.0, changes / 75.0, 0.0, 0.0);`;
    const edit = (steady) => `(x) => x.replace('fn lampPower', 'var<private> frame2: Frame;\\nfn lampPower').replace(/fn lampPower[\\s\\S]*?\\n}/, (f) => f.replaceAll('frame.steady', '${steady}').replaceAll('frame.time', 'frame2.time'))`;
    const a = [], c = []; for (let i = 0; i < 1024; i++) { a.push(0, 0, 0, 0); c.push(i % 32 + 54, (i >> 5) - 24, 0, 0); }
    const stat = (r) => { let on = 0, flick = 0, most = 0; for (let i = 0; i < r.length; i += 4) { on += r[i]; if (r[i + 1] > 0.2) flick++; most = Math.max(most, r[i + 1]); } return { on: on / 1024, flick: flick / 1024, most }; };
    const live = stat(await probe(lamp(), a, c, edit('0.0'))), still = stat(await probe(lamp(), a, c, edit('1.0')));
    check('some lamps flicker, most do not', live.flick > 0.05 && live.flick < 0.35 && live.on > 0.2 && live.on < 0.6, `${(live.on * 100).toFixed(0)}% average light, ${(live.flick * 100).toFixed(0)}% flicker, up to ${live.most.toFixed(1)} switches/s`);
    check('F stops all flicker', still.flick === 0 && still.most === 0);
  }
  check('no errors on the page', b.problems.length === 0, b.problems.join('; '));
} finally { await b.close(); }
console.log(failed ? `${failed} FAILED` : 'all checks passed');
process.exitCode = failed ? 1 : 0;
