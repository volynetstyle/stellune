import { writeFile } from "node:fs/promises";
import { test, expect } from "../fixtures/stellune";
import { LOCATIONS } from "../../src/astronomy/locations";

test("Human Wide is default, remains calibrated on resize and restores after zoom", async ({ page, stellune }) => {
  await stellune.open(true);
  const field = () => page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#sky-viewport")!;
    const vertical = window.__stelluneLab!.snapshot()!.fov;
    return { vertical, horizontal: 2*Math.atan(Math.tan(vertical*Math.PI/360)*canvas.clientWidth/canvas.clientHeight)*180/Math.PI };
  });
  const initial = await field();
  expect(initial.vertical).toBeLessThan(40);
  expect(await page.evaluate(()=>window.__stelluneLab!.snapshot()!.projection)).toBe("human-wide");
  await stellune.preset({ date:"2026-10-04T00:00:00Z",location:LOCATIONS[0]!,view:{azimuth:90,altitude:30,fov:4} });
  await page.setViewportSize({width:901,height:701});
  await expect.poll(async () => (await field()).vertical).toBeCloseTo(4,3);
  await page.getByRole("button",{name:"Human field of view",exact:true}).click();
  await expect.poll(async () => page.evaluate(()=>window.__stelluneLab!.snapshot()!.zoomed)).toBe(false);
  await page.setViewportSize({width:501,height:901});
  await expect.poll(async () => (await field()).vertical).toBeCloseTo(2*Math.atan(901/(2*(96/25.4)*600))*180/Math.PI,2);
});

test("Moon keeps its angular diameter and has no blue globe in eye mode", async ({ page, stellune }, testInfo) => {
  await stellune.open(true);
  const records = [];
  for (const scenario of [
    {name:"full-disc",date:"2026-10-26T21:00:00Z",fov:4,atmosphere:false},
    {name:"quarter-eye",date:"2026-10-04T00:00:00Z",fov:90,atmosphere:true},
    {name:"thin-crescent",date:"2026-10-09T03:00:00Z",fov:90,atmosphere:true},
  ]) {
    const base = { date:scenario.date,location:LOCATIONS[0]!,optics:"eye" as const,
      layers:{atmosphere:scenario.atmosphere,landscape:false,labels:false,constellations:false,grid:false,milkyWay:false} };
    await stellune.preset({...base,view:{azimuth:90,altitude:30,fov:scenario.fov}});
    const moon = await page.evaluate(() => window.__stelluneLab!.snapshot()!.bodies.find(body=>body.id==="Moon")!);
    await stellune.preset({...base,view:{azimuth:moon.azimuth,altitude:moon.altitude,fov:scenario.fov}});
    const canvas=page.locator("#sky-viewport");
    const png=await canvas.screenshot({scale:"css",path:testInfo.outputPath(`${scenario.name}.png`)});
    const measured=await page.evaluate(async ({image,angularRadius,fov}) => {
      const bitmap = new Image(); bitmap.src="data:image/png;base64,"+image; await bitmap.decode();
      const sample=document.createElement("canvas"); sample.width=bitmap.width;sample.height=bitmap.height;
      const context=sample.getContext("2d")!; context.drawImage(bitmap,0,0);
      const pixels=context.getImageData(0,0,sample.width,sample.height).data;
      const radius=Math.tan(angularRadius)*sample.height/(2*Math.tan(fov*Math.PI/360));
      const cx=Math.floor(sample.width/2),cy=Math.floor(sample.height/2);
      let min=Infinity,max=-Infinity,peak=0,halo=0,blue=0,count=0;
      const limit=Math.ceil(radius*6+5);
      for(let y=-limit;y<=limit;y++) for(let x=-limit;x<=limit;x++) {
        const offset=((cy+y)*sample.width+cx+x)*4;
        const r=pixels[offset]!,g=pixels[offset+1]!,b=pixels[offset+2]!;
        const light=(r+g+b)/3, distance=Math.hypot(x,y);
        if(distance<=radius+1) peak=Math.max(peak,light);
        if(light>140 && distance<radius+2) {min=Math.min(min,x);max=Math.max(max,x);}
        if(distance>radius*3+2 && distance<radius*6+4) {halo+=light;blue+=b-r;count++;}
      }
      return {expectedDiameter:radius*2,brightWidth:max-min+1,peak,halo:halo/count,blueExcess:blue/count};
    },{image:png.toString("base64"),angularRadius:moon.angularRadius,fov:scenario.fov});
    if(scenario.name==="full-disc") expect(Math.abs(measured.brightWidth-measured.expectedDiameter)).toBeLessThan(3);
    if(scenario.name==="quarter-eye") {
      expect(measured.halo).toBeLessThan(12);
      expect(Math.abs(measured.blueExcess)).toBeLessThan(3);
    }
    expect(measured.peak-measured.halo).toBeGreaterThan(10);
    records.push({scenario,moon,measured,adaptation:await page.evaluate(()=>window.__stelluneLab!.atmosphere())});
  }
  await writeFile(testInfo.outputPath("human-vision.json"),JSON.stringify(records,null,2));
});
