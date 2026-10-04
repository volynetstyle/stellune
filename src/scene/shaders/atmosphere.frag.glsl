void main() {
  gl_FragColor = vec4(skyRadiance(angularWorldRay(gl_FragCoord.xy/angularViewport*2.0-1.0)), 1.0);
}
