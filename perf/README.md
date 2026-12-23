# Performance tests (PERF-002)

Load scenarios from `todov1/14` §6, written for [k6](https://k6.io), with the
budgets in `budgets.json`. Run them against a disposable or staging database
filled with synthetic data, never production.

## 1. Synthetic data

```sh
PERF_SEED_PASSWORD='choose-a-long-one' \
  npm run seed:scale -- --confirm <database-name> --profile staging --manifest perf/k6/manifest.json
npm run seed:scale -- --dry-run --profile year1     # row counts only
npm run seed:scale -- --confirm <database-name> --purge
```

Profiles: `ci` (2 tenants × 3 stations × 14 days), `dev`, `staging`
(30 × 10 × 90), `year1` (150 × 10 × 90, about 5.4 M tenders). Any count can be
overridden (`--tenants`, `--stations`, `--days`, `--tenders`). Tenants are
`perf-t0001…`, owners `owner@<slug>.opstrack.test`. The script refuses a
database with real tenants unless `--allow-mixed`. Run `ANALYZE` afterwards.

## 2. Scenarios

| Script | `14` §6 scenario | Main budget |
|---|---|---|
| `k6/smoke.js` | release gate, CI | read p95 < 300 ms, sync p95 < 800 ms |
| `k6/morning-rush.js` | every station opens within 30 min + browsing | write p95 < 600 ms, errors < 0.1% |
| `k6/day-close-burst.js` | every station closes in 2 h, 40 tenders each | sync p95 < 800 ms |
| `k6/exec-dashboards.js` | 500 executives on the read models | read p95 < 300 ms |
| `k6/webhook-storm.js` | 200 signed Yusr events/s, 10% resends | all 200, p95 < 600 ms |
| `k6/soak.js` | 8 h at ~30% of peak | p95 stable for the whole run |

```sh
k6 run -e PROFILE=staging -e BASE_URL=https://api.staging.example.com -e API_HOST=api.staging.example.com \
  -e MANIFEST="$PWD/perf/k6/manifest.json" -e PERF_PASSWORD='…' -e SUMMARY_DIR=perf/results perf/k6/morning-rush.js
```

`PROFILE=smoke` (default) runs a tiny version of each scenario. Set
`RATE_LIMIT_ENABLED=false` on the target, or keep `MAX_TENANTS` small, since
setup signs every owner in once. Nightly jobs (`14` §6) are measured from the
worker's job metrics, not k6.
