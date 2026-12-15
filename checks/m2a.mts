import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';
import { launchChrome, root, startServer } from './browser.mts';
import { SCENES } from './scenes.mts';
import { grid, oracle, type Disc } from './lambert.ts';
import { compareLinear, type LinearImage } from './linear-image.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Sky } from '../src/astro/sky.ts';

const read = (p: string) => readFileSync(root+p,'utf8').replaceAll('\r\n','\n');
const path = 'src/render/shaders/points.wgsl';
const source = read(path);
// Apply only the two archived source diffs in memory. Fail on any context mismatch.
function trial(file: string) {
  const patch = read('checks/m2-candidate.patch').split('diff --git a/'+file+' b/'+file+'\n')[1]!;
  const lines = read(file).split('\n');
  for (const match of [...patch.split('diff --git ')[0]!.split('--- a/checks/scale-consistency.mts')[0]!.matchAll(/^@@ -(\d+),(\d+) \+\d+,(\d+) @@.*\n((?:[ +\-].*\n)+)/gm)].reverse()) {
    const [,start,count,n,body] = match;
    const chunk = body!.slice(0,-1).split('\n');
    const old = chunk.filter(l=>l[0]!=='+').map(l=>l.slice(1)).slice(0,+count!);
    const next = chunk.filter(l=>l[0]!=='-').map(l=>l.slice(1)).slice(0,+n!);
    assert.deepEqual(lines.splice(+start!-1,+count!,...next),old);
  }
  return lines.join('\n');
}
const candidate = trial(path);
const ts = (await transformWithEsbuild(trial('src/render/points.ts'),'points.ts',{ target:'esnext', define:{'import.meta.env.DEV':'true'} })).code;
assert.ok(candidate.includes('192.0 / r') && candidate.includes('screenSun(toSun, trueDir)') && ts.includes('b.phase'));
const extract = (s:string,name:string) => s.match(new RegExp('fn '+name+'\\([^]*?\\n?\\}', ''))![0];
// discPixel has nested blocks. Its outer brace is at column zero.
const pixel = (s:string) => s.match(/^fn discPixel\([^]*?^}/m)![0];
const shader = `
struct Frame { right: vec3f, up: vec3f, forward: vec3f };
const pf = Frame(vec3f(1,0,0),vec3f(0,1,0),vec3f(0,0,-1));
${extract(source,'screenSun')}
${source.match(/const DISC_SAMPLES:.*;/)![0]}
${pixel(source)}
${pixel(candidate).replace('fn discPixel','fn refined')}
struct Input { centre: vec2f, r: f32, inv: f32, sun: vec3f, offset: u32 };
@group(0) @binding(0) var<storage,read> cases: array<Input>;
@group(0) @binding(1) var<storage,read_write> out: array<vec4f>;
var<workgroup> sums: array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let d = cases[id.x];
  let lo = vec2i(floor(d.centre-d.r-1.0));
  let size = vec2i(ceil(d.centre+d.r+1.0))-lo+1;
  let count = u32(size.x * size.y);
  let sun = screenSun(d.sun);
  var total = 0.0;
  for (var k=lane; k<count; k+=64u) {
    let p = lo + vec2i(i32(k % u32(size.x)),i32(k / u32(size.x)));
    let delta = vec2f(p)+0.5-d.centre;
    let w = discPixel(delta,d.r,sun);
    total += w;
    out[d.offset+k] = vec4f(w,0,w*d.inv,refined(delta,d.r,sun)*d.inv);
  }
  sums[lane] = total;
  workgroupBarrier();
  if (lane==0u) {
    var sum = 0.0;
    for (var i=0u;i<64u;i++) { sum += sums[i]; }
    sums[0] = select(0.0,1.0/sum,sum>0.0);
  }
  workgroupBarrier();
  for (var k=lane;k<count;k+=64u) { out[d.offset+k].y = out[d.offset+k].x * sums[0]; }
}`;

const { server, url } = await startServer(5206);
const browser = await launchChrome();
async function capture(useTrial:boolean) {
  const page = await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:1});
  const loaded = new Set<string>();
  if (useTrial) {
    for (const [pattern,body] of [['**/render/points.ts*',ts],['**/shaders/points.wgsl?*','export default '+JSON.stringify(candidate)]] as const)
      await page.route(pattern,route=>{ loaded.add(pattern); return route.fulfill({contentType:'application/javascript',body}); });
  }
  await page.addInitScript(()=>{
    const make = GPUDevice.prototype.createBuffer;
    GPUDevice.prototype.createBuffer = function(desc) {
      return make.call(this,desc.label==='instances'?{...desc,usage:desc.usage|GPUBufferUsage.COPY_SRC}:desc);
    };
  });
  await page.goto(url+'?'+SCENES.jupiter+'&rate=0');
  await page.waitForFunction(()=>document.body.dataset.ready || document.body.dataset.error);
  const data = await page.evaluate(async ()=>{
    const {renderer:r, sky} = (window as unknown as {stellune:{renderer:RenderState; sky:Sky}}).stellune;
    const index = sky.planets.findIndex(p=>p.name==='jupiter');
    r.points.probe = {body:index};
    for(let i=0;i<4;i++) await new Promise(requestAnimationFrame);
    const device = r.device;
    const buf = device.createBuffer({size:48,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(r.points.instances,0,buf,0,48);
    device.queue.submit([encoder.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const f = new Float32Array(buf.getMappedRange());
    const body = sky.planets[index]!;
    const dot = (a:readonly number[],b:readonly number[])=>a.reduce((sum,v,i)=>sum+v*b[i]!,0);
    const along = dot(body.direction,body.toSun);
    const tangent = body.toSun.map((v,i)=>v-along*body.direction[i]!);
    const azimuth = Math.atan2(dot(tangent,r.view.up),dot(tangent,r.view.right));
    return {azimuth,x:f[0]!,y:f[1]!,r:f[3]!,gain:f[5]!,sun:Array.from(f.slice(8,11)),
      phase:sky.planets[index]!.phaseAngle,angle:Math.atan2(f[9]!,f[8]!),adapter:device.adapterInfo.description};
  });
  console.log(useTrial?'trial':'control',data);
  if (useTrial) assert.equal(loaded.size,2);
  assert.ok(data.r>.7 && data.gain>0);
  return {page,data};
}
try {
  const {page,data:a} = await capture(false);
  const {data:b} = await capture(true);
  assert.deepEqual([a.x,a.y,a.r],[b.x,b.y,b.r]);
  await run(page,a,b);
} finally {
  await browser.close();
  await server.close();
}

type Capture = Awaited<ReturnType<typeof capture>>['data'];
function integral(phase:number) {
  return 2/3 * (Math.sin(phase)+(Math.PI-phase)*Math.cos(phase));
}

async function run(page:import('playwright-core').Page,a:Capture,b:Capture) {
  const discs: (Disc & {sun?:number[]})[] = [a,b];
  for (const r of [.7,1,3,12,24,48]) for (const deg of [0,30,90,150])
    for (const offset of [0,.25,.5]) for (const angle of [0,Math.PI,Math.PI/2,-Math.PI/2,Math.PI/4])
      discs.push({x:64+offset,y:64+offset,r:Math.fround(r),phase:deg*Math.PI/180,angle});
  const inputs = new Float32Array(discs.length*8);
  let count = 0;
  const starts = discs.map((d,i)=>{
    const {width,height} = grid(d);
    const s = Math.sin(d.phase);
    const sun = d.sun ?? [s*Math.cos(d.angle),s*Math.sin(d.angle),Math.cos(d.phase)];
    inputs.set([d.x,d.y,d.r,1/(integral(d.phase)*d.r*d.r),...sun],8*i);
    new Uint32Array(inputs.buffer)[8*i+7] = count;
    const start = count;
    count += width*height;
    return start;
  });
  const encoded = await page.evaluate(async ({code,bytes,size})=>{
    const device = (window as unknown as {stellune:{renderer:RenderState}}).stellune.renderer.device;
    const module = device.createShaderModule({code});
    const pipeline = await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    const input = device.createBuffer({size:bytes.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(input,0,new Uint8Array(bytes));
    const output = device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const read = device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const group = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(bytes.length/32);
    pass.end();
    encoder.copyBufferToBuffer(output,0,read,0,size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const raw = new Uint8Array(read.getMappedRange());
    let result = '';
    for (let i=0;i<size;i+=16384) result += String.fromCharCode(...raw.subarray(i,i+16384));
    return btoa(result);
  },{code:shader,bytes:Array.from(new Uint8Array(inputs.buffer)),size:count*16});
  const bytes = Buffer.from(encoded,'base64');
  const raw = new Float32Array(bytes.buffer,bytes.byteOffset,count*4);
  const image = (i:number,c:number) => {
    const {width,height} = grid(discs[i]!);
    return {width,height,channels:1,q:Float64Array.from({length:width*height},(_,p)=>raw[4*(starts[i]!+p)+c]!)};
  };

  // A quarter phase on a large disc must move toward the specified light.
  // Opposite axis directions are real GPU negative controls for the sign test.
  function toward(im: LinearImage,d:Disc) {
    const {left,top} = grid(d);
    let mass=0, x=0, y=0;
    im.q.forEach((v,p)=>{
      mass+=v;
      x+=v*(left+p%im.width+.5-d.x);
      y+=v*(d.y-top-Math.floor(p/im.width)-.5);
    });
    return (x*Math.cos(d.angle)+y*Math.sin(d.angle))/mass;
  }
  const rows = discs.map((d,i)=>{
    let n = 4, fine = oracle(d,n), delta = Infinity, error = Infinity;
    // A second test against the known total guards against false convergence.
    do {
      const coarse = fine;
      n *= 2;
      fine = oracle(d,n);
      const check = compareLinear(coarse,fine,0);
      delta = check.l1!;
      error = Math.abs(check.reference/integral(d.phase)-1);
    } while ((delta>1e-5 || error>1e-5) && n<512);
    const ref = {...fine,q:fine.q.map(v=>v/integral(d.phase))};
    const screen = image(i,1), analytic = image(i,2), refined = image(i,3);
    if (d.phase===Math.PI/2 && d.r>=12) {
      for (const im of [screen,analytic,refined,ref]) {
        assert.ok(toward(im,d)>d.r*.5,'Illumination reversed or missing');
      }
      const opposite = discs.findIndex(o=>o.r===d.r && o.phase===d.phase && o.x===d.x && Math.cos(o.angle-d.angle)<-.999);
      if (opposite>=0) assert.ok(toward(image(opposite,1),d)<0,'Reversed light survived');
    }
    const scalar = compareLinear(analytic,screen,0);
    const compare = (im:LinearImage)=>compareLinear(im,ref,0);
    return {d,n,delta,error,screen:compare(screen),analytic:compare(analytic),refined:compare(refined),
      scalarShift:scalar.shift,scalarBlock:blockShift(screen,analytic,d)};
  });
  // Hold the physical reference fixed across both lighting paths. Use the
  // body-relative projected azimuth as the common orientation convention.
  const reference = oracle({...a,angle:a.azimuth},64);
  reference.q = reference.q.map(v=>v/integral(b.phase));
  const common = {
    screen:compareLinear(image(0,1),reference,0),
    analytic:compareLinear(image(0,2),reference,0),
    quadrature:compareLinear(image(0,3),reference,0),
    candidate:compareLinear(image(1,3),reference,0),
  };
  const actual = {common,control:rows[0],candidate:rows[1],block:blockShift(image(0,1),image(1,3),a),
    shift:compareLinear(image(0,1),image(1,3),0).shift,
    quadratureBlock:blockShift(image(0,2),image(0,3),a),
    lightBlock:blockShift(image(0,3),image(1,3),a)};
  const matrix = rows.slice(2);
  mkdirSync(root+'checks/out',{recursive:true});
  writeFileSync(root+'checks/out/m2a-weights.f32',bytes);
  writeFileSync(root+'checks/out/m2a.json',JSON.stringify({channels:['raw','screen','analytic','refined'],starts,actual,matrix},null,2));
  console.log(common);
  console.log(actual.block,actual.shift,actual.quadratureBlock,actual.lightBlock);
  console.log('convergence',Math.max(...rows.map(r=>r.delta)),Math.max(...rows.map(r=>r.error)));
  for (const deg of [0,30,90,150]) {
    const group = matrix.filter(row=>row.d.phase===deg*Math.PI/180);
    for (const key of ['screen','analytic','refined'] as const) console.log(deg,key,
      ...(['flux','l1','shift'] as const).map(k=>Math.max(...group.map(row=>row[key][k]??Infinity))));
  }
  assert.equal(matrix.length,360);
  assert.ok(rows.every(row=>row.delta<=1e-5 && row.error<=1e-5),'Unconverged reference');
  assert.ok(rows.every(row=>row.scalarShift!==null && row.scalarShift<1e-5 && row.scalarBlock<1e-5),'Scalar moved centroid');
}

function blockShift(a:LinearImage,b:LinearImage,d:Disc) {
  const {left,top} = grid(d);
  function moments(im:LinearImage) {
    const blocks = new Map<string,number[]>();
    im.q.forEach((v,p)=>{
      const x = left+p%im.width+.5, y = top+Math.floor(p/im.width)+.5;
      const key = Math.floor(x/8)+','+Math.floor(y/8);
      const m = blocks.get(key)??[0,0,0];
      m[0]!+=v; m[1]!+=x*v; m[2]!+=y*v;
      blocks.set(key,m);
    });
    return blocks;
  }
  const first = moments(a), second = moments(b);
  const peak = Math.max(...Array.from(first.values(),m=>m[0]!));
  let worst = 0;
  for (const [key,u] of first) {
    if (u[0]! < peak*.001) continue;
    const v = second.get(key)!;
    worst = Math.max(worst,Math.hypot(u[1]!/u[0]!-v[1]!/v[0]!,u[2]!/u[0]!-v[2]!/v[0]!));
  }
  return worst;
}
