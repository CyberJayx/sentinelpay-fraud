# SentinelPay — Payment Fraud Detection

**Aegis Finance Suite · by Cyberjay**

SentinelPay is an explainable payment-fraud scoring demo: eight defensive
signals score a transaction from 0–100, and every point is accounted for with
human-readable evidence an analyst can challenge. It ships with a labelled
synthetic sample set, an analyst queue, a score-breakdown waterfall, and a
threshold-tuning view that shows the alert-volume / catch-rate /
false-positive trade-off live.

> **Honesty box.** All data here is synthetic and invented for this demo.
> Every metric in this README and in the UI is computed on that synthetic
> sample and describes **that sample only** — it is not production
> performance, not a customer result, and not a claim about any real payment
> system. Several fraud cases deliberately score low and a legitimate case
> deliberately scores high, so the overlap is visible instead of staged away.

## The problem

Payment fraud teams live on a trade-off: lower the alert threshold and you
catch more fraud but bury analysts in false positives (and delay legitimate
customers); raise it and the queue is quiet because fraud is walking through.
Two things make that trade-off manageable in practice:

1. **Explainable scoring.** An analyst (and later, a customer dispute or an
   auditor) needs to know *why* a payment was flagged — which signals fired,
   with what evidence — not just a number from a black box.
2. **Threshold analysis on labelled data.** Choosing a threshold is choosing
   an operating point: alert volume, catch rate, and false-positive rate move
   together, and the choice should be made with all three numbers on the table.

SentinelPay demonstrates both, end to end, with zero dependencies.

## Architecture

```
index.html            Page structure (queue, drill-down, threshold, rules)
assets/style.css      Dark fintech-SOC theme, responsive, no external assets
assets/app.js         UI: renders queue/waterfall/charts via textContent only
src/engine.js         Pure scoring logic — same file runs in browser and Node
src/sample-data.js    40 labelled synthetic cases (20 fraud / 20 legitimate)
tests/engine.test.mjs node:test suite for the engine (21 tests)
samples/              transactions.json (the sample set) + import-example.csv
```

- **Zero dependencies, no build step, no CDN.** Open it through any static
  file server (ES modules need `http(s)://`, e.g. `python3 -m http.server`).
- **Engine/UI separation.** `src/engine.js` has no DOM access; the tests import
  the exact code the browser runs.
- **Safe rendering.** Imported data is rendered with `textContent` /
  `createElementNS` only — there is no `innerHTML` anywhere in the project,
  so a hostile CSV cannot inject markup into the analyst's browser.
- **Additive, capped scoring.** Signal maxima sum to 100, so per-signal
  contributions always sum exactly to the total. Bands: low 0–14, medium
  15–29, high 30–49, critical 50–100. Default alert threshold: 30.

### Input schema

A transaction is a flat object; context fields are optional and each signal
reports "not scored" (0 points, with the reason) when its inputs are absent,
rather than guessing:

| Field | Used by |
|---|---|
| `id`, `customerId`, `timestamp` (ISO 8601), `amount`, `currency`, `channel`, `status` (`approved`/`declined`) | all |
| `history[]` — prior `{timestamp, amount, status, lat, lon, city}` | velocity, amount anomaly, travel, card testing |
| `lat`, `lon`, `city` | impossible travel |
| `deviceIsNew`, `ipVpn`, `ipTor`, `ipProxy`, `ipDatacenter` (demo flags) | device/IP risk |
| `events[]` — `{type, timestamp}` with `password_reset`, `contact_change` (or `email_change`/`phone_change`), `beneficiary_added` | ATO sequence, beneficiary timing |
| `beneficiaryId`, `beneficiaryIsNew`, `beneficiaryAddedAt` | beneficiary change |
| `accountActivity` — `{distinctInboundSenders24h, inboundCount24h, inboundAmount24h, minutesSinceLastInbound}` | mule indicators |
| `priorSmallDeclines` | card testing fallback for flat imports |
| `label` (`fraud`/`legit`), `scenario` | threshold metrics / display only — never scored |

Flat CSV/JSON imports don't need embedded history: `scoreBatch` builds each
customer's history from their earlier rows (chronologically), so velocity,
travel, and card-testing context accumulate from the file itself. CSV columns
match the field names above; account-activity columns are flattened
(`distinctInboundSenders24h`, …) and events use
`password_reset@2026-12-14T01:20:00Z;beneficiary_added@…` syntax. See
`samples/import-example.csv`.

Two baseline details worth knowing:

- The **amount profile** uses approved amounts from *before* the last 24h
  (median/MAD), so today's burst or probe transactions don't contaminate the
  customer's "normal". It needs at least 5 baseline amounts or it abstains.
- **Impossible travel** compares against the most recent *approved* located
  transaction, so declined probes at the attacker's location can't become the
  baseline and mask the jump.

## Demo walkthrough (real output)

The synthetic sample preloads, sorted into the analyst queue by score. Top of
the queue:

| ID | Label | Score | What fired |
|---|---|---|---|
| F10 | fraud | 55 (critical) | card testing from Dubai hours after Lagos activity |
| F17 | fraud | 49 | taken-over account used as a mule |
| F01 | fraud | 48 | full ATO sequence, Tor, 66× median amount |
| F16 | fraud | 45 | 12 small declines, then a purchase |
| F02 / F10… | fraud | 40 | card testing / velocity combinations |
| L20 | **legit** | 32 | house deposit that *looks* like ATO — the sample's false positive at threshold 30 |

Drilling into **F01** (ATO cash-out) shows the waterfall and this exact
evidence, produced by the engine:

```
F01 score 48 (high) — Analyst review before release (demo recommendation)
 - Velocity (count & amount windows)      3/15 | 2 prior transaction(s) in 1h, 2 in 24h;
                                                prior amount 1h 55 (1.0x median), 24h 55 (1.0x median).
 - Amount anomaly vs customer profile    15/15 | Amount 3,800 USD vs customer median 58
                                                (MAD 10, 8 baseline prior): 66.1x median, robust z 252.4.
 - Impossible travel                      0/15 | Lagos -> Lagos: 0 km in 0.3h (0 km/h implied)…
 - Device / IP risk (demo fields)        10/10 | Demo device/IP flags: new device (+4), Tor exit node (+6).
 - Card-testing pattern                   0/15 | No small declined attempts in the 2h before this transaction.
 - Account-takeover sequence             15/15 | Full ordered sequence: password reset -> contact change
                                                -> new beneficiary -> payment. password reset 50 min
                                                before payment; contact change 38 min before payment;
                                                beneficiary added 9 min before payment.
 - New beneficiary + immediate payment    5/5  | Beneficiary added 9 min before this payment (flagged new).
 - Mule-account indicators                0/10 | No account-activity data supplied. Not scored.
```

3 + 15 + 0 + 10 + 0 + 15 + 5 + 0 = 48 — the waterfall is the arithmetic.

### Threshold tuning on the sample

Dragging the threshold slider recomputes alert volume, catch rate, and false
positives live, with an SVG sweep curve. Real figures for the 40-case
synthetic sample (20 fraud / 20 legitimate):

| Threshold | Alerts | TP | FP | FN | TN | Catch rate | FP rate | Precision |
|---|---|---|---|---|---|---|---|---|
| 15 | 24 | 19 | 5 | 1 | 15 | 95% | 25% | 79.2% |
| 20 | 21 | 18 | 3 | 2 | 17 | 90% | 15% | 85.7% |
| 25 | 17 | 16 | 1 | 4 | 19 | 80% | 5% | 94.1% |
| **30 (default)** | **16** | **15** | **1** | **5** | **19** | **75%** | **5%** | **93.8%** |
| 35 | 10 | 10 | 0 | 10 | 20 | 50% | 0% | 100% |
| 40 | 5 | 5 | 0 | 15 | 20 | 25% | 0% | 100% |

Reading this honestly: on *this* sample, threshold 25 dominates 30 (one more
fraud caught, same single false positive). Picking 25 *because* it wins on
the same 40 cases used to evaluate it would be overfitting to a toy set — a
real threshold decision needs a held-out validation set, analyst capacity
(alerts/day), and the cost asymmetry between a missed fraud and a delayed
legitimate payment. The demo keeps 30 as the default and shows the trade-off
instead of pretending the sample settles it.

The five fraud cases missed at 30 are instructive, not hidden: an APP scam
paid by the victim on their own device (F06, 23), a flight-plausible-speed
stolen-card purchase (F15, 23), a single-signal huge amount with everything
else normal (F18, 15), a near-miss ATO variant (F11, 28), and low-and-slow
fraud at a near-normal amount (F20, 5). No threshold catches F20 without
alerting on most legitimate traffic — that is the real shape of the problem.

## Typology / rule catalogue

| Signal | Max | Fraud typology | How it works |
|---|---|---|---|
| Velocity (count & amount windows) | 15 | Burst spending / cash-out after compromise | Prior count in 1h/24h tiers + prior amount in window vs customer median |
| Amount anomaly vs customer profile | 15 | ATO cash-out / APP scam | Amount vs baseline median/MAD (robust z); abstains under 5 baseline amounts |
| Impossible travel | 15 | Stolen card/credential used elsewhere | Haversine distance ÷ elapsed time; >900 km/h maxes the signal |
| Device / IP risk (demo fields) | 10 | ATO / anonymised access | New device +4, Tor +6, VPN +2, proxy +2, datacentre +3, capped at 10 |
| Card-testing pattern | 15 | Card testing / enumeration | Small (≤10) declines in prior 2h, then success; halved if still declining |
| Account-takeover sequence | 15 | Account takeover | Ordered reset → contact change → beneficiary added → payment within 24h; partials score less |
| New beneficiary + immediate payment | 5 | ATO cash-out / APP scam to new payee | Minutes from beneficiary added to payment (≤15 min = max) |
| Mule-account indicators | 10 | Money-mule receive-and-forward | Distinct inbound senders 24h + rapid onward payment share + round amount |

## Limitations

- **Synthetic sample, tiny n.** 40 invented cases with a 50% fraud base rate —
  nothing like real traffic, where fraud is rare and precision at the same
  threshold would be far lower. Sample metrics must never be quoted as
  expected production performance.
- **Hand-set weights and tiers.** Points are judgement calls, not fitted
  coefficients. There is no training/validation split, calibration, or drift
  monitoring — all required before anything like this touches real payments.
- **Correlated signals double-count.** Card-testing declines also raise
  velocity; an ATO sequence also triggers the beneficiary signal. Additive
  scoring makes this visible but doesn't correct for it.
- **Demo fields stand in for real feeds.** Device/IP flags, account-activity
  aggregates, and event streams would come from device-intelligence
  providers, core banking, and identity systems in production, with their own
  error rates. VPN/Tor use is legitimate for many customers (sample case L10)
  — these are weak signals by design and capped accordingly.
- **Known blind spots, by construction:** APP scams on the victim's own
  device, low-and-slow fraud near the customer's normal amount, and
  first-party fraud are largely invisible to these signals. Behavioural
  biometrics, payee-risk data, and confirmation-of-payee checks address
  different parts of that space.
- **No case management.** No analyst dispositions, feedback loop, allow/block
  lists, or audit trail — the exportable case JSON is the hand-off point.
- Recommendations are illustrative. Nothing here should auto-block a payment.

## Roadmap

1. **Validation discipline:** larger labelled sets with a held-out split,
   precision/recall at realistic base rates, and cost-weighted threshold
   choice tied to analyst capacity.
2. **Feedback loop:** analyst dispositions feeding signal-weight review and
   per-signal precision tracking (which rules earn their points?).
3. **Richer context:** payee age/risk, device fingerprint history, session
   behaviour, and graph features for mule networks (shared beneficiaries,
   fan-in/fan-out) instead of per-account aggregates alone.
4. **Case management:** assignment, SLA timers, disposition codes, and an
   audit trail around the existing case-JSON export.
5. **Streaming shape:** the engine is already pure and stateless per
   transaction given context; wrap it in an API with profile/history stores
   behind the context interface.

## Interview talking points

- **Why additive explainable scoring over a black-box model here?** Analyst
  trust, dispute handling, and auditability; and because with hand-built
  signals you can state exactly what each point means. A model can come
  later, with this as the interpretable baseline it has to beat.
- **Why median/MAD instead of mean/stddev?** Transaction amounts are
  heavy-tailed; a single past large purchase would inflate a mean/stddev
  profile and mask the next anomaly. Median/MAD are robust to that — and the
  baseline excludes the last 24h so an ongoing attack can't train its own
  profile. (Edge case handled: MAD = 0 returns no z-score instead of ∞.)
- **Why does impossible travel use the last *approved* location?** Declined
  probes at the attacker's location would otherwise become the baseline and
  mask the jump — a small example of adversarial thinking in feature design.
- **How would you pick the threshold in production?** Held-out validation,
  realistic base rates, analyst capacity in alerts/day, and asymmetric costs
  (missed fraud vs delayed legitimate payment vs churn). Not by optimising on
  the evaluation set — the README's threshold table shows why that temptation
  exists and why it's wrong.
- **What breaks first at scale?** Profile/history lookups per transaction,
  label delay (chargebacks arrive weeks later), and concept drift as fraud
  typologies shift. Each needs monitoring, not just a bigger model.
- **False positives are a feature of the demo:** the house-deposit case (L20)
  scores 32 and alerts at the default threshold. A demo where legitimate
  traffic never alerts is teaching the wrong lesson.

## Running it

```bash
# UI (any static server; ES modules need http)
python3 -m http.server 8000   # then open http://localhost:8000/

# Tests (Node 18+, no dependencies to install)
node --test tests/engine.test.mjs
```

Test suite: 21 tests covering signal maxima summing to 100, median/MAD/robust
z, haversine distance, per-signal triggers and abstentions, ATO event
ordering, baseline contamination, travel masking, batch history building,
threshold math and sweep monotonicity, CSV/JSON import parsing, and the
sample set's exact threshold-30 figures (TP 15, FP 1, FN 5, TN 19) with its
deliberate fraud/legitimate score overlap.

---

*SentinelPay is part of the Aegis Finance Suite by Cyberjay — defensive
fintech-security portfolio projects built on synthetic data.*
