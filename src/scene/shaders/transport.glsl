// Shared physical propagation for sky, stars, discs, galaxy and ground lighting.
// Three wavelength samples approximate spectral transport at 620/550/450 nm.
uniform float transportEnabled;
uniform vec3 transportRayleigh;
uniform vec3 transportAerosol;
uniform vec3 transportGas;
uniform vec2 transportAerosolProperties; // single-scattering albedo, HG g
uniform vec4 transportClouds[3]; // base m, thickness m, cover, vertical optical depth
uniform vec2 transportWindOffset; // metres, local east/south; advected in simulation time
const float LIGHT_PI=3.141592653589793;
float transportAirMass(float mu) {
  float altitude=asin(clamp(mu,0.0,1.0))*57.295779513;
  return 1.0/(max(0.0,mu)+0.50572*pow(altitude+6.07995,-1.6364));
}
float transportRayleighPhase(float cosine) { return 3.0*(1.0+cosine*cosine)/(16.0*LIGHT_PI); }
float transportHg(float cosine,float g) {
  return (1.0-g*g)/(4.0*LIGHT_PI*pow(max(0.0001,1.0+g*g-2.0*g*cosine),1.5));
}
float cloudHash(vec3 p) {
  p=fract(mod(p,128.0)*0.1031); p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float cloudNoise(vec3 p) {
  vec3 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(cloudHash(i),cloudHash(i+vec3(1,0,0)),f.x),
    mix(cloudHash(i+vec3(0,1,0)),cloudHash(i+vec3(1,1,0)),f.x),f.y),
    mix(mix(cloudHash(i+vec3(0,0,1)),cloudHash(i+vec3(1,0,1)),f.x),
    mix(cloudHash(i+vec3(0,1,1)),cloudHash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float cloudShellDistance(float mu,float h) {
  // Spherical Earth shell intersection; stable at zenith and horizon.
  float r=6371000.0, rh=r*max(0.0,mu), q=h*(2.0*r+h);
  return q/(sqrt(rh*rh+q)+rh);
}
float cloudOpticalDepth(vec3 direction) {
  if(transportEnabled<0.5) return 0.0;
  float total=0.0;
  for(int layer=0;layer<3;layer++) {
    vec4 c=transportClouds[layer];
    if(c.z<=0.0) continue;
    float lo=cloudShellDistance(direction.y,c.x),hi=cloudShellDistance(direction.y,c.x+c.y);
    float scale=1200.0+float(layer)*2000.0;
    float threshold=clamp(0.5+0.17*log(max(0.001,1.0-c.z)/max(0.001,c.z)),0.0,1.0);
    float density=0.0;
    for(int stepIndex=0;stepIndex<3;stepIndex++) {
      float f=(float(stepIndex)+0.5)/3.0;
      vec3 position=direction*mix(lo,hi,f);
      vec3 coordinate=vec3((position.xz-transportWindOffset)/scale,f*1.5+float(layer)*19.0);
      float occupied=c.z>0.999 ? 1.0 : smoothstep(threshold-0.07,threshold+0.07,cloudNoise(coordinate));
      density+=occupied*sin(f*LIGHT_PI)*1.5;
    }
    total+=c.w*density/3.0*(hi-lo)/c.y;
  }
  return min(total,80.0);
}
vec3 transportTransmission(vec3 direction) {
  if(transportEnabled<0.5) return vec3(1.0);
  if(direction.y<0.0) return vec3(0.0);
  vec3 tau=(transportRayleigh+transportAerosol+transportGas)*transportAirMass(direction.y);
  return exp(-tau-vec3(cloudOpticalDepth(direction)));
}
vec3 columnIntegral(vec3 a,vec3 b) {
  vec3 delta=a-b;
  vec3 result=(exp(-b)-exp(-a))/(sign(delta)*max(abs(delta),vec3(0.00001))+vec3(1.0e-20));
  return mix(exp(-(a+b)*0.5),result,step(vec3(0.00001),abs(delta)));
}
vec3 sourceSingleScattering(vec3 view,vec3 source,float irradiance) {
  if(transportEnabled<0.5 || source.y<0.0 || irradiance<=0.0) return vec3(0.0);
  float cosine=clamp(dot(view,source),-1.0,1.0);
  float vm=transportAirMass(view.y),sm=transportAirMass(source.y);
  vec3 tau=transportRayleigh+transportAerosol+transportGas;
  vec3 phase=transportRayleigh*transportRayleighPhase(cosine)+
    transportAerosol*transportAerosolProperties.x*transportHg(cosine,transportAerosolProperties.y);
  return irradiance*phase*vm*columnIntegral(tau*vm,tau*sm);
}
float cloudDiffuseFraction(float tau) {
  // Energy-bounded two-stream closure, SSA=.999 and g=.85.
  return clamp((exp(-sqrt(3.0*0.001*(1.0-0.999*0.85))*tau)-exp(-tau))*0.999,0.0,1.0-exp(-tau));
}
vec3 transportedSource(vec3 view,vec3 source,float irradiance,float cloudTau) {
  vec3 single=sourceSingleScattering(view,source,irradiance)*exp(-cloudTau);
  // Multiple scattering within the local cloud column. Incident flux and the
  // removed direct fraction bound this Lambertian diffuse source term.
  vec3 incident=irradiance*max(0.0,source.y)*exp(-0.5*(transportRayleigh+transportAerosol+transportGas)*transportAirMass(source.y));
  return single+incident*cloudDiffuseFraction(cloudTau)/LIGHT_PI;
}
