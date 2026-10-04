uniform vec4 diskBounds;
void main(){gl_Position=vec4(diskBounds.xy+position.xy*diskBounds.zw,0.0,1.0);}
