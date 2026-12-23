# How even is a clear sky: the left and right halves of AERONET's raw almucantars. Arguments: files of the raw sky service.
import sys,csv,collections,statistics as st
def pct(a,p): a=sorted(a); return a[min(len(a)-1,int(p*len(a)))]
for p in sys.argv[1:]:
    L=list(csv.reader(open(p,encoding='utf-8',errors='replace')))
    i=next(k for k,r in enumerate(L) if r and r[0]=='AERONET_Site'); h=L[i][11:]
    n=next(k for k in range(1,len(h)) if h[k]=='0.000000')  # the second half repeats the angles
    ang=[float(x) for x in h[:n]]; mid=ang.index(180.0)
    D=collections.defaultdict(list); G=collections.defaultdict(list); tot=kept=0
    for r in L[i+1:]:
        if len(r)<11+n: continue
        v=[float(x) if x else -999 for x in r[11:11+n]]
        R={}; Lf={}
        for k,(a,x) in enumerate(zip(ang,v)):
            if x<=0: continue
            if a>0 and a<180: R.setdefault(a,[]).append(x)
            if a<0 and a>-180: Lf.setdefault(-a,[]).append(x)
        q={a:200*(st.mean(R[a])-st.mean(Lf[a]))/(st.mean(R[a])+st.mean(Lf[a])) for a in R if a in Lf}
        tot+=1
        if len(q)<20 or pct([abs(x) for x in q.values()],.9)>20: continue
        kept+=1
        for a,d in q.items():
            D[(r[4],'3-6' if a<=6 else '7-30' if a<=30 else '35-160')].append(d)
        k6=[k for k,a in enumerate(ang) if a==6.0]
        if len(k6)>1 and v[k6[0]]>0 and v[k6[1]]>0: G[r[4]].append(200*(v[k6[1]]-v[k6[0]])/(v[k6[1]]+v[k6[0]]))
    print(p,'scans',tot,'kept',kept)
    for w in ('380','440','500','675'):
        print(' ',w,' | '.join('%s: med %.1f p95 %.1f bias %+.1f'%(b,pct([abs(x) for x in D[(w,b)]],.5),pct([abs(x) for x in D[(w,b)]],.95),st.mean(D[(w,b)])) for b in ('3-6','7-30','35-160') if D[(w,b)]),'| gain step at 6: med %.1f'%pct([abs(x) for x in G[w]],.5) if G[w] else '')
