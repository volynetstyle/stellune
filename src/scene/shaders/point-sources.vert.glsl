attribute float flux; attribute vec3 sourceColor; attribute float magnitude;
uniform float psfSize; uniform float limitingMagnitude; uniform float atmosphere;
uniform float ground; uniform float simulationTime;uniform float refraction;uniform float scintillation;
uniform float pixelOmega;varying float sourcePixelOmega;
uniform float maxPointSize;
uniform float psfFwhm;
uniform vec3 opticalDepth;
varying vec4 psfInverse;varying float psfNormalization;
varying vec3 color; varying float incomingFlux; varying float visible;
void main() {
  vec3 p=(modelMatrix*vec4(position,1.0)).xyz;
  float alt=asin(clamp(normalize(p).y,-1.0,1.0))*57.2957795;
  // Bennett refraction: a propagation operation on the observed direction.
  if(atmosphere*refraction>0.5 && alt>-1.0 && alt<89.9) {
    float refr=1.02/(60.0*tan((alt+10.3/(alt+5.11))*0.0174533));
    float a=(alt+refr)*0.0174533;
    float az=atan(p.x,-p.z); float r=length(p);
    p=vec3(sin(az)*cos(a),sin(a),-cos(az)*cos(a))*r;
    alt+=refr;
  }
  float air=1.0/(max(0.0,sin(alt*0.0174533))+0.50572*pow(max(0.1,alt+6.07995),-1.6364));
  air=clamp(air,1.0,40.0);
  vec3 transmission=transportTransmission(normalize(p));
  float extinction=-2.5*log(max(0.0001,dot(transmission,vec3(0.2126,0.7152,0.0722))))/log(10.0);
  visible=step(magnitude+extinction,limitingMagnitude)*(ground>0.5 ? step(0.0,alt) : 1.0);
  float scint=1.0+0.035*scintillation*atmosphere*min(3.0,air)*sin(simulationTime*3.2+position.x*0.02)*sin(simulationTime*5.7+position.z*0.03);
  color=sourceColor*transmission;
  incomingFlux=flux*scint;
  vec3 viewPosition=skyViewRotation*p;
  vec3 ndc=angularNdc(viewPosition);
  vec2 physical=ndc.xy*displayGeometry.xy-eyeOffset;
  float cosView=displayGeometry.z/length(vec3(physical,displayGeometry.z));
  sourcePixelOmega=pixelOmega*cosView*cosView*cosView;
  mat2 j=angularJacobian(viewPosition);
  mat2 transform=mat2(j[0]*angularViewport*0.5,j[1]*angularViewport*0.5);
  float centralScale=angularViewport.y*displayGeometry.z/(2.0*displayGeometry.y);
  transform/=centralScale;
  // Diagonalize J J^T. One pixel is the display's minimum resolved PSF width.
  float cxx=transform[0].x*transform[0].x+transform[1].x*transform[1].x;
  float cyy=transform[0].y*transform[0].y+transform[1].y*transform[1].y;
  float cxy=transform[0].x*transform[0].y+transform[1].x*transform[1].y;
  float delta=sqrt(max(0.0,(cxx-cyy)*(cxx-cyy)+4.0*cxy*cxy));
  vec2 sigma=sqrt(max(vec2(1.0/(psfFwhm*psfFwhm)),vec2(cxx+cyy+delta,cxx+cyy-delta)*0.5));
  float orientation=0.5*atan(2.0*cxy,cxx-cyy+1.0e-12);
  vec2 axis=vec2(cos(orientation),sin(orientation));
  transform=mat2(axis*sigma.x,vec2(-axis.y,axis.x)*sigma.y);
  float extent=max(abs(transform[0].x)+abs(transform[1].x),abs(transform[0].y)+abs(transform[1].y));
  float size=min(maxPointSize,max(1.0,psfSize*extent));
  transform*=size/max(1.0,psfSize*extent);
  float det=transform[0].x*transform[1].y-transform[1].x*transform[0].y;
  mat2 inverseTransform=mat2(transform[1].y,-transform[0].y,-transform[1].x,transform[0].x)/max(abs(det),1.0e-6)*sign(det);
  psfInverse=vec4(inverseTransform[0],inverseTransform[1])*size/psfSize;
  psfNormalization=1.0/max(abs(det),1.0e-6);
  gl_PointSize=size;
  gl_Position=vec4(ndc.xy,ndc.z>0.5?0.0:2.0,1.0);
  if(visible<0.5) gl_Position=vec4(2.0,2.0,2.0,1.0);
}
