# Writes reference.json, the values that check.js expects. Needs only what comes with R.
# Rscript tests/reference.R

options(digits = 15)
samples <- list(temperatures = as.numeric(nhtemp), ozone = as.numeric(na.omit(airquality$Ozone)),
                failures = boot::aircondit7$hours, horseKicks = rep(0:4, c(109, 65, 22, 3, 1)),
                discoveries = as.numeric(discoveries), geyser = faithful$waiting)
aic <- function(loglik, k) 2 * k - 2 * loglik

continuous <- function(x) {
  n <- length(x); m <- mean(x); s <- sqrt(mean((x - m)^2)); l <- log(x); ml <- mean(l); sl <- sqrt(mean((l - ml)^2))
  k <- uniroot(function(k) log(k) - digamma(k) - log(m) + ml, c(1e-3, 1e4), tol = 1e-13)$root
  w <- uniroot(function(k) sum(x^k * l) / sum(x^k) - 1 / k - ml, c(1e-2, 50), tol = 1e-13)$root
  scale <- mean(x^w)^(1 / w)
  list(normal = list(p = c(m, s), aic = aic(sum(dnorm(x, m, s, log = TRUE)), 2)),
       lognormal = list(p = c(ml, sl), aic = aic(sum(dlnorm(x, ml, sl, log = TRUE)), 2)),
       exponential = list(p = 1 / m, aic = aic(sum(dexp(x, 1 / m, log = TRUE)), 1)),
       gamma = list(p = c(k, k / m), aic = aic(sum(dgamma(x, k, k / m, log = TRUE)), 2)),
       weibull = list(p = c(w, scale), aic = aic(sum(dweibull(x, w, scale, log = TRUE)), 2)),
       uniform = list(p = range(x), aic = aic(sum(dunif(x, min(x), max(x), log = TRUE)), 2)))
}
counts <- function(x) {
  m <- mean(x)
  out <- list(poisson = list(p = m, aic = aic(sum(dpois(x, m, log = TRUE)), 1)))
  if (mean((x - m)^2) > m) {
    size <- optimize(function(s) sum(dnbinom(x, size = exp(s), mu = m, log = TRUE)), c(-5, 15), maximum = TRUE, tol = 1e-10)$maximum
    out$negativeBinomial <- list(p = c(exp(size), m), aic = aic(sum(dnbinom(x, size = exp(size), mu = m, log = TRUE)), 2))
  }
  out
}
fits <- lapply(names(samples), function(n) (if (n %in% c("discoveries", "horseKicks")) counts else continuous)(samples[[n]]))
names(fits) <- names(samples)

u <- c(0.001, 0.025, 0.3, 0.5, 0.9, 0.999)
q <- list(normal = qnorm(u, 3, 2), lognormal = qlnorm(u, 1, 0.7), exponential = qexp(u, 0.3), gamma = qgamma(u, 0.4, 2),
          gammaLarge = qgamma(u, 250, 3), weibull = qweibull(u, 1.7, 4), uniform = qunif(u, -2, 5))
cdf <- list(poisson = ppois(0:12, 4.2), negativeBinomial = pnbinom(0:12, size = 1.7, mu = 4.2))

json <- function(v) {
  if (is.list(v)) paste0("{", paste0('"', names(v), '":', vapply(v, json, ""), collapse = ","), "}")
  else paste0("[", paste(format(v, digits = 15, trim = TRUE, scientific = TRUE), collapse = ","), "]")
}
writeLines(json(list(u = u, quantiles = q, cdf = cdf, fits = fits)), "tests/reference.json")
