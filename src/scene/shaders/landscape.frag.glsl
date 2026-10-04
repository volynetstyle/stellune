uniform sampler2D skyMeter;
uniform vec4 groundSun;
uniform vec4 groundMoon;
void main() {
  vec3 d=angularWorldRay(gl_FragCoord.xy/angularViewport*2.0-1.0);
  float az=atan(d.x,-d.z);
  float horizon=(0.32+0.55*sin(az*5.0)+0.32*sin(az*13.0)+0.1*sin(az*39.0))*0.0174532925;
  if(asin(clamp(d.y,-1.0,1.0))>horizon) discard;
  vec3 direct=groundSun.w*max(0.0,groundSun.y)*transportTransmission(groundSun.xyz)+
    groundMoon.w*max(0.0,groundMoon.y)*transportTransmission(groundMoon.xyz);
  vec3 irradiance = vec3(texture2D(skyMeter,vec2(0.5)).b) + direct;
  // Lambertian diffuse ground: L = reflectance * E / pi.
  gl_FragColor = vec4(vec3(0.042,0.051,0.0432)*irradiance/3.14159265,1.0);
}
