"""Exact-rational synthesis for a deliberately restricted spherical projection family.

This module is a generator, NOT the certificate verifier. No third-party deps.
"""
from __future__ import annotations
import argparse
import json
from fractions import Fraction as Q
from pathlib import Path

CONTRACT = "stellune.projection.certified.v0.1"


def fraction(value):
    if isinstance(value, bool) or isinstance(value, float):
        raise ValueError("Pass rationals as strings or integers; JSON floats are not accepted")
    q = Q(value)
    return q


def fmt(x):
    x = Q(x)
    return str(x.numerator) if x.denominator == 1 else f"{x.numerator}/{x.denominator}"


def read_req(raw):
    names = ("half_fov_tan", "screen_radius", "min_central_gain",
             "min_nonradial_coefficient", "max_anisotropy", "max_ray_error_rad",
             "input_error_normalized")
    allowed = set(names) | {"max_inverse_steps"}
    if set(raw) != allowed:
        raise ValueError(f"Request keys mismatch; missing={set(names)-set(raw)}, unknown={set(raw)-allowed}")
    q = {k: fraction(raw[k]) for k in names}
    q["max_inverse_steps"] = raw["max_inverse_steps"]
    if type(q["max_inverse_steps"]) is not int or not 1 <= q["max_inverse_steps"] <= 512:
        raise ValueError("max_inverse_steps must be integer 1..512")
    if q["half_fov_tan"] <= 0 or q["screen_radius"] <= 0:
        raise ValueError("half_fov_tan and screen_radius must be positive")
    if q["min_central_gain"] <= 0 or q["min_nonradial_coefficient"] < 0:
        raise ValueError("invalid minimum parameter")
    if q["max_anisotropy"] < 1 or q["max_ray_error_rad"] <= 0 or q["input_error_normalized"] < 0:
        raise ValueError("invalid upper/error requirement")
    return q


def derived(q, a, eps, steps):
    t=q["half_fov_tan"]; R=q["screen_radius"]
    delta=10*eps
    k=((1+delta)/(1-delta))*((1+a)/(1-2*a))
    center=1+a
    # Largest possible singular-value bounds measured as planar distance per radian.
    sigma_lower=R*(1-delta)*(1-2*a)/(2*t)
    sigma_upper=R*(1+delta)*(1+a)*(1+t*t)/(2*t)
    # Two independent scalar bisections, with projection to the closed unit disk
    # between them. In exact arithmetic first midpoint error <= 2^-steps.
    # Second radial midpoint error <= 2^(-steps-1).
    algorithmic_error=2*t*(Q(1,2**steps)/(1-2*a)+Q(1,2**(steps+1)))
    input_error=2*t*q["input_error_normalized"]/((1-delta)*(1-2*a))
    return {
        "delta_derivative_bound":delta,
        "central_gain":center,
        "anisotropy_bound":k,
        "singular_lower_per_rad":sigma_lower,
        "singular_upper_per_rad":sigma_upper,
        "inverse_roundtrip_error_rad":algorithmic_error,
        "input_error_contribution_rad":input_error,
        "total_ray_error_rad":algorithmic_error+input_error,
        "inverse_screen_lipschitz_rad_per_screen_unit":2*t/(R*(1-delta)*(1-2*a)),
    }


def synthesize(raw):
    q=read_req(raw)
    a=q["min_central_gain"]-1
    eps=q["min_nonradial_coefficient"]
    if a < 0: a=Q(0)
    reasons=[]
    if a >= Q(1,2): reasons.append("GAIN_EXCEEDS_CLASS_MAXIMUM")
    if 10*eps >= 1: reasons.append("NONRADIAL_COEFFICIENT_EXCEEDS_CERTIFIED_CLASS")
    bound=None
    chosen_steps=None
    if not reasons:
        for n in range(1, q["max_inverse_steps"]+1):
            d=derived(q,a,eps,n)
            if d["anisotropy_bound"] <= q["max_anisotropy"] and d["total_ray_error_rad"] <= q["max_ray_error_rad"]:
                bound=d
                chosen_steps=n
                break
        if bound is None:
            reasons.append("CONSERVATIVE_DISTORTION_OR_RAY_BUDGET_UNSAT_IN_CLASS")
    base={"schema":CONTRACT, "requirements":{k:fmt(v) if isinstance(v,Q) else v for k,v in q.items()},
          "declared_class":"nonnegative_a_epsilon_exact_rational_sufficient_certificate"}
    if reasons:
        # UNSAT is for the stated *sufficiently certified* family, NOT all regular projections.
        return base|{"status":"UNSAT_IN_DECLARED_CERTIFICATE_CLASS","reasons":reasons,
                     "witness_min_parameters":{"a":fmt(a),"epsilon":fmt(eps)},
                     "limitations":["Does not rule out un-certified maps or other projection families."]}
    return base|{
        "status":"SAT_WITH_CERTIFICATE",
        "model":{"base":"normalized_stereographic","radial":"u*(1+a*(1-r2))",
                 "warp":"(x+epsilon*x*y*(1-r2), y)","a":fmt(a),"epsilon":fmt(eps),
                 "inverse_bisection_steps":chosen_steps},
        "certificate":{k:fmt(v) for k,v in bound.items()}|
           {"global_injective":True,"boundary_exact":True,"orientation_preserving":True,
            "valid_for":"exact-real-arithmetic only; executable float64/float32 error not included"}
    }


def main():
    p=argparse.ArgumentParser();p.add_argument("requirements");p.add_argument("-o","--output")
    a=p.parse_args(); result=synthesize(json.loads(Path(a.requirements).read_text()))
    s=json.dumps(result,ensure_ascii=False,indent=2,sort_keys=True)
    if a.output:Path(a.output).write_text(s+"\n",encoding="utf-8")
    else:print(s)

if __name__=="__main__":main()
