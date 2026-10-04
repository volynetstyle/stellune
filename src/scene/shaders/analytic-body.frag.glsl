varying vec2 uvCoord; uniform vec3 light; uniform float radiance; uniform float resolved;
uniform vec3 sourceCenter;uniform float sourceRadius;uniform vec3 observerCenter;
uniform vec4 blockers[__BLOCKER_CAPACITY__];uniform int blockerCount;
uniform float emissive;uniform float scatteringLaw;uniform sampler2D albedo;
uniform float hasAlbedo;uniform vec3 transmission;uniform vec3 color;uniform float poleAngle;
uniform sampler2D skyRadiance;uniform vec2 viewportSize;
float overlap(float r,float s,float d) {
  if(d>=r+s) return 0.0;
  if(d<=abs(r-s)) return 3.14159265*min(r,s)*min(r,s);
  float x=clamp((d*d+r*r-s*s)/(2.0*d*r),-1.0,1.0);
  float y=clamp((d*d+s*s-r*r)/(2.0*d*s),-1.0,1.0);
  return r*r*acos(x)+s*s*acos(y)-0.5*sqrt(max(0.0,(-d+r+s)*(d+r-s)*(d-r+s)*(d+r+s)));
}
float visibility(vec3 p) {
  vec3 s=sourceCenter-p;float sl=length(s);float r=asin(clamp(sourceRadius/sl,0.0,1.0));
  float v=1.0;
  for(int i=0;i<__BLOCKER_CAPACITY__;i++) {
    if(i>=blockerCount) break;
    vec3 b=blockers[i].xyz-p;float bl=length(b);
    if(bl>=sl || dot(s,b)<=0.0) continue;
    float q=asin(clamp(blockers[i].w/bl,0.0,1.0));
    float separation=atan(length(cross(s/sl,b/bl)),dot(s/sl,b/bl));
    v*=1.0-overlap(r,q,separation)/max(1.0e-12,3.14159265*r*r);
  }
  return clamp(v,0.0,1.0);
}
void main() {
  vec2 p=uvCoord*2.0-1.0;float d=dot(p,p);
  if(d>1.0) discard;
  vec3 n=vec3(p,sqrt(max(0.0,1.0-d)));
  float mu=max(0.0,dot(n,light));
  float reflected=mix(mu,mu/max(0.025,mu+n.z),scatteringLaw);
  float illumination=emissive>0.5 ? 1.0-0.35*(1.0-n.z) : reflected*visibility(n);
  // Generic line-of-sight sphere intersection; also covers solar occultation.
  vec3 viewing=observerCenter-n;float viewingLength=length(viewing);
  vec3 ray=viewing/viewingLength;
  for(int i=0;i<__BLOCKER_CAPACITY__;i++) {
    if(i>=blockerCount) break;
    vec3 b=blockers[i].xyz-n;float along=dot(b,ray);
    if(along>0.0 && along<viewingLength && length(cross(b,ray))<blockers[i].w) discard;
  }
  float ca=cos(poleAngle),sa=sin(poleAngle);
  vec3 mapN=vec3(ca*n.x-sa*n.y,sa*n.x+ca*n.y,n.z);
  vec2 surfaceUv=vec2(atan(mapN.x,mapN.z)/6.2831853+0.5,asin(mapN.y)/3.14159265+0.5);
  vec3 surface=hasAlbedo>0.5?texture2D(albedo,surfaceUv).rgb:color;
  // L_observed = L_atmosphere + T * L_surface. An unlit Moon must retain
  // atmospheric foreground radiance while blocking the stars behind it.
  vec3 foreground=texture2D(skyRadiance,gl_FragCoord.xy/viewportSize).rgb;
  gl_FragColor=vec4(foreground+surface*illumination*radiance*transmission,resolved);
}
