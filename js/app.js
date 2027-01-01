const $ = (id) => document.getElementById(id);
const MAX_FILE = 5e6;
const MAX_COUNT = 5000;

let isFile = false; // whether what is in the box came from a file
let sample = null; // the example in the box
let input = null; // what was read from the box
let analysis = null;
let selected = null; // id of the distribution in the charts
let run = 0;
let timer = 0;

const format = (value) => (Number.isInteger(value) ? value.toLocaleString("en")
  : new Intl.NumberFormat("en", { maximumSignificantDigits: 4 }).format(Math.abs(value) < 1e-12 ? 0 : value));
const join = (ids) => new Intl.ListFormat("en", { type: "disjunction" }).format(ids.map((id) => text.inText[id]));

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function readInput() {
  const { columns, start, decimalComma } = parseNumbers($("data").value, { isFile });
  const names = columns.map(({ name }) => name);
  const chosen = $("column").options.length ? names.indexOf($("column").selectedOptions[0]?.text) : -1;
  $("column").replaceChildren(...names.map((name) => new Option(name)));
  $("column").selectedIndex = chosen >= 0 ? chosen : start;
  $("column-field").hidden = columns.length < 2;
  return { ...(columns[$("column").selectedIndex] || { values: [], ignored: 0 }), decimalComma, others: columns.length - 1 };
}

function findProblem({ values }, kind) {
  const { errors } = text;
  if (!$("data").value.trim()) return errors.empty;
  if (values.length < LIMITS.minimum) return errors.few(values.length, LIMITS.minimum);
  if (values.length > LIMITS.maximum) return errors.many(format(values.length), format(LIMITS.maximum));
  if (values.every((v) => v === values[0])) return errors.constant;
  if (kind === "count" && !values.every((v) => Number.isInteger(v) && v >= 0)) return errors.notCounts;
  if (kind === "count" && values.some((v) => v > MAX_COUNT)) return errors.large;
  return null;
}

function showProblem(message) {
  analysis = null;
  $("results").hidden = true;
  $("status").textContent = message;
}

async function update() {
  const current = ++run;
  input = readInput();
  const choice = $("kind").value;
  const kind = choice === "automatic" ? guessKind(input.values) : choice;
  const problem = findProblem(input, kind);
  if (problem !== null) {
    showProblem(problem);
    return;
  }
  $("results").classList.add("stale");
  const result = await analyse(input.values, kind, {
    onProgress: (share) => { if (current === run) $("status").textContent = text.computing(Math.round(share * 100)); },
    cancelled: () => current !== run,
  });
  if (!result || current !== run) return;
  analysis = result;
  selected = analysis.fits[0].id;
  render();
}

function schedule(delay = 0) {
  clearTimeout(timer);
  timer = setTimeout(update, delay);
}

function describe() {
  const compatible = analysis.fits.filter((fit) => fit.compatible);
  const [best] = compatible;
  if (!best) return [text.headline.none, text.closest(text.inText[analysis.fits[0].id])];
  const others = compatible.slice(1);
  const similar = others.filter((fit) => fit.aic - best.aic < SIMILAR_AIC).map((fit) => fit.id);
  const weaker = others.filter((fit) => fit.aic - best.aic >= SIMILAR_AIC).map((fit) => fit.id);
  const name = text.inText[best.id];
  const headline = similar.length ? text.headline.similar(name, join(similar)) : weaker.length ? text.headline.better(name) : text.headline.one(name);
  const details = [];
  if (weaker.length) details.push(text.alsoCompatible(join(weaker)));
  if (compatible.length < analysis.fits.length) details.push(text.othersFail);
  return [headline, details.join(" ")];
}

const formatP = (p) => (p < 0.01 ? `< ${format(0.01)}` : new Intl.NumberFormat("en", { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(p));

function renderRanking() {
  $("ranking").replaceChildren(...analysis.fits.map((fit) => {
    const button = element("button", "", text.names[fit.id]);
    button.type = "button";
    button.setAttribute("aria-pressed", fit.id === selected);
    const row = element("tr", fit.id === selected ? "selected" : "",
      element("td", "", button),
      element("td", "", element("span", `verdict ${fit.compatible ? "good" : "bad"}`, fit.compatible ? text.compatible : text.rejected)),
      element("td", "number", formatP(fit.pValue)),
      element("td", "number", `+${new Intl.NumberFormat("en", { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(fit.difference)}`));
    row.addEventListener("click", () => {
      selected = fit.id;
      renderRanking();
      renderSelected();
      $("ranking").querySelector(".selected button").focus({ preventScroll: true });
    });
    return row;
  }));
}

function renderSelected() {
  const fit = analysis.fits.find(({ id }) => id === selected);
  const distribution = DISTRIBUTIONS[selected];
  const name = text.names[selected];
  $("selected-name").textContent = name;
  $("selected-about").textContent = text.about[selected];
  const never = fit.pValue * (analysis.simulations + 1) < 1.5; // not one of the simulated samples fitted worse
  const total = fit.pValue < 0.01 ? 1000 : 100;
  const explanation = never ? text.explainNever(format(analysis.simulations + 1))
    : text.explainP(Math.round(fit.pValue * total), format(total));
  $("selected-verdict").textContent = fit.compatible ? explanation : `${text.departures[fit.departure]} ${explanation}`;
  $("selected-parameters").textContent = distribution.parameters.map((key, i) => `${text.parameterNames[key]} = ${format(fit.p[i])}`).join(" · ");
  $("curve-legend").textContent = name;

  const isCount = analysis.kind === "count";
  const density = isCount ? text.probability : text.density;
  const r = distribution.r(fit.p);
  $("code-r").textContent = `d${r}  # ${density}\np${r}  # P(X ≤ x)`;
  $("code-python").textContent = `from scipy import stats\nd = stats.${distribution.python(fit.p)}\nd.${isCount ? "pmf" : "pdf"}(x)  # ${density}\nd.cdf(x)  # P(X ≤ x)`;

  const bins = createBins(analysis, fit);
  $("bins").replaceChildren(...bins.map((bin) => element("tr", "", element("td", "", describeBin(bin, format)),
    element("td", "number", format(bin.observed)), element("td", "number", format(bin.expected)))));
  renderCharts(fit, bins, name);
}

function renderCharts(fit, bins, name) {
  drawHistogram($("histogram"), analysis, fit, bins, { format, text, name, xLabel: sample ? text.sampleNames[sample] : input.name || text.value });
  $("qq-block").hidden = analysis.kind === "count";
  if (analysis.kind !== "count") drawQQ($("qq"), analysis, fit, { format, text, name });
}

function render() {
  const { x, n, kind, excluded } = analysis;
  const note = sample ? ` ${text.sampleNotes[sample]}` : "";
  const summary = text.summary(format(n), kind, input.ignored, input.decimalComma) + note;
  $("status").textContent = input.others > 0 ? `${text.column(input.name, input.others)} ${summary}` : summary;
  $("results").hidden = false;
  $("results").classList.remove("stale");
  [$("headline").textContent, $("explanation").textContent] = describe();
  const caution = n < LIMITS.few ? text.few : n > LIMITS.many ? text.many : "";
  $("caution").textContent = caution;
  $("caution").hidden = !caution;
  $("excluded").replaceChildren(...excluded.map(({ id, obstacle }) => element("li", "", `${text.names[id]}: ${text.obstacles[obstacle]}`)));
  renderRanking();
  renderSelected();
}

function renderSamples() {
  $("samples").replaceChildren(...Object.keys(SAMPLES).map((id) => {
    const button = element("button", "", text.sampleNames[id]);
    button.type = "button";
    button.setAttribute("aria-pressed", id === sample);
    button.addEventListener("click", () => loadSample(id));
    return button;
  }));
}

function setData(value, { file = false, from = null } = {}) {
  $("data").value = value;
  $("column").replaceChildren();
  $("kind").value = "automatic";
  isFile = file;
  sample = from;
  renderSamples();
  schedule();
}

const loadSample = (id) => setData(SAMPLES[id].join("\n"), { from: id });

async function openFile(file) {
  if (!file) return;
  const content = file.size <= MAX_FILE ? await file.text().catch(() => "\0") : "\0";
  if (content.includes("\0")) { // too big, or not text
    setData("");
    clearTimeout(timer);
    run++;
    showProblem(text.errors.file);
    return;
  }
  setData(content, { file: true });
}

$("data").addEventListener("input", () => {
  isFile = false;
  if (sample) { sample = null; renderSamples(); }
  schedule(500);
});
$("file").addEventListener("change", ({ target }) => { openFile(target.files[0]); target.value = ""; });
$("data").addEventListener("dragover", (event) => event.preventDefault());
$("data").addEventListener("drop", (event) => {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  openFile(event.dataTransfer.files[0]);
});
$("clear").addEventListener("click", () => { setData(""); $("data").focus(); });
$("column").addEventListener("change", () => schedule());
$("kind").addEventListener("change", () => schedule());
document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
  await navigator.clipboard.writeText($(button.dataset.copy).textContent);
  button.textContent = text.copied;
  setTimeout(() => { button.textContent = text.copy; }, 1500);
}));

let chartWidth = 0;
new ResizeObserver(([{ contentRect }]) => {
  if (!analysis || !contentRect.width || Math.abs(contentRect.width - chartWidth) < 1) return;
  chartWidth = contentRect.width;
  const fit = analysis.fits.find(({ id }) => id === selected);
  renderCharts(fit, createBins(analysis, fit), text.names[selected]);
}).observe($("histogram"));

loadSample("ozone");
