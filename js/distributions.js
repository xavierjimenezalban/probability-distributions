// The distributions. Each one has:
//   kind             "continuous" or "count"
//   positive         true if it needs values above 0
//   fit(x)           maximum likelihood estimates from the sorted values x, in an array
//   logDensity(x, p) logarithm of the density, or of the probability
//   cdf(x, p), quantile(u, p)
//   random(p, rng)   continuous only: counts are drawn from their table of probabilities
//   penalty          parameters that count for the AIC, if they are not all of them
//   r(p), python(p)  the same distribution in R and in Python

const sum = (x, f) => { let total = 0; for (let i = 0; i < x.length; i++) total += f(x[i]); return total; };
const mean = (x) => sum(x, (v) => v) / x.length;
const variance = (x, m = mean(x)) => sum(x, (v) => (v - m) ** 2) / x.length; // maximum likelihood: divides by n
const LOG_2PI = Math.log(2 * Math.PI);

const normalQuantile = (u) => (u < 0.5 ? -normalQuantile(1 - u) : invert(normalCdf, u, 0, 40));

function fitGammaShape(logOfMean, meanOfLogs) {
  const s = logOfMean - meanOfLogs;
  let shape = (3 - s + Math.sqrt((s - 3) ** 2 + 24 * s)) / (12 * s);
  for (let i = 0; i < 50; i++) {
    const step = (Math.log(shape) - digamma(shape) - s) / (1 / shape - trigamma(shape));
    const next = shape - step > 0 ? shape - step : shape / 2;
    if (Math.abs(next - shape) < 1e-12 * shape) return next;
    shape = next;
  }
  return shape;
}

function fitWeibullShape(x) {
  const top = x[x.length - 1];
  const logs = Float64Array.from(x, (v) => Math.log(v / top)); // over the maximum, so that powers do not overflow
  const meanLog = mean(logs);
  let shape = Math.PI / Math.sqrt(6 * variance(logs, meanLog));
  for (let i = 0; i < 100; i++) {
    let s0 = 0, s1 = 0, s2 = 0;
    for (const l of logs) { const w = Math.exp(shape * l); s0 += w; s1 += w * l; s2 += w * l * l; }
    const value = s1 / s0 - 1 / shape - meanLog;
    const slope = s2 / s0 - (s1 / s0) ** 2 + 1 / (shape * shape);
    const next = shape - value / slope > 0 ? shape - value / slope : shape / 2;
    if (Math.abs(next - shape) < 1e-12 * shape) return next;
    shape = next;
  }
  return shape;
}

// Infinity means that the counts are not more spread than a Poisson, which is then the best fit.
function fitNegativeBinomialSize(x, m) {
  if (variance(x, m) <= m) return Infinity;
  const frequency = new Map();
  for (const v of x) frequency.set(v, (frequency.get(v) || 0) + 1);
  const score = (size) => {
    let total = x.length * (Math.log(size / (size + m)) - digamma(size));
    for (const [v, count] of frequency) total += count * digamma(v + size);
    return total;
  };
  let low = Math.log(1e-4);
  let high = Math.log(1e7);
  if (score(1e7) > 0) return Infinity;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (score(Math.exp(middle)) > 0) low = middle;
    else high = middle;
  }
  return Math.exp((low + high) / 2);
}

const logPoisson = (x, rate) => (rate === 0 ? (x === 0 ? 0 : -Infinity) : x * Math.log(rate) - rate - logGamma(x + 1));

function countCdf(distribution) {
  return (x, p) => {
    let total = 0;
    for (let i = 0; i <= x; i++) total += Math.exp(distribution.logDensity(i, p));
    return Math.min(1, total);
  };
}

const code = (value) => String(Number(value.toPrecision(6)));

const DISTRIBUTIONS = {
  normal: {
    kind: "continuous",
    parameters: ["mean", "sd"],
    fit: (x) => { const m = mean(x); return [m, Math.sqrt(variance(x, m))]; },
    logDensity: (x, [m, s]) => -0.5 * (((x - m) / s) ** 2 + LOG_2PI) - Math.log(s),
    cdf: (x, [m, s]) => normalCdf((x - m) / s),
    quantile: (u, [m, s]) => m + s * normalQuantile(u),
    random: ([m, s], rng) => m + s * rng.normal(),
    r: ([m, s]) => `norm(x, mean = ${code(m)}, sd = ${code(s)})`,
    python: ([m, s]) => `norm(loc=${code(m)}, scale=${code(s)})`,
  },
  lognormal: {
    kind: "continuous",
    positive: true,
    parameters: ["meanLog", "sdLog"],
    fit: (x) => DISTRIBUTIONS.normal.fit(Float64Array.from(x, Math.log)),
    logDensity: (x, p) => (x > 0 ? DISTRIBUTIONS.normal.logDensity(Math.log(x), p) - Math.log(x) : -Infinity),
    cdf: (x, p) => (x > 0 ? DISTRIBUTIONS.normal.cdf(Math.log(x), p) : 0),
    quantile: (u, p) => Math.exp(DISTRIBUTIONS.normal.quantile(u, p)),
    random: (p, rng) => Math.exp(DISTRIBUTIONS.normal.random(p, rng)),
    r: ([m, s]) => `lnorm(x, meanlog = ${code(m)}, sdlog = ${code(s)})`,
    python: ([m, s]) => `lognorm(s=${code(s)}, scale=${code(Math.exp(m))})`,
  },
  exponential: {
    kind: "continuous",
    positive: true,
    parameters: ["rate"],
    fit: (x) => [1 / mean(x)],
    logDensity: (x, [rate]) => (x >= 0 ? Math.log(rate) - rate * x : -Infinity),
    cdf: (x, [rate]) => (x > 0 ? -Math.expm1(-rate * x) : 0),
    quantile: (u, [rate]) => -Math.log1p(-u) / rate,
    random: ([rate], rng) => -Math.log(rng.uniform()) / rate,
    r: ([rate]) => `exp(x, rate = ${code(rate)})`,
    python: ([rate]) => `expon(scale=${code(1 / rate)})`,
  },
  gamma: {
    kind: "continuous",
    positive: true,
    parameters: ["shape", "rate"],
    fit: (x) => { const m = mean(x); const k = fitGammaShape(Math.log(m), sum(x, Math.log) / x.length); return [k, k / m]; },
    logDensity: (x, [k, rate]) => (x > 0 ? k * Math.log(rate) + (k - 1) * Math.log(x) - rate * x - logGamma(k) : -Infinity),
    cdf: (x, [k, rate]) => gammaP(k, rate * x),
    quantile: (u, [k, rate]) => {
      let high = k + 10 * Math.sqrt(k) + 10;
      while (gammaP(k, high) < u) high *= 2;
      return invert((v) => gammaP(k, v), u, 0, high) / rate;
    },
    random: ([k, rate], rng) => rng.gamma(k) / rate,
    r: ([k, rate]) => `gamma(x, shape = ${code(k)}, rate = ${code(rate)})`,
    python: ([k, rate]) => `gamma(a=${code(k)}, scale=${code(1 / rate)})`,
  },
  weibull: {
    kind: "continuous",
    positive: true,
    parameters: ["shape", "scale"],
    fit: (x) => {
      const k = fitWeibullShape(x);
      const top = x[x.length - 1];
      return [k, top * (sum(x, (v) => (v / top) ** k) / x.length) ** (1 / k)];
    },
    logDensity: (x, [k, scale]) => (x > 0 ? Math.log(k / scale) + (k - 1) * Math.log(x / scale) - (x / scale) ** k : -Infinity),
    cdf: (x, [k, scale]) => (x > 0 ? -Math.expm1(-((x / scale) ** k)) : 0),
    quantile: (u, [k, scale]) => scale * (-Math.log1p(-u)) ** (1 / k),
    random: ([k, scale], rng) => scale * (-Math.log(rng.uniform())) ** (1 / k),
    r: ([k, scale]) => `weibull(x, shape = ${code(k)}, scale = ${code(scale)})`,
    python: ([k, scale]) => `weibull_min(c=${code(k)}, scale=${code(scale)})`,
  },
  uniform: {
    kind: "continuous",
    parameters: ["minimum", "maximum"],
    penalty: 4, // its estimates are the extremes of the data, which flatters it twice as much as the usual ones
    fit: (x) => [x[0], x[x.length - 1]],
    logDensity: (x, [a, b]) => (x >= a && x <= b ? -Math.log(b - a) : -Infinity),
    cdf: (x, [a, b]) => Math.min(1, Math.max(0, (x - a) / (b - a))),
    quantile: (u, [a, b]) => a + u * (b - a),
    random: ([a, b], rng) => a + rng.uniform() * (b - a),
    r: ([a, b]) => `unif(x, min = ${code(a)}, max = ${code(b)})`,
    python: ([a, b]) => `uniform(loc=${code(a)}, scale=${code(b - a)})`,
  },
  poisson: {
    kind: "count",
    parameters: ["meanCount"],
    fit: (x) => [mean(x)],
    logDensity: (x, [rate]) => logPoisson(x, rate),
    r: ([rate]) => `pois(x, lambda = ${code(rate)})`,
    python: ([rate]) => `poisson(mu=${code(rate)})`,
  },
  negativeBinomial: {
    kind: "count",
    parameters: ["size", "meanCount"],
    fit: (x) => { const m = mean(x); return [fitNegativeBinomialSize(x, m), m]; },
    logDensity: (x, [size, m]) => (size === Infinity ? logPoisson(x, m)
      : logGamma(x + size) - logGamma(size) - logGamma(x + 1) + size * Math.log(size / (size + m)) + x * Math.log(m / (size + m))),
    r: ([size, m]) => `nbinom(x, size = ${code(size)}, mu = ${code(m)})`,
    python: ([size, m]) => `nbinom(n=${code(size)}, p=${code(size / (size + m))})`,
  },
};

for (const distribution of [DISTRIBUTIONS.poisson, DISTRIBUTIONS.negativeBinomial]) distribution.cdf = countCdf(distribution);
