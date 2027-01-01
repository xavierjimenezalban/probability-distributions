# Probability Distributions

Paste your data and see which probability distributions fit them, which do not, and why, in
the browser.

**[Open the app](https://xavierjimenezalban.github.io/probability-distributions/)**

## What it does

1. Paste numbers, open a CSV or choose one of six real data sets.
2. Every distribution is fitted and gets a verdict: *compatible* or *does not fit*.
3. For each one: its parameters, a histogram with what it expects, a Q-Q plot, where the data
   depart from it, and the code to use it in R and Python.

| Data | Distributions |
|---|---|
| Measurements | Normal, lognormal, exponential, gamma, Weibull, uniform |
| Counts | Poisson, negative binomial |

Whole numbers from 0 up with few different values are taken as counts; it can be changed.
The data never leave the browser.

## Method

- **Parameters**: maximum likelihood.
- **Order**: the compatible ones first, then Akaike's criterion (AIC). The uniform counts as
  four parameters, because its estimates are the extremes of the data.
- **Verdict**: the Anderson-Darling test with a parametric bootstrap. Samples are drawn from
  the fitted distribution and each one is fitted again, since the usual tables assume that the
  parameters were known beforehand. For counts, the version of Spinelli and Stephens (1997).
- **Simulations**: 999 up to 500 values, 399 up to 2,000 and 99 up to 20,000, the maximum. The
  seed is fixed: the same data always give the same answer.
- **Rounded data**: if values are repeated, the simulated samples are rounded to the same step.

*Compatible* does not mean that the data come from that distribution, only that there is no
evidence against it. The data are assumed to be independent.

## Structure

```
├── index.html
├── css/style.css
├── js/
│   ├── special.js         gamma and normal functions, random numbers
│   ├── distributions.js   the distributions: fit, density, quantiles, R and Python code
│   ├── fit.js             AIC, goodness of fit and bootstrap
│   ├── samples.js         the example data
│   ├── parse.js           reads pasted text and CSV files
│   ├── charts.js          histogram and Q-Q plot, in SVG
│   ├── texts.js           the texts that change with the data
│   └── app.js             the page
└── tests/                 comparison with R
```

There is nothing to install: open `index.html` in any browser. There are no libraries.

## Checked against R

`tests/reference.R` writes the parameters, AIC, quantiles and probabilities that R gives, and
`tests/check.js` compares them with those of the app: 185 values, which agree to at least six
significant digits.

```bash
Rscript tests/reference.R   # only to write reference.json again
node tests/check.js
node tests/check.js --size normal   # how often a true distribution is rejected: about 5%
```

## Data

`temperatures`, `ozone`, `discoveries` and `geyser` come from the R package `datasets`;
`failures`, from `boot` (Proschan, 1963); the deaths by horse kick are those of Bortkiewicz (1898).

## License

[MIT](LICENSE) © 2027 [Xavier Jiménez-Albán](https://xavierjimenezalban.github.io/)
