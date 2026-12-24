"""The far field without a division by the sine, checked in 80 digits against its definition.

pi = m d(m,0) / sin, tau = d' (m,0), both of order n, with d as `wigner(a, b)` of the solver has it. Claim, at every angle:
    tau - pi = s sqrt(n (n + 1)) d(m, -1),     tau + pi = -s sqrt(n (n + 1)) d(m, 1)       (s is found below, not assumed)
and at 0 and 180 degrees d is 0 or +-1, so that nothing has to go to a limit.
"""
from decimal import Decimal as D, getcontext
from math import factorial
getcontext().prec = 80
PI = D("3.14159265358979323846264338327950288419716939937510582097494459230781640628620899862803482534211706798")

def trig(v):
    s, t, k = D(0), D(1), 0
    c = D(0)
    while abs(t) > D(10) ** -90 or k < 4:
        if k % 4 == 0: c += t
        elif k % 4 == 1: s += t
        elif k % 4 == 2: c -= t
        else: s -= t
        k += 1; t = t * v / k
    return c, s

def terms(n, a, b):
    """d^n_(a b) as a sum of f C^p S^q, C and S being cosine and sine of half the angle; of its lowest order positive for b >= a, as in
    the solver (compared with a copy of its `wigner` below)."""
    f = (D(factorial(n + a)) * factorial(n - a) * factorial(n + b) * factorial(n - b)).sqrt()
    out = []
    for k in range(max(0, b - a), min(n + b, n - a) + 1):
        q = factorial(n + b - k) * factorial(k) * factorial(a - b + k) * factorial(n - a - k)
        out.append(((-1) ** (a - b + k) * f / q, 2 * n + b - a - 2 * k, a - b + 2 * k))
    return out

def power(v, k): return D(1) if k == 0 else v**k
def value(t, c, s): return sum((f * power(c, p) * power(s, q) for f, p, q in t), D(0))
def slope(t, c, s): return sum((f * ((-D(p) / 2 * power(c, p - 1) * power(s, q + 1) if p else 0) + (D(q) / 2 * power(c, p + 1) * power(s, q - 1) if q else 0)) for f, p, q in t), D(0))

def wigner(a, b, x, n):
    """The solver's recurrence, in 80 digits."""
    s = max(abs(a), abs(b))
    if n < s: return D(0)
    p, q = abs(a - b), abs(a + b)
    now = (1 if b >= a or p % 2 == 0 else -1) * (D(factorial(2 * s)) / factorial(p) / factorial(q)).sqrt() / D(2) ** s * power((1 - x).sqrt(), p) * power((1 + x).sqrt(), q)
    old = D(0)
    for k in range(s, n):
        u, v = k, k + 1
        new = x * now if k == 0 else ((2 * u + 1) * (u * v * x - a * b) * now - (v * D((u * u - a * a) * (u * u - b * b)).sqrt() * old if k > s else 0)) / (u * D((v * v - a * a) * (v * v - b * b)).sqrt())
        old, now = now, new
    return now

if __name__ == "__main__":
    signs, worst, count, copy = {1: set(), -1: set()}, D(0), 0, D(0)
    for degrees in ("0.0057", "0.7", "13", "61.5", "90", "118.25", "171", "179.99"):
        a = D(degrees) * PI / 180
        (c, s), (mu, sin) = trig(a / 2), trig(a)
        for n in (1, 2, 3, 7, 12, 25, 40):
            for m in range(-n, n + 1, max(1, n // 6)):
                t = terms(n, m, 0)
                pi, tau, root = m * value(t, c, s) / sin, slope(t, c, s), D(n * (n + 1)).sqrt()
                copy = max(copy, abs(value(t, c, s) - wigner(m, 0, mu, n)))
                for side, got in ((-1, tau - pi), (1, tau + pi)):
                    d = value(terms(n, m, side), c, s); copy = max(copy, abs(d - wigner(m, side, mu, n)))
                    sign = min((1, -1), key=lambda q: abs(got - q * root * d))
                    if abs(d) > D(10) ** -30: signs[side].add(sign)
                    worst = max(worst, abs(got - sign * root * d) / root); count += 1
    print(count, "values; sign of d(m, -1) in tau - pi", signs[-1], "and of d(m, 1) in tau + pi", signs[1], f"; largest difference {worst:.1e}; the solver's recurrence against the sum {copy:.1e}")
    assert worst < D(10) ** -60 and copy < D(10) ** -60 and (signs[-1], signs[1]) == ({1}, {-1})
    for x, name in ((D(1), "0"), (D(-1), "180")):
        print("at", name, {(n, m, b): str(wigner(m, b, x, n).normalize()) for n in (5, 6) for m in (-2, -1, 0, 1, 2) for b in (1, -1) if wigner(m, b, x, n) != 0}, "all others 0 exactly")
