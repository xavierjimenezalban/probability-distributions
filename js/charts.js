// The two charts, in SVG: the data against what the distribution expects, and the Q-Q plot.

const SVG = "http://www.w3.org/2000/svg";
const MARGIN = { top: 12, right: 12, bottom: 44, left: 48 };

function svgElement(tag, attributes = {}, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function niceStep(rough) {
  const power = 10 ** Math.floor(Math.log10(rough));
  const ratio = rough / power;
  return power * (ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10);
}

function ticks(low, high, count) {
  const step = niceStep((high - low) / count);
  const result = [];
  for (let i = Math.ceil(low / step - 1e-9); i * step <= high + step * 1e-9; i++) result.push(i * step);
  return result;
}

// Bins with what was observed and what the distribution expects. Edges fall between possible values.
function createBins({ x, n, kind, rounding }, fit) {
  const distribution = DISTRIBUTIONS[fit.id];
  const low = x[0];
  const high = x[n - 1];
  const bins = [];
  if (kind === "count") {
    const width = high <= 30 ? 1 : Math.ceil(niceStep((high + 1) / 30));
    for (let from = 0; from <= high + (width === 1 ? 1 : 0); from += width) {
      let expected = 0;
      for (let v = from; v < from + width; v++) expected += n * Math.exp(distribution.logDensity(v, fit.p));
      bins.push({ low: from - 0.5, high: from + width - 0.5, from, to: from + width - 1, observed: 0, expected });
    }
  } else {
    const spread = empiricalQuantile(x, 0.75) - empiricalQuantile(x, 0.25) || (high - low) / 4;
    const rough = Math.max((2 * spread) / Math.cbrt(n), (high - low) / 50); // Freedman and Diaconis
    const width = Math.max(niceStep(Math.min(rough, (high - low) / 5) / 1.5), rounding);
    const start = Math.floor(low / width + 1e-9) * width - rounding / 2;
    for (let i = 0; start + i * width <= high; i++) {
      const a = start + i * width;
      bins.push({
        low: a, high: a + width, from: a + rounding / 2, to: a + width - rounding / 2, observed: 0,
        expected: n * (distribution.cdf(a + width, fit.p) - distribution.cdf(a, fit.p)),
      });
    }
  }
  const width = bins[0].high - bins[0].low;
  for (const v of x) bins[Math.min(bins.length - 1, Math.floor((v - bins[0].low) / width + 1e-9))].observed++;
  return bins;
}

function createFrame(container, { xDomain, yDomain, xTicks, yTicks, xLabel, yLabel, format, label }) {
  const width = Math.max(260, container.clientWidth);
  const height = Math.round(Math.min(340, Math.max(240, width * 0.55)));
  const right = width - MARGIN.right;
  const bottom = height - MARGIN.bottom;
  const scaleX = (v) => MARGIN.left + ((v - xDomain[0]) / (xDomain[1] - xDomain[0])) * (right - MARGIN.left);
  const scaleY = (v) => bottom - ((v - yDomain[0]) / (yDomain[1] - yDomain[0])) * (bottom - MARGIN.top);

  const svg = svgElement("svg", { viewBox: `0 0 ${width} ${height}`, width, height, role: "img", "aria-label": label });
  const clip = `clip-${container.id}`;
  svg.append(svgElement("defs", {}, svgElement("clipPath", { id: clip },
    svgElement("rect", { x: MARGIN.left, y: MARGIN.top, width: right - MARGIN.left, height: bottom - MARGIN.top }))));
  for (const v of yTicks) {
    svg.append(svgElement("line", { class: "grid", x1: MARGIN.left, x2: right, y1: scaleY(v), y2: scaleY(v) }));
    svg.append(svgElement("text", { class: "tick", x: MARGIN.left - 8, y: scaleY(v) + 4, "text-anchor": "end" }, format(v)));
  }
  svg.append(svgElement("line", { class: "axis", x1: MARGIN.left, x2: right, y1: bottom, y2: bottom }));
  for (const v of xTicks) {
    svg.append(svgElement("text", { class: "tick", x: scaleX(v), y: bottom + 18, "text-anchor": "middle" }, format(v)));
  }
  svg.append(svgElement("text", { class: "axis-label", x: (MARGIN.left + right) / 2, y: height - 6, "text-anchor": "middle" }, xLabel));
  svg.append(svgElement("text", {
    class: "axis-label", x: 12, y: (MARGIN.top + bottom) / 2, "text-anchor": "middle",
    transform: `rotate(-90 12 ${(MARGIN.top + bottom) / 2})`,
  }, yLabel));
  const plot = svgElement("g", { "clip-path": `url(#${clip})` });
  svg.append(plot);

  const tooltip = document.createElement("div");
  tooltip.className = "tooltip";
  tooltip.hidden = true;
  container.replaceChildren(svg, tooltip);
  return { svg, plot, tooltip, scaleX, scaleY, width, right, bottom };
}

// find(x, y) gives the mark under the pointer: { x, y, lines, highlight() }, or null.
function addTooltip({ svg, tooltip, width }, find) {
  const hide = () => { tooltip.hidden = true; svg.querySelector(".hover")?.classList.remove("hover"); };
  const show = (event) => {
    const box = svg.getBoundingClientRect();
    const scale = width / box.width;
    hide();
    const mark = find((event.clientX - box.left) * scale, (event.clientY - box.top) * scale);
    if (!mark) return;
    mark.node?.classList.add("hover");
    tooltip.replaceChildren(...mark.lines.map((line) => { const p = document.createElement("p"); p.textContent = line; return p; }));
    tooltip.hidden = false;
    const left = Math.min(Math.max(mark.x / scale - tooltip.offsetWidth / 2, 0), box.width - tooltip.offsetWidth);
    const top = mark.y / scale - tooltip.offsetHeight - 12;
    tooltip.style.transform = `translate(${left}px, ${top < 0 ? mark.y / scale + 16 : top}px)`;
  };
  svg.addEventListener("pointermove", show);
  svg.addEventListener("pointerdown", show);
  svg.addEventListener("pointerleave", hide);
}

const describeBin = ({ from, to }, format) => (format(from) === format(to) ? format(from) : `${format(from)} – ${format(to)}`);

function drawHistogram(container, analysis, fit, bins, { format, text, xLabel, name }) {
  const isCount = analysis.kind === "count";
  const distribution = DISTRIBUTIONS[fit.id];
  const xDomain = [bins[0].low, bins[bins.length - 1].high];
  const binWidth = bins[0].high - bins[0].low;

  const curve = [];
  if (!isCount) {
    for (let i = 0; i <= 400; i++) {
      const v = xDomain[0] + (i / 400) * (xDomain[1] - xDomain[0]);
      curve.push([v, analysis.n * binWidth * Math.exp(distribution.logDensity(v, fit.p))]);
    }
  } else for (const bin of bins) curve.push([(bin.low + bin.high) / 2, bin.expected]);

  const tallest = Math.max(...bins.map((bin) => bin.observed));
  const highest = Math.max(...curve.map(([, y]) => y).filter(Number.isFinite));
  const top = Math.max(tallest, Math.min(highest, tallest * 1.5)) * 1.06; // some densities go to infinity at 0
  const yTicks = ticks(0, top, 5).filter(Number.isInteger);
  const frame = createFrame(container, {
    xDomain, yDomain: [0, top], yTicks, format, xLabel, yLabel: text.frequency,
    xTicks: ticks(...xDomain, container.clientWidth < 480 ? 5 : 8).filter((v) => !isCount || Number.isInteger(v)),
    label: `${text.histogramTitle}. ${name}`,
  });
  const { plot, scaleX, scaleY, bottom } = frame;

  const slot = scaleX(bins[0].high) - scaleX(bins[0].low);
  const barWidth = Math.max(1, isCount ? Math.min(24, slot - 2) : slot - 2);
  const bars = bins.map((bin) => {
    const center = scaleX((bin.low + bin.high) / 2);
    const y = scaleY(bin.observed);
    const radius = Math.min(4, barWidth / 2, bottom - y);
    const bar = svgElement("path", {
      class: "bar",
      d: `M${center - barWidth / 2},${bottom}V${y + radius}q0,${-radius} ${radius},${-radius}h${barWidth - 2 * radius}q${radius},0 ${radius},${radius}V${bottom}Z`,
    });
    plot.append(bar);
    return bar;
  });
  const points = curve.map(([v, y]) => `${scaleX(v).toFixed(1)},${scaleY(Math.min(Number.isFinite(y) ? y : 1e300, top * 3)).toFixed(1)}`);
  plot.append(svgElement("polyline", { class: "curve", points: points.join(" ") }));
  if (isCount) for (const [v, y] of curve) plot.append(svgElement("circle", { class: "dot", cx: scaleX(v), cy: scaleY(y), r: 5 }));

  addTooltip(frame, (x) => {
    const i = bars.findIndex((_, j) => x >= scaleX(bins[j].low) && x < scaleX(bins[j].high));
    if (i < 0) return null;
    return {
      node: bars[i], x: scaleX((bins[i].low + bins[i].high) / 2), y: scaleY(Math.max(bins[i].observed, Math.min(bins[i].expected, top))),
      lines: [describeBin(bins[i], format), `${text.observed}: ${format(bins[i].observed)}`, `${text.expected}: ${format(bins[i].expected)}`],
    };
  });
}

function drawQQ(container, { x, n }, fit, { format, text, name }) {
  const distribution = DISTRIBUTIONS[fit.id];
  const theoretical = (position) => distribution.quantile((position + 0.5) / n, fit.p);
  const shown = Math.min(n, 400);
  const points = Array.from({ length: shown }, (_, i) => {
    const position = shown === 1 ? 0 : Math.round((i * (n - 1)) / (shown - 1));
    return { expected: theoretical(position), value: x[position] };
  });
  const values = points.flatMap(({ expected, value }) => [expected, value]);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const domain = [low - (high - low) * 0.04, high + (high - low) * 0.04];
  const frame = createFrame(container, {
    xDomain: domain, yDomain: domain, format, label: `${text.qqTitle}. ${name}`,
    xTicks: ticks(...domain, container.clientWidth < 480 ? 4 : 6), yTicks: ticks(...domain, 5),
    xLabel: text.qqExpected, yLabel: text.qqObserved,
  });
  const { plot, scaleX, scaleY } = frame;
  const band = fit.band.map(({ position, low: a, high: b }) => [scaleX(theoretical(position)), scaleY(a), scaleY(b)]);
  const path = [...band.map(([px, a]) => `${px},${a}`), ...band.reverse().map(([px, , b]) => `${px},${b}`)];
  plot.append(svgElement("polygon", { class: "band", points: path.join(" ") }));
  plot.append(svgElement("line", {
    class: "reference", x1: scaleX(domain[0]), y1: scaleY(domain[0]), x2: scaleX(domain[1]), y2: scaleY(domain[1]),
  }));
  const dots = points.map(({ expected, value }) => {
    const dot = svgElement("circle", { class: "dot data", cx: scaleX(expected), cy: scaleY(value), r: 4 });
    plot.append(dot);
    return dot;
  });
  addTooltip(frame, (px, py) => {
    let best = -1;
    let distance = 30 ** 2;
    points.forEach(({ expected, value }, i) => {
      const d = (scaleX(expected) - px) ** 2 + (scaleY(value) - py) ** 2;
      if (d < distance) { distance = d; best = i; }
    });
    if (best < 0) return null;
    const { expected, value } = points[best];
    return {
      node: dots[best], x: scaleX(expected), y: scaleY(value),
      lines: [`${text.observed}: ${format(value)}`, `${text.expected}: ${format(expected)}`],
    };
  });
}
