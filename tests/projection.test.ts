import test from "node:test";
import assert from "node:assert/strict";
import { compressAngle, expandAngle, createAngularProjection, DEFAULT_CALIBRATION, displayBoundary,
  fieldBoundary, projectDirection, unprojectDirection, projectionJacobian, validCalibration } from "../src/observation/projection.ts";
const rad=Math.PI/180;
const ray=(theta:number,phi:number)=>({x:Math.sin(theta)*Math.cos(phi),y:Math.sin(theta)*Math.sin(phi),z:-Math.cos(theta)});

test("wide field has exact centre, positive derivative and fills every rectangular edge",()=>{
  for(const [width,height] of [[1440,900],[390,844],[320,240],[3440,1440]]) {
    const p=createAngularProjection(width!,height!,DEFAULT_CALIBRATION);
    for(let i=0;i<360;i++) {
      const phi=i*rad,edge=displayBoundary(phi,p),maximum=fieldBoundary(phi);
      let previous=-1;
      for(let j=0;j<=100;j++) {
        const theta=maximum*j/100,rho=compressAngle(theta,p.exactRadius,maximum,edge);
        assert.ok(rho>previous);previous=rho;
        assert.ok(Math.abs(expandAngle(rho,p.exactRadius,maximum,edge)-theta)<1e-10);
        if(theta<=p.exactRadius) assert.equal(rho,theta);
      }
      const rim=projectDirection(ray(maximum,phi),p);
      assert.ok(rim.visible);
      assert.ok(Math.abs(Math.max(Math.abs(rim.x),Math.abs(rim.y))-1)<1e-10);
      const slope=(compressAngle(p.exactRadius+1e-8,p.exactRadius,maximum,edge)-p.exactRadius)/1e-8;
      assert.ok(Math.abs(slope-1)<1e-5);
    }
  }
});
test("forward and inverse agree across corners, off-axis eye positions and all modes",()=>{
  for(const mode of ["human-wide","true-scale","survey"] as const) {
    const p=createAngularProjection(1440,900,{...DEFAULT_CALIBRATION,eyeOffsetXMm:30,eyeOffsetYMm:-20},mode);
    for(let x=-1;x<=1;x+=.05) for(let y=-1;y<=1;y+=.05) {
      const screen=projectDirection(unprojectDirection(x,y,p),p);
      assert.ok(screen.visible);
      assert.ok(Math.abs(screen.x-x)<1e-10 && Math.abs(screen.y-y)<1e-10);
    }
  }
});
test("Moon central angular diameter is physical 1:1 and calibration responds to CSS size",()=>{
  const p=createAngularProjection(1440,900,DEFAULT_CALIBRATION);
  const a=.26*rad,left=projectDirection(ray(a,Math.PI),p),right=projectDirection(ray(a,0),p);
  const pixels=(right.x-left.x)*1440/2;
  const measured=2*Math.atan(pixels/(2*DEFAULT_CALIBRATION.pixelsPerMm*DEFAULT_CALIBRATION.eyeDistanceMm));
  assert.ok(Math.abs(measured-2*a)<1e-12);
  const doubled=createAngularProjection(2880,1800,{...DEFAULT_CALIBRATION,pixelsPerMm:DEFAULT_CALIBRATION.pixelsPerMm*2});
  assert.deepEqual(doubled,p);
  const far=createAngularProjection(1440,900,{...DEFAULT_CALIBRATION,eyeDistanceMm:1200});
  assert.ok(Math.abs(projectDirection(ray(a,0),far).x/right.x-2)<1e-12);
});
test("projection Jacobian is nonsingular throughout the visible field",()=>{
  const p=createAngularProjection(1440,900,DEFAULT_CALIBRATION);
  for(let i=0;i<360;i+=5) for(const fraction of [0,.1,.5,.9,.99]) {
    const phi=i*rad,j=projectionJacobian(ray(fieldBoundary(phi)*fraction,phi),p);
    assert.ok(j.every(Number.isFinite));
    assert.ok(Math.abs(j[0]*j[3]-j[1]*j[2])>1e-4);
  }
  assert.equal(validCalibration({...DEFAULT_CALIBRATION,eyeDistanceMm:NaN}),false);
  assert.throws(()=>createAngularProjection(0,900,DEFAULT_CALIBRATION));
});
