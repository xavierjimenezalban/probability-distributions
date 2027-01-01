// Fits every distribution to the data and says how well each one does.
//
// The order comes from Akaike's criterion (AIC). Whether a distribution is compatible comes
// from a parametric bootstrap of the Anderson-Darling statistic: samples are drawn from the
// fitted distribution, each one is fitted again, and the p-value is the share of them that
// fits worse than the data. Fitting again matters: the usual tables assume that the
// parameters were known beforehand, and accept nearly everything.

const LIMITS = { minimum: 8, maximum: 20000, few: 30, many: 2000 };
const SIGNIFICANCE = 0.05;
const SIMILAR_AIC = 4; // closer than this, the data hardly tell two distributions apart
const BAND_POINTS = 60;

const simulationsFor = (n) => (n <= 500 ? 999 : n <= 2000 ? 399 : 99);

// Whole numbers from 0 up, with few different values, are taken as counts.
function guessKind(x) {
  if (!x.every((v) => Number.isInteger(v) && v >= 0)) return "continuous";
  return new Set(x).size <= 25 && Math.max(...x) <= 100 ? "count" : "continuous";
}

// The step the data were rounded to (0.1, 1, 10…), or 0 if no value is repeated.
function findRounding(x) {
  if (new Set(x).size === x.length) return 0;
  for (let power = 3; power >= -8; power--) {
    const step = 10 ** power;
    if (x.every((v) => Math.abs(v / step - Math.round(v / step)) < 1e-6)) return step;
  }
  return 0;
}

function andersonDarling(x, distribution, p, rounding) {
  let first = 0;
  let n = x.length;
  let cdf = (v) => distribution.cdf(v, p);
  if (distribution === DISTRIBUTIONS.uniform) {
    // The smallest and the largest value are the estimates, so only the ones between them tell anything.
    const [a, b] = p;
    cdf = (v) => (v - a + rounding / 2) / (b - a + rounding);
    first = 1;
    n -= 2;
  }
  const u = new Float64Array(n);
  for (let i = 0; i < n; i++) u[i] = Math.min(1 - 1e-15, Math.max(1e-15, cdf(x[first + i])));
  let total = 0;
  for (let i = 0; i < n; i++) total += (2 * i + 1) * (Math.log(u[i]) + Math.log1p(-u[n - 1 - i]));
  return -n - total / n;
}

// The version for counts: Spinelli and Stephens (1997).
function andersonDarlingCounts(observed, n, distribution, p) {
  let total = 0;
  let difference = 0;
  let cumulative = 0;
  for (let j = 0; j < 100000; j++) {
    const probability = Math.exp(distribution.logDensity(j, p));
    cumulative += probability;
    difference += (observed[j] || 0) - n * probability;
    const rest = 1 - cumulative;
    if (rest < 1e-12) break;
    total += (difference * difference * probability) / (cumulative * rest);
  }
  return total / n;
}

function tabulate(x) {
  const observed = new Array(x[x.length - 1] + 1).fill(0);
  for (const v of x) observed[v]++;
  return observed;
}

function createCountSampler(distribution, p) {
  const cumulative = [];
  let total = 0;
  for (let j = 0; total < 1 - 1e-12 && j < 100000; j++) cumulative.push(total += Math.exp(distribution.logDensity(j, p)));
  return (rng) => {
    const u = rng.uniform();
    let low = 0;
    let high = cumulative.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (cumulative[middle] < u) low = middle + 1;
      else high = middle;
    }
    return low;
  };
}

// Why a distribution cannot be used with these data, or null.
function findObstacle(x, distribution, p) {
  if (distribution.positive && x[0] <= 0) return "needsPositive";
  if (p && p[0] === Infinity) return "sameAsPoisson";
  return null;
}

const empiricalQuantile = (x, u) => {
  const position = u * (x.length - 1);
  const i = Math.floor(position);
  return x[i] + (position - i) * ((x[i + 1] ?? x[i]) - x[i]);
};

// Where the data depart most from the fitted distribution.
function findDeparture(x, distribution, p) {
  if (distribution.kind === "count") {
    if (distribution !== DISTRIBUTIONS.poisson) return "middle";
    return variance(x) > mean(x) ? "moreSpread" : "lessSpread";
  }
  const width = empiricalQuantile(x, 0.9) - empiricalQuantile(x, 0.1);
  const gap = (u) => (empiricalQuantile(x, u) - distribution.quantile(u, p)) / width;
  const left = gap(0.03);
  const right = gap(0.97);
  if (Math.max(Math.abs(left), Math.abs(right)) < 0.08) return "middle";
  if (Math.abs(right) >= Math.abs(left)) return right > 0 ? "rightLonger" : "rightShorter";
  return left < 0 ? "leftLonger" : "leftShorter";
}

const pause = () => new Promise((resolve) => { setTimeout(resolve); });

// Returns null if cancelled() becomes true on the way.
async function analyse(values, kind, { onProgress = () => {}, cancelled = () => false } = {}) {
  const x = Float64Array.from(values).sort();
  const n = x.length;
  const rounding = kind === "continuous" ? findRounding([...x]) : 0;
  const ids = Object.keys(DISTRIBUTIONS).filter((id) => DISTRIBUTIONS[id].kind === kind);
  const fits = [];
  const excluded = [];
  for (const id of ids) {
    const distribution = DISTRIBUTIONS[id];
    let obstacle = findObstacle(x, distribution);
    const p = obstacle ? null : distribution.fit(x);
    obstacle ||= findObstacle(x, distribution, p);
    if (obstacle) excluded.push({ id, obstacle });
    else fits.push({ id, p, aic: 2 * (distribution.penalty ?? p.length) - 2 * sum(x, (v) => distribution.logDensity(v, p)) });
  }

  const simulations = simulationsFor(n);
  let done = 0;
  let clock = performance.now();
  for (const fit of fits) {
    const distribution = DISTRIBUTIONS[fit.id];
    const isCount = kind === "count";
    const measure = (sample, p) => (isCount ? andersonDarlingCounts(tabulate(sample), n, distribution, p)
      : andersonDarling(sample, distribution, p, rounding));
    fit.statistic = measure(x, fit.p);

    const rng = createRandom(20270101);
    const draw = isCount ? createCountSampler(distribution, fit.p) : (r) => distribution.random(fit.p, r);
    const points = Math.min(n, BAND_POINTS);
    const positions = Array.from({ length: points }, (_, i) => Math.round((i * (n - 1)) / (points - 1)));
    const simulated = positions.map(() => new Float64Array(simulations));
    let worse = 0;
    for (let b = 0; b < simulations; b++) {
      const sample = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let v = draw(rng);
        if (rounding) {
          v = Math.round(v / rounding) * rounding;
          if (distribution.positive && v <= 0) v = rounding / 2;
        }
        sample[i] = v;
      }
      sample.sort();
      positions.forEach((position, i) => { simulated[i][b] = sample[position]; });
      if (sample[0] === sample[n - 1] && !isCount) continue;
      if (measure(sample, distribution.fit(sample)) >= fit.statistic) worse++;
      done++;
      if (performance.now() - clock > 40) {
        onProgress(done / (simulations * fits.length));
        await pause();
        if (cancelled()) return null;
        clock = performance.now();
      }
    }
    fit.pValue = (worse + 1) / (simulations + 1);
    fit.compatible = fit.pValue >= SIGNIFICANCE;
    fit.departure = fit.compatible ? null : findDeparture(x, distribution, fit.p);
    fit.band = positions.map((position, i) => {
      const column = simulated[i].sort();
      return { position, low: empiricalQuantile(column, 0.025), high: empiricalQuantile(column, 0.975) };
    });
  }

  fits.sort((a, b) => b.compatible - a.compatible || a.aic - b.aic);
  const lowest = Math.min(...fits.map((fit) => fit.aic));
  for (const fit of fits) fit.difference = fit.aic - lowest;
  return { x, n, kind, rounding, fits, excluded, simulations };
}
