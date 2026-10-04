varying vec2 uvCoord; uniform sampler2D radiance; uniform float exposure; uniform float photopic;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
void main(){
  vec3 light=max(vec3(0.0),texture2D(radiance,uvCoord).rgb);
  // Approximate mesopic desaturation, deliberately separate from radiometry.
  float luminance=dot(light,vec3(0.2126,0.7152,0.0722));
  light=mix(vec3(luminance)*vec3(0.92,0.98,1.08),light,photopic);
  vec3 mapped=aces(light*exposure);
  vec3 srgb=mix(mapped*12.92,1.055*pow(mapped,vec3(1.0/2.4))-0.055,step(vec3(0.0031308),mapped));
  gl_FragColor=vec4(srgb,1.0);
}
