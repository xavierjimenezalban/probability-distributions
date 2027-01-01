// Special functions that the distributions need, and a seeded random generator.

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

function logGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  const t = x + 6.5;
  let sum = LANCZOS[0];
  for (let i = 1; i < 9; i++) sum += LANCZOS[i] / (x - 1 + i);
  return 0.5 * Math.log(2 * Math.PI) + (x - 0.5) * Math.log(t) - t + Math.log(sum);
}

function digamma(x) {
  let shift = 0;
  while (x < 8) shift -= 1 / x++;
  const f = 1 / (x * x);
  return shift + Math.log(x) - 0.5 / x - f * (1 / 12 - f * (1 / 120 - f * (1 / 252 - f * (1 / 240 - f / 132))));
}

function trigamma(x) {
  let shift = 0;
  while (x < 8) shift += 1 / (x * x++);
  const f = 1 / (x * x);
  return shift + 1 / x + f / 2 + (f / x) * (1 / 6 - f * (1 / 30 - f * (1 / 42 - f / 30)));
}

let lastShape = NaN;
let lastLogGamma = NaN;

// Regularized lower incomplete gamma function, P(a, x).
function gammaP(a, x) {
  if (x <= 0) return 0;
  if (x === Infinity) return 1;
  if (a !== lastShape) { // it is called many times in a row with the same shape
    lastShape = a;
    lastLogGamma = logGamma(a);
  }
  const front = Math.exp(a * Math.log(x) - x - lastLogGamma);
  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n < 10000 && term > sum * 1e-16; n++) sum += term *= x / (a + n);
    return Math.min(1, sum * front);
  }
  let b = x + 1 - a;
  let c = 1e300;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b || 1e-300;
    c = b + an / c || 1e-300;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return 1 - front * h;
}

// Hart's rational approximation, in the double precision version of West (2005).
function normalCdf(z) {
  const x = Math.abs(z);
  let tail = 0;
  if (x < 7.07106781186547) {
    const top = ((((((0.0352624965998911 * x + 0.700383064443688) * x + 6.37396220353165) * x + 33.912866078383) * x
      + 112.079291497871) * x + 221.213596169931) * x + 220.206867912376);
    const bottom = (((((((0.0883883476483184 * x + 1.75566716318264) * x + 16.064177579207) * x + 86.7807322029461) * x
      + 296.564248779674) * x + 637.333633378831) * x + 793.826512519948) * x + 440.413735824752);
    tail = (Math.exp((-x * x) / 2) * top) / bottom;
  } else if (x < 37) {
    tail = Math.exp((-x * x) / 2) / (x + 1 / (x + 2 / (x + 3 / (x + 4 / (x + 0.65))))) / 2.506628274631;
  }
  return z > 0 ? 1 - tail : tail;
}

// Inverse of an increasing cdf on [low, high], by bisection.
function invert(cdf, u, low, high) {
  for (let i = 0; i < 200 && high - low > 1e-13 * Math.max(1e-300, Math.abs(low) + Math.abs(high)); i++) {
    const middle = (low + high) / 2;
    if (cdf(middle) < u) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

// The same seed always gives the same numbers, so the same data always give the same answer.
function createRandom(seed) {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
  const normal = () => Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
  // Marsaglia and Tsang (2000)
  const gamma = (shape) => {
    if (shape < 1) return gamma(shape + 1) * uniform() ** (1 / shape);
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      const z = normal();
      const v = (1 + c * z) ** 3;
      if (v > 0 && Math.log(uniform()) < 0.5 * z * z + d - d * v + d * Math.log(v)) return d * v;
    }
  };
  return { uniform, normal, gamma };
}
