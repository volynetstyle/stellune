// Light scattered by spheroids of random orientation: a numerically exact solution of Maxwell's equations, by Waterman's extended
// boundary. "Exact" is said of this program alone; the table made with it has a tail of larger sizes that is not (hybrid.py).
//
// Written from the equations, for this research; no other program was used. The derivation is short:
//   The field inside is a sum of regular vector waves M', N' (k1 r). Its tangential parts continue through the surface, and Green's
//   theorem gives from them, for every outer wave X, the coefficients of the incoming field (X with h_n) and of the scattered one
//   (X with j_n):   Q = surface integral of n . [F' x curl X + curl F' x X],   T = - Q(j) Q(h)^-1.
//   N is taken times i, which makes every angular factor real. A body of revolution keeps m, its mirror plane keeps the parity.
//   The integrals lose digits as (longest / shortest radius)^n, so everything up to T is done in pairs of doubles (32 digits), in
//   fours (64) or in sixes (96), whichever leaves enough.
//   How many waves are enough was found from reciprocity: T of a cut sum is not symmetric, and the difference falls tenfold for every
//   two to four waves more. Energy is a weaker sign, for its error is the square of that. Where more waves make it worse again, it is
//   the digits that have run out, and more of them are taken, never fewer waves.
//   Then the particle is turned through beta, and the sum over all turns about the light's own direction is a sum over M.
//
// usage: tmatrix <real> <imag> <file of "ratio share" lines> <x,x,...> <file of angles in degrees> <out> [threads] [more waves] [points a wave] [digits for pairs] [1: look inside] [digits for fours]
//        tmatrix digits <count>      random sums, products and inverses of every level, limb by limb, for tools/digits.py
//        ratio = half-length along the axis of rotation / half-width across it; x = size parameter of the sphere of equal volume.
// out:   a line for each x: x ext sca energy reciprocity forward, then six elements at every angle (P11 P12 P22 P33 P34 P44, times
//        scattering), all per volume and wave number: cross-section / volume * wavelength / (2 pi). Three of them are checks, the worst
//        of the shapes: energy = |extinction - scattering| / extinction, which is absorption unless imag is 0. If told to look inside,
//        the program works out what flows in through the surface, from the field within, and takes that off too;
//        reciprocity = how far T is from its transposed (in this basis light may run backwards only if they are equal), over T;
//        forward = extinction by the optical theorem, from the averaged amplitude straight on, against the trace of T.
use std::fmt::Write as _;
use std::ops::{Add, Mul, Neg, Sub};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

pub trait Fl: Copy + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> + Neg<Output = Self> {
    fn splat(v: f64) -> Self;
    fn fma(self, b: Self, c: Self) -> Self;
}
impl Fl for f64 {
    #[inline(always)]
    fn splat(v: f64) -> f64 { v }
    #[inline(always)]
    fn fma(self, b: f64, c: f64) -> f64 { self.mul_add(b, c) }
}
const W: usize = 4;
/// Four doubles side by side. Written out for processors that have AVX2, for compilers do not find it in sums as long as those below.
#[cfg(all(target_arch = "x86_64", target_feature = "avx2", target_feature = "fma"))]
mod side {
    use std::arch::x86_64::*;
    #[derive(Clone, Copy)]
    pub struct V(__m256d);
    // SAFETY: the processor has these instructions, by the condition on this module
    impl std::ops::Add for V { type Output = V; #[inline(always)] fn add(self, o: V) -> V { V(unsafe { _mm256_add_pd(self.0, o.0) }) } }
    impl std::ops::Sub for V { type Output = V; #[inline(always)] fn sub(self, o: V) -> V { V(unsafe { _mm256_sub_pd(self.0, o.0) }) } }
    impl std::ops::Mul for V { type Output = V; #[inline(always)] fn mul(self, o: V) -> V { V(unsafe { _mm256_mul_pd(self.0, o.0) }) } }
    impl std::ops::Neg for V { type Output = V; #[inline(always)] fn neg(self) -> V { V(unsafe { _mm256_xor_pd(self.0, _mm256_set1_pd(-0.0)) }) } }
    impl super::Fl for V {
        #[inline(always)]
        fn splat(v: f64) -> V { V(unsafe { _mm256_set1_pd(v) }) }
        #[inline(always)]
        fn fma(self, b: V, c: V) -> V { V(unsafe { _mm256_fmadd_pd(self.0, b.0, c.0) }) }
    }
    impl V {
        #[inline(always)]
        pub fn lanes(self) -> [f64; 4] { unsafe { std::mem::transmute(self.0) } }
        #[inline(always)]
        pub fn from(a: [f64; 4]) -> V { V(unsafe { std::mem::transmute::<[f64; 4], __m256d>(a) }) }
    }
}
#[cfg(not(all(target_arch = "x86_64", target_feature = "avx2", target_feature = "fma")))]
mod side {
    #[derive(Clone, Copy)]
    pub struct V([f64; 4]);
    impl std::ops::Add for V { type Output = V; fn add(self, o: V) -> V { V(std::array::from_fn(|i| self.0[i] + o.0[i])) } }
    impl std::ops::Sub for V { type Output = V; fn sub(self, o: V) -> V { V(std::array::from_fn(|i| self.0[i] - o.0[i])) } }
    impl std::ops::Mul for V { type Output = V; fn mul(self, o: V) -> V { V(std::array::from_fn(|i| self.0[i] * o.0[i])) } }
    impl std::ops::Neg for V { type Output = V; fn neg(self) -> V { V(self.0.map(|v| -v)) } }
    impl super::Fl for V {
        fn splat(v: f64) -> V { V([v; 4]) }
        fn fma(self, b: V, c: V) -> V { V(std::array::from_fn(|i| self.0[i].mul_add(b.0[i], c.0[i]))) }
    }
    impl V {
        pub fn lanes(self) -> [f64; 4] { self.0 }
        pub fn from(a: [f64; 4]) -> V { V(a) }
    }
}
use side::V;

/// A pair of doubles: the value is h + l.
#[derive(Clone, Copy)]
struct Dd<F> { h: F, l: F }
#[inline(always)]
fn two_sum<F: Fl>(a: F, b: F) -> (F, F) { let s = a + b; let t = s - a; (s, (a - (s - t)) + (b - t)) }
#[inline(always)]
fn quick<F: Fl>(a: F, b: F) -> Dd<F> { let s = a + b; Dd { h: s, l: b - (s - a) } }
impl<F: Fl> Add for Dd<F> { type Output = Self; #[inline(always)] fn add(self, o: Self) -> Self {
    let (s, e) = two_sum(self.h, o.h); let (t, f) = two_sum(self.l, o.l); let q = quick(s, e + t); quick(q.h, q.l + f) } }
impl<F: Fl> Neg for Dd<F> { type Output = Self; #[inline(always)] fn neg(self) -> Self { Dd { h: -self.h, l: -self.l } } }
impl<F: Fl> Sub for Dd<F> { type Output = Self; #[inline(always)] fn sub(self, o: Self) -> Self { self + (-o) } }
impl<F: Fl> Mul for Dd<F> { type Output = Self; #[inline(always)] fn mul(self, o: Self) -> Self {
    let p = self.h * o.h; let e = self.h.fma(o.h, -p); quick(p, self.l.fma(o.h, self.h.fma(o.l, e))) } }
impl<F: Fl> Number<F> for Dd<F> {
    fn double(v: F) -> Self { Dd { h: v, l: F::splat(0.0) } }
    #[inline(always)]
    fn part(self, k: usize) -> F { if k == 0 { self.h } else { self.l } }
    #[inline(always)]
    fn part_mut(&mut self, k: usize) -> &mut F { if k == 0 { &mut self.h } else { &mut self.l } }
}

/// Four doubles (after Hida, Li and Bailey 2001, without branches).
#[derive(Clone, Copy)]
struct Qd<F>([F; 4]);
#[inline(always)]
fn fast<F: Fl>(a: F, b: F) -> (F, F) { let s = a + b; (s, b - (s - a)) }
#[inline(always)]
fn three<F: Fl>(a: F, b: F, c: F) -> (F, F, F) { let (t, u) = two_sum(a, b); let (a, v) = two_sum(c, t); let (b, c) = two_sum(u, v); (a, b, c) }
#[inline(always)]
fn tidy<F: Fl>(a: F, b: F, c: F, d: F, e: F) -> Qd<F> {
    let (s, t4) = fast(d, e); let (s, t3) = fast(c, s); let (s, t2) = fast(b, s); let (a, t1) = fast(a, s);
    let (b, c) = fast(t1, t2); let (c, d) = fast(c, t3); let d = d + t4;
    let (a, b) = fast(a, b); let (b, c) = fast(b, c); let (c, d) = fast(c, d);
    Qd([a, b, c, d])
}
#[inline(always)]
fn product<F: Fl>(a: F, b: F) -> (F, F) { let p = a * b; (p, a.fma(b, -p)) }
impl<F: Fl> Add for Qd<F> { type Output = Self; #[inline(always)] fn add(self, o: Self) -> Self {
    let (a, b) = (self.0, o.0);
    let (s0, t0) = two_sum(a[0], b[0]); let (s1, t1) = two_sum(a[1], b[1]); let (s2, t2) = two_sum(a[2], b[2]); let (s3, t3) = two_sum(a[3], b[3]);
    let (s1, t0) = two_sum(s1, t0); let (s2, t0, t1) = three(s2, t0, t1); let (s3, t0, t2) = three(s3, t0, t2);
    tidy(s0, s1, s2, s3, t0 + t1 + t2 + t3) } }
impl<F: Fl> Neg for Qd<F> { type Output = Self; #[inline(always)] fn neg(self) -> Self { let a = self.0; Qd([-a[0], -a[1], -a[2], -a[3]]) } }
impl<F: Fl> Sub for Qd<F> { type Output = Self; #[inline(always)] fn sub(self, o: Self) -> Self { self + (-o) } }
impl<F: Fl> Mul for Qd<F> { type Output = Self; #[inline(always)] fn mul(self, o: Self) -> Self {
    let (a, b) = (self.0, o.0);
    let (p0, q0) = product(a[0], b[0]); let (p1, q1) = product(a[0], b[1]); let (p2, q2) = product(a[1], b[0]);
    let (p3, q3) = product(a[0], b[2]); let (p4, q4) = product(a[1], b[1]); let (p5, q5) = product(a[2], b[0]);
    let (p1, p2, q0) = three(p1, p2, q0);
    let (p2, q1, q2) = three(p2, q1, q2); let (p3, p4, p5) = three(p3, p4, p5);
    let (s0, t0) = two_sum(p2, p3); let (s1, t1) = two_sum(q1, p4); let s2 = q2 + p5; let (s1, t0) = two_sum(s1, t0);
    let s2 = s2 + t0 + t1;
    let s1 = s1 + (a[0] * b[3] + a[1] * b[2] + a[2] * b[1] + a[3] * b[0] + q0 + q3 + q4 + q5);
    tidy(p0, p1, s0, s1, s2) } }
impl<F: Fl> Number<F> for Qd<F> {
    fn double(v: F) -> Self { let o = F::splat(0.0); Qd([v, o, o, o]) }
    #[inline(always)]
    fn part(self, k: usize) -> F { self.0[k] }
    #[inline(always)]
    fn part_mut(&mut self, k: usize) -> &mut F { &mut self.0[k] }
}

/// N doubles, by the same scheme written for any N: what is of one order is added up without loss, what is lost goes to the next order.
#[derive(Clone, Copy)]
struct Md<F, const N: usize>([F; N]);
impl<F: Fl, const N: usize> Md<F, N> {
    /// Back to parts that do not overlap. The sums are the full ones, for after a cancellation the parts need not fall in size.
    #[inline(always)]
    fn tidy(mut v: [F; N]) -> Self {
        for i in (1..N).rev() { let (s, e) = two_sum(v[i - 1], v[i]); v[i - 1] = s; v[i] = e; }
        for _ in 0..2 { for i in 1..N { let (s, e) = two_sum(v[i - 1], v[i]); v[i - 1] = s; v[i] = e; } }
        Md(v)
    }
}
/// The most terms of one order: in a product of N parts, 2 k + 1 of the order k and all but one of the order before.
const MOST: usize = 40;
impl<F: Fl, const N: usize> Add for Md<F, N> { type Output = Self; #[inline(always)] fn add(self, o: Self) -> Self {
    let mut out = [F::splat(0.0); N];
    let (mut lost, mut count) = ([F::splat(0.0); N], 0);
    for k in 0..N - 1 {
        let (mut r, t) = two_sum(self.0[k], o.0[k]);
        for l in lost[..count].iter_mut() { let (s, e) = two_sum(r, *l); r = s; *l = e; }
        lost[count] = t; count += 1;
        out[k] = r;
    }
    let mut r = self.0[N - 1] + o.0[N - 1];
    for l in &lost[..count] { r = r + *l; }
    out[N - 1] = r;
    Self::tidy(out) } }
impl<F: Fl, const N: usize> Neg for Md<F, N> { type Output = Self; #[inline(always)] fn neg(self) -> Self { Md(self.0.map(|v| -v)) } }
impl<F: Fl, const N: usize> Sub for Md<F, N> { type Output = Self; #[inline(always)] fn sub(self, o: Self) -> Self { self + (-o) } }
impl<F: Fl, const N: usize> Mul for Md<F, N> { type Output = Self; #[inline(always)] fn mul(self, o: Self) -> Self {
    let (a, b) = (self.0, o.0);
    let zero = F::splat(0.0);
    let mut out = [zero; N];
    let (mut lost, mut count) = ([zero; MOST], 0);
    for k in 0..N - 1 {
        let mut next = [zero; MOST];
        let (mut r, e) = product(a[0], b[k]);
        next[0] = e;
        let mut n = 1;
        for i in 1..=k { let (p, e) = product(a[i], b[k - i]); let (s, f) = two_sum(r, p); r = s; next[n] = e; next[n + 1] = f; n += 2; }
        for l in &lost[..count] { let (s, f) = two_sum(r, *l); r = s; next[n] = f; n += 1; }
        out[k] = r;
        lost = next; count = n;
    }
    let mut r = a[0] * b[N - 1];
    for i in 1..N { r = a[i].fma(b[N - 1 - i], r); }
    for l in &lost[..count] { r = r + *l; }
    out[N - 1] = r;
    Self::tidy(out) } }
impl<F: Fl, const N: usize> Number<F> for Md<F, N> {
    fn double(v: F) -> Self { let mut a = [F::splat(0.0); N]; a[0] = v; Md(a) }
    #[inline(always)]
    fn part(self, k: usize) -> F { self.0[k] }
    #[inline(always)]
    fn part_mut(&mut self, k: usize) -> &mut F { &mut self.0[k] }
}
type Hd<F> = Md<F, 6>;
trait Number<F>: Copy + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> + Neg<Output = Self> {
    fn double(v: F) -> Self;
    fn part(self, k: usize) -> F;
    fn part_mut(&mut self, k: usize) -> &mut F;
}

#[derive(Clone, Copy)]
struct Cx<T> { re: T, im: T }
impl<T: Copy + Add<Output = T>> Add for Cx<T> { type Output = Self; #[inline(always)] fn add(self, o: Self) -> Self { Cx { re: self.re + o.re, im: self.im + o.im } } }
impl<T: Copy + Sub<Output = T>> Sub for Cx<T> { type Output = Self; #[inline(always)] fn sub(self, o: Self) -> Self { Cx { re: self.re - o.re, im: self.im - o.im } } }
impl<T: Copy + Add<Output = T> + Sub<Output = T> + Mul<Output = T>> Mul for Cx<T> { type Output = Self; #[inline(always)] fn mul(self, o: Self) -> Self {
    Cx { re: self.re * o.re - self.im * o.im, im: self.re * o.im + self.im * o.re } } }
type C = Cx<f64>;
fn c(re: f64, im: f64) -> C { Cx { re, im } }
impl C {
    fn by(self, s: f64) -> C { c(self.re * s, self.im * s) }
    fn conj(self) -> C { c(self.re, -self.im) }
    fn power(self) -> f64 { self.re * self.re + self.im * self.im }
}

/// T of one m: rows and columns (kind, n), kind 0 = M, 1 = i N; only the pairs of the same parity are filled.
struct Block { first: usize, dim: usize, t: Vec<C> }

macro_rules! exact { ($name:ident, $kind:ident, $parts:expr, $steps:expr, $far:expr) => { mod $name {
use super::*;
type D = $kind<f64>;
type L = $kind<V>;
type Z = Cx<D>;
fn d(v: f64) -> D { <D as Number<f64>>::double(v) }
fn nil() -> L { <L as Number<V>>::double(V::splat(0.0)) }
fn z(re: f64, im: f64) -> Z { Cx { re: d(re), im: d(im) } }
#[inline(always)]
fn put(e: &mut Cx<L>, lane: usize, v: Z) {
    let set = |to: &mut V, v: f64| { let mut a = to.lanes(); a[lane] = v; *to = V::from(a); };
    for k in 0..$parts { set(e.re.part_mut(k), v.re.part(k)); set(e.im.part_mut(k), v.im.part(k)); }
}
#[inline(always)]
fn pick(e: &Cx<L>, lane: usize) -> Z { let mut v = z(0.0, 0.0); for k in 0..$parts { *v.re.part_mut(k) = e.re.part(k).lanes()[lane]; *v.im.part_mut(k) = e.im.part(k).lanes()[lane]; } v }
impl D {
    fn top(self) -> f64 { self.part(0) }
    fn inv(self) -> D { let mut a = d(1.0 / self.top()); for _ in 0..$steps { a = a + a * (d(1.0) - self * a); } a }
    fn sqrt(self) -> D { if self.top() <= 0.0 { return d(0.0); } let mut a = d(self.top().sqrt()); for _ in 0..$steps { a = a + (self - a * a) * d(0.5 / a.top()); } a }
    fn wide(self) -> L { let mut v = nil(); for k in 0..$parts { *v.part_mut(k) = V::splat(self.part(k)); } v }
}
impl Z {
    fn times(self, s: D) -> Z { Cx { re: self.re * s, im: self.im * s } }
    fn inv(self) -> Z { let q = (self.re * self.re + self.im * self.im).inv(); Cx { re: self.re * q, im: -(self.im * q) } }
    fn size(self) -> f64 { self.re.top().hypot(self.im.top()) }
}

/// Nodes in (0, 1) and weights of Gauss's rule of 2 n points on (-1, 1).
pub fn gauss(n: usize) -> Vec<(D, D)> {
    let two = 2 * n;
    (0..n).map(|i| {
        let mut x = d((std::f64::consts::PI * (i as f64 + 0.75) / (two as f64 + 0.5)).cos());
        let mut slope = d(0.0);
        for _ in 0..9 {
            let (mut a, mut b) = (d(1.0), x);
            for l in 2..=two { let q = (x * b * d((2 * l - 1) as f64) - a * d((l - 1) as f64)) * d(l as f64).inv(); a = b; b = q; }
            slope = (x * b - a) * d(two as f64) * (x * x - d(1.0)).inv();
            x = x - b * slope.inv();
        }
        (x, d(2.0) * ((d(1.0) - x * x) * slope * slope).inv())
    }).collect()
}

/// j_0 ... j_n of a complex argument: downwards, and made absolute by the sum of (2 n + 1) j_n^2 = 1.
fn bessel(x: Z, n: usize) -> Vec<Z> {
    let top = (n as f64).max(x.size()) + x.size() * $far + 15.0 * $steps as f64;
    let top = top as usize;
    let one = x.inv();
    let mut u = vec![z(0.0, 0.0); top + 2];
    u[top] = z(1e-280, 0.0);
    for l in (1..=top).rev() { u[l - 1] = (u[l] * one).times(d((2 * l + 1) as f64)) - u[l + 1]; }
    // of the order of one before squaring
    let big = u.iter().map(|v| v.size()).fold(0.0, f64::max);
    let scale = d(1.0 / big);
    let mut sum = z(0.0, 0.0);
    for (l, v) in u.iter_mut().enumerate() { *v = v.times(scale); sum = sum + (*v * *v).times(d((2 * l + 1) as f64)); }
    // the square root: from doubles, then Newton
    let (r, i) = (sum.re.top(), sum.im.top());
    let m = r.hypot(i);
    let mut s = z(((m + r) / 2.0).max(0.0).sqrt(), ((m - r) / 2.0).max(0.0).sqrt() * if i < 0.0 { -1.0 } else { 1.0 });
    for _ in 0..6 { s = (s + sum * s.inv()).times(d(0.5)); }
    let mut f = s.inv();
    // its sign: by sin x = x j_0 or cos x = j_0 - x j_1
    let (a, b) = (x.re.top(), x.im.top());
    let (sin, cos) = (c(a.sin() * b.cosh(), a.cos() * b.sinh()), c(a.cos() * b.cosh(), -a.sin() * b.sinh()));
    let (s1, c1) = (x * u[0] * f, u[0] * f - x * u[1] * f);
    if s1.re.top() * sin.re + s1.im.top() * sin.im + c1.re.top() * cos.re + c1.im.top() * cos.im < 0.0 { f = Cx { re: -f.re, im: -f.im }; }
    u.truncate(n + 1);
    u.iter().map(|v| *v * f).collect()
}

/// Random numbers with parts of every size, some pairs of them almost equal: "level what a.. b.. result.." as the bits of the doubles.
pub fn trial(level: &str, count: usize, text: &mut String) {
    let mut seed = 0x9e3779b97f4a7c15u64;
    let mut next = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0 };
    let mut make = |size: i32| { let mut v = d(0.0); for k in 0..$parts { v = v + d(next() * 2f64.powi(size - 53 * k)); } v };
    for i in 0..count {
        let a = make((i % 7) as i32 * 9 - 27);
        let other = make((i % 5) as i32 * 11 - 22);
        // every other pair cancels, down to a part that differs from one pair to the next
        let b = if i % 2 == 0 { other } else { let mut v = -a; v = v + other * d(2f64.powi(-((i % (53 * $parts)) as i32))); v };
        // four lanes at once, as in the sums of the integrals
        let wide = pick(&Cx { re: a.wide() + b.wide(), im: a.wide() * b.wide() }, i % W);
        for (what, r) in [("sum", a + b), ("product", a * b), ("sum", wide.re), ("product", wide.im), ("inverse", a.inv()), ("root", (a * a).sqrt())] {
            write!(text, "{level} {what}").unwrap();
            for v in [a, b, r] { for k in 0..$parts { write!(text, " {:016x}", v.part(k).to_bits()).unwrap(); } }
            text.push('\n');
        }
    }
}

pub struct Surface { mu: D, sin: D, tilt: D, weight: D, j: Vec<D>, y: Vec<D>, jd: Vec<D>, yd: Vec<D>, w: Vec<Z>, wd: Vec<Z>, rho: D, rho1: Z }

pub fn surface(x: f64, ratio: f64, index: C, waves: usize, half: usize) -> Vec<Surface> {
    let index = z(index.re, index.im);
    let across = d(x * ratio.powf(-1.0 / 3.0));
    let along = across * d(ratio);
    let (qa, qc) = ((across * across).inv(), (along * along).inv());
    gauss(half).into_iter().map(|(mu, weight)| {
        let s2 = d(1.0) - mu * mu;
        let sin = s2.sqrt();
        let r2 = (s2 * qa + mu * mu * qc).inv();
        let rho = r2.sqrt();
        let tilt = -(r2 * sin * mu * (qa - qc));
        let arg = Cx { re: rho, im: d(0.0) };
        let one = rho.inv();
        let j: Vec<D> = bessel(arg, waves).iter().map(|v| v.re).collect();
        let cos = j[0] - rho * j[1];
        let mut y = vec![-(cos * one), -(cos * one * one) - j[0]];
        for l in 1..waves { let q = y[l] * one * d((2 * l + 1) as f64) - y[l - 1]; y.push(q); }
        // (x f)' / x = f_(n-1) - n f_n / x
        let slope = |f: &[D]| -> Vec<D> { (0..=waves).map(|l| if l == 0 { d(0.0) } else { f[l - 1] - f[l] * one * d(l as f64) }).collect() };
        let rho1 = index.times(rho);
        let one1 = rho1.inv();
        let w = bessel(rho1, waves);
        let wd = (0..=waves).map(|l| if l == 0 { z(0.0, 0.0) } else { w[l - 1] - (w[l] * one1).times(d(l as f64)) }).collect();
        Surface { mu, sin, tilt, weight: weight * r2, jd: slope(&j), yd: slope(&y), j, y, w, wd, rho, rho1 }
    }).collect()
}

/// T of one m, and if `inside`, the energy that flows into the particle, summed over its columns (every wave of unit strength).
pub fn matrix(m: usize, s: &[Surface], index: C, waves: usize, inside: bool) -> (Block, f64) {
    let index = z(index.re, index.im);
    let first = m.max(1);
    let dim = waves + 1 - first;
    let mut out = Block { first, dim, t: vec![c(0.0, 0.0); 4 * dim * dim] };
    let mm = (m * m) as f64;
    // angular functions with the norm of vector waves: d, pi = m d / sin, tau = d'; first what does not depend on the point
    let start: Vec<D> = (1..=m).map(|l| (d((2 * l + 1) as f64) * d((2 * l) as f64).inv()).sqrt()).collect();
    let step: Vec<(D, D)> = (m + 1..=waves).map(|n| {
        let (nn, k) = ((n * n) as f64, (n - 1) as f64);
        ((d(4.0 * nn - 1.0) * d(nn - mm).inv()).sqrt(), ((d(k * k) - d(mm)) * d(4.0 * k * k - 1.0).inv()).sqrt())
    }).collect();
    let last: Vec<(D, D)> = (first..=waves).map(|n| {
        let q = n as f64;
        (d(q * (q + 1.0)).sqrt().inv(), (d((2.0 * q + 1.0) * (q * q - mm)) * d(2.0 * q - 1.0).inv()).sqrt())
    }).collect();
    let ang: Vec<Vec<(D, D, D)>> = s.iter().map(|p| {
        let mut top = d(0.5).sqrt();
        for q in &start { top = top * p.sin * *q; }
        let mut v = vec![(d(0.0), top)]; // (n - 1, n) from n = m
        for (up, back) in &step {
            let (b, a) = v[v.len() - 1];
            v.push((a, *up * (p.mu * a - *back * b)));
        }
        let over = p.sin.inv();
        (first..=waves).zip(&last).map(|(n, (norm, back))| {
            let (before, a) = v[n - m];
            let tau = (p.mu * a * d(n as f64) - *back * before) * over;
            (a * *norm, a * over * *norm * d(m as f64), tau * *norm)
        }).collect()
    }).collect();
    let points = s.len();
    let mut taken = 0.0;
    for parity in 0..2 {
        let list: Vec<(usize, usize)> = (0..2).flat_map(|k| (first..=waves).filter(move |n| (n - m + k) % 2 == parity).map(move |n| (k, n))).collect();
        let size = list.len();
        if size == 0 { continue; }
        // what a column (inner wave) gives at a point, for the rows of M and of N: 4 products each
        let wide = size.div_ceil(W);
        let mut cols = vec![Cx { re: nil(), im: nil() }; 2 * 4 * points * wide];
        for (g, p) in s.iter().enumerate() {
            let inner = p.rho1.inv();
            for (i, &(k, n)) in list.iter().enumerate() {
                let (dd, pi, tau) = ang[g][n - first];
                let (a, b) = (p.w[n].times(pi), p.w[n].times(tau));
                let (a1, b1) = (p.wd[n].times(pi), p.wd[n].times(tau) + (p.w[n] * inner).times(dd * p.tilt * d((n * (n + 1)) as f64)));
                let minus = Cx { re: -index.re, im: -index.im };
                let sets = if k == 0 { [[a, b, minus * a1, minus * b1], [index * b1, index * a1, b, a]] } else { [[b1, a1, index * b, index * a], [minus * a, minus * b, a1, b1]] };
                for (row, set) in sets.iter().enumerate() { for (q, v) in set.iter().enumerate() {
                    let e = &mut cols[((row * points + g) * 4 + q) * wide + i / W];
                    put(e, i % W, *v);
                } }
            }
        }
        let mut qj = vec![Cx { re: nil(), im: nil() }; size * wide];
        let mut qh = qj.clone();
        let mut line: Vec<(L, L)> = vec![(nil(), nil()); 4 * points];
        for (i, &(k, n)) in list.iter().enumerate() {
            for (g, p) in s.iter().enumerate() {
                let (dd, pi, tau) = ang[g][n - first];
                let radial = dd * p.tilt * d((n * (n + 1)) as f64) * p.rho.inv();
                let make = |f: D, fd: D| [fd * pi, fd * tau + radial * f, f * pi, f * tau];
                let (a, b) = (make(p.j[n], p.jd[n]), make(p.y[n], p.yd[n]));
                for q in 0..4 { line[4 * g + q] = ((a[q] * p.weight).wide(), (b[q] * p.weight).wide()); }
            }
            let part = &cols[k * 4 * points * wide..(k + 1) * 4 * points * wide];
            for v in 0..wide {
                let (mut a, mut b, mut e, mut f) = (nil(), nil(), nil(), nil());
                for (u, l) in line.iter().enumerate() {
                    let w = &part[u * wide + v];
                    a = a + l.0 * w.re; b = b + l.0 * w.im; e = e + l.1 * w.re; f = f + l.1 * w.im;
                }
                qj[i * wide + v] = Cx { re: a, im: b };
                qh[i * wide + v] = Cx { re: a - f, im: b + e }; // h = j + i y
            }
        }
        // T Q(h) = - Q(j): elimination on the transposed system, a row for each inner wave
        let both = if inside { 3 } else { 2 } * wide;
        let get = |q: &[Cx<L>], i: usize, j: usize| { pick(&q[i * wide + j / W], j % W) };
        let mut rows: Vec<Vec<Cx<L>>> = (0..size).map(|j| {
            let mut r = vec![Cx { re: nil(), im: nil() }; both];
            let most = (0..size).map(|i| get(&qh, i, j).size()).fold(0.0, f64::max);
            let f = d(1.0 / most);
            for i in 0..size { for (q, at, sign) in [(&qh, i, 1.0), (&qj, wide * W + i, -1.0)] {
                let v = get(q, i, j).times(f * d(sign));
                let e = &mut r[at / W];
                put(e, at % W, v);
            } }
            if inside { put(&mut r[2 * wide + j / W], j % W, z(f.top(), 0.0)); }
            r
        }).collect();
        for k in 0..size {
            let one = |r: &[Cx<L>]| get(r, 0, k);
            let best = (k..size).max_by(|&a, &b| one(&rows[a]).size().total_cmp(&one(&rows[b]).size())).unwrap();
            rows.swap(k, best);
            let inv = one(&rows[k]).inv();
            let wideinv = Cx { re: inv.re.wide(), im: inv.im.wide() };
            for e in rows[k][k / W..].iter_mut() { *e = *e * wideinv; }
            let pivot = rows[k].clone();
            for (i, r) in rows.iter_mut().enumerate() {
                if i == k { continue; }
                let f = one(r);
                if f.size() == 0.0 { continue; }
                let f = Cx { re: f.re.wide(), im: f.im.wide() };
                for (e, p) in r[k / W..].iter_mut().zip(&pivot[k / W..]) { *e = *e - f * *p; }
            }
        }
        let place = |(k, n): (usize, usize)| k * dim + n - first;
        for (col, &to) in list.iter().enumerate() { for (row, &from) in list.iter().enumerate() {
            let v = get(&rows[col], 0, wide * W + row);
            out.t[place(from) * 2 * dim + place(to)] = c(v.re.top(), v.im.top());
        } }
        if inside {
            // the waves within for a unit wave from without are i / 2 of a column of Q(h)^-1; with the four sums that they make at a
            // point (those of the rows of M) the flux through it is - U conj(X) - P conj(Y)
            for wave in &rows { for g in 0..points {
                let f: Vec<Z> = (0..4).map(|q| {
                    let (mut re, mut im) = (nil(), nil());
                    for (a, b) in cols[(g * 4 + q) * wide..][..wide].iter().zip(&wave[2 * wide..]) {
                        re = re + a.re * b.re - a.im * b.im;
                        im = im + a.re * b.im + a.im * b.re;
                    }
                    let one = |v: L| { let e = Cx { re: v, im: v }; let mut t = d(0.0); for lane in 0..W { t = t + pick(&e, lane).re; } t };
                    Cx { re: one(re), im: one(im) }
                }).collect();
                let flow = |a: Z, b: Z| a.im * b.re - a.re * b.im; // the imaginary part of a conj(b)
                taken -= ((flow(f[0], f[2]) + flow(f[1], f[3])) * s[g].weight).top() / 2.0; // both halves of the surface, |i / 2|^2
            } }
        }
    }
    (out, taken)
}
} } }
exact!(pairs, Dd, 2, 2, 0.34);
exact!(fours, Qd, 4, 4, 0.6);
exact!(sixes, Hd, 6, 6, 0.6);

/// d^n_(a b)(x) for n up to `waves` into out[n]; zero below max(|a|, |b|).
fn wigner(a: i64, b: i64, x: f64, waves: usize, ln: &[f64], out: &mut [f64]) {
    out.iter_mut().for_each(|v| *v = 0.0);
    let s = a.abs().max(b.abs()) as usize;
    if s > waves { return; }
    let (p, q) = ((a - b).unsigned_abs() as usize, (a + b).unsigned_abs() as usize);
    let sign = if b >= a || p % 2 == 0 { 1.0 } else { -1.0 };
    let power = |k: usize, v: f64| if k == 0 { 0.0 } else { k as f64 / 2.0 * v.ln() };
    out[s] = sign * (0.5 * (ln[2 * s] - ln[p] - ln[q]) - s as f64 * std::f64::consts::LN_2 + power(p, 1.0 - x) + power(q, 1.0 + x)).exp();
    let (aa, bb, ab) = ((a * a) as f64, (b * b) as f64, (a * b) as f64);
    for n in s..waves {
        let (u, v) = (n as f64, n as f64 + 1.0);
        let next = if n == 0 { x * out[0] } else {
            let before = if n > s { v * ((u * u - aa) * (u * u - bb)).sqrt() * out[n - 1] } else { 0.0 };
            ((2.0 * u + 1.0) * (u * v * x - ab) * out[n] - before) / (u * ((v * v - aa) * (v * v - bb)).sqrt())
        };
        out[n + 1] = next;
    }
}

/// (extinction, scattering, reciprocity, optical theorem, elements at the angles) with the norm of `usage`; the first angle is 0.
fn average(t: &[Block], waves: usize, x: f64, angles: &[f64]) -> (f64, f64, f64, f64, Vec<f64>) {
    let (mut ext, mut sca, mut odd, mut ahead) = (0.0, 0.0, 0.0, 0.0);
    for (m, b) in t.iter().enumerate() {
        let twice = if m == 0 { 1.0 } else { 2.0 };
        for i in 0..2 * b.dim { ext -= twice * b.t[i * 2 * b.dim + i].re; }
        sca += twice * b.t.iter().map(|v| v.power()).sum::<f64>();
        let w = 2 * b.dim;
        for i in 0..w { for j in 0..i { let (p, q) = (b.t[i * w + j], b.t[j * w + i]); odd += twice * c(p.re - q.re, p.im - q.im).power(); } }
    }
    let mut ln = vec![0.0; 2 * waves + 2];
    for k in 1..ln.len() { ln[k] = ln[k - 1] + (k as f64).ln(); }
    let big = 2 * waves + 1;
    let side = waves as i64;
    let rot = [c(1.0, 0.0), c(0.0, 1.0), c(-1.0, 0.0), c(0.0, -1.0)]; // i^n
    // at each angle and M: tau -+ pi times the far field's (-i)^(n+1)
    let count = angles.len();
    let mut far = vec![[0.0f64; 2]; big * (waves + 1) * count];
    let mut w = vec![0.0; waves + 1];
    for (k, a) in angles.iter().enumerate() {
        let a = a.to_radians().clamp(1e-4, std::f64::consts::PI - 1e-4);
        let (mu, sin) = (a.cos(), a.sin());
        for m in -side..=side {
            wigner(m, 0, mu, waves, &ln, &mut w);
            for n in m.unsigned_abs().max(1) as usize..=waves {
                let q = n as f64;
                let norm = ((2.0 * q + 1.0) / (2.0 * q * (q + 1.0))).sqrt() / sin;
                let (pi, tau) = (m as f64 * w[n] * norm, (q * mu * w[n] - (q * q - (m * m) as f64).sqrt() * w[n - 1]) * norm);
                far[((m + side) as usize * (waves + 1) + n) * count + k] = [tau - pi, tau + pi];
            }
        }
    }
    let mut sum = vec![[0.0f64; 6]; count];
    // products of four functions of degree `waves` in the turn: Gauss's rule of twice waves + 1 points is exact for them, and half of
    // the points are enough for a body with a mirror plane
    let turns = pairs::gauss(waves + 1);
    // d^n_(M m) for one beta: [M][m][n]
    let mut turn = vec![0.0; big * big * (waves + 1)];
    for (cos, weight) in &turns {
        for a in -side..=side { for b in -side..=side {
            let at = ((a + side) as usize * big + (b + side) as usize) * (waves + 1);
            // the rows of the two circular waves and half of the others; the rest by symmetry d_(a b) = (-1)^(a-b) d_(-a -b)
            if a < 0 || (a == 0 && b < 0) { continue; }
            wigner(a, b, cos.h, waves, &ln, &mut turn[at..at + waves + 1]);
            let other = ((side - a) as usize * big + (side - b) as usize) * (waves + 1);
            if other != at { let s = if (a - b) % 2 == 0 { 1.0 } else { -1.0 }; for n in 0..=waves { turn[other + n] = s * turn[at + n]; } }
        } }
        let mut fields = vec![[c(0.0, 0.0); 2]; 2 * big * count]; // [light, M, angle]: E_theta + i E_phi, E_theta - i E_phi
        for light in 0..2usize {
            let sigma = if light == 0 { 1.0 } else { -1.0 };
            let row = (side as f64 + sigma) as usize;
            // scattered waves in the particle's frame, then in that of the light
            let mut lab = vec![[c(0.0, 0.0); 2]; big * (waves + 1)];
            for b in -side..=side {
                let block = &t[b.unsigned_abs() as usize];
                let flip = if b < 0 { -1.0 } else { 1.0 };
                let col = (b + side) as usize;
                let base = (row * big + col) * (waves + 1);
                let come: Vec<[C; 2]> = (block.first..=waves).map(|n| {
                    let q = rot[n % 4].by(turn[base + n] * ((2 * n + 1) as f64 / 2.0).sqrt());
                    [q * c(0.0, -1.0), q.by(sigma)]
                }).collect();
                let mut go = vec![[c(0.0, 0.0); 2]; block.dim];
                for k in 0..2 { for n in 0..block.dim {
                    let mut v = c(0.0, 0.0);
                    for k1 in 0..2 {
                        let line = &block.t[(k * block.dim + n) * 2 * block.dim + k1 * block.dim..][..block.dim];
                        let mut part = c(0.0, 0.0);
                        for (a, b) in line.iter().zip(&come) { part = part + *a * b[k1]; }
                        v = v + if k == k1 { part } else { part.by(flip) };
                    }
                    go[n][k] = v * rot[3 * (n + block.first + 1) % 4]; // (-i)^(n+1)
                } }
                for a in 0..big {
                    let from = (a * big + col) * (waves + 1);
                    let part = &turn[from + block.first..from + waves + 1];
                    let to = &mut lab[a * (waves + 1) + block.first..(a + 1) * (waves + 1)];
                    for ((o, q), v) in to.iter_mut().zip(part).zip(&go) { o[0] = o[0] + v[0].by(*q); o[1] = o[1] + v[1].by(*q); }
                }
            }
            for a in 0..big {
                let low = (a as i64 - side).unsigned_abs().max(1) as usize;
                let to = &mut fields[(light * big + a) * count..(light * big + a + 1) * count];
                for n in low..=waves {
                    let [pm, pn] = lab[a * (waves + 1) + n];
                    let (plus, minus) = (c(pn.re + pm.im, pn.im - pm.re), c(pn.re - pm.im, pn.im + pm.re)); // N - i M, N + i M
                    let f = &far[(a * (waves + 1) + n) * count..][..count];
                    for (o, g) in to.iter_mut().zip(f) { o[0] = o[0] + plus.by(g[0]); o[1] = o[1] + minus.by(g[1]); }
                }
            }
        }
        // straight on, as polarised as it came; minus, for `come` leaves out the common sign of d^n_(+-1 0) near 0, which no product feels
        for (light, sigma) in [(0, 1), (1, -1)] { ahead -= weight.h * fields[(light * big + (side + sigma) as usize) * count][1 - light].im; }
        // the same turn about the light's direction: M - sigma alike
        for j in 0..big + 2 {
            for (k, s) in sum.iter_mut().enumerate() {
                let field = |light: usize, a: i64| if a < 0 || a >= big as i64 { [c(0.0, 0.0); 2] } else { fields[(light * big + a as usize) * count + k] };
                let (p, m) = (field(0, j as i64), field(1, j as i64 - 2));
                let split = |e: [C; 2]| ((e[0] + e[1]).by(0.5), (e[0] - e[1]) * c(0.0, -0.5));
                let ((pt, pf), (mt, mf)) = (split(p), split(m));
                let (s2, s4) = ((pt + mt).by(0.5), (pf + mf).by(0.5));
                let (s3, s1) = ((pt - mt) * c(0.0, -0.5), (pf - mf) * c(0.0, -0.5));
                let (a1, a2, a3, a4) = (s1.power(), s2.power(), s3.power(), s4.power());
                let (one, two) = (s1 * s2.conj(), s3 * s4.conj());
                let e = [(a1 + a2 + a3 + a4) / 2.0, (a2 - a1 + a4 - a3) / 2.0, (a1 + a2 - a3 - a4) / 2.0, one.re + two.re, one.im + two.im, one.re - two.re];
                for q in 0..6 { s[q] += weight.h * e[q]; }
            }
        }
    }
    let norm = 1.5 / (x * x * x);
    // checked on spheres: the mean of P11 over the sphere is the scattering
    let mut flat = vec![0.0; 6 * count];
    for (k, s) in sum.iter().enumerate() { for q in 0..6 { flat[q * count + k] = s[q] * norm * 8.0; } }
    (ext * norm, sca * norm, (odd / sca).sqrt(), (ahead / ext - 1.0).abs(), flat)
}

fn main() {
    let arg: Vec<String> = std::env::args().collect();
    if arg[1] == "digits" {
        let (count, mut text) = (arg[2].parse().unwrap(), String::new());
        pairs::trial("pairs", count, &mut text); fours::trial("fours", count, &mut text); sixes::trial("sixes", count, &mut text);
        print!("{text}");
        return;
    }
    let read = |p: &str| -> Vec<f64> { std::fs::read_to_string(p).unwrap().split_whitespace().map(|v| v.parse().unwrap()).collect() };
    let (real, imag): (f64, f64) = (arg[1].parse().unwrap(), arg[2].parse().unwrap());
    let shapes: Vec<(f64, f64)> = read(&arg[3]).chunks(2).map(|v| (v[0], v[1])).collect();
    let xs: Vec<f64> = arg[4].split(',').map(|v| v.parse().unwrap()).collect();
    let angles = read(&arg[5]);
    let set = |i: usize, usual: f64| arg.get(i).map_or(usual, |v: &String| v.parse().unwrap());
    let (threads, more, density, digits, inside) = (set(7, 1.0) as usize, set(8, 0.0), set(9, 1.1), set(10, 28.0), set(11, 0.0) != 0.0);
    let digits = [digits, set(12, 64.0)];
    let whole: f64 = shapes.iter().map(|s| s.1).sum();
    let mut jobs: Vec<(usize, usize)> = (0..xs.len()).flat_map(|i| (0..shapes.len()).map(move |j| (i, j))).collect();
    jobs.sort_by(|a, b| xs[b.0].total_cmp(&xs[a.0]));
    let next = AtomicUsize::new(0);
    assert!(angles[0] == 0.0, "the first angle has to be 0");
    let done = Mutex::new(vec![(0.0, 0.0, [0.0f64; 3], vec![0.0; 6 * angles.len()]); xs.len()]);
    std::thread::scope(|scope| { for _ in 0..threads { scope.spawn(|| loop {
        let k = next.fetch_add(1, Ordering::Relaxed);
        if k >= jobs.len() { break; }
        let (i, j) = jobs[k];
        let (x, (ratio, share)) = (xs[i], shapes[j]);
        let start = std::time::Instant::now();
        let long = x * ratio.powf(2.0 / 3.0).max(ratio.powf(-1.0 / 3.0));
        // as for a sphere of the longest radius, more for slender shapes and for a dense matter
        let waves = long + 4.05 * long.cbrt() + 0.25 * x * (ratio.max(1.0 / ratio) - 1.0) + 2.0 + 14.5 * ((real - 1.32).max(0.0) / 0.28).powf(1.5);
        // amendment 8, from the protocol of a whole table: what brings reciprocity to 1e-6
        let slim = ratio.max(1.0 / ratio) - 1.0;
        let further = 4.5 * slim.powf(0.7) / 16.0 * if ratio > 1.0 { (x - 24.0).max(0.0) } else { (x - 40.0).max(0.0) };
        let waves = waves + further + if ratio > 1.0 { 1.0 + 0.25 * (x - 41.0).max(0.0) } else { 0.0 };
        let waves = (waves.round() + more) as usize;
        let index = c(real, imag);
        let points = (waves as f64 * density) as usize + 10;
        let lost = waves as f64 * ratio.ln().abs() / std::f64::consts::LN_10;
        macro_rules! solve { ($level:ident) => { {
            let s = $level::surface(x, ratio, index, waves, points);
            (0..=waves).map(|m| $level::matrix(m, &s, index, waves, inside)).unzip()
        } } }
        let level = digits.iter().filter(|d| lost >= **d).count();
        let (t, taken): (Vec<Block>, Vec<f64>) = match level { 0 => solve!(pairs), 1 => solve!(fours), _ => solve!(sixes) };
        let taken = (2.0 * taken.iter().sum::<f64>() - taken[0]) * 1.5 / (x * x * x); // m and -m alike
        let half = start.elapsed().as_secs_f64();
        let (e, a, odd, ahead, p) = average(&t, waves, x, &angles);
        let checks = [(e - a - taken).abs() / e, odd, ahead];
        eprintln!("x {x:.3} ratio {ratio:.3} waves {waves} digits lost {lost:.0} of {} ext {e:.6} sca {a:.6} energy {:.1e} reciprocity {odd:.1e} forward {ahead:.1e}  T {half:.1} s, all {:.1} s", [32, 64, 96][level], checks[0], start.elapsed().as_secs_f64());
        let mut all = done.lock().unwrap();
        let o = &mut all[i];
        let w = share / whole;
        o.0 += w * e; o.1 += w * a;
        for (q, v) in o.2.iter_mut().zip(checks) { *q = q.max(v); }
        for (q, v) in o.3.iter_mut().zip(&p) { *q += w * v; }
    }); } });
    let mut text = String::new();
    for (x, (e, s, q, p)) in xs.iter().zip(done.into_inner().unwrap()) {
        write!(text, "{x} {e:.9e} {s:.9e} {:.2e} {:.2e} {:.2e}", q[0], q[1], q[2]).unwrap();
        for v in p { write!(text, " {v:.7e}").unwrap(); }
        text.push('\n');
    }
    std::fs::write(&arg[6], text).unwrap();
}
