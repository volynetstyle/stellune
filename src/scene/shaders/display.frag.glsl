varying vec2 uvCoord; uniform sampler2D radiance; uniform sampler2D exposureState; uniform float eyeVision;
uniform float quantizationSteps;
uniform vec3 displayLuminance; // peak, black, reflected ambient in cd/m²
uniform float displayGlare;
uniform vec4 glareSources[2]; // world direction, attenuated irradiance
uniform vec2 glareSolidAngles;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
void main(){
  vec3 light=max(vec3(0.0),texture2D(radiance,uvCoord).rgb);
  vec4 metering=texture2D(exposureState,vec2(0.5));
  float exposure=metering.r;
  // Bright discs still stimulate cones against a dark sky. Apply perception
  // once here, using local luminance as well as the observer's adaptation.
  float luminance=dot(light,vec3(0.2126,0.7152,0.0722));
  float localVision=clamp((log(max(luminance*683.0,1.0e-10))/log(10.0)+2.0)/2.6,0.0,1.0);
  localVision=localVision*localVision*(3.0-2.0*localVision);
  float photopic=eyeVision > 0.5 ? max(metering.g,localVision) : 1.0;
  // Engineering peripheral response uses original sky eccentricity, not monitor angle.
  vec3 virtualRay=angularViewRay(uvCoord*2.0-1.0);
  float eccentricity=atan(length(virtualRay.xy),-virtualRay.z);
  float peripheral=angularMode>0.5 && angularMode<1.5 && eyeVision>0.5 ? smoothstep(displayGeometry.w,1.658062789,eccentricity):0.0;
  photopic*=1.0-0.75*peripheral;
  vec2 texel=1.0/angularViewport;
  vec3 neighbourhood=(texture2D(radiance,uvCoord+vec2(texel.x,0.0)).rgb+texture2D(radiance,uvCoord-vec2(texel.x,0.0)).rgb+texture2D(radiance,uvCoord+vec2(0.0,texel.y)).rgb+texture2D(radiance,uvCoord-vec2(0.0,texel.y)).rgb)*0.25;
  light=mix(light,neighbourhood,0.55*peripheral);
  luminance=dot(light,vec3(0.2126,0.7152,0.0722));
  float boundary=fieldEdge(normalize(virtualRay.xy+vec2(1.0e-12)));
  float edgeFade=1.0-0.65*smoothstep(0.82,1.0,eccentricity/boundary)*peripheral;
  light*=edgeFade;
  luminance*=edgeFade;
  // Approximate rod response supplies the Purkinje shift before colour loss.
  float scotopic=max(0.0,dot(light,vec3(-0.702,1.039,0.433)));
  light=mix(vec3(scotopic),light,photopic);
  vec3 mapped=aces(light*exposure);
  float peak=max(40.0,displayLuminance.x);
  float black=max(0.0,displayLuminance.y+displayLuminance.z);
  vec3 worldRay=angularWorldRay(uvCoord*2.0-1.0);
  float compensation=0.0;
  if(displayGlare>0.5 && eyeVision>0.5) {
    for(int source=0;source<2;source++) {
      float omega=source==0?glareSolidAngles.x:glareSolidAngles.y;
      vec4 s=glareSources[source];
      float target=s.w*683.0/max(omega,1.0e-10);
      float deficit=max(0.0,target-peak);
      float angle=atan(length(cross(worldRay,s.xyz)),dot(worldRay,s.xyz));
      float width=0.002;
      // Normalized angular kernel belongs solely to display compensation.
      float kernel=1.0/(6.2831853*width*width*pow(1.0+angle*angle/(width*width),1.5));
      compensation+=omega*log(1.0+deficit/peak)*kernel;
    }
  }
  mapped+=vec3(compensation*0.015*min(1.0,200.0/peak)*(1.0-0.9*metering.g));
  // Explicit inverse display black/ambient floor. Hardware transfer remains
  // sRGB; specifying peak luminance never claims browser HDR/PQ support.
  mapped=clamp((mapped*peak-black)/max(1.0,peak-black),0.0,1.0);
  vec3 srgb=mix(mapped*12.92,1.055*pow(mapped,vec3(1.0/2.4))-0.055,step(vec3(0.0031308),mapped));
  // Screen-fixed sub-LSB noise removes 8-bit gradient bands without temporal
  // shimmer. Never seed this from time, sky coordinates or the camera position.
  float noise=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))-0.5;
  srgb+=noise/max(quantizationSteps,1.0);
  gl_FragColor=vec4(clamp(srgb,0.0,1.0),1.0);
}
