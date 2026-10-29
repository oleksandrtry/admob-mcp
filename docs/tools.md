# Tools reference

All tools are **read-only**. They carry the MCP annotation `readOnlyHint: true`.

Every tool returns two things:

- a compact markdown table for the model;
- `structuredContent` that matches the tool's `outputSchema`, for programmatic use.

## Common conventions

### `account_id` (optional on every tool)

Pass a publisher ID: `pub-1234567890123456`, `accounts/pub-…`, or just the digits. When it is omitted, the server uses `ADMOB_ACCOUNT_ID` if set, then the only account if there is exactly one. Otherwise it returns an error that lists the accessible accounts.

### `date_range`

`{ "preset": "last_7_days" }` or `{ "start_date": "2026-10-01", "end_date": "2026-10-07" }`.

- **Time zone.** Dates are calendar days in the account's reporting time zone.
- **Presets.**

  | Preset | Range |
  |---|---|
  | `today` | today only (incomplete data) |
  | `yesterday` | yesterday only |
  | `last_7_days`, `last_14_days`, `last_28_days`, `last_30_days`, `last_90_days` | N days ending **yesterday**; today is excluded, as in the AdMob UI |
  | `this_month` | 1st of the month → today |
  | `last_month` | the previous calendar month |

- **Default.** When `date_range` is omitted, `last_7_days` is used.

### Data units

- **Money.** Converted from AdMob micros into currency units (`12.34`, not `12340000`). The currency is the account currency, or the one you set with `currency` / `ADMOB_CURRENCY`.
- **Ratios.** CTR, match rate and show rate are fractions in `structuredContent` (`0.75`) and percentages in tables (`75.00%`).
- **Freshness.** Data for the last 1–2 days may still be updating, and the tools say so.

## Inventory

| Tool | What it returns |
|---|---|
| `list_accounts` | Publisher ID, currency, reporting time zone |
| `list_apps` | App name, app ID (`ca-app-pub-…~…`), platform, store ID, approval state. Filters: `platform`, `search` |
| `list_ad_units` | Ad unit name, ID (`ca-app-pub-…/…`), app, format. Filters: `app_id`, `format` |
| `list_ad_sources` | Mediation ad sources (networks) and their IDs |

## Reports

`run_network_report`, `run_mediation_report` and `run_campaign_report` share these parameters.

| Parameter | Description |
|---|---|
| `dimensions` | Row breakdown. Empty means one total row. At most one of `DATE` / `MONTH` / `WEEK`. |
| `metrics` | Metrics to return; each tool has sensible defaults. |
| `filters` | `[{ "dimension": "COUNTRY", "values": ["US", "DE"] }]`. Use IDs for `APP` and `AD_UNIT`. |
| `sort` | `[{ "field": "ESTIMATED_EARNINGS", "order": "DESCENDING" }]`. Default: by time, otherwise by the first metric descending. |
| `max_rows` | Rows shown in the response (default 50). Totals always cover **all** rows. |
| `currency` | ISO 4217 code (network and mediation only). |
| `include_ids` | Show IDs next to names in the table. |
| `save_csv_path` | Write **all** rows to a CSV file, for large exports or spreadsheets. |

### Network report (`run_network_report`)

- **Dimensions:** DATE, MONTH, WEEK, AD_UNIT, APP, AD_TYPE, COUNTRY, FORMAT, PLATFORM, MOBILE_OS_VERSION, GMA_SDK_VERSION, APP_VERSION_NAME, SERVING_RESTRICTION.
- **Metrics:** AD_REQUESTS, CLICKS, ESTIMATED_EARNINGS, IMPRESSIONS, IMPRESSION_CTR, IMPRESSION_RPM (eCPM), MATCHED_REQUESTS, MATCH_RATE, SHOW_RATE.

### Mediation report (`run_mediation_report`)

- **Dimensions:** the network-report dimensions except AD_TYPE, plus AD_SOURCE, AD_SOURCE_INSTANCE and MEDIATION_GROUP.
- **Metrics:** AD_REQUESTS, CLICKS, ESTIMATED_EARNINGS, IMPRESSIONS, IMPRESSION_CTR, MATCHED_REQUESTS, MATCH_RATE, OBSERVED_ECPM, AD_LOAD_LATENCY.

### Campaign report (`run_campaign_report`)

- **Dimensions:** DATE, CAMPAIGN_ID/NAME, AD_ID/NAME, PLACEMENT_ID/NAME/PLATFORM, COUNTRY, FORMAT.
- **Metrics:** IMPRESSIONS, CLICKS, CLICK_THROUGH_RATE, INSTALLS, ESTIMATED_COST, AVERAGE_CPI, INTERACTIONS.
- **Date range:** at most 30 days.

### Validation before calling the API

The server rejects these requests with a precise message instead of sending them and getting back a generic 400:

- more than one time dimension;
- `AD_TYPE` combined with `AD_REQUESTS`, `MATCH_RATE` or `IMPRESSION_RPM`;
- a dimension or metric that does not exist in that report type;
- sorting by a field that was not requested;
- a campaign range longer than 30 days;
- invalid dates, reversed dates or dates in the future.

### Totals

- **Additive metrics** (earnings, impressions, requests, clicks and so on) are summed.
- **Ratio metrics** are recomputed from their components when those components are in the request, for example eCPM = earnings / impressions × 1000. Otherwise the total shows `—`, because averaging ratios would be wrong.

## Analytics

The analytics tools use the **Network report** (AdMob Network demand). They fetch the additive metrics (earnings, impressions, requests, matched requests, clicks) and derive eCPM, match rate, show rate and CTR from them.

### `get_earnings_summary`

A one-call overview for a period. It returns:

- KPI totals;
- a trend table, daily for ranges up to 35 days and weekly beyond that;
- the top N contributors by `group_by` (APP, AD_UNIT, COUNTRY, FORMAT, PLATFORM), each with its share of earnings, plus an "Other" row.

### `compare_periods`

Compares `date_range` against a baseline:

- `previous_period` (default): the same number of days immediately before;
- `same_period_last_year`;
- `custom`, set with `baseline_start_date` / `baseline_end_date`.

It returns:

- a KPI table for both periods;
- groups by `dimension`, ranked by the absolute change in `rank_by` (earnings by default), so the biggest contributors come first.

Each group row shows:

- **Δ** and **Δ%**;
- **Share of Δ**: how much of the account's total change this group explains;
- **Impr. Δ%** and **eCPM Δ%**: whether the change came from volume or from price.

### `detect_anomalies`

Finds groups whose recent performance deviates sharply from their own history. The method is deliberately simple and transparent.

1. **Recent window:** the last `recent_days` days (default 3), ending yesterday. Today is included only with `include_today`.
2. **Baseline window:** the `baseline_days` days before that (default 28).
3. For each group, the **recent mean** of daily values is compared with the **baseline median** of daily values. The median keeps one unusual day from skewing the baseline.
4. A group is flagged when |change| ≥ `threshold_pct` (default 30%), in the chosen `direction` (`drops`, `spikes` or `both`).
5. **Low-volume groups are skipped.** A group is skipped when its baseline median falls below `min_baseline`. The defaults are 1 currency unit/day for earnings, 100 for impressions and requests, and 5 for clicks. For `ecpm` and `match_rate`, the threshold applies to daily impressions and daily requests respectively (default 1000).
6. **Missing days count as zero** for additive metrics, so an app that stops serving entirely is caught.
7. **Ordering:** results are sorted by **impact**, the total shortfall or excess over the recent window, for additive metrics, and by |change| for ratio metrics.

The same check also runs on the account total, and its result appears on the first line.

## Prompts

Prompts appear as slash commands in clients that support them. In Claude Code they show up as `/mcp__admob__<name>`.

| Prompt | Purpose |
|---|---|
| `weekly_revenue_review` | KPIs, week-over-week drivers, anomalies and suggested actions |
| `investigate_revenue_drop` | A top-down drill-down from app to country/format/version, then requests → match → show → eCPM, then mediation |
| `mediation_performance_audit` | Ad sources ranked by earnings, eCPM, fill and latency |
| `country_breakdown` | Concentration, highest-eCPM markets, growth by country |
