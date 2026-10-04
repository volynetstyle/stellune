import { test, expect } from "../fixtures/stellune";
import { LOCATIONS } from "../../src/astronomy/locations";
import { calculateBodies } from "../../src/astronomy/ephemeris";

test("projection modes cover the rectangle, invert pointer coordinates and retain physical Moon size",async({page,stellune},testInfo)=>{
  await stellune.open(true);
  const base={date:"2026-10-26T21:00:00Z",location:LOCATIONS[0]!,
    layers:{atmosphere:false,landscape:false,labels:false,constellations:false,grid:false,milkyWay:false}};
  await stellune.preset({...base,view:{azimuth:180,altitude:30,fov:4}});
  const moon=await page.evaluate(()=>window.__stelluneLab!.snapshot()!.bodies.find(b=>b.id==="Moon")!);
  for(const mode of ["human-wide","true-scale","survey"] as const) {
    await stellune.preset({...base,view:{azimuth:moon.azimuth,altitude:moon.altitude,fov:4},projection:mode,
      displayCalibration:{pixelsPerMm:4,eyeDistanceMm:600,eyeOffsetXMm:0,eyeOffsetYMm:0,calibrated:true}});
    const result=await page.evaluate(()=>{
      const lab=window.__stelluneLab!;
      const corners=[[-1,-1],[1,-1],[-1,1],[1,1],[0,0],[.95,0],[0,.95]].map(([x,y])=>{
        const sky=lab.unproject(x!,y!);return {x:x!,y:y!,sky,screen:lab.project(sky.azimuth,sky.altitude)};
      });
      return {corners,snapshot:lab.snapshot()};
    });
    expect(result.snapshot!.projection).toBe(mode);
    expect(result.snapshot!.zoomed).toBe(false);
    for(const item of result.corners) {
      expect(item.screen.x).toBeCloseTo(item.x,5);
      expect(item.screen.y).toBeCloseTo(item.y,5);
      expect(item.screen.visible).toBe(true);
    }
    const png=await page.locator("#sky-viewport").screenshot({scale:"css",path:testInfo.outputPath(`${mode}.png`)});
    if(mode!=="survey") {
      const width=await page.evaluate(async image=>{
        const bitmap=new Image();bitmap.src="data:image/png;base64,"+image;await bitmap.decode();
        const canvas=document.createElement("canvas");canvas.width=bitmap.width;canvas.height=bitmap.height;
        const ctx=canvas.getContext("2d")!;ctx.drawImage(bitmap,0,0);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let min=Infinity,max=-Infinity;
        for(let y=-25;y<25;y++) for(let x=-25;x<25;x++) {
          const i=((Math.floor(canvas.height/2)+y)*canvas.width+Math.floor(canvas.width/2)+x)*4;
          if((pixels[i]!+pixels[i+1]!+pixels[i+2]!)/3>140) { min=Math.min(min,x);max=Math.max(max,x); }
        }
        return max-min+1;
      },png.toString("base64"));
      const expected=2*Math.tan(moon.angularRadius)*600*4;
      expect(Math.abs(width-expected)).toBeLessThan(3);
    }
  }
});

test("display calibration and projection survive local preference reload",async({page,stellune})=>{
  await stellune.open();
  await stellune.settings();
  await page.getByLabel("View mode",{exact:true}).selectOption("true-scale");
  await page.getByText("Calibrate display",{exact:true}).click();
  await page.getByLabel("Eye distance, mm").fill("750");
  await page.getByLabel("Eye distance, mm").dispatchEvent("change");
  await page.getByRole("button",{name:"Use this calibration",exact:true}).click();
  await page.waitForFunction(()=>localStorage.getItem("stellune:preferences:v1")?.includes('"eyeDistanceMm":750'));
  await page.reload();
  await stellune.settings();
  await expect(page.getByLabel("View mode",{exact:true})).toHaveValue("true-scale");
  await page.getByText("Calibrate display",{exact:true}).click();
  await expect(page.getByLabel("Eye distance, mm")).toHaveValue("750");
});

test("a Moon beyond 90° is rendered and selectable in Human Wide",async({page,stellune},testInfo)=>{
  let date=new Date("2026-10-26T00:00:00Z");
  let moon=calculateBodies(date,LOCATIONS[0]!,false).find(body=>body.id==="Moon")!;
  for(let i=0;i<288;i++) {
    date=new Date(Date.UTC(2026,9,26,0,i*5));
    moon=calculateBodies(date,LOCATIONS[0]!,false).find(body=>body.id==="Moon")!;
    if(Math.abs(moon.altitude)<2) break;
  }
  expect(Math.abs(moon.altitude)).toBeLessThan(2);
  await stellune.open(true);
  await stellune.preset({date:date.toISOString(),location:LOCATIONS[0]!,projection:"human-wide",
    view:{azimuth:moon.azimuth-92,altitude:0,fov:20},
    layers:{atmosphere:false,landscape:false,labels:false,constellations:false,grid:false,milkyWay:false}});
  await stellune.settings();
  await page.getByRole("button",{name:"Close settings",exact:true}).click();
  if(await page.getByRole("button",{name:"Close objects",exact:true}).isVisible())
    await page.getByRole("button",{name:"Close objects",exact:true}).click();
  const projected=await page.evaluate(({azimuth,altitude})=>window.__stelluneLab!.project(azimuth,altitude),moon);
  expect(projected.visible).toBe(true);
  expect(projected.x).toBeGreaterThan(.9);
  const canvas=page.locator("#sky-viewport"),rect=(await canvas.boundingBox())!;
  const px=(projected.x+1)*rect.width/2,py=(1-projected.y)*rect.height/2;
  const png=await canvas.screenshot({scale:"css",path:testInfo.outputPath("moon-beyond-90.png")});
  const peak=await page.evaluate(async({image,x,y})=>{
    const bitmap=new Image();bitmap.src="data:image/png;base64,"+image;await bitmap.decode();
    const c=document.createElement("canvas");c.width=bitmap.width;c.height=bitmap.height;
    const ctx=c.getContext("2d")!;ctx.drawImage(bitmap,0,0);
    const pixels=ctx.getImageData(Math.max(0,Math.floor(x)-4),Math.max(0,Math.floor(y)-8),9,17).data;
    let peak=0;for(let i=0;i<pixels.length;i+=4) peak=Math.max(peak,(pixels[i]!+pixels[i+1]!+pixels[i+2]!)/3);
    return peak;
  },{image:png.toString("base64"),x:px,y:py});
  expect(peak).toBeGreaterThan(20);
  await page.mouse.click(rect.x+px,rect.y+py);
  await expect.poll(()=>page.evaluate(()=>window.__stelluneLab!.snapshot()?.selected?.id)).toBe("Moon");
});
