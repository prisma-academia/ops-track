/* global __ENV */
/**
 * PERF-002: end-of-test report. Prints a budget table to stdout and, when
 * SUMMARY_DIR is set, writes <scenario>.json (k6's raw summary) and
 * <scenario>.md (the table, for the CI job summary).
 */

function fmt(v) {
  return typeof v === "number" ? (Math.round(v * 100) / 100).toString() : "-";
}

function table(scenario, data) {
  const lines = [`### k6 ${scenario} (${__ENV.PROFILE || "smoke"})`, "", "| Metric | Budget | p95 / rate | Result |", "|---|---|---|---|"];
  const names = Object.keys(data.metrics).filter((n) => data.metrics[n].thresholds).sort();
  let failed = 0;
  for (const name of names) {
    const m = data.metrics[name];
    const value = m.values["p(95)"] !== undefined ? m.values["p(95)"] : m.values.rate;
    for (const [expr, res] of Object.entries(m.thresholds)) {
      if (!res.ok) failed++;
      lines.push(`| \`${name}\` | \`${expr}\` | ${fmt(value)} | ${res.ok ? "pass" : "**over budget**"} |`);
    }
  }
  const reqs = data.metrics.http_reqs ? data.metrics.http_reqs.values.count : 0;
  lines.push("", `${reqs} requests; ${failed === 0 ? "all budgets met" : `${failed} budget(s) missed`}.`, "");
  return lines.join("\n");
}

export function summaryFor(scenario) {
  return function handleSummary(data) {
    const md = table(scenario, data);
    const out = { stdout: `${md}\n` };
    const dir = __ENV.SUMMARY_DIR;
    if (dir) {
      out[`${dir}/${scenario}.json`] = JSON.stringify(data, null, 2);
      out[`${dir}/${scenario}.md`] = md;
    }
    return out;
  };
}
