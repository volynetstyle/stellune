// Pixel integral in pixel area units. The caller supplies a unit sun vector.
// The test harness counts paths via the work record, stripped in fragment trials.
struct Work { path: u32, evaluations: u32 }
var<private> work: Work;

// Angle between two half-chord radii. Reduce the argument before the series
// so a vendor atan approximation cannot dominate narrow crescent differences.
fn circularSegment(lo:f32, hi:f32, h:f32) -> f32 {
  let zl = sqrt(max(0.0,(h-lo)*(h+lo)));
  let zh = sqrt(max(0.0,(h-hi)*(h+hi)));
  let diff = length(vec2f(hi-lo,zh-zl));
  let sum = length(vec2f(hi+lo,zh+zl));
  let t = diff/(2.0*h+sum);
  let u = t/(1.0+sqrt(1.0+t*t));
  let x = u*u;
  let delta = 8.0*u*(1.0-x*(1.0/3.0-x*(.2-x*(1.0/7.0-x*(1.0/9.0-x*(1.0/11.0-x/13.0))))));
  let sine = .5*diff*sum/(h*h);
  let d2 = delta*delta;
  let rem = select(delta-sine,delta*d2*(1.0/6.0-d2*(1.0/120.0-d2/5040.0)),delta<.45);
  return .5*(h*h*rem+sine*(h*(h-hi)+hi*(h-lo)+zl*zh));
}

fn discPixel(d:vec2f, r:f32, sun:vec3f) -> f32 {
  work = Work(0u,0u);
  let xy = vec2f(d.x,-d.y)/r;
  let e = .5/r;
  let near = max(abs(xy)-e,vec2f(0));
  let far = abs(xy)+e;
  let z2max = 1.0-dot(near,near);
  if (z2max<=0.0) { return 0.0; }
  let z2min = 1.0-dot(far,far);
  let z = sun.z*sqrt(max(vec2f(0),vec2f(z2min,z2max)));
  let l = dot(xy,sun.xy);
  let span = e*(abs(sun.x)+abs(sun.y));
  if (l+span+max(z.x,z.y)<=0.0) { return 0.0; }
  let rho = dot(xy,xy);
  if (z2min>2.0*e && l-span+min(z.x,z.y)>0.0) {
    work = Work(1u,1u);
    let height = sqrt(1.0-rho);
    return max(0.0,l+sun.z*(height-e*e*(2.0-rho)/(6.0*height*(1.0-rho))));
  }
  let s = length(sun.xy);
  let c = sun.z;
  let axis = select(vec2f(1,0),sun.xy/max(s,1e-12),s>1e-7);
  let perp = vec2f(-axis.y,axis.x);
  let v = dot(xy,perp);
  let extent = e*(abs(axis.x)+abs(axis.y));
  let middle = e*abs(abs(axis.x)-abs(axis.y));
  let first = max(-1.0,v-extent);
  let last = min(1.0,v+extent);
  if (last<=first) { return 0.0; }
  // Split at projected corners and at edge crossings of the limb u=h
  // and terminator u=-c*h. At most 4 + 2*4*2 = 20 cuts.
  var cuts: array<f32,20>;
  cuts[0]=first;
  cuts[1]=clamp(v-middle,first,last);
  cuts[2]=clamp(v+middle,first,last);
  cuts[3]=last;
  var count=4u;
  for(var k=0u;k<8u;k++) {
    let i=k&1u;
    let edge=xy[i]+select(-e,e,(k&2u)!=0u);
    let a=axis[i]*select(1.0,-c,k>=4u);
    let b=perp[i];
    let len2=a*a+b*b;
    if (len2<=edge*edge || len2<1e-16) { continue; }
    let root=sqrt(len2-edge*edge);
    for(var j=0u;j<2u;j++) {
      let sign=select(-1.0,1.0,j==1u);
      let cut=(b*edge+sign*a*root)/len2;
      if (a*edge-sign*b*root<=0.0 || cut<=first || cut>=last) { continue; }
      var pos=count;
      for(var m=0u;m<19u;m++) {
        if (pos==0u || cuts[pos-1u]<=cut) { break; }
        cuts[pos]=cuts[pos-1u];
        pos--;
      }
      cuts[pos]=cut;
      count++;
    }
  }
  work.path=select(2u,3u,count>6u || c < -.95);
  let nodes=array<f32,3>(.238619186,.661209386,.932469514);
  let weights=array<f32,3>(.467913935,.360761573,.171324492);
  // Many crossings split a chord into short intervals. Three nodes per
  // interval cap this case at 57, six per interval otherwise cap it at 60.
  let shortIntervals=count>=12u;
  let smallNodes=array<f32,3>(-.774596669,0.0,.774596669);
  let smallWeights=array<f32,3>(.555555556,.888888889,.555555556);
  var total=0.0;
  for(var k=1u;k<20u;k++) {
    if (k>=count) { break; }
    let width=cuts[k]-cuts[k-1u];
    if (width<=0.0) { continue; }
    for(var j=0u;j<6u;j++) {
      if (shortIntervals && j>=3u) { break; }
      work.evaluations++;
      let node=select(select(-1.0,1.0,j>=3u)*nodes[j%3u],smallNodes[j%3u],shortIntervals);
      let t=.5+.5*node;
      let w=cuts[k-1u]+width*t;
      let h=sqrt(max(0.0,(1.0-w)*(1.0+w)));
      if (h<=0.0) { continue; }
      var lo=-c*h;
      var hi=h;
      for(var i=0u;i<2u;i++) {
        if (abs(axis[i])<1e-7) { continue; }
        let mid=(xy[i]-perp[i]*w)/axis[i];
        let halfWidth=e/abs(axis[i]);
        lo=max(lo,mid-halfWidth);
        hi=min(hi,mid+halfWidth);
      }
      if (hi<=lo) { continue; }
      let value=.5*s*(hi-lo)*(hi+lo)+c*circularSegment(lo,hi,h);
      total+=.5*width*select(weights[j%3u],smallWeights[j%3u],shortIntervals)*max(0.0,value);
    }
  }
  return total*r*r;
}
