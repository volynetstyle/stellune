"""Independent exact-rational proof checker for the v0.1 certificate schema.

Checks a narrow theorem instantiation; does not execute generated code and
is independent from synthesizer.py/runtime.py. No third-party dependencies.
"""
from __future__ import annotations
import argparse
import json
from fractions import Fraction as Q
from pathlib import Path

SCHEMA="stellune.projection.certified.v0.1"
REQ=("half_fov_tan","screen_radius","min_central_gain", "min_nonradial_coefficient",
     "max_anisotropy","max_ray_error_rad","input_error_normalized")


def frac(x):
    if type(x) is not str: raise ValueError("Canonical rational string required")
    q=Q(x)
    if str(q)!=x:raise ValueError(f"Noncanonical rational: {x!r}")
    return q


def check(c, trusted_requirements=None):
    if type(c) is not dict or c.get("schema")!=SCHEMA:
        raise ValueError("Invalid schema")
    q=c.get("requirements")
    if not isinstance(q,dict) or set(q)!=set(REQ)|{"max_inverse_steps"}:
        raise ValueError("Invalid requirements")
    if trusted_requirements is not None:
        if set(trusted_requirements) != set(REQ)|{"max_inverse_steps"}:
            raise ValueError("Trusted requirements keys differ")
        for name in REQ:
            value=trusted_requirements[name]
            if type(value) not in (str,int) or Q(value)!=frac(q[name]):
                raise ValueError(f"Certificate does not match trusted requirement: {name}")
        if trusted_requirements["max_inverse_steps"]!=q["max_inverse_steps"]:
            raise ValueError("Certificate does not match trusted iteration budget")
    v={k:frac(q[k]) for k in REQ}
    nmax=q["max_inverse_steps"]
    if type(nmax) is not int or not 1<=nmax<=512:raise ValueError("invalid nmax")
    t=v["half_fov_tan"];R=v["screen_radius"]
    gain=v["min_central_gain"];e0=v["min_nonradial_coefficient"]
    kmax=v["max_anisotropy"]; tol=v["max_ray_error_rad"];pixel=v["input_error_normalized"]
    if not(t>0 and R>0 and gain>0 and e0>=0 and kmax>=1 and tol>0 and pixel>=0):
        raise ValueError("invalid requirements")
    if c.get("declared_class")!="nonnegative_a_epsilon_exact_rational_sufficient_certificate":
        raise ValueError("Unexpected declared class")
    a=max(Q(0),gain-1); eps=e0
    if c.get("status")=="UNSAT_IN_DECLARED_CERTIFICATE_CLASS":
        # Check that in the restricted, conservatively certified family
        # no a>=min or eps>=min can pass every bound, even at nmax.
        failure=a>=Q(1,2) or 10*eps>=1
        if not failure:
            delta=10*eps
            k=((1+delta)/(1-delta))*((1+a)/(1-2*a))
            err=2*t*(Q(1,2**nmax)/(1-2*a)+Q(1,2**(nmax+1))) + 2*t*pixel/((1-delta)*(1-2*a))
            failure= k>kmax or err>tol
        if not failure:raise ValueError("Spurious UNSAT certificate")
        if c.get("witness_min_parameters")!={"a":str(a),"epsilon":str(eps)}:
            raise ValueError("Unexpected min-parameter witness")
        return {"valid":True,"status":"UNSAT_IN_DECLARED_CERTIFICATE_CLASS"}
    if c.get("status")!="SAT_WITH_CERTIFICATE":raise ValueError("Unexpected status")
    model=c.get("model")
    expected_model={"base":"normalized_stereographic","radial":"u*(1+a*(1-r2))",
          "warp":"(x+epsilon*x*y*(1-r2), y)","a":str(a),"epsilon":str(eps)}
    if not isinstance(model,dict) or any(model.get(k)!=value for k,value in expected_model.items()):
        raise ValueError("Model formula or parameters differ from theorem")
    n=model.get("inverse_bisection_steps")
    if type(n) is not int or not 1<=n<=nmax:raise ValueError("invalid iterations")
    if a>=Q(1,2) or eps<0 or 10*eps>=1:raise ValueError("out of class")

    # Recompute exact derivative coefficient L1 bound of v(x,y):
    # epsilon * (xy - x^3y - xy^3, 0). Polynomial is sparse map (i,j)->coeff.
    vx={(1,1):eps,(3,1):-eps,(1,3):-eps}
    dx=sum(abs(i*coeff) for (i,j),coeff in vx.items())
    dy=sum(abs(j*coeff) for (i,j),coeff in vx.items())
    delta=dx+dy # ||Dv||_2 <= ||Dv||_F <= |dx_v|+|dy_v| <= this L1
    if delta != 10*eps or delta >=1:raise ValueError("derivative coefficient bound failed")
    derived={
        "delta_derivative_bound":delta,
        "central_gain":1+a,
        "anisotropy_bound":((1+delta)/(1-delta))*((1+a)/(1-2*a)),
        "singular_lower_per_rad":R*(1-delta)*(1-2*a)/(2*t),
        "singular_upper_per_rad":R*(1+delta)*(1+a)*(1+t*t)/(2*t),
        "inverse_roundtrip_error_rad":2*t*(Q(1,2**n)/(1-2*a)+Q(1,2**(n+1))),
        "input_error_contribution_rad":2*t*pixel/((1-delta)*(1-2*a)),
        "inverse_screen_lipschitz_rad_per_screen_unit":2*t/(R*(1-delta)*(1-2*a)),
    }
    derived["total_ray_error_rad"]=derived["inverse_roundtrip_error_rad"]+derived["input_error_contribution_rad"]
    cert=c.get("certificate")
    if not isinstance(cert,dict):raise ValueError("missing certificate")
    if set(cert)!=set(derived)|{"global_injective","boundary_exact","orientation_preserving","valid_for"}:
        raise ValueError("unexpected certificate fields")
    for key,value in derived.items():
        if frac(cert[key])!=value:raise ValueError(f"Forged/incorrect {key}")
    if not(cert["global_injective"] is True and cert["boundary_exact"] is True and cert["orientation_preserving"] is True):
        raise ValueError("incorrect qualitative flag")
    if cert["valid_for"]!="exact-real-arithmetic only; executable float64/float32 error not included":
        raise ValueError("scope altered")
    if derived["central_gain"]<gain or eps<e0 or derived["anisotropy_bound"]>kmax or derived["total_ray_error_rad"]>tol:
        raise ValueError("Requirements not met")
    # Minimality under the exact restricted family and monotone bound:
    for m in range(1,n):
        err=2*t*(Q(1,2**m)/(1-2*a)+Q(1,2**(m+1)))+derived["input_error_contribution_rad"]
        if err<=tol:raise ValueError("not minimum solver steps")
    return {"valid":True,"status":"SAT_WITH_CERTIFICATE","verified_iterations":n,
            "meaning":"Mathematical certificate checked using exact rational arithmetic"}


def main():
    p=argparse.ArgumentParser();p.add_argument("certificate");p.add_argument("--requirements",help="Independent trusted original requirements file");z=p.parse_args()
    result=check(json.loads(Path(z.certificate).read_text()), json.loads(Path(z.requirements).read_text()) if z.requirements else None)
    print(json.dumps(result,indent=2))

if __name__=="__main__":main()
