"""Gate 3 by arithmetic: does a dim disc ever grow lighter as its light falls? Synthetic, as local.py.

Run:  <venv>/python -I lab/display/sweep.py <folder of local.py> <sigma> <p> [magnified]
"""
import sys,numpy as np,io,contextlib
src=open(sys.argv[1]+'/local.py',encoding='utf-8').read().split('rows = []')[0]
g={'__file__':sys.argv[1]+'/local.py'}
with contextlib.redirect_stdout(io.StringIO()): exec(src,g)
key=g['key']; s,p=float(sys.argv[2]),float(sys.argv[3])
base,on,step=g['disc'](0.26 if len(sys.argv)<5 else 5,1.0,0.0)
ex=np.linspace(0,5,41)
Fs=[(L:=base*3000*10**-e+0.03, g['place'](L,step,s,p,True)) for e in ex]
for c in (1.5,2,3):
    y=np.array([g['shown'](L,F,0.03,4.0,c)[on].mean() for L,F in Fs]); up=y[1:]/y[:-1]-1
    i=int(up.argmax()); print(f"sigma {s} p {p} c {c}: worst step {up[i]:+.4f} at light {3000*10**-ex[i+1]:.3g}, code {g['code'](y[i]):.1f}->{g['code'](y[i+1]):.1f}; at 0.1: over sky {y[-5]/0.0693:.2f}")
