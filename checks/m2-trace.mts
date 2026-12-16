// Replay the Jupiter scene with natural and locked adaptation. All modifications
// are confined to isolated pages, including the extra buffer usage flags.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { launchChrome, root, startServer } from './browser.mts';
import type { Sky } from '../src/astro/sky.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { source, candidate, ts } from './m2-source.mts';
import { SCENES } from './scenes.mts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';

const kernel = readFileSync(root+'checks/m2b.wgsl','utf8');
const bounded = candidate.replace(/^fn discPixel\([^]*?^}/m,kernel);
assert.ok(bounded.includes('circularSegment') && !bounded.includes('192.0 / r'));
const {server,url}=await startServer(5208);
const browser=await launchChrome();
const dir=root+'checks/out/m2-trace/';
mkdirSync(dir,{recursive:true});

async function capture(name:string, shader?:string, lock?:number[]) {
  const page=await browser.newPage({viewport:{width:640,height:360},deviceScaleFactor:1});
  const loaded=new Set<string>();
  if(shader) for(const [pattern,body] of [['**/render/points.ts*',ts],['**/shaders/points.wgsl?*','export default '+JSON.stringify(shader)]] as const)
    await page.route(pattern,route=>{loaded.add(pattern);return route.fulfill({contentType:'application/javascript',body});});
  await page.addInitScript(()=>{
    const make=GPUDevice.prototype.createBuffer;
    GPUDevice.prototype.createBuffer=function(desc) {
      if(desc.label==='instances') return make.call(this,{...desc,usage:desc.usage|GPUBufferUsage.COPY_SRC});
      return make.call(this,desc.label==='adaptation'?{...desc,usage:desc.usage|GPUBufferUsage.COPY_DST}:desc);
    };
    const raf=requestAnimationFrame.bind(window);
    window.requestAnimationFrame=cb=>raf(t=>cb((window as unknown as {fixed?:number}).fixed??t));
  });
  await page.goto(url+'?t=2026-08-12T21:30:00Z&az=180&el=35&fov=100&labels=0&rate=0');
  await page.waitForFunction(()=>document.body.dataset.ready || document.body.dataset.error,null,{timeout:120000});
  assert.equal(await page.evaluate(()=>document.body.dataset.error),undefined);
  if(shader) assert.equal(loaded.size,2);
  await page.evaluate(async query=>{
    const w=window as unknown as {fixed:number;stellune:{show(q:string):Promise<void>;renderer:RenderState}};
    w.fixed=123456;
    const display=w.stellune.renderer.display;
    const present=display.present.bind(display);
    display.present=(...args)=>{
      Object.assign(display,{frameIndex:0});
      present(...args);
    };
    await w.stellune.show(query);
  },SCENES.jupiter+'&rate=0');
  await page.waitForTimeout(1200);
  async function sample(label:string, fixed?:number[]) {
    const data=await page.evaluate(async fixed=>{
      const r=(window as unknown as {stellune:{renderer:RenderState&Inspected}}).stellune.renderer;
      if(fixed) {
        r.display.adapt=()=>{};
        r.device.queue.writeBuffer(r.display.adaptation,0,new Float32Array(fixed));
      }
      for(let i=0;i<8;i++) await new Promise(requestAnimationFrame);
      const [meter,points]=await Promise.all([r.readAdaptation(),r.readScene(304,164,32,32,'points')]);
      return {meter:Array.from(meter),points:Array.from(points.data)};
    },fixed);
    if(fixed) assert.deepEqual(data.meter,fixed);
    const png=await page.screenshot();
    writeFileSync(dir+label+'.png',png);
    writeFileSync(dir+label+'.json',JSON.stringify(data));
    const rgb=await sharp(png).removeAlpha().raw().toBuffer();
    assert.equal(rgb.length,640*360*3);
    return {...data,rgb};
  }
  const natural=await sample(name);
  const fixed=await sample(name+'-locked',lock??natural.meter);
  const code=shader??source;
  if(code===bounded){
    assert.doesNotMatch(code,/partials|bodyDisc|shares\[/);
    assert.equal(code.match(/discPixel\(/g)?.length,2);
    assert.ok(code.lastIndexOf('discPixel(')>code.indexOf('@fragment'));
  }
  const pixel=code===bounded?kernel:(code.match(/const DISC_SAMPLES:.*;/)?.[0]??'')+'\n'+code.match(/^fn discPixel\([^]*?^}/m)![0];
  const probe=await page.evaluate(async ({pixel,zoom})=>{
    const {renderer:r,state,sky}=(window as unknown as {stellune:{
      renderer:RenderState&Inspected;state:{view:View;options:Options};sky:Sky
    }}).stellune;
    const device=r.device;
    const body=sky.planets.findIndex(p=>p.name==='jupiter');
    r.points.probe={body};
    const module=device.createShaderModule({code:pixel+`
      @group(0) @binding(0) var<storage,read> inst:array<vec4f>;
      @group(0) @binding(1) var<storage,read_write> result:array<vec4f>;
      @compute @workgroup_size(1) fn main(){
        let weight=discPixel(vec2f(325.5,178.5)-inst[0].xy,inst[0].w,inst[2].xyz);
        result[0]=inst[0];
        result[1]=vec4f(inst[2].xyz,weight);
        result[2]=inst[1]*weight;
      }`});
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    const out=device.createBuffer({size:48,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:{buffer:r.points.instances,size:48}},{binding:1,resource:{buffer:out}}]});
    const read=(radius:number)=>{
      const view={...state.view};
      if(radius) view.fov=2*Math.atan(sky.planets[body]!.angularRadius*180/radius);
      r.render(sky,view,state.options,0,123.456,1);
      const staging=device.createBuffer({size:48,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1);pass.end();
      encoder.copyBufferToBuffer(out,0,staging,0,48);
      device.queue.submit([encoder.finish()]);
      return staging.mapAsync(GPUMapMode.READ).then(()=>{
        const f=new Float32Array(staging.getMappedRange());
        return {radius,actual:f[3]!,centre:[f[0],f[1]],sun:Array.from(f.slice(4,7)),weight:f[7],linearStoredUnits:Array.from(f.slice(8))};
      });
    };
    return Promise.all((zoom?[0,12,24,48,48,12]:[0]).map(read));
  },{pixel,zoom:code===bounded});
  for(const row of probe) if(row.radius) assert.ok(Math.abs(row.actual-row.radius)<.01);
  await page.close();
  return {natural,fixed,probe};
}

type Shot=Awaited<ReturnType<typeof capture>>['fixed'];
function compare(a:Shot,b:Shot) {
  let peak=0, outside=0, changed=0, index=0;
  for(let i=0;i<a.rgb.length;i++){
    const delta=Math.abs(a.rgb[i]!-b.rgb[i]!);
    if(delta>peak){peak=delta;index=i;}
    if(delta>2) changed++;
    const p=Math.floor(i/3);
    if(Math.hypot(p%640+.5-320,Math.floor(p/640)+.5-180)>8) outside=Math.max(outside,delta);
  }
  const maxDiff=(x:number[],y:number[])=>Math.max(...x.map((v,i)=>Math.abs(y[i]!-v)));
  const p=Math.floor(index/3),x=p%640,y=Math.floor(p/640);
  const k=((y-164)*32+x-304)*4;
  return {peak,changed,outside,x,y,meter:maxDiff(a.meter,b.meter),exposure:[a.meter[0],b.meter[0]],
    points:maxDiff(a.points,b.points),atPeak:peak?[a,b].map(s=>({xyzv:s.points.slice(k,k+4),rgb:[...s.rgb.subarray(p*3,p*3+3)]})):[]};
}
try {
  const a=await capture('control');
  const results:Record<string,unknown>={control:compare(a.natural,a.fixed),controlProbe:a.probe};
  for(const [name,shader] of [['archived',candidate],['bounded',bounded]] as const){
    const b=await capture(name,shader,a.natural.meter);
    results[name]={probe:b.probe,natural:compare(a.natural,b.natural),direct:compare(a.fixed,b.fixed),feedback:compare(b.natural,b.fixed)};
  }
  console.log(JSON.stringify(results));
  writeFileSync(dir+'summary.json',JSON.stringify(results,null,2));
} finally {
  await browser.close();
  await server.close();
}
