uniform float angularMode;
uniform vec4 displayGeometry; // half width/height, eye distance, exact radius (mm/rad)
uniform vec2 eyeOffset;
uniform vec2 angularViewport;
uniform mat3 skyViewRotation;
uniform mat3 skyWorldRotation;
float fieldEdge(vec2 a) {
  return inversesqrt(pow(a.x/1.658062789,2.0)+pow(a.y/(a.y>=0.0?1.047197551:1.308996939),2.0));
}
float screenEdge(vec2 a) {
  vec2 r=(displayGeometry.xy-sign(a)*eyeOffset)/max(abs(a),vec2(1.0e-8));
  return atan(min(r.x,r.y)/displayGeometry.z);
}
float angularForward(float theta,vec2 a) {
  if(angularMode<0.5) return theta;
  float edge=screenEdge(a);
  float maximum=angularMode>1.5?1.745329252:max(fieldEdge(a),edge);
  if(angularMode>1.5) return theta/maximum*edge;
  float exact=displayGeometry.w;
  if(theta<=exact) return theta;
  float k=1.0/(edge-exact)-1.0/(maximum-exact);
  float x=theta-exact;
  return exact+x/(1.0+k*x);
}
vec3 angularNdc(vec3 v) {
  v=normalize(v);
  float radial=length(v.xy);
  vec2 a=radial>1.0e-7?v.xy/radial:vec2(1.0,0.0);
  float theta=atan(radial,-v.z);
  float rho=angularForward(theta,a);
  vec2 xy=(eyeOffset+displayGeometry.z*tan(rho)*a)/displayGeometry.xy;
  float maximum=angularMode>1.5?1.745329252:max(fieldEdge(a),screenEdge(a));
  float visible=(angularMode<0.5?step(0.000001,-v.z):step(theta,maximum));
  return vec3(xy,visible);
}
vec4 angularPosition(vec3 world) {
  vec3 ndc=angularNdc(skyViewRotation*world);
  return vec4(ndc.xy,ndc.z>0.5?0.0:2.0,1.0);
}
vec3 angularViewRay(vec2 ndc) {
  vec2 xy=ndc*displayGeometry.xy-eyeOffset;
  float r=length(xy);
  vec2 a=r>1.0e-7?xy/r:vec2(1.0,0.0);
  float rho=atan(r/displayGeometry.z);
  float theta=rho;
  if(angularMode>0.5) {
    float edge=screenEdge(a);
    float maximum=angularMode>1.5?1.745329252:max(fieldEdge(a),edge);
    if(angularMode>1.5) theta=rho/edge*maximum;
    else if(rho>displayGeometry.w) {
      float k=1.0/(edge-displayGeometry.w)-1.0/(maximum-displayGeometry.w);
      float y=rho-displayGeometry.w;
      theta=displayGeometry.w+y/(1.0-k*y);
    }
  }
  return vec3(sin(theta)*a,-cos(theta));
}
vec3 angularWorldRay(vec2 ndc) { return skyWorldRotation*angularViewRay(ndc); }
// Columns are NDC change per radian along an orthonormal sky tangent basis.
mat2 angularJacobian(vec3 v) {
  v=normalize(v);
  vec3 t=normalize(cross(v,abs(v.y)<0.9?vec3(0.0,1.0,0.0):vec3(1.0,0.0,0.0)));
  vec3 b=cross(v,t);
  float e=0.0005;
  return mat2((angularNdc(v+e*t).xy-angularNdc(v-e*t).xy)/(2.0*e),
    (angularNdc(v+e*b).xy-angularNdc(v-e*b).xy)/(2.0*e));
}
