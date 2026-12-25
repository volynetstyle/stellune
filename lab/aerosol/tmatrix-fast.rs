// Accepted by K1.md as it stood in the commit 72b35d8. Since then, for K2.md, there are levels of 224 and 288 digits, which are taken only when
// they are asked for, and threads that share one particle where there are more of them than particles. What the rule by itself gives is byte for
// byte what the accepted source gives (tools/k2.py same). For particles above x = 40 the rule by itself is not enough: K2.md, amendment 4, says
// what to ask for, and tools/k2b.py does it.
// The equations, the waves, the points on the surface and the three levels of numbers are those of tmatrix.rs. Other are: the sums over the
// surface, which waves of one parity share and which are made as products of matrices without rounding; the digits that are kept of them and of
// the elimination; the sum over all turns, made of products of matrices too; and the angles 0 and 180 degrees, which are taken as they are.
//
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
// usage: tmatrix <real> <imag> <file of "ratio share" lines> <x,x,...> <file of angles in degrees> <out> [threads] [more waves] [points a wave] [digits for pairs] [1: look inside] [digits for fours] [digits kept, 0: by the rule] [digits lost from which the elimination has 48] [digits for sixes: from there on 160 and 80 in the elimination, by request] [digits lost from which the elimination has 80, by request] [bits the functions may have lost, for the count of `short`: 12] [digits for tens: from there on 224 and 112 in the elimination, by request] [digits for fourteens: from there on 288 and 112, for control only]
//        tmatrix digits <count>      random sums, products and inverses of every level, limb by limb, for tools/digits.py
//        tmatrix trial <count>       the same for the arithmetic that only this program has, for tools/k1.py
//        tmatrix trial14 <count>     the same for the 224 digits, for tools/k2.py
//        tmatrix trial18 <count>     the same for the 288 digits, for tools/k2b.py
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
        /// SAFETY: four doubles have to be there
        #[inline(always)]
        pub unsafe fn load(p: *const f64) -> V { V(unsafe { _mm256_loadu_pd(p) }) }
        #[inline(always)]
        pub unsafe fn store(self, p: *mut f64) { unsafe { _mm256_storeu_pd(p, self.0) } }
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
        pub unsafe fn load(p: *const f64) -> V { V(unsafe { std::ptr::read_unaligned(p.cast()) }) }
        pub unsafe fn store(self, p: *mut f64) { unsafe { std::ptr::write_unaligned(p.cast(), self.0) } }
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
    #[inline(always)]
    fn scale(self, v: F) -> Self { let (p, e) = product(self.h, v); quick(p, self.l.fma(v, e)) }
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
    #[inline(always)]
    fn scale(self, v: F) -> Self {
        let a = self.0;
        let ((p0, q0), (p1, q1), (p2, q2)) = (product(a[0], v), product(a[1], v), product(a[2], v));
        let (s1, e1) = two_sum(p1, q0); let (s2, e2) = two_sum(p2, q1); let (s2, e1) = two_sum(s2, e1);
        tidy(p0, s1, s2, a[3].fma(v, q2 + e2 + e1), F::splat(0.0))
    }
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
/// The most terms of one order: in a product of N parts, 2 k + 1 of the order k and all but one of the order before. 81 for 10 parts,
/// 169 for 14, 289 for 18.
const MOST: usize = 96;
const MORE: usize = 176;
const STILL: usize = 296;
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
impl<F: Fl, const N: usize> Mul for Md<F, N> { type Output = Self; #[inline(always)] fn mul(self, o: Self) -> Self { if N > 14 { self.times::<STILL>(o) } else if N > 10 { self.times::<MORE>(o) } else { self.times::<MOST>(o) } } }
impl<F: Fl, const N: usize> Md<F, N> { #[inline(always)] fn times<const ROOM: usize>(self, o: Self) -> Self {
    let (a, b) = (self.0, o.0);
    let zero = F::splat(0.0);
    let mut out = [zero; N];
    let (mut lost, mut count) = ([zero; ROOM], 0);
    for k in 0..N - 1 {
        let mut next = [zero; ROOM];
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
    #[inline(always)]
    fn scale(self, v: F) -> Self {
        let mut out = [F::splat(0.0); N];
        let (mut lost, mut count) = ([F::splat(0.0); N], 0);
        for k in 0..N - 1 {
            let (mut r, e) = product(self.0[k], v);
            for l in lost[..count].iter_mut() { let (s, f) = two_sum(r, *l); r = s; *l = f; }
            lost[count] = e; count += 1;
            out[k] = r;
        }
        let mut r = self.0[N - 1] * v;
        for l in &lost[..count] { r = r + *l; }
        out[N - 1] = r;
        Self::tidy(out)
    }
}
type Hd<F> = Md<F, 6>;
/// Ten doubles, 160 digits: for control, and by request where more than 96 digits are lost.
type Td<F> = Md<F, 10>;
/// Fourteen doubles, 224 digits: only for the control of those.
type Fd<F> = Md<F, 14>;
/// Eighteen doubles, 288 digits: for the control where 224 are too few.
type Nd<F> = Md<F, 18>;
trait Number<F>: Copy + Add<Output = Self> + Sub<Output = Self> + Mul<Output = Self> + Neg<Output = Self> {
    fn double(v: F) -> Self;
    fn part(self, k: usize) -> F;
    fn part_mut(&mut self, k: usize) -> &mut F;
    fn scale(self, v: F) -> Self;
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
    fn power(self) -> f64 { self.re * self.re + self.im * self.im }
}

/// T of one m: rows and columns (kind, n), kind 0 = M, 1 = i N; only the pairs of the same parity are filled.
struct Block { first: usize, dim: usize, t: Vec<C> }


/// Sums of products without any rounding (after Ozaki, Ogita, Oishi and Rump 2012). Every number is cut into slices of `bits` bits on one
/// common grid, as whole numbers so small that a sum over all points of the products of two slices is exact in doubles. Slices i and j
/// give the order i + j; the orders are added, from the greatest on, until the sum stands far enough above what is left out.
const ROWS: usize = 4;
const COLS: usize = 12;
const NONE: i32 = i32::MAX / 4;
/// [group][slice][point][width], and for each group and point the place of its first slice on the grid. The slices are made when they are
/// asked for; `rest` [group][point][part][width] is what is not cut yet, `done` how many each group has.
struct Cut { points: usize, width: usize, slices: usize, bits: i32, parts: usize, top: Vec<i32>, s: Vec<f64>, rest: Vec<f64>, done: Vec<usize>,
    /// [group][point][width] the size of each number, on the same grid
    size: Vec<f64> }
#[inline(always)]
fn round(v: V) -> V { let magic = V::splat(1.5 * (1u64 << 52) as f64); (v + magic) - magic }
impl Cut {
    fn new(mut rest: Vec<f64>, points: usize, width: usize, parts: usize, bits: i32, slices: usize) -> Cut {
        let groups = rest.len() / (points * parts * width);
        let mut top = vec![NONE; groups * points];
        for (block, top) in rest.chunks_exact_mut(parts * width).zip(&mut top) {
            let big = block[..width].iter().fold(0.0f64, |a, b| a.max(b.abs()));
            if big < 2f64.powi(-900) { continue; }
            let above = ((big.to_bits() >> 52) & 0x7ff) as i32 - 1022; // big < 2^above
            *top = (bits - 1 - above).div_euclid(bits);
            let scale = 2f64.powi(bits * *top);
            for v in block.iter_mut() { *v *= scale; }
        }
        let size = rest.chunks_exact(parts * width).flat_map(|block| block[..width].iter().map(|v| v.abs())).collect();
        Cut { size, points, width, slices, bits, parts, top, s: vec![0.0; groups * slices * points * width], rest, done: vec![0; groups] }
    }
    fn need(&mut self, group: usize, count: usize) {
        let count = count.min(self.slices);
        if self.done[group] < count { match self.parts { 2 => self.go_on::<2>(group, count), 4 => self.go_on::<4>(group, count), 6 => self.go_on::<6>(group, count), 10 => self.go_on::<10>(group, count), 14 => self.go_on::<14>(group, count), _ => self.go_on::<18>(group, count) } }
    }
    fn go_on<const N: usize>(&mut self, group: usize, count: usize) {
        let (width, up) = (self.width, V::splat(2f64.powi(self.bits)));
        for g in 0..self.points {
            if self.top[group * self.points + g] == NONE { continue; }
            let block = &mut self.rest[(group * self.points + g) * N * width..][..N * width];
            for lane in (0..width).step_by(W) {
                // SAFETY: all places are inside the slices taken
                let mut r: [V; N] = std::array::from_fn(|k| unsafe { V::load(block[k * width + lane..][..W].as_ptr()) });
                for i in self.done[group]..count {
                    let q = round(r[0]);
                    unsafe { q.store(self.s[((group * self.slices + i) * self.points + g) * width + lane..][..W].as_mut_ptr()) };
                    r[0] = r[0] - q;
                    for e in r.iter_mut() { *e = *e * up; }
                    for k in 1..N { let (a, b) = two_sum(r[k - 1], r[k]); r[k - 1] = a; r[k] = b; }
                }
                for (k, v) in r.into_iter().enumerate() { unsafe { v.store(block[k * width + lane..][..W].as_mut_ptr()) }; }
            }
        }
        self.done[group] = count;
    }
}
/// m[row][column] += sum over the points of a[point][row] b[point][column]
#[inline(always)]
fn kernel(a: &[f64], b: &[f64], m: &mut [f64; ROWS * COLS]) {
    let len = a.len() / ROWS;
    assert!(b.len() == len * COLS);
    // SAFETY: a holds len x ROWS numbers and b len x COLS
    unsafe {
        let mut sum: [[V; COLS / W]; ROWS] = std::array::from_fn(|r| std::array::from_fn(|c| V::load(m.as_ptr().add(r * COLS + c * W))));
        let (mut a, mut b) = (a.as_ptr(), b.as_ptr());
        for _ in 0..len {
            let line: [V; COLS / W] = std::array::from_fn(|c| V::load(b.add(c * W)));
            for r in 0..ROWS { let f = V::splat(*a.add(r)); for c in 0..COLS / W { sum[r][c] = f.fma(line[c], sum[r][c]); } }
            a = a.add(ROWS); b = b.add(COLS);
        }
        for r in 0..ROWS { for c in 0..COLS / W { sum[r][c].store(m.as_mut_ptr().add(r * COLS + c * W)); } }
    }
}
const ORDERS: usize = 34;
/// Work space and settings of the products.
struct Product { bits: i32, most: usize, keep: i32, noise: i32, parts: usize, runs: Vec<(usize, usize, usize, i32)>, m: Vec<[f64; ROWS * COLS]>, spent: [u64; 4] }
impl Product {
    /// Two sums over the points together, a[0] b[0] + a[1] b[1]: N doubles, [row][column].
    fn add<const N: usize>(&mut self, outer: &mut [Cut], ia: [usize; 2], ga: usize, inner: &mut [Cut], ib: [usize; 2], gb: usize, rows: usize, cols: usize) -> [[f64; ROWS * COLS]; N] {
        let points = outer[ia[0]].points;
        self.runs.clear();
        let mut first = NONE;
        for q in 0..2 {
            let (x, y) = (&outer[ia[q]].top[ga * points..][..points], &inner[ib[q]].top[gb * points..][..points]);
            let mut last = NONE;
            for g in 0..points {
                let o = if x[g] == NONE || y[g] == NONE { NONE } else { x[g] + y[g] };
                if o != NONE { if o == last { self.runs.last_mut().unwrap().2 += 1; } else { self.runs.push((q, g, 1, o)); first = first.min(o); } }
                last = o;
            }
        }
        if first == NONE { return [[0.0; ROWS * COLS]; N]; }
        for v in self.m.iter_mut() { *v = [0.0; ROWS * COLS]; }
        let mut t = 0;
        let mut have = 0;
        loop {
            if t >= have {
                have = if t == 0 { ((self.keep + self.bits - 1) / self.bits) as usize } else { t + 2 };
                for q in 0..2 { outer[ia[q]].need(ga, have); inner[ib[q]].need(gb, have); }
            }
            for &(q, g, len, o) in &self.runs {
                let deep = t as i32 - (o - first);
                let (a, b) = (&outer[ia[q]], &inner[ib[q]]);
                if deep < 0 { continue; }
                for i in 0..=deep as usize {
                    let j = deep as usize - i;
                    if i >= a.slices || j >= b.slices { continue; }
                    kernel(&a.s[((ga * a.slices + i) * points + g) * ROWS..][..len * ROWS], &b.s[((gb * b.slices + j) * points + g) * COLS..][..len * COLS], &mut self.m[t]);
                    self.spent[0] += len as u64;
                }
            }
            if (t as i32 + 1) * self.bits >= self.keep {
                let r = self.settle(t);
                // the first order left out, its terms as large as they can be and of either sign
                let rest = 2f64.powi(2 * self.bits - 2 - self.bits * (t as i32 + 1)) * ((2 * points * (t + 2)) as f64).sqrt() / 3.0 * 2f64.powi(self.keep);
                let good = (0..rows).all(|i| r[0][i * COLS..][..cols].iter().all(|v| v.abs() >= rest));
                if good || t + 1 == self.most {
                    // The functions under the sum have their own error, some 2^(noise - 53 parts) of each term (K1.md, section 1). An integral that does not
                    // stand `keep` bits above that lacks digits too, however many orders are added.
                    let least = 2f64.powi(self.keep + self.noise - 53 * self.parts as i32);
                    let above = |i: usize, c: usize, terms: f64| r[0][i * COLS + c].abs() >= least * terms;
                    let mut full = good;
                    if full && !(0..rows).all(|i| (0..cols).all(|c| above(i, c, (2 * points) as f64 * 2f64.powi(2 * self.bits - 2)))) {
                        let mut terms = [0.0; ROWS * COLS];
                        for &(q, g, len, o) in &self.runs {
                            let (a, b, mut some) = (&outer[ia[q]], &inner[ib[q]], [0.0; ROWS * COLS]);
                            kernel(&a.size[(ga * points + g) * ROWS..][..len * ROWS], &b.size[(gb * points + g) * COLS..][..len * COLS], &mut some);
                            let down = 2f64.powi(-self.bits * (o - first));
                            for (to, v) in terms.iter_mut().zip(some) { *to += v * down; }
                        }
                        full = (0..rows).all(|i| (0..cols).all(|c| above(i, c, terms[i * COLS + c])));
                    }
                    self.spent[1] += 1; self.spent[2] += (t + 1) as u64; self.spent[3] += !full as u64;
                    let (half, other) = (-self.bits * first / 2, -self.bits * first - -self.bits * first / 2);
                    return r.map(|q| q.map(|v| v * 2f64.powi(half) * 2f64.powi(other)));
                }
            }
            t += 1;
        }
    }
    /// The orders 0 ... t as one number of three doubles: carries from below, then the parts, which hardly overlap, from the least on.
    fn settle<const N: usize>(&mut self, t: usize) -> [[f64; ROWS * COLS]; N] {
        let (down, up) = (V::splat(2f64.powi(-self.bits)), V::splat(2f64.powi(self.bits)));
        let mut out = [[0.0; ROWS * COLS]; N];
        for lane in (0..ROWS * COLS).step_by(W) {
            // SAFETY: lane + W <= ROWS x COLS
            unsafe {
                let zero = V::splat(0.0);
                if N != 3 {
                    let (mut carry, mut sum) = (zero, Md([zero; N]));
                    for i in (0..=t).rev() {
                        let v = V::load(self.m[i].as_ptr().add(lane)) + carry;
                        carry = if i == 0 { zero } else { round(v * down) };
                        sum = Md::double((v - carry * up) * V::splat(2f64.powi(-self.bits * i as i32))) + sum;
                    }
                    for (to, v) in out.iter_mut().zip(sum.0) { v.store(to.as_mut_ptr().add(lane)); }
                    continue;
                }
                let (mut carry, mut h, mut l, mut r) = (zero, zero, zero, zero);
                for i in (0..=t).rev() {
                    let v = V::load(self.m[i].as_ptr().add(lane)) + carry;
                    carry = if i == 0 { zero } else { round(v * down) };
                    let (s, e) = two_sum((v - carry * up) * V::splat(2f64.powi(-self.bits * i as i32)), h);
                    let (e, f) = two_sum(e, l);
                    let (a, b) = fast(s, e);
                    let (b, d) = fast(b, r + f);
                    h = a; l = b; r = d;
                }
                for (to, v) in out.iter_mut().zip([h, l, r]) { v.store(to.as_mut_ptr().add(lane)); }
            }
        }
        out
    }
}

/// An entry of Q: three doubles, for the elimination loses digits too; five in the control runs.
type E<const N: usize> = Cx<Md<f64, N>>;
fn lone<const N: usize>(v: f64) -> Md<f64, N> { let mut a = [0.0; N]; a[0] = v; Md(a) }
/// e - a b, all complex. One sum with one tidying up at its end.
trait Step: Copy { fn less(e: Cx<Self>, a: &Cx<Self>, b: &Cx<Self>) -> Cx<Self>; }
/// e + a b + c d
#[inline(always)]
fn more2(e: Dd<V>, a: Dd<V>, b: Dd<V>, c: Dd<V>, d: Dd<V>) -> Dd<V> {
    let ((p, p1), (q, q1)) = (product(a.h, b.h), product(c.h, d.h));
    let (s, x) = two_sum(p, q);
    let (s, y) = two_sum(e.h, s);
    let low = a.h.fma(b.l, a.l.fma(b.h, c.h.fma(d.l, c.l.fma(d.h, p1 + q1))));
    let (h, l) = fast(s, e.l + (x + y + low));
    Dd { h, l }
}
#[inline(always)]
fn more3(e: Md<V, 3>, a: Md<V, 3>, b: Md<V, 3>, c: Md<V, 3>, d: Md<V, 3>) -> Md<V, 3> {
    let (e, a, b, c, d) = (e.0, a.0, b.0, c.0, d.0);
    let ((p, p1), (q, q1)) = (product(a[0], b[0]), product(c[0], d[0]));
    let (s, x) = two_sum(p, q);
    let (s, y) = two_sum(e[0], s);
    let (mut t, mut u) = (e[1], e[2]);
    for (v, w) in [product(a[0], b[1]), product(a[1], b[0]), product(c[0], d[1]), product(c[1], d[0])] { let (z, f) = two_sum(t, v); t = z; u = u + (f + w); }
    for v in [p1, q1, x, y] { let (z, f) = two_sum(t, v); t = z; u = u + f; }
    u = a[0].fma(b[2], a[1].fma(b[1], a[2].fma(b[0], u)));
    u = c[0].fma(d[2], c[1].fma(d[1], c[2].fma(d[0], u)));
    let (t, u) = two_sum(t, u); let (s, t) = two_sum(s, t); let (t, u) = two_sum(t, u);
    let (s, t) = fast(s, t);
    Md([s, t, u])
}
impl Step for Dd<V> { #[inline(always)] fn less(e: Cx<Self>, a: &Cx<Self>, b: &Cx<Self>) -> Cx<Self> { Cx { re: more2(e.re, -a.re, b.re, a.im, b.im), im: more2(e.im, -a.re, b.im, -a.im, b.re) } } }
impl Step for Md<V, 3> { #[inline(always)] fn less(e: Cx<Self>, a: &Cx<Self>, b: &Cx<Self>) -> Cx<Self> { Cx { re: more3(e.re, -a.re, b.re, a.im, b.im), im: more3(e.im, -a.re, b.im, -a.im, b.re) } } }
impl Step for Md<V, 5> { #[inline(always)] fn less(e: Cx<Self>, a: &Cx<Self>, b: &Cx<Self>) -> Cx<Self> { e - *a * *b } }
impl Step for Md<V, 7> { #[inline(always)] fn less(e: Cx<Self>, a: &Cx<Self>, b: &Cx<Self>) -> Cx<Self> { e - *a * *b } }
trait Entry<const N: usize> { fn of(v: Md<f64, N>) -> Self; }
impl Entry<3> for Dd<f64> { fn of(v: Md<f64, 3>) -> Self { let (h, l) = fast(v.0[0], v.0[1] + v.0[2]); Dd { h, l } } }
impl<const N: usize> Entry<N> for Md<f64, N> { fn of(v: Md<f64, N>) -> Self { v } }

macro_rules! eliminate { ($name:ident, $entry:expr, $kind:ty, $lanes:ty, $parts:expr, $steps:expr) => {
/// T Q(h) = - Q(j) by elimination. Both are given [outer wave][inner wave], and should stand with the highest waves first: from there
/// the least is lost. T transposed: [inner][outer]; and if `inside`, the inverse of Q(h) for the outer waves [outer][inner].
fn $name(size: usize, qh: &[E<$entry>], qj: &[E<$entry>], inside: bool) -> (Vec<C>, Vec<E<$entry>>) {
    type N = $kind;
    type Z = Cx<N>;
    type Zl = Cx<$lanes>;
    let one = |v: f64| <N as Number<f64>>::double(v);
    let abs = |v: Z| v.re.part(0).hypot(v.im.part(0));
    let nil = <$lanes as Number<V>>::double(V::splat(0.0));
    let wide = size.div_ceil(W);
    let both = if inside { 3 } else { 2 } * wide;
    let of = |v: &E<$entry>| Cx { re: <N as Entry<$entry>>::of(v.re), im: <N as Entry<$entry>>::of(v.im) };
    let put = |e: &mut Zl, lane: usize, v: Z| for k in 0..$parts { for (to, v) in [(e.re.part_mut(k), v.re.part(k)), (e.im.part_mut(k), v.im.part(k))] { let mut a = to.lanes(); a[lane] = v; *to = V::from(a); } };
    let get = |r: &[Zl], i: usize| { let (e, lane) = (&r[i / W], i % W); let mut v = Cx { re: one(0.0), im: one(0.0) }; for k in 0..$parts { *v.re.part_mut(k) = e.re.part(k).lanes()[lane]; *v.im.part_mut(k) = e.im.part(k).lanes()[lane]; } v };
    let spread = |v: Z| { let mut e = Cx { re: nil, im: nil }; for k in 0..$parts { *e.re.part_mut(k) = V::splat(v.re.part(k)); *e.im.part_mut(k) = V::splat(v.im.part(k)); } e };
    let mut rows: Vec<Vec<Zl>> = (0..size).map(|j| {
        let mut r = vec![Cx { re: nil, im: nil }; both];
        let most = (0..size).map(|i| abs(of(&qh[i * size + j]))).fold(0.0, f64::max);
        let f = one(1.0 / most);
        for i in 0..size {
            let (a, b) = (of(&qh[i * size + j]), of(&qj[i * size + j]));
            put(&mut r[i / W], i % W, Cx { re: a.re * f, im: a.im * f });
            put(&mut r[wide + i / W], i % W, Cx { re: -(b.re * f), im: -(b.im * f) });
        }
        if inside { put(&mut r[2 * wide + j / W], j % W, Cx { re: f, im: one(0.0) }); }
        r
    }).collect();
    for k in 0..size {
        let best = (k..size).max_by(|&a, &b| abs(get(&rows[a], k)).total_cmp(&abs(get(&rows[b], k)))).unwrap();
        rows.swap(k, best);
        let v = get(&rows[k], k);
        let q = v.re * v.re + v.im * v.im;
        let mut a = one(1.0 / q.part(0));
        for _ in 0..$steps { a = a + a * (one(1.0) - q * a); }
        let inv = spread(Cx { re: v.re * a, im: -(v.im * a) });
        for e in rows[k][k / W..].iter_mut() { *e = *e * inv; }
        let pivot = std::mem::take(&mut rows[k]);
        for (i, r) in rows.iter_mut().enumerate() {
            if i == k { continue; }
            let f = get(r, k);
            if abs(f) == 0.0 { continue; }
            let f = spread(f);
            for (e, p) in r[k / W..].iter_mut().zip(&pivot[k / W..]) { *e = Step::less(*e, &f, p); }
        }
        rows[k] = pivot;
    }
    let low = |v: Z| c(v.re.part(0), v.im.part(0));
    let wide3 = |v: Z| { let mut e = Cx { re: lone(0.0), im: lone(0.0) }; for k in 0..$parts { e.re.0[k] = v.re.part(k); e.im.0[k] = v.im.part(k); } e };
    let t = rows.iter().flat_map(|r| (0..size).map(|i| low(get(r, wide * W + i)))).collect();
    (t, if inside { rows.iter().flat_map(|r| (0..size).map(|i| wide3(get(r, 2 * wide * W + i)))).collect() } else { Vec::new() })
}
} }
eliminate!(short, 3, Dd<f64>, Dd<V>, 2, 2);
eliminate!(long, 3, Md<f64, 3>, Md<V, 3>, 3, 3);
eliminate!(ample, 5, Md<f64, 5>, Md<V, 5>, 5, 4);
eliminate!(amplest, 7, Md<f64, 7>, Md<V, 7>, 7, 4);
trait Solve: Sized { fn solve(long: bool, size: usize, qh: &[Self], qj: &[Self], inside: bool) -> (Vec<C>, Vec<Self>); }
impl Solve for E<3> { fn solve(l: bool, size: usize, qh: &[Self], qj: &[Self], inside: bool) -> (Vec<C>, Vec<Self>) { if l { long(size, qh, qj, inside) } else { short(size, qh, qj, inside) } } }
impl Solve for E<5> { fn solve(_: bool, size: usize, qh: &[Self], qj: &[Self], inside: bool) -> (Vec<C>, Vec<Self>) { ample(size, qh, qj, inside) } }
impl Solve for E<7> { fn solve(_: bool, size: usize, qh: &[Self], qj: &[Self], inside: bool) -> (Vec<C>, Vec<Self>) { amplest(size, qh, qj, inside) } }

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
    let parts: Vec<D> = (0..=two).map(|l| d(l.max(1) as f64).inv()).collect();
    (0..n).map(|i| {
        let mut guess = (std::f64::consts::PI * (i as f64 + 0.75) / (two as f64 + 0.5)).cos();
        for _ in 0..6 {
            let (mut a, mut b) = (1.0, guess);
            for l in 2..=two { let q = (guess * b * (2 * l - 1) as f64 - a * (l - 1) as f64) / l as f64; a = b; b = q; }
            guess -= b * (guess * guess - 1.0) / ((guess * b - a) * two as f64);
        }
        let mut x = d(guess);
        let mut slope = d(0.0);
        for _ in 0..$steps + 1 {
            let (mut a, mut b) = (d(1.0), x);
            for l in 2..=two { let q = ((x * b).scale((2 * l - 1) as f64) - a.scale((l - 1) as f64)) * parts[l]; a = b; b = q; }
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
    for l in (1..=top).rev() { let v = u[l] * one; let k = (2 * l + 1) as f64; u[l - 1] = Cx { re: v.re.scale(k), im: v.im.scale(k) } - u[l + 1]; }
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

/// The surface, four points at once: [n][points / 4] for the functions of the radius.
pub struct Surface { wide: usize, mu: Vec<L>, sin: Vec<L>, over: Vec<L>, tilt: Vec<L>, weight: Vec<L>, one: Vec<L>, inner: Vec<Cx<L>>, j: Vec<L>, jd: Vec<L>, y: Vec<L>, yd: Vec<L>, w: Vec<Cx<L>>, wd: Vec<Cx<L>>,
    /// n (n + 1) tilt times the function over its argument
    jt: Vec<L>, yt: Vec<L>, wt: Vec<Cx<L>> }

pub fn surface(x: f64, ratio: f64, index: C, waves: usize, half: usize) -> Surface {
    let index = z(index.re, index.im);
    let across = d(x * ratio.powf(-1.0 / 3.0));
    let along = across * d(ratio);
    let (qa, qc) = ((across * across).inv(), (along * along).inv());
    let wide = half.div_ceil(W);
    let (none, zero) = (vec![nil(); wide], vec![Cx { re: nil(), im: nil() }; wide]);
    let (many, zeros) = (vec![nil(); wide * (waves + 1)], vec![Cx { re: nil(), im: nil() }; wide * (waves + 1)]);
    let many2 = many.clone();
    let mut s = Surface { wide, mu: none.clone(), sin: none.clone(), over: none.clone(), tilt: none.clone(), weight: none.clone(), one: none, inner: zero, j: many.clone(), jd: many.clone(), y: many.clone(), yd: many, w: zeros.clone(), wd: zeros.clone(), jt: many2.clone(), yt: many2, wt: zeros };
    let set = |to: &mut L, lane: usize, v: D| for k in 0..$parts { let e = to.part_mut(k); let mut a = e.lanes(); a[lane] = v.part(k); *e = V::from(a); };
    for (g, (mu, weight)) in gauss(half).into_iter().enumerate() {
        let (at, lane) = (g / W, g % W);
        let s2 = d(1.0) - mu * mu;
        let sin = s2.sqrt();
        let r2 = (s2 * qa + mu * mu * qc).inv();
        let rho = r2.sqrt();
        let one = rho.inv();
        for (to, v) in [(&mut s.mu, mu), (&mut s.sin, sin), (&mut s.over, sin.inv()), (&mut s.tilt, -(r2 * sin * mu * (qa - qc))), (&mut s.weight, weight * r2), (&mut s.one, one)] { set(&mut to[at], lane, v); }
        let j: Vec<D> = bessel(Cx { re: rho, im: d(0.0) }, waves).iter().map(|v| v.re).collect();
        let cos = j[0] - rho * j[1];
        let mut y = vec![-(cos * one), -(cos * one * one) - j[0]];
        for l in 1..waves { let q = y[l] * one * d((2 * l + 1) as f64) - y[l - 1]; y.push(q); }
        let rho1 = index.times(rho);
        put(&mut s.inner[at], lane, rho1.inv());
        let w = bessel(rho1, waves);
        for l in 0..=waves { let to = l * wide + at; set(&mut s.j[to], lane, j[l]); set(&mut s.y[to], lane, y[l]); put(&mut s.w[to], lane, w[l]); }
    }
    // a place without a point has the weight 0; (x f)' / x = f_(n-1) - n f_n / x
    for l in 1..=waves { for g in 0..wide {
        let (n, at) = (V::splat(l as f64), l * wide + g);
        let (a, b, v) = (s.j[at] * s.one[g], s.y[at] * s.one[g], s.w[at] * s.inner[g]);
        s.jd[at] = s.j[at - wide] - a.scale(n);
        s.yd[at] = s.y[at - wide] - b.scale(n);
        s.wd[at] = s.w[at - wide] - Cx { re: v.re.scale(n), im: v.im.scale(n) };
        let tilt = s.tilt[g].scale(V::splat((l * (l + 1)) as f64));
        (s.jt[at], s.yt[at], s.wt[at]) = (a * tilt, b * tilt, Cx { re: v.re * tilt, im: v.im * tilt });
    } }
    // the weight goes to the functions of the outer waves
    for f in [&mut s.j, &mut s.jd, &mut s.jt, &mut s.y, &mut s.yd, &mut s.yt] { for (at, v) in f.iter_mut().enumerate() { *v = *v * s.weight[at % wide]; } }
    s
}

/// T of one m, and if `inside`, the energy that flows into the particle, summed over its columns (every wave of unit strength).
pub fn matrix<const N: usize>(m: usize, s: &Surface, index: C, waves: usize, inside: bool, keep: i32, noise: i32, long: bool, spent: &mut [f64; 7]) -> (Block, f64) where E<N>: Solve {
    let clock = std::time::Instant::now();
    let first = m.max(1);
    let dim = waves + 1 - first;
    let mut out = Block { first, dim, t: vec![c(0.0, 0.0); 4 * dim * dim] };
    let mm = (m * m) as f64;
    let points = s.wide * W;
    let most = (53 * $parts + 45) / 20 + 2;
    let bits = ((55.0 - ((2 * points * most) as f64).log2()) / 2.0) as i32;
    // angular functions with the norm of vector waves: d, pi = m d / sin, tau = d'
    let start: Vec<L> = (1..=m).map(|l| (d((2 * l + 1) as f64) * d((2 * l) as f64).inv()).sqrt().wide()).collect();
    let step: Vec<(L, L)> = (m + 1..=waves).map(|n| {
        let (nn, k) = ((n * n) as f64, (n - 1) as f64);
        ((d(4.0 * nn - 1.0) * d(nn - mm).inv()).sqrt().wide(), ((d(k * k) - d(mm)) * d(4.0 * k * k - 1.0).inv()).sqrt().wide())
    }).collect();
    let last: Vec<(L, L)> = (first..=waves).map(|n| {
        let q = n as f64;
        (d(q * (q + 1.0)).sqrt().inv().wide(), (d((2.0 * q + 1.0) * (q * q - mm)) * d(2.0 * q - 1.0).inv()).sqrt().wide())
    }).collect();
    // n of one parity stand together: in tiles of ROWS as outer waves, in panels of COLS as inner ones
    let class = |e: usize| (first..=waves).filter(move |n| (n - m) % 2 == e);
    let len: [usize; 2] = std::array::from_fn(|e| class(e).count());
    let place = |n: usize| { let e = (n - m) % 2; (e, (n - m - e) / 2 - (first - m + 1 - e) / 2) };
    let row = |of: &mut Vec<f64>, at: usize, lanes: usize, g: usize, v: L| for k in 0..$parts { for (q, x) in v.part(k).lanes().into_iter().enumerate() { of[(((at / lanes) * points + g * W + q) * $parts + k) * lanes + at % lanes] = x; } };
    // outer: [parity][j, y][four functions]; inner: [parity][re, im][w pi, w tau, wd pi, wd tau + ...]
    let mut outer: Vec<Vec<f64>> = (0..16).map(|i| vec![0.0; len[i / 8].div_ceil(ROWS) * ROWS * points * $parts]).collect();
    let mut inner: Vec<Vec<f64>> = (0..16).map(|i| vec![0.0; len[i / 8].div_ceil(COLS) * COLS * points * $parts]).collect();
    for g in 0..s.wide {
        let mut top = d(0.5).sqrt().wide();
        for q in &start { top = top * s.sin[g] * *q; }
        let (mut before, mut a, mut turn) = (nil(), top, s.mu[g] * top); // n - 1, n and mu times it, from n = m
        for n in m..=waves {
            if n > m { let (up, back) = &step[n - m - 1]; let next = *up * (turn - *back * before); before = a; a = next; turn = s.mu[g] * a; }
            if n == 0 { continue; }
            let (norm, back) = last[n - first];
            let (e, i) = place(n);
            let at = n * s.wide + g;
            let dd = a * norm;
            let pi = (dd * s.over[g]).scale(V::splat(m as f64));
            let tau = (turn.scale(V::splat(n as f64)) - back * before) * s.over[g] * norm;
            for (h, (f, fd, ft)) in [(s.j[at], s.jd[at], s.jt[at]), (s.y[at], s.yd[at], s.yt[at])].into_iter().enumerate() {
                for (q, v) in [fd * pi, fd * tau + ft * dd, f * pi, f * tau].into_iter().enumerate() { row(&mut outer[e * 8 + h * 4 + q], i, ROWS, g, v); }
            }
            let (w, wd, wt) = (s.w[at], s.wd[at], s.wt[at]);
            for (h, w, wd, wt) in [(0, w.re, wd.re, wt.re), (1, w.im, wd.im, wt.im)] {
                if h == 1 && index.im == 0.0 { continue; } // nothing absorbs: these stay 0
                for (q, v) in [w * pi, w * tau, wd * pi, wd * tau + wt * dd].into_iter().enumerate() { row(&mut inner[e * 8 + h * 4 + q], i, COLS, g, v); }
            }
        }
    }
    spent[0] += clock.elapsed().as_secs_f64(); let clock = std::time::Instant::now();
    let mut outer: Vec<Cut> = outer.into_iter().map(|v| Cut::new(v, points, ROWS, $parts, bits, most)).collect();
    let mut kept = Vec::new();
    if inside { kept = inner.clone(); }
    let mut inner: Vec<Cut> = inner.into_iter().map(|v| Cut::new(v, points, COLS, $parts, bits, most)).collect();
    spent[1] += clock.elapsed().as_secs_f64(); let clock = std::time::Instant::now();
    // the sums that both kinds of waves share, [parity out][parity in][j, y][first, second]: X and Y for n of one parity, U and V else
    let mut product = Product { bits, most, keep, noise, parts: $parts, runs: Vec::new(), m: vec![[0.0; ROWS * COLS]; ORDERS.max(most)], spent: [0; 4] };
    let mut sums: Vec<Vec<E<N>>> = Vec::with_capacity(16);
    for e in 0..2 { for e1 in 0..2 { for h in 0..2 { for second in 0..2 {
        let mut to = vec![Cx { re: lone(0.0), im: lone(0.0) }; len[e] * len[e1]];
        let row = [e * 8 + h * 4 + 2 * second, e * 8 + h * 4 + 2 * second + 1];
        let col = match (e == e1, second) { (true, 0) => [0, 1], (true, _) => [2, 3], (false, 0) => [3, 2], (false, _) => [1, 0] };
        for part in 0..2 {
            let col = [e1 * 8 + part * 4 + col[0], e1 * 8 + part * 4 + col[1]];
            for panel in 0..len[e1].div_ceil(COLS) { for tile in 0..len[e].div_ceil(ROWS) {
                let (rows, cols) = (ROWS.min(len[e] - tile * ROWS), COLS.min(len[e1] - panel * COLS));
                let r = product.add(&mut outer, row, tile, &mut inner, col, panel, rows, cols);
                for i in 0..rows { for k in 0..cols {
                    let v = &mut to[(tile * ROWS + i) * len[e1] + panel * COLS + k];
                    *(if part == 0 { &mut v.re } else { &mut v.im }) = Md(r.map(|part| part[i * COLS + k]));
                } }
            } }
        }
        sums.push(to);
    } } } }
    spent[2] += clock.elapsed().as_secs_f64(); let clock = std::time::Instant::now();
    for (a, b) in spent[4..].iter_mut().zip([product.spent[1], product.spent[2], product.spent[3]]) { *a += b as f64; }
    let by: E<N> = Cx { re: lone(index.re), im: lone(index.im) };
    let mut taken = 0.0;
    for parity in 0..2 {
        // kind 0 = M has n of this parity, kind 1 = N of the other
        let mut list: Vec<(usize, usize)> = (0..2).flat_map(|k| class((parity + k) % 2).map(move |n| (k, n))).collect();
        list.reverse(); // the elimination begins with the highest waves
        let size = list.len();
        if size == 0 { continue; }
        let q: [Vec<E<N>>; 2] = std::array::from_fn(|h| list.iter().flat_map(|&(k, n)| { let (sums, list) = (&sums, &list); list.iter().map(move |&(k1, n1)| {
            let ((e, i), (e1, i1)) = (place(n), place(n1));
            let v = |second: usize| sums[((e * 2 + e1) * 2 + h) * 2 + second][i * len[e1] + i1];
            match (k, k1) { (0, 0) => v(0) - by * v(1), (1, 1) => v(1) - by * v(0), (1, _) => by * v(0) + v(1), _ => v(0) + by * v(1) }
        }) }).collect());
        let qh: Vec<E<N>> = q[0].iter().zip(&q[1]).map(|(j, y)| Cx { re: j.re - y.im, im: j.im + y.re }).collect(); // h = j + i y
        let (t, inverse) = Solve::solve(long, size, &qh, &q[0], inside);
        let to = |(k, n): (usize, usize)| k * dim + n - first;
        for (col, &a) in list.iter().enumerate() { for (row, &b) in list.iter().enumerate() { out.t[to(b) * 2 * dim + to(a)] = t[col * size + row]; } }
        if inside {
            // the waves within for a unit wave from without are i / 2 of a column of Q(h)^-1; with the four sums that they make at a
            // point (those of the rows of M) the flux through it is - U conj(X) - P conj(Y)
            let weight: Vec<f64> = s.weight.iter().flat_map(|v| v.part(0).lanes()).collect();
            let value = |e: usize, i: usize, q: usize, g: usize| { let f = |h: usize| { let at = ((i / COLS * points + g) * $parts) * COLS + i % COLS; let v = &kept[e * 8 + h * 4 + q]; Md(std::array::from_fn(|k| if k < $parts { v[at + k * COLS] } else { 0.0 })) }; Cx { re: f(0), im: f(1) } };
            for g in 0..points { if weight[g] == 0.0 { continue; }
                let line: Vec<[E<N>; 4]> = list.iter().map(|&(k, n)| { let (e, i) = place(n); let f: [E<N>; 4] = std::array::from_fn(|q| value(e, i, q, g)); let low = |v: E<N>| { let r = by * v; Cx { re: -r.re, im: -r.im } };
                    if k == 0 { [f[0], f[1], low(f[2]), low(f[3])] } else { [f[3], f[2], by * f[1], by * f[0]] } }).collect();
                for wave in 0..size {
                    let mut f: [E<N>; 4] = [Cx { re: lone(0.0), im: lone(0.0) }; 4];
                    for (i, l) in line.iter().enumerate() { let v = inverse[wave * size + i]; for q in 0..4 { f[q] = f[q] + l[q] * v; } }
                    let flow = |a: E<N>, b: E<N>| a.im * b.re - a.re * b.im; // the imaginary part of a conj(b)
                    taken -= (flow(f[0], f[2]) + flow(f[1], f[3])).0[0] * weight[g] / 2.0; // both halves of the surface, |i / 2|^2
                }
            }
        }
    }
    spent[3] += clock.elapsed().as_secs_f64();
    (out, taken)
}
} } }
exact!(pairs, Dd, 2, 2, 0.34);
exact!(fours, Qd, 4, 4, 0.6);
exact!(sixes, Hd, 6, 6, 0.6);
exact!(tens, Td, 10, 10, 0.9);
exact!(fourteens, Fd, 14, 14, 0.9);
exact!(eighteens, Nd, 18, 18, 0.9);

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

/// Room for two numbers of every point, four at a time.
const TURNS: usize = COLS / 2;
/// (extinction, scattering, reciprocity, optical theorem, elements at the angles) with the norm of `usage`; the first angle is 0.
///
/// Light of one circular sense is enough: a mirror through the axis turns it into the other, E'(-M, theta + i phi) = E(M, theta - i phi).
/// With the powers of i taken into T, what comes in is real, and T for m and -m differ by the signs of a chessboard, which are given to
/// what comes in and goes out. All the rest are products of matrices, several turns at once.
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
    let (side, big) = (waves, 2 * waves + 1);
    let sign = |k: usize| if k % 2 == 0 { 1.0 } else { -1.0 };
    let rot = [c(1.0, 0.0), c(0.0, 1.0), c(-1.0, 0.0), c(0.0, -1.0)]; // i^n
    // T with the powers of i, both kinds of incoming waves in one: [M re, M im, N re, N im][tile][n in][4 n out]
    let work: Vec<[Vec<f64>; 4]> = t.iter().map(|b| {
        let mut to: [Vec<f64>; 4] = std::array::from_fn(|_| vec![0.0; b.dim.div_ceil(ROWS) * ROWS * b.dim]);
        for k in 0..2 { for n in 0..b.dim { for k1 in 0..2 { for n1 in 0..b.dim {
            let v = b.t[(k * b.dim + n) * 2 * b.dim + k1 * b.dim + n1] * rot[(3 * (n + b.first + 1) + n1 + b.first + if k1 == 0 { 3 } else { 0 }) % 4]; // (-i)^(n+1) i^n1, -i for M
            let at = (n / ROWS * b.dim + n1) * ROWS + n % ROWS;
            to[2 * k][at] += v.re; to[2 * k + 1][at] += v.im;
        } } } }
        to
    }).collect();
    // the far field at each angle: [M >= 0][tau - pi, tau + pi][panel][n][angle]
    let count = angles.len();
    let panels = count.div_ceil(COLS);
    let low = |a: usize| a.max(1);
    let mut far: Vec<[Vec<f64>; 2]> = (0..=side).map(|a| std::array::from_fn(|_| vec![0.0; panels * (waves + 1 - low(a)) * COLS])).collect();
    let mut w = vec![0.0; waves + 1];
    for (k, a) in angles.iter().enumerate() {
        // tau -+ pi = +-sqrt(n (n + 1)) d(m, -+1), at every angle (tools/limit.py): nothing is divided by the sine, and straight on and
        // straight back d is 0 or +-1. There the cosine is set, for that of a rounded angle need not be 1
        let mu = if *a == 0.0 { 1.0 } else if *a == 180.0 { -1.0 } else { a.to_radians().cos() };
        for m in 0..=side { for (q, sense, sign) in [(0, -1, 1.0), (1, 1, -1.0)] {
            wigner(m as i64, sense, mu, waves, &ln, &mut w);
            for n in low(m)..=waves { far[m][q][(k / COLS * (waves + 1 - low(m)) + n - low(m)) * COLS + k % COLS] = sign * (n as f64 + 0.5).sqrt() * w[n]; }
        } }
    }
    // sqrt(n^2 - a^2) and one over it, for all a from -side on; rows filled up to whole vectors
    let span = big.div_ceil(W) * W;
    let (mut root, mut over) = (vec![0.0; (waves + 2) * span], vec![0.0; (waves + 2) * span]);
    for n in 1..=waves + 1 { for a in 0..big {
        let k = a.abs_diff(side);
        if k <= n { let v = ((n * n - k * k) as f64).sqrt(); root[n * span + a] = v; if k < n { over[n * span + a] = 1.0 / v; } }
    } }
    let line: Vec<f64> = (0..span).map(|a| a as f64 - side as f64).collect();
    let mut sum = vec![[0.0f64; 6 * W]; count.div_ceil(W)];
    // products of four functions of degree `waves` in the turn: Gauss's rule of twice waves + 1 points is exact for them, and half of
    // the points are enough for a body with a mirror plane
    let turns: Vec<(f64, f64)> = pairs::gauss(waves + 1).iter().map(|(x, w)| (x.h, w.h)).collect();
    // what is scattered, in the frame of the light: [n][b, -b][M re, M im, N re, N im][a]
    let mut lab = vec![vec![0.0f64; (waves + 1) * 8 * span]; TURNS];
    let mut packed = vec![[vec![0.0f64; (waves + 1) * ROWS], vec![0.0f64; (waves + 1) * ROWS]]; TURNS];
    let mut fields = vec![vec![0.0f64; big * 4 * panels * COLS]; TURNS]; // [M][theta + i phi re, im, theta - i phi re, im][angle]
    let mut go = vec![vec![0.0f64; COLS * 4 * (waves + 1)]; side + 1]; // [b][turn, +-][part][n]
    for batch in turns.chunks(TURNS) {
        for (b, block) in t.iter().enumerate() {
            let mut come = vec![0.0; block.dim * COLS];
            for (i, (cos, _)) in batch.iter().enumerate() { for h in 0..if b == 0 { 1 } else { 2 } { // -0 is 0
                wigner(1, if h == 0 { b as i64 } else { -(b as i64) }, *cos, waves, &ln, &mut w);
                for n in block.first..=waves { come[(n - block.first) * COLS + 2 * i + h] = w[n] * ((2 * n + 1) as f64 / 2.0).sqrt() * if h == 0 { 1.0 } else { sign(n) }; }
            } }
            for part in 0..4 { for tile in 0..block.dim.div_ceil(ROWS) {
                let mut m = [0.0; ROWS * COLS];
                kernel(&work[b][part][tile * block.dim * ROWS..][..block.dim * ROWS], &come, &mut m);
                for r in 0..ROWS.min(block.dim - tile * ROWS) {
                    let n = block.first + tile * ROWS + r;
                    for i in 0..COLS { go[b][(i * 4 + part) * (waves + 1) + n] = m[r * COLS + i] * if i % 2 == 0 { 1.0 } else { sign(n + b) }; }
                }
            } }
        }
        for (i, (cos, _)) in batch.iter().enumerate() {
            let lab = &mut lab[i];
            lab.fill(0.0);
            let (low1, high1) = ((1.0 - cos).ln() / 2.0, (1.0 + cos).ln() / 2.0);
            // d^n_(a b) for four b >= 0 and every a at once, n after n
            for from in (0..=side).step_by(4) {
                let lanes = 4.min(side + 1 - from);
                let mut d = vec![0.0f64; 4 * span];
                let mut before = vec![0.0f64; 4 * span];
                for n in from..=waves {
                    for q in 0..lanes {
                        let b = from + q;
                        if n < b { continue; }
                        let d = &mut d[q * span..][..span];
                        let start = |a: i64| {
                            let (p, r) = ((a - b as i64).unsigned_abs() as usize, (a + b as i64).unsigned_abs() as usize);
                            let power = |k: usize, v: f64| if k == 0 { 0.0 } else { k as f64 * v };
                            (if b as i64 >= a || p % 2 == 0 { 1.0 } else { -1.0 }) * (0.5 * (ln[2 * n] - ln[p] - ln[r]) - n as f64 * std::f64::consts::LN_2 + power(p, low1) + power(r, high1)).exp()
                        };
                        if n == b { for a in 0..=2 * n { d[side - n + a] = start(a as i64 - n as i64); } } else { d[side - n] = start(-(n as i64)); d[side + n] = start(n as i64); }
                    }
                    if n > 0 {
                        // SAFETY: every row is `span` long, and `at` stays below it by whole vectors
                        unsafe {
                            let (begin, end) = ((side - n) / W * W, side + n + 1);
                            let g = |q: usize, h: usize, part: usize| V::splat(if q < lanes { go[from + q][((2 * i + h) * 4 + part) * (waves + 1) + n] } else { 0.0 });
                            for h in 0..2 {
                                let f: [[V; 4]; 4] = std::array::from_fn(|part| std::array::from_fn(|q| g(q, h, part)));
                                for part in 0..4 {
                                    let to = lab[(n * 8 + h * 4 + part) * span..][..span].as_mut_ptr();
                                    for at in (begin..end).step_by(W) {
                                        let mut v = V::load(to.add(at));
                                        for q in 0..4 { v = f[part][q].fma(V::load(d.as_ptr().add(q * span + at)), v); }
                                        v.store(to.add(at));
                                    }
                                }
                            }
                        }
                    }
                    if n == waves { break; }
                    let (u, v) = (n as f64, n as f64 + 1.0);
                    for q in 0..lanes {
                        let b = from + q;
                        if n < b { continue; }
                        let (d, before) = (&mut d[q * span..][..span], &mut before[q * span..][..span]);
                        if n == 0 { before[side] = d[side]; d[side] *= cos; continue; }
                        let (fb, gb) = (root[n * span + side + b], over[(n + 1) * span + side + b]);
                        // SAFETY: as above
                        unsafe {
                            let scale = gb / u;
                            let (p0, p1, p2) = (V::splat((2.0 * u + 1.0) * u * v * cos * scale), V::splat(-(2.0 * u + 1.0) * b as f64 * scale), V::splat(-v * fb * scale));
                            let (fa, ga) = (root[n * span..][..span].as_ptr(), over[(n + 1) * span..][..span].as_ptr());
                            for at in ((side - n) / W * W..side + n + 1).step_by(W) {
                                let (now, old) = (V::load(d.as_ptr().add(at)), V::load(before.as_ptr().add(at)));
                                let next = (p1.fma(V::load(line.as_ptr().add(at)), p0) * now + p2 * V::load(fa.add(at)) * old) * V::load(ga.add(at));
                                now.store(before.as_mut_ptr().add(at));
                                next.store(d.as_mut_ptr().add(at));
                            }
                        }
                    }
                }
            }
        }
        for f in fields.iter_mut() { f.fill(0.0); }
        for a in 0..=side {
            let from = low(a);
            let len = waves + 1 - from;
            let s = sign(a);
            for i in 0..batch.len() { for n in from..=waves {
                let v = |a: usize, part: usize| { let l = &lab[i][n * 8 * span..]; l[part * span + a] + s * l[(4 + part) * span + 2 * side - a] };
                let circle = |a: usize| { let (pm, pn) = (c(v(a, 0), v(a, 1)), c(v(a, 2), v(a, 3))); (c(pn.re + pm.im, pn.im - pm.re), c(pn.re - pm.im, pn.im + pm.re)) }; // N - i M, N + i M
                let ((p, m), (p1, m1)) = (circle(side + a), circle(side - a));
                packed[i][0][(n - from) * ROWS..][..ROWS].copy_from_slice(&[p.re, p.im, s * m1.re, s * m1.im]);
                packed[i][1][(n - from) * ROWS..][..ROWS].copy_from_slice(&[m.re, m.im, s * p1.re, s * p1.im]);
            } }
            for g in 0..2 { for panel in 0..panels { for i in 0..batch.len() {
                let mut m = [0.0; ROWS * COLS];
                kernel(&packed[i][g][..len * ROWS], &far[a][g][panel * len * COLS..][..len * COLS], &mut m);
                // +M gives this circle, -M the other
                for (r, (to, part)) in [(side + a, 2 * g), (side + a, 2 * g + 1), (side - a, 2 - 2 * g), (side - a, 3 - 2 * g)].into_iter().enumerate() {
                    if a == 0 && r > 1 { continue; } // M = 0 is its own other
                    fields[i][(to * 4 + part) * panels * COLS + panel * COLS..][..COLS].copy_from_slice(&m[r * COLS..][..COLS]);
                }
            } } }
        }
        for (i, (_, weight)) in batch.iter().enumerate() {
            let f = &fields[i];
            // straight on, as polarised as it came, both senses alike; minus, for `come` leaves out the common sign of d^n_(+-1 0) near 0
            ahead -= 2.0 * weight * f[((side + 1) * 4 + 3) * panels * COLS];
            let (half, whole) = (V::splat(0.5), V::splat(*weight));
            let none = vec![0.0; panels * COLS];
            // the same turn about the light's direction: M - sigma alike
            for j in 0..big + 2 {
                let part = |a: i64, q: usize| if a < 0 || a >= big as i64 { &none[..] } else { &f[(a as usize * 4 + q) * panels * COLS..][..panels * COLS] };
                let other = 2 * side as i64 + 2 - j as i64;
                let (p, m) = ([0, 1, 2, 3].map(|q| part(j as i64, q)), [2, 3, 0, 1].map(|q| part(other, q)));
                for (k, s) in sum.iter_mut().enumerate() {
                    // SAFETY: k W + W <= count rounded up to vectors <= panels COLS
                    unsafe {
                        let get = |e: &[f64]| V::load(e.as_ptr().add(k * W));
                        // theta = (e0 + e1) / 2, phi = (e0 - e1) / 2 i
                        let split = |e: [&[f64]; 4]| { let (a, b, d, g) = (get(e[0]), get(e[1]), get(e[2]), get(e[3])); (((a + d) * half, (b + g) * half), ((b - g) * half, (d - a) * half)) };
                        let ((pt, pf), (mt, mf)) = (split(p), split(m));
                        let mean = |a: (V, V), b: (V, V)| ((a.0 + b.0) * half, (a.1 + b.1) * half);
                        let turned = |a: (V, V), b: (V, V)| ((a.1 - b.1) * half, (b.0 - a.0) * half); // (a - b) / 2 i
                        let (s2, s4, s3, s1) = (mean(pt, mt), mean(pf, mf), turned(pt, mt), turned(pf, mf));
                        let power = |a: (V, V)| a.0.fma(a.0, a.1 * a.1);
                        let (a1, a2, a3, a4) = (power(s1), power(s2), power(s3), power(s4));
                        let cross = |a: (V, V), b: (V, V)| (a.0.fma(b.0, a.1 * b.1), a.1.fma(b.0, -(a.0 * b.1))); // a conj(b)
                        let (one, two) = (cross(s1, s2), cross(s3, s4));
                        let e = [(a1 + a2 + a3 + a4) * half, (a2 - a1 + a4 - a3) * half, (a1 + a2 - a3 - a4) * half, one.0 + two.0, one.1 + two.1, one.0 - two.0];
                        for (q, v) in e.into_iter().enumerate() { let to = s.as_mut_ptr().add(q * W); whole.fma(v, V::load(to)).store(to); }
                    }
                }
            }
        }
    }
    let norm = 1.5 / (x * x * x);
    // checked on spheres: the mean of P11 over the sphere is the scattering
    let mut flat = vec![0.0; 6 * count];
    for k in 0..count { for q in 0..6 { flat[q * count + k] = sum[k / W][q * W + k % W] * norm * 8.0; } }
    (ext * norm, sca * norm, (odd / sca).sqrt(), (ahead / ext - 1.0).abs(), flat)
}

/// Three and five doubles, e + a b + c d with one rounding, and sums of products without any: the operands and the results, limb by limb.
fn trial(count: usize, text: &mut String) {
    let mut seed = 0x2545f4914f6cdd1du64;
    let mut next = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0 };
    fn hex(text: &mut String, v: &[f64]) { for v in v { write!(text, " {:016x}", v.to_bits()).unwrap(); } }
    let mut make = |size: i32| -> Td<f64> { Md::tidy(std::array::from_fn(|k| next() * 2f64.powi(size - 53 * k as i32))) };
    let cut = |v: Td<f64>| -> Md<f64, 3> { Md([v.0[0], v.0[1], v.0[2]]) };
    for i in 0..count {
        let [a, b, c, d] = [9, 11, 13, 7].map(|q| make((i % 5) as i32 * q - 2 * q));
        // every other time e takes away the products, down to a part that differs from one time to the next
        let e = if i % 2 == 0 { make((i % 9) as i32 * 7 - 28) } else { -(a * b + c * d) + (a * b).scale(2f64.powi(-((i % 170) as i32))) * make(0) };
        let five = |v: Td<f64>| -> Md<f64, 5> { Md(std::array::from_fn(|k| v.0[k])) };
        for (what, r) in [("sum", five(a) + five(e)), ("product", five(a) * five(e))] { write!(text, "fives {what}").unwrap(); hex(text, &a.0[..5]); hex(text, &e.0[..5]); hex(text, &r.0); text.push('\n'); }
        let [a, b, c, d, e] = [a, b, c, d, e].map(cut);
        let r = [("sum", a + e), ("product", a * b)];
        for (what, r) in r { write!(text, "threes {what}").unwrap(); hex(text, &a.0); hex(text, if what == "sum" { &e.0 } else { &b.0 }); hex(text, &r.0); text.push('\n'); }
        let wide = |v: Md<f64, 3>| Md::<V, 3>(v.0.map(V::splat));
        let r = more3(wide(e), wide(a), wide(b), wide(c), wide(d)).0.map(|v| v.lanes()[i % W]);
        text.push_str("threes fused"); for v in [e, a, b, c, d] { hex(text, &v.0); } hex(text, &r); text.push('\n');
        let two = |v: Md<f64, 3>| -> Dd<f64> { quick(v.0[0], v.0[1]) };
        let wide = |v: Dd<f64>| Dd { h: V::splat(v.h), l: V::splat(v.l) };
        let v = [e, a, b, c, d].map(two);
        let r = more2(wide(v[0]), wide(v[1]), wide(v[2]), wide(v[3]), wide(v[4]));
        text.push_str("pairs fused"); for v in v { hex(text, &[v.h, v.l]); } hex(text, &[r.h.lanes()[i % W], r.l.lanes()[i % W]]); text.push('\n');
    }
    // "products parts points keep short", then what stands at [which][point][row or column], then the sums [row][column]
    for i in 0..count / 40 { for parts in [2usize, 4, 6, 10] {
        let points = W * [2, 5, 11, 23, 58][i % 5];
        let most = (53 * parts + 45) / 20 + 2;
        let bits = ((55.0 - ((2 * points * most) as f64).log2()) / 2.0) as i32; // as in `matrix`
        let keep = [40, 67, 95, 120, 150][i / 5 % 5].min(53 * parts as i32 - 25);
        let gone = (i as i32 * 37) % (53 * parts as i32 - keep - 20).max(1); // so many bits of the terms cancel
        let mut full: [[Vec<Td<f64>>; 2]; 2] = std::array::from_fn(|side| std::array::from_fn(|_| (0..points * [ROWS, COLS][side]).map(|k| make(((k / [ROWS, COLS][side]) * 7 % 41) as i32 - 20)).collect()));
        for q in 0..2 { for g in 0..points / 2 {
            for r in 0..ROWS { full[0][q][(g + points / 2) * ROWS + r] = full[0][q][g * ROWS + r]; }
            for c in 0..COLS { let v = full[1][q][g * COLS + c]; full[1][q][(g + points / 2) * COLS + c] = -v + v.scale(2f64.powi(-gone)) * make(0); }
        } }
        let laid = |v: &[Td<f64>], lanes: usize| { let mut to = vec![0.0; points * parts * lanes]; for (k, v) in v.iter().enumerate() { for p in 0..parts { to[(k / lanes * parts + p) * lanes + k % lanes] = v.0[p]; } } to };
        let mut outer: Vec<Cut> = full[0].iter().map(|v| Cut::new(laid(v, ROWS), points, ROWS, parts, bits, most)).collect();
        let mut inner: Vec<Cut> = full[1].iter().map(|v| Cut::new(laid(v, COLS), points, COLS, parts, bits, most)).collect();
        let mut product = Product { bits, most, keep, noise: 0, parts, runs: Vec::new(), m: vec![[0.0; ROWS * COLS]; ORDERS.max(most)], spent: [0; 4] };
        let at = &mut (&mut outer, &mut inner);
        // the sums of ten doubles go on in five, all others in three
        let r: Vec<_> = if parts < 10 { product.add::<3>(at.0, [0, 1], 0, at.1, [0, 1], 0, ROWS, COLS).to_vec() } else { product.add::<5>(at.0, [0, 1], 0, at.1, [0, 1], 0, ROWS, COLS).to_vec() };
        write!(text, "products {parts} {points} {keep} {}", product.spent[3]).unwrap();
        for side in &full { for v in side { for v in v { hex(text, &v.0[..parts]); } } }
        for k in 0..ROWS * COLS { for part in &r { hex(text, &part[k..k + 1]); } }
        text.push('\n');
    } }
}

/// The same for 14 doubles: seven, which the elimination has, and the sums of products that go on in seven.
fn trial14(count: usize, text: &mut String) {
    let mut seed = 0x2545f4914f6cdd1du64;
    let mut next = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0 };
    fn hex(text: &mut String, v: &[f64]) { for v in v { write!(text, " {:016x}", v.to_bits()).unwrap(); } }
    let mut make = |size: i32| -> Fd<f64> { Md::tidy(std::array::from_fn(|k| next() * 2f64.powi(size - 53 * k as i32))) };
    let seven = |v: Fd<f64>| -> Md<f64, 7> { Md(std::array::from_fn(|k| v.0[k])) };
    for i in 0..count {
        let (a, b) = (make((i % 5) as i32 * 9 - 18), make((i % 7) as i32 * 7 - 21));
        // every other pair cancels, down to a part that differs from one pair to the next
        let b = if i % 2 == 0 { b } else { -a + b.scale(2f64.powi(-((i % 370) as i32))) };
        for (what, r) in [("sum", seven(a) + seven(b)), ("product", seven(a) * seven(b))] { write!(text, "sevens {what}").unwrap(); hex(text, &a.0[..7]); hex(text, &b.0[..7]); hex(text, &r.0); text.push('\n'); }
    }
    for i in 0..count / 40 {
        let (parts, points) = (14usize, W * [2, 5, 11, 23, 58][i % 5]);
        let most = (53 * parts + 45) / 20 + 2;
        let bits = ((55.0 - ((2 * points * most) as f64).log2()) / 2.0) as i32; // as in `matrix`
        let keep = [120, 180, 240, 300, 330][i / 5 % 5];
        let gone = (i as i32 * 37) % (53 * parts as i32 - keep - 20); // so many bits of the terms cancel
        let mut full: [[Vec<Fd<f64>>; 2]; 2] = std::array::from_fn(|side| std::array::from_fn(|_| (0..points * [ROWS, COLS][side]).map(|k| make(((k / [ROWS, COLS][side]) * 7 % 41) as i32 - 20)).collect()));
        for q in 0..2 { for g in 0..points / 2 {
            for r in 0..ROWS { full[0][q][(g + points / 2) * ROWS + r] = full[0][q][g * ROWS + r]; }
            for c in 0..COLS { let v = full[1][q][g * COLS + c]; full[1][q][(g + points / 2) * COLS + c] = -v + v.scale(2f64.powi(-gone)) * make(0); }
        } }
        let laid = |v: &[Fd<f64>], lanes: usize| { let mut to = vec![0.0; points * parts * lanes]; for (k, v) in v.iter().enumerate() { for p in 0..parts { to[(k / lanes * parts + p) * lanes + k % lanes] = v.0[p]; } } to };
        let mut outer: Vec<Cut> = full[0].iter().map(|v| Cut::new(laid(v, ROWS), points, ROWS, parts, bits, most)).collect();
        let mut inner: Vec<Cut> = full[1].iter().map(|v| Cut::new(laid(v, COLS), points, COLS, parts, bits, most)).collect();
        let mut product = Product { bits, most, keep, noise: 0, parts, runs: Vec::new(), m: vec![[0.0; ROWS * COLS]; ORDERS.max(most)], spent: [0; 4] };
        let r = product.add::<7>(&mut outer, [0, 1], 0, &mut inner, [0, 1], 0, ROWS, COLS);
        write!(text, "products {parts} {points} {keep} {}", product.spent[3]).unwrap();
        for side in &full { for v in side { for v in v { hex(text, &v.0); } } }
        for k in 0..ROWS * COLS { for part in &r { hex(text, &part[k..k + 1]); } }
        text.push('\n');
    }
}

/// The same for 18 doubles: the sums of products that go on in seven.
fn trial18(count: usize, text: &mut String) {
    let mut seed = 0x2545f4914f6cdd1du64;
    let mut next = || { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; (seed >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0 };
    fn hex(text: &mut String, v: &[f64]) { for v in v { write!(text, " {:016x}", v.to_bits()).unwrap(); } }
    let mut make = |size: i32| -> Nd<f64> { Md::tidy(std::array::from_fn(|k| next() * 2f64.powi(size - 53 * k as i32))) };
    for i in 0..count / 40 {
        let (parts, points) = (18usize, W * [2, 5, 11, 23, 58][i % 5]);
        let most = (53 * parts + 45) / 20 + 2;
        let bits = ((55.0 - ((2 * points * most) as f64).log2()) / 2.0) as i32; // as in `matrix`
        let keep = [120, 180, 240, 300, 360][i / 5 % 5];
        let gone = (i as i32 * 37) % (53 * parts as i32 - keep - 20); // so many bits of the terms cancel
        let mut full: [[Vec<Nd<f64>>; 2]; 2] = std::array::from_fn(|side| std::array::from_fn(|_| (0..points * [ROWS, COLS][side]).map(|k| make(((k / [ROWS, COLS][side]) * 7 % 41) as i32 - 20)).collect()));
        for q in 0..2 { for g in 0..points / 2 {
            for r in 0..ROWS { full[0][q][(g + points / 2) * ROWS + r] = full[0][q][g * ROWS + r]; }
            for c in 0..COLS { let v = full[1][q][g * COLS + c]; full[1][q][(g + points / 2) * COLS + c] = -v + v.scale(2f64.powi(-gone)) * make(0); }
        } }
        let laid = |v: &[Nd<f64>], lanes: usize| { let mut to = vec![0.0; points * parts * lanes]; for (k, v) in v.iter().enumerate() { for p in 0..parts { to[(k / lanes * parts + p) * lanes + k % lanes] = v.0[p]; } } to };
        let mut outer: Vec<Cut> = full[0].iter().map(|v| Cut::new(laid(v, ROWS), points, ROWS, parts, bits, most)).collect();
        let mut inner: Vec<Cut> = full[1].iter().map(|v| Cut::new(laid(v, COLS), points, COLS, parts, bits, most)).collect();
        let mut product = Product { bits, most, keep, noise: 0, parts, runs: Vec::new(), m: vec![[0.0; ROWS * COLS]; ORDERS.max(most)], spent: [0; 4] };
        let r = product.add::<7>(&mut outer, [0, 1], 0, &mut inner, [0, 1], 0, ROWS, COLS);
        write!(text, "products {parts} {points} {keep} {}", product.spent[3]).unwrap();
        for side in &full { for v in side { for v in v { hex(text, &v.0); } } }
        for k in 0..ROWS * COLS { for part in &r { hex(text, &part[k..k + 1]); } }
        text.push('\n');
    }
}

/// The orders m of one particle by several threads, each order by one of them alone, and then in their own sequence again.
fn shared(waves: usize, threads: usize, one: &(dyn Fn(usize, &mut [f64; 7]) -> (Block, f64) + Sync), spent: &mut [f64; 7]) -> (Vec<Block>, Vec<f64>) {
    let (next, done, spent) = (AtomicUsize::new(0), Mutex::new(Vec::new()), Mutex::new(spent));
    std::thread::scope(|scope| { for _ in 0..threads { scope.spawn(|| {
        let mut mine = [0.0; 7];
        loop {
            let m = next.fetch_add(1, Ordering::Relaxed);
            if m > waves { break; }
            let got = one(m, &mut mine);
            done.lock().unwrap().push((m, got));
        }
        for (to, v) in spent.lock().unwrap().iter_mut().zip(mine) { *to += v; }
    }); } });
    let mut done = done.into_inner().unwrap();
    done.sort_by_key(|v| v.0);
    done.into_iter().map(|v| v.1).unzip()
}

fn main() {
    let arg: Vec<String> = std::env::args().collect();
    if arg[1] == "digits" {
        let (count, mut text) = (arg[2].parse().unwrap(), String::new());
        pairs::trial("pairs", count, &mut text); fours::trial("fours", count, &mut text); sixes::trial("sixes", count, &mut text);
        print!("{text}");
        return;
    }
    if arg[1] == "trial" { let mut text = String::new(); let count = arg[2].parse().unwrap(); tens::trial("tens", count, &mut text); trial(count, &mut text); print!("{text}"); return; }
    if arg[1] == "trial14" { let mut text = String::new(); let count = arg[2].parse().unwrap(); fourteens::trial("fourteens", count, &mut text); trial14(count, &mut text); print!("{text}"); return; }
    if arg[1] == "trial18" { let mut text = String::new(); let count = arg[2].parse().unwrap(); eighteens::trial("eighteens", count, &mut text); trial18(count, &mut text); print!("{text}"); return; }
    let read = |p: &str| -> Vec<f64> { std::fs::read_to_string(p).unwrap().split_whitespace().map(|v| v.parse().unwrap()).collect() };
    let (real, imag): (f64, f64) = (arg[1].parse().unwrap(), arg[2].parse().unwrap());
    let shapes: Vec<(f64, f64)> = read(&arg[3]).chunks(2).map(|v| (v[0], v[1])).collect();
    let xs: Vec<f64> = arg[4].split(',').map(|v| v.parse().unwrap()).collect();
    let angles = read(&arg[5]);
    let set = |i: usize, usual: f64| arg.get(i).map_or(usual, |v: &String| v.parse().unwrap());
    let (threads, more, density, digits, inside) = (set(7, 1.0) as usize, set(8, 0.0), set(9, 1.1), set(10, 28.0), set(11, 0.0) != 0.0);
    let digits = [digits, set(12, 64.0), set(15, f64::INFINITY), set(18, f64::INFINITY), set(19, f64::INFINITY)];
    let (accurate, middle, ample) = (set(13, 0.0), set(14, 45.0), set(16, f64::INFINITY)); // the last: digits lost from which the elimination has 80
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
        // the elimination loses about a third of the digits that the integrals lose; twelve and some to spare are to be left
        let keep = ((if accurate > 0.0 { accurate } else { 20.0 + 0.36 * lost }) * std::f64::consts::LOG2_10) as i32;
        let mut spent = [0.0; 7]; let begun; let noise = set(17, 12.0) as i32;
        let within = (threads / jobs.len()).max(1); // more threads than particles: they share the orders m
        macro_rules! solve { ($level:ident, $entry:expr) => { {
            let s = $level::surface(x, ratio, index, waves, points);
            begun = start.elapsed().as_secs_f64();
            let one = |m: usize, spent: &mut [f64; 7]| $level::matrix::<$entry>(m, &s, index, waves, inside, keep, noise, lost > middle, spent);
            if within == 1 { (0..=waves).map(|m| one(m, &mut spent)).unzip() } else { shared(waves, within, &one, &mut spent) }
        } } }
        let level = digits.iter().filter(|d| lost >= **d).count();
        let (t, taken): (Vec<Block>, Vec<f64>) = match (level, lost >= ample) {
            (0, _) => solve!(pairs, 3), (1, false) => solve!(fours, 3), (2, false) => solve!(sixes, 3), (1, _) => solve!(fours, 5), (2, _) => solve!(sixes, 5), (3, _) => solve!(tens, 5), (4, _) => solve!(fourteens, 7), _ => solve!(eighteens, 7) };
        let taken = (2.0 * taken.iter().sum::<f64>() - taken[0]) * 1.5 / (x * x * x); // m and -m alike
        let half = start.elapsed().as_secs_f64();
        let (e, a, odd, ahead, p) = average(&t, waves, x, &angles);
        let checks = [(e - a - taken).abs() / e, odd, ahead];
        eprintln!("x {x:.3} ratio {ratio:.3} waves {waves} points {points} digits lost {lost:.0} of {} ext {e:.6} sca {a:.6} energy {:.1e} reciprocity {odd:.1e} forward {ahead:.1e}  T {half:.2} s, all {:.2} s; surface {begun:.2} functions {:.2} slices {:.2} products {:.2} elimination {:.2}, orders {:.1}, short {}", [32, 64, 96, 160, 224, 288][level], checks[0], start.elapsed().as_secs_f64(), spent[0], spent[1], spent[2], spent[3], spent[5] / spent[4], spent[6]);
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
