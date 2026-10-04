uniform sampler2D psf; uniform float opacity; uniform float pointWeight;varying float sourcePixelOmega;
varying vec3 color; varying float incomingFlux; varying float visible;
varying vec4 psfInverse;varying float psfNormalization;
void main() {
  if(visible<0.5) discard;
  vec2 centered=gl_PointCoord-0.5;
  centered.y=-centered.y;
  vec2 kernel=mat2(psfInverse.xy,psfInverse.zw)*centered+0.5;
  if(any(lessThan(kernel,vec2(0.0))) || any(greaterThan(kernel,vec2(1.0)))) discard;
  float density=texture2D(psf,kernel).r*psfNormalization;
  gl_FragColor=vec4(color*incomingFlux*density/max(1.0e-12,sourcePixelOmega)*opacity*pointWeight,1.0);
}
