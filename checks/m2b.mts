import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launchChrome, root, startServer } from './browser.mts';
import { grid, oracle, type Disc } from './lambert.ts';
import { compareLinear, type LinearImage } from './linear-image.ts';

const kernel = readFileSync(root+'checks/m2b.wgsl','utf8');
assert.doesNotMatch(kernel,/workgroupBarrier|shares|partials|atomicAdd|discPixel\(.*disc\.centre/);
const shader = kernel + `
struct Input { centre:vec2f, r:f32, inv:f32, sun:vec3f, stride:u32 };
@group(0) @binding(0) var<storage,read> cases:array<Input>;
@group(0) @binding(1) var<storage,read_write> out:array<vec2f>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u) {
  let d=cases[id.y];
  let lo=floor(d.centre-d.r-1.0);
  let size=vec2u(ceil(d.centre+d.r+1.0)-lo+1.0);
  if (id.x>=size.x*size.y) { return; }
  let delta=vec2f(vec2u(id.x%size.x,id.x/size.x))+lo+.5-d.centre;
  let w=discPixel(delta,d.r,d.sun);
  out[id.y*d.stride+id.x]=vec2f(w*d.inv,f32(work.path*256u+work.evaluations));
}`;
const {server,url}=await startServer(5207);
const browser=await launchChrome();
const page=await browser.newPage();
const rows:object[]=[];
const failures:object[]=[];
try {
  await page.route('**/blank',route=>route.fulfill({contentType:'text/html',body:'<body></body>'}));
  await page.goto(url+'blank');
  await page.evaluate(async code=>{
    const adapter=await navigator.gpu.requestAdapter();
    const device=await adapter!.requestDevice();
    const module=device.createShaderModule({code});
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
    Object.assign(window,{device,pipeline});
  },shader);
  for (const r of [512,128,65,64,48,24,12,3,1,.7]) {
    const discs: Disc[]=[];
    for (const phase of [0,30,90,150,165,175,179]) {
      const offsets = r<=12 ? [0,.25,.5].flatMap(x=>[0,.25,.5].map(y=>[x,y])) : [[.25,.5]];
      const angles = r<=48 ? [0,90,180,270,45,17,73] : [17];
      for (const [x,y] of offsets) for (const angle of angles) {
        const d={r:Math.fround(r),phase:phase*Math.PI/180,x:x!,y:y!,angle:angle*Math.PI/180};
        discs.push(d,{...d,x:d.y,y:-d.x,angle:d.angle+Math.PI/2});
      }
    }
    const stride=(Math.ceil(2*r)+5)**2;
    const batch=Math.max(2,2*Math.floor(550000/stride));
    for (let i=0;i<discs.length;i+=batch) await measure(discs.slice(i,i+batch),stride);
    console.log(r,rows.length,'failures',failures.length);
    mkdirSync(root+'checks/out',{recursive:true});
    writeFileSync(root+'checks/out/m2b.json',JSON.stringify({rows,failures}));
  }
  console.log(failures.slice(0,2));
  assert.equal(failures.length,0);
} finally {
  await browser.close();
  await server.close();
}

async function measure(discs:Disc[],stride:number) {
  const inputs=new Float32Array(8*discs.length);
  const totals=discs.map((d,i)=>{
    const s=Math.sin(d.phase),c=Math.cos(d.phase);
    const z=2/3*(s+(Math.PI-d.phase)*c);
    inputs.set([d.x,d.y,d.r,1/(z*d.r*d.r),s*Math.cos(d.angle),s*Math.sin(d.angle),c],8*i);
    new Uint32Array(inputs.buffer)[8*i+7]=stride;
    return z;
  });
  const encoded=await page.evaluate(async ({bytes,size,stride})=>{
    const {device,pipeline}=window as unknown as {device:GPUDevice;pipeline:GPUComputePipeline};
    const input=device.createBuffer({size:bytes.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(input,0,new Uint8Array(bytes));
    const output=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const read=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
      entries:[input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const encoder=device.createCommandEncoder();
    const pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(Math.ceil(stride/64),bytes.length/32);
    pass.end();
    encoder.copyBufferToBuffer(output,0,read,0,size);
    device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const raw=new Uint8Array(read.getMappedRange());
    let result='';
    for(let i=0;i<size;i+=16384) result+=String.fromCharCode(...raw.subarray(i,i+16384));
    input.destroy(); output.destroy(); read.destroy();
    return btoa(result);
  },{bytes:Array.from(new Uint8Array(inputs.buffer)),size:stride*discs.length*8,stride});
  const bytes=Buffer.from(encoded,'base64');
  const raw=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);
  let convergence=0;
  let previous:LinearImage|undefined, reference:LinearImage|undefined;
  for (const [i,d] of discs.entries()) {
    const {width,height}=grid(d);
    const q=new Float64Array(width*height);
    const paths=[0,0,0,0], max=[0,0,0,0];
    let fieldEvaluations=0;
    for(let p=0;p<q.length;p++){
      const k=2*(stride*i+p);
      q[p]=raw[k]!;
      const packed=raw[k+1]!, path=packed>>8, cost=packed%256;
      paths[path]!++; fieldEvaluations+=cost;
      max[path]=Math.max(max[path]!,cost);
    }
    const image={width,height,channels:1,q};
    const z=totals[i]!;
    let symmetry=0;
    if(i%2===0) {
      let n=d.r>=64?1:4;
      reference=oracle(d,n);
      do {
        const coarse=reference;
        n*=2;
        reference=oracle(d,n);
        convergence=compareLinear(coarse,reference,0).absoluteL1/z;
      } while((convergence>(z<1e-5?.001:.0002) || Math.abs(reference.q.reduce((a,b)=>a+b)/z-1)>1e-5) && n<8192);
      reference.q=reference.q.map(v=>v/z);
      previous=image;
    } else {
      const rotate=(a:LinearImage)=>{
        const result=new Float64Array(q.length);
        const g=grid(discs[i-1]!), h=grid(d);
        a.q.forEach((v,p)=>{
          const x=g.top+Math.floor(p/a.width)-h.left, y=-1-g.left-p%a.width-h.top;
          if(x>=0&&x<width&&y>=0&&y<height) result[y*width+x]=v;
        });
        return {...image,q:result};
      };
      reference=rotate(reference!);
      symmetry=compareLinear(image,rotate(previous!),0).absoluteL1;
    }
    const m=compareLinear(image,reference!,0);
    const absolute=z<1e-5;
    const row={d,convergence,...m,absolute,symmetry,interiorPixels:paths[1],boundaryPixels:paths[2],fallbackPixels:paths[3],fieldEvaluations,max};
    rows.push(row);
    if(convergence>(absolute?.001:.0002) || Math.abs(m.reference-1)>1e-5 || symmetry>.001 || max[1]!>1 || max[2]!>30 || max[3]!>60 ||
      (absolute ? m.absoluteL1*z>2.5e-8 : m.flux!>.0025 || m.l1!>.005 || (m.shift??Infinity)>.025)) failures.push(row);
  }
}
