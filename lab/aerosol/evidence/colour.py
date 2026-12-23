# What an error of an instrument means in u'v'. No model of the sky: a stand-in spectrum of a blue and of a pale sky.
import math,random
g=lambda x,m,a,b: math.exp(-.5*((x-m)*(a if x<m else b))**2)
X=lambda l:.362*g(l,442,.0624,.0374)+1.056*g(l,599.8,.0264,.0323)-.065*g(l,501.1,.0490,.0382)
Y=lambda l:.821*g(l,568.8,.0213,.0247)+.286*g(l,530.9,.0613,.0322)
Z=lambda l:1.217*g(l,437,.0845,.0278)+.681*g(l,459,.0385,.0725)
W=range(380,781,5)
def uv(f):
    x,y,z=(sum(c(l)*f(l) for l in W) for c in (X,Y,Z)); d=x+15*y+3*z; return 4*x/d,9*y/d
D=lambda a,b: math.dist(uv(a),uv(b))
pl=lambda l:(l/550)**-5/(math.exp(14388/(l*5.778))-1)
o3=lambda l,m:math.exp(-m*.04*math.exp(-.5*((l-600)/38)**2))
for name,p in (('blue sky, slope -4',4),('pale sky, slope -1.5',1.5),('aureole, slope -0.8',.8)):
    s=lambda l:pl(l)*(l/550)**-p
    tilt=lambda e:(lambda l:s(l)*(1+e*(l-557.5)/235))
    t=.004/D(s,tilt(.01))
    random.seed(1); R=[]
    for _ in range(400):
        e=[random.gauss(0,.05) for _ in range(16)]; R.append(D(s,lambda l:s(l)*(1+e[min(15,(l-380)//25)])))
    R.sort()
    def ch(sm):
        n=(380,440,500,675)
        def f(l):
            i=0 if l<440 else 1 if l<500 else 2
            a,b=n[i],n[i+1]; k=math.log(l/a)/math.log(b/a); return math.exp((1-k)*math.log(sm(a))+k*math.log(sm(b)))
        return f
    so=lambda l:s(l)*o3(l,1); so5=lambda l:s(l)*o3(l,5)
    print('%s: tilt 440->675 giving .004 = %.1f %%; a 3 %% tilt = %.4f; 5 %% independent per 25 nm band: median %.4f p95 %.4f; 4 channels instead of a spectrum: airmass 1 %.4f, 5 %.4f'%(name,t,D(s,tilt(.03)),R[200],R[380],D(so,ch(so)),D(so5,ch(so5))))
print('AOD error of .01/m as a relative error of light scattered once by aerosol:')
for tau in (.03,.05,.08,.15,.3): print('  aod %.2f: '%tau,' '.join('m=%g %.1f %%'%(m,100*.01/m/tau) for m in (1,2,4)))
