// Checks the calculations against R (reference.json) and the p-values by simulation.
// node tests/check.js, or node tests/check.js --size [distribution] to check the p-values too

const fs = require("fs");
const path = require("path");

const source = ["special", "distributions", "samples", "parse", "fit"]
  .map((name) => fs.readFileSync(path.join(__dirname, "..", "js", `${name}.js`), "utf8")).join("\n");
const { DISTRIBUTIONS, SAMPLES, analyse, createRandom, parseNumbers } = new Function(
  `${source}\nreturn { DISTRIBUTIONS, SAMPLES, analyse, createRandom, parseNumbers };`)();
const reference = JSON.parse(fs.readFileSync(path.join(__dirname, "reference.json"), "utf8"));

let checks = 0;
let reading = 0;
let failures = 0;
function near(name, got, expected, tolerance) {
  checks++;
  if (Math.abs(got - expected) <= tolerance * Math.max(1e-6, Math.abs(expected))) return;
  failures++;
  console.log(`FAIL ${name}: ${got}, R gives ${expected}`);
}

const PARAMETERS = {
  normal: [3, 2], lognormal: [1, 0.7], exponential: [0.3], gamma: [0.4, 2], gammaLarge: [250, 3], weibull: [1.7, 4], uniform: [-2, 5],
  poisson: [4.2], negativeBinomial: [1.7, 4.2],
};
for (const [name, expected] of Object.entries(reference.quantiles)) {
  const distribution = DISTRIBUTIONS[name.replace("Large", "")];
  expected.forEach((q, i) => {
    near(`quantile ${name} ${reference.u[i]}`, distribution.quantile(reference.u[i], PARAMETERS[name]), q, 1e-8);
    near(`cdf ${name} ${q}`, distribution.cdf(q, PARAMETERS[name]), reference.u[i], 1e-9);
  });
}
for (const [name, expected] of Object.entries(reference.cdf)) {
  expected.forEach((u, x) => near(`cdf ${name} ${x}`, DISTRIBUTIONS[name].cdf(x, PARAMETERS[name]), u, 1e-10));
}

// What has to be read from each text: [text, options, { column: values }]
const TEXTS = [
  ["1,2,3,4", {}, { "": [1, 2, 3, 4] }],
  ["1,5\n2,3\n4,7", {}, { "": [1.5, 2.3, 4.7] }],
  ["1,5 2,3", {}, { "": [1.5, 2.3] }],
  ["[1] 2.3 4.5\n[3] 6.1", {}, { "": [2.3, 4.5, 6.1] }],
  ["weight (kg)\r\n70\r\nNA\r\n80", {}, { "": [70, 80] }],
  ["1,2,3,\n4,5,6", {}, { "": [1, 2, 3, 4, 5, 6] }],
  ["1e3 -2 +5 .5 12% 2026-01-01", {}, { "": [1000, -2, 5, 0.5] }],
  ["id;weight;sex\n1;70,5;M\n2;1.061,2;F\n3;;F\n4;80;M", {}, { id: [1, 2, 3, 4], weight: [70.5, 1061.2, 80] }],
  ['name,age,price\n"Braund, Mr. Owen",22,"$1,250.50"\n"Said ""Jo"", Ms.",38,$7\n', {}, { age: [22, 38], price: [1250.5, 7] }],
  ["\uFEFFx\ty\n1\t2\n3\t4", {}, { x: [1, 3], y: [2, 4] }],
  ["a,b\n1,5,6\n2,7,8", {}, { "Column 1": [1, 2], a: [5, 7], b: [6, 8] }],
  ["Table 12.4\nWages and output\n\nYear Y\n1959 58.5\n1960 59.9\n", { isFile: true }, { Year: [1959, 1960], Y: [58.5, 59.9] }],
  ["Table 12.4\t\t\nY\tX\t\n58.5\t47.2\t\n59.9\t48\t", { isFile: true }, { Y: [58.5, 59.9], X: [47.2, 48] }],
  ["1.2,3\n4.5,6", { isFile: true }, { "Column 1": [1.2, 4.5], "Column 2": [3, 6] }],
];
for (const [content, options, expected] of TEXTS) {
  const got = Object.fromEntries(parseNumbers(content, options).columns.map(({ name, values }) => [name, values]));
  if (content.startsWith("weight")) got[""] = got["weight (kg)"] ?? got[""];
  reading++;
  if (Object.entries(expected).every(([name, values]) => JSON.stringify(got[name]) === JSON.stringify(values))) continue;
  failures++;
  console.log(`FAIL reading ${JSON.stringify(content)}: ${JSON.stringify(got)}`);
}
// The column to start with: not an identifier
for (const [content, expected] of [["id,team_id,goals\n7,3,1\n9,4,0", "goals"], ["PassengerId,Age\n5,22\n9,38", "Age"], ["n,humid\n1,5\n2,7\n3,9", "humid"]]) {
  const { columns, start } = parseNumbers(content);
  reading++;
  if (columns[start].name === expected) continue;
  failures++;
  console.log(`FAIL starting column ${columns[start].name}, not ${expected}`);
}

async function main() {
  for (const [name, fits] of Object.entries(reference.fits)) {
    const isCount = "poisson" in fits;
    const { fits: got, simulations } = await analyse(SAMPLES[name], isCount ? "count" : "continuous");
    for (const [id, { p, aic }] of Object.entries(fits)) {
      const fit = got.find((candidate) => candidate.id === id);
      p.forEach((value, i) => near(`${name} ${id} parameter ${i}`, fit.p[i], value, 1e-6));
      const extra = 2 * ((DISTRIBUTIONS[id].penalty ?? p.length) - p.length);
      near(`${name} ${id} AIC`, fit.aic - extra, aic[0], 1e-8);
    }
    console.log(`${name.padEnd(13)} ${got.map((f) => `${f.id} p=${f.pValue.toFixed(3)} (+${f.difference.toFixed(1)})`).join(" · ")} [${simulations}]`);
  }

  // With data that do come from a distribution, it has to be rejected about 5% of the times.
  if (process.argv.includes("--size")) {
    const truths = { normal: [10, 2], lognormal: [1, 0.7], exponential: [0.3], gamma: [2.5, 1], weibull: [1.7, 4], uniform: [0, 1] };
    const only = process.argv[process.argv.indexOf("--size") + 1];
    for (const [id, p] of Object.entries(truths)) {
      if (only && id !== only) continue;
      const rng = createRandom(7);
      let rejected = 0;
      for (let i = 0; i < 200; i++) {
        const { fits } = await analyse(Array.from({ length: 40 }, () => DISTRIBUTIONS[id].random(p, rng)), "continuous");
        if (!fits.find((fit) => fit.id === id).compatible) rejected++;
      }
      console.log(`${id.padEnd(12)} rejected ${(rejected / 2).toFixed(1)}% of the times`);
    }
  }
  console.log(`${checks} values compared with R and ${reading} texts read: ${failures} failures`);
  process.exitCode = failures ? 1 : 0;
}
main();
