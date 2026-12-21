import test from "node:test";
import assert from "node:assert/strict";

import {
  SIGNAL_MAX,
  RULES,
  median,
  medianAbsoluteDeviation,
  robustZScore,
  haversineKm,
  riskBand,
  scoreTransaction,
  scoreBatch,
  evaluateThreshold,
  sweepThresholds,
  parseCsv,
  parseImport,
} from "../src/engine.js";
import { SAMPLE_CASES } from "../src/sample-data.js";

const BASE = {
  id: "T1",
  customerId: "CUST-T",
  timestamp: "2026-12-15T12:00:00Z",
  amount: 100,
  currency: "USD",
  channel: "online",
  status: "approved",
  city: "Lagos",
  lat: 6.5244,
  lon: 3.3792,
};
const minsBefore = (mins) =>
  new Date(Date.parse(BASE.timestamp) - mins * 60000).toISOString();
const daysBefore = (days) => minsBefore(days * 24 * 60);
const profile = (amounts, loc = {}) =>
  amounts.map((amount, i) => ({
    timestamp: daysBefore(3 + (amounts.length - 1 - i) * 4),
    amount,
    status: "approved",
    city: "Lagos",
    lat: 6.5244,
    lon: 3.3792,
    ...loc,
  }));
const signalOf = (result, id) => result.signals.find((s) => s.id === id);

test("signal maxima sum to 100 and rules catalogue covers every signal", () => {
  const total = Object.values(SIGNAL_MAX).reduce((a, b) => a + b, 0);
  assert.equal(total, 100);
  assert.equal(RULES.length, Object.keys(SIGNAL_MAX).length);
  for (const rule of RULES) {
    assert.equal(rule.maxPoints, SIGNAL_MAX[rule.id]);
    assert.ok(rule.typology.length > 0);
  }
});

test("median, MAD and robust z-score", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(medianAbsoluteDeviation([10, 10, 10, 20]), 0);
  assert.equal(robustZScore(100, [10, 10, 10, 10]), null); // MAD 0 -> null, not Infinity
  const z = robustZScore(200, [90, 100, 110, 95, 105, 100]);
  assert.ok(z > 5);
});

test("haversine: Lagos to London is roughly 5,000 km", () => {
  const km = haversineKm(6.5244, 3.3792, 51.5074, -0.1278);
  assert.ok(km > 4900 && km < 5150, `got ${km}`);
  assert.equal(haversineKm(6.5, 3.3, 6.5, 3.3), 0);
});

test("risk bands", () => {
  assert.equal(riskBand(0), "low");
  assert.equal(riskBand(14), "low");
  assert.equal(riskBand(15), "medium");
  assert.equal(riskBand(30), "high");
  assert.equal(riskBand(50), "critical");
});

test("contributions sum exactly to the total score", () => {
  const result = scoreTransaction({
    ...BASE,
    amount: 4000,
    deviceIsNew: true,
    ipTor: true,
    beneficiaryIsNew: true,
    history: profile([50, 60, 55, 70, 45, 65, 58, 62]),
    events: [
      { type: "password_reset", timestamp: minsBefore(50) },
      { type: "contact_change", timestamp: minsBefore(35) },
      { type: "beneficiary_added", timestamp: minsBefore(10) },
    ],
  });
  const sum = result.signals.reduce((a, s) => a + s.points, 0);
  assert.equal(result.score, sum);
  assert.ok(result.score >= 45);
  for (const s of result.signals) assert.ok(s.evidence.length > 0);
});

test("velocity counts prior transactions in 1h/24h windows", () => {
  const history = [
    ...profile([50, 60, 55, 70, 45, 65, 58, 62]),
    ...[50, 40, 30, 20, 10].map((m) => ({
      timestamp: minsBefore(m), amount: 300, status: "approved",
      city: "Lagos", lat: 6.5244, lon: 3.3792,
    })),
  ];
  const result = scoreTransaction({ ...BASE, amount: 800, history });
  assert.equal(signalOf(result, "velocity").points, 13); // count tier 7 + amount tier 6
  const quiet = scoreTransaction({
    ...BASE, amount: 60, history: profile([50, 60, 55, 70, 45, 65, 58, 62]),
  });
  assert.equal(signalOf(quiet, "velocity").points, 0);
});

test("amount anomaly needs a baseline profile and scales with ratio", () => {
  const noProfile = scoreTransaction({ ...BASE, amount: 99999, history: [] });
  assert.equal(signalOf(noProfile, "amountAnomaly").points, 0);
  assert.match(signalOf(noProfile, "amountAnomaly").evidence, /Insufficient profile/);

  const history = profile([90, 110, 100, 120, 95, 105, 100, 115]); // median ~102.5
  const normal = scoreTransaction({ ...BASE, amount: 110, history });
  assert.equal(signalOf(normal, "amountAnomaly").points, 0);
  const large = scoreTransaction({ ...BASE, amount: 900, history });
  assert.equal(signalOf(large, "amountAnomaly").points, 15);
  assert.match(signalOf(large, "amountAnomaly").evidence, /median/);
});

test("today's burst does not contaminate the baseline profile", () => {
  const history = [
    ...profile([50, 60, 55, 70, 45, 65, 58, 62]),
    ...[40, 25, 10].map((m) => ({
      timestamp: minsBefore(m), amount: 2000, status: "approved",
      city: "Lagos", lat: 6.5244, lon: 3.3792,
    })),
  ];
  const result = scoreTransaction({ ...BASE, amount: 600, history });
  // Baseline median ~59 -> ratio ~10x -> max points, despite 2000s today.
  assert.equal(signalOf(result, "amountAnomaly").points, 15);
});

test("impossible travel uses speed, and declined probes do not mask it", () => {
  const history = [
    ...profile([50, 60, 55, 70, 45, 65, 58, 62]),
    { timestamp: minsBefore(120), amount: 60, status: "approved", city: "Lagos", lat: 6.5244, lon: 3.3792 },
    { timestamp: minsBefore(15), amount: 1, status: "declined", city: "London", lat: 51.5074, lon: -0.1278 },
  ];
  const result = scoreTransaction({
    ...BASE, amount: 900, city: "London", lat: 51.5074, lon: -0.1278, history,
  });
  assert.equal(signalOf(result, "impossibleTravel").points, 15);

  const flight = scoreTransaction({
    ...BASE, amount: 300, city: "London", lat: 51.5074, lon: -0.1278,
    history: [
      ...profile([200, 240, 220, 260, 210, 250, 230, 245]),
      { timestamp: minsBefore(9 * 60), amount: 80, status: "approved", city: "Lagos", lat: 6.5244, lon: 3.3792 },
    ],
  });
  assert.ok(signalOf(flight, "impossibleTravel").points < 15);
});

test("device/IP demo flags add up and cap at the signal maximum", () => {
  const result = scoreTransaction({
    ...BASE, deviceIsNew: true, ipTor: true, ipVpn: true, ipProxy: true, ipDatacenter: true,
    history: profile([90, 110, 100, 120, 95, 105, 100, 115]),
  });
  assert.equal(signalOf(result, "deviceIp").points, SIGNAL_MAX.deviceIp);
  const clean = scoreTransaction({ ...BASE, history: profile([90, 110, 100, 120, 95, 105, 100, 115]) });
  assert.equal(signalOf(clean, "deviceIp").points, 0);
});

test("card testing: small declines then success; halved if still declining", () => {
  const declines = [50, 42, 34, 26, 18, 10].map((m) => ({
    timestamp: minsBefore(m), amount: 1, status: "declined",
    city: "Lagos", lat: 6.5244, lon: 3.3792,
  }));
  const history = [...profile([60, 80, 70, 90, 65, 85, 75, 88]), ...declines];
  const success = scoreTransaction({ ...BASE, amount: 500, history });
  assert.equal(signalOf(success, "cardTesting").points, 12);
  const stillDeclined = scoreTransaction({ ...BASE, amount: 500, status: "declined", history });
  assert.equal(signalOf(stillDeclined, "cardTesting").points, 6);
  // Flat-import fallback field
  const flat = scoreTransaction({ ...BASE, amount: 500, priorSmallDeclines: 3, history: [] });
  assert.equal(signalOf(flat, "cardTesting").points, 9);
});

test("ATO sequence requires the events in order", () => {
  const history = profile([200, 240, 220, 260, 210, 250, 230, 245]);
  const ordered = scoreTransaction({
    ...BASE, amount: 2000, beneficiaryIsNew: true, history,
    events: [
      { type: "password_reset", timestamp: minsBefore(60) },
      { type: "email_change", timestamp: minsBefore(40) },
      { type: "beneficiary_added", timestamp: minsBefore(10) },
    ],
  });
  assert.equal(signalOf(ordered, "accountTakeover").points, 15);

  const outOfOrder = scoreTransaction({
    ...BASE, amount: 2000, beneficiaryIsNew: true, history,
    events: [
      { type: "beneficiary_added", timestamp: minsBefore(60) },
      { type: "contact_change", timestamp: minsBefore(40) },
      { type: "password_reset", timestamp: minsBefore(10) },
    ],
  });
  assert.ok(signalOf(outOfOrder, "accountTakeover").points < 15);

  const stale = scoreTransaction({
    ...BASE, amount: 200, history,
    events: [{ type: "password_reset", timestamp: daysBefore(3) }],
  });
  assert.equal(signalOf(stale, "accountTakeover").points, 0);
});

test("beneficiary change scores by minutes to payment", () => {
  const history = profile([200, 240, 220, 260, 210, 250, 230, 245]);
  const immediate = scoreTransaction({
    ...BASE, amount: 500, beneficiaryIsNew: true, history,
    events: [{ type: "beneficiary_added", timestamp: minsBefore(5) }],
  });
  assert.equal(signalOf(immediate, "beneficiaryChange").points, 5);
  const yesterday = scoreTransaction({
    ...BASE, amount: 500, beneficiaryIsNew: true, history,
    events: [{ type: "beneficiary_added", timestamp: minsBefore(1300) }],
  });
  assert.equal(signalOf(yesterday, "beneficiaryChange").points, 1);
  const existing = scoreTransaction({ ...BASE, amount: 500, history });
  assert.equal(signalOf(existing, "beneficiaryChange").points, 0);
});

test("mule indicators need account activity and combine senders/rapid/round", () => {
  const history = profile([150, 220, 190, 260, 140, 210, 175, 240]);
  const mule = scoreTransaction({
    ...BASE, amount: 9000, history,
    accountActivity: {
      distinctInboundSenders24h: 18, inboundCount24h: 22,
      inboundAmount24h: 9500, minutesSinceLastInbound: 25,
    },
  });
  assert.equal(signalOf(mule, "muleAccount").points, 10);

  const noData = scoreTransaction({ ...BASE, amount: 9000, history });
  assert.equal(signalOf(noData, "muleAccount").points, 0);
  assert.match(signalOf(noData, "muleAccount").evidence, /Not scored/);

  const salary = scoreTransaction({
    ...BASE, amount: 1500, history,
    accountActivity: {
      distinctInboundSenders24h: 1, inboundCount24h: 1,
      inboundAmount24h: 6000, minutesSinceLastInbound: 600,
    },
  });
  assert.equal(signalOf(salary, "muleAccount").points, 2); // round amount only
});

test("invalid transactions are rejected loudly", () => {
  assert.throws(() => scoreTransaction({ ...BASE, amount: -5 }), TypeError);
  assert.throws(() => scoreTransaction({ ...BASE, amount: "abc" }), TypeError);
  assert.throws(() => scoreTransaction({ ...BASE, timestamp: "not-a-date" }), TypeError);
  assert.throws(() => scoreBatch("nope"), TypeError);
});

test("scoreBatch builds history from earlier rows for flat imports", () => {
  const rows = [
    { id: "A1", customerId: "C1", timestamp: "2026-12-15T11:10:00Z", amount: 300 },
    { id: "A2", customerId: "C1", timestamp: "2026-12-15T11:25:00Z", amount: 300 },
    { id: "A3", customerId: "C1", timestamp: "2026-12-15T11:40:00Z", amount: 300 },
    { id: "A4", customerId: "C1", timestamp: "2026-12-15T11:55:00Z", amount: 900 },
    { id: "B1", customerId: "C2", timestamp: "2026-12-15T11:55:00Z", amount: 900 },
  ];
  const scored = scoreBatch(rows);
  assert.deepEqual(scored.map((s) => s.id), ["A1", "A2", "A3", "A4", "B1"]); // input order kept
  assert.ok(signalOf(scored[3], "velocity").points > 0);
  assert.equal(signalOf(scored[4], "velocity").points, 0); // different customer, no history
});

test("threshold evaluation math on a hand-checked set", () => {
  const scored = [
    { score: 80, label: "fraud" }, { score: 40, label: "fraud" },
    { score: 10, label: "fraud" }, { score: 50, label: "legit" },
    { score: 5, label: "legit" }, { score: 90, label: null },
  ];
  const m = evaluateThreshold(scored, 30);
  assert.deepEqual(
    { tp: m.tp, fp: m.fp, tn: m.tn, fn: m.fn, alerts: m.alerts },
    { tp: 2, fp: 1, tn: 1, fn: 1, alerts: 3 }
  );
  assert.ok(Math.abs(m.catchRate - 2 / 3) < 1e-9);
  assert.equal(m.falsePositiveRate, 0.5);
  assert.ok(Math.abs(m.precision - 2 / 3) < 1e-9);
});

test("threshold sweep is monotonic: higher threshold, fewer or equal alerts", () => {
  const scored = scoreBatch(SAMPLE_CASES);
  const rows = sweepThresholds(scored, 5);
  assert.equal(rows[0].threshold, 0);
  assert.equal(rows[rows.length - 1].threshold, 100);
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i].alerts <= rows[i - 1].alerts);
    assert.ok(rows[i].tp <= rows[i - 1].tp);
    assert.ok(rows[i].fp <= rows[i - 1].fp);
  }
});

test("CSV parsing handles quotes, commas, booleans and event lists", () => {
  const csv = [
    "id,customerId,timestamp,amount,city,deviceIsNew,ipTor,events,distinctInboundSenders24h,inboundAmount24h,minutesSinceLastInbound",
    'X1,C9,2026-12-15T12:00:00Z,2500,"Lagos, NG",true,false,"password_reset@2026-12-15T11:00:00Z;beneficiary_added@2026-12-15T11:50:00Z",12,3000,30',
  ].join("\n");
  const rows = parseCsv(csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 2500);
  assert.equal(rows[0].city, "Lagos, NG");
  assert.equal(rows[0].deviceIsNew, true);
  assert.equal(rows[0].events.length, 2);
  assert.equal(rows[0].accountActivity.distinctInboundSenders24h, 12);
  const scored = scoreBatch(rows);
  assert.ok(signalOf(scored[0], "accountTakeover").points > 0);
});

test("JSON import accepts arrays and wrapped objects, rejects junk", () => {
  const arr = parseImport(JSON.stringify([{ id: "J1", customerId: "C1", timestamp: BASE.timestamp, amount: 50 }]));
  assert.equal(arr[0].id, "J1");
  const wrapped = parseImport(JSON.stringify({ transactions: [{ id: "J2", customerId: "C1", timestamp: BASE.timestamp, amount: 50 }] }));
  assert.equal(wrapped[0].id, "J2");
  assert.throws(() => parseImport(""), TypeError);
  assert.throws(() => parseImport(JSON.stringify({ nope: [] })), TypeError);
  assert.throws(() => parseImport("only,a,header"), TypeError);
});

test("sample set: 40 labelled synthetic cases with honest overlap", () => {
  assert.equal(SAMPLE_CASES.length, 40);
  assert.equal(SAMPLE_CASES.filter((c) => c.label === "fraud").length, 20);
  assert.equal(SAMPLE_CASES.filter((c) => c.label === "legit").length, 20);
  const scored = scoreBatch(SAMPLE_CASES);
  const at30 = evaluateThreshold(scored, 30);
  // Exact figures for THIS synthetic sample (documented as such in README).
  assert.deepEqual(
    { tp: at30.tp, fp: at30.fp, fn: at30.fn, tn: at30.tn },
    { tp: 15, fp: 1, fn: 5, tn: 19 }
  );
  // Overlap is deliberate: some fraud scores below some legitimate traffic.
  const fraudScores = scored.filter((s) => s.label === "fraud").map((s) => s.score);
  const legitScores = scored.filter((s) => s.label === "legit").map((s) => s.score);
  assert.ok(Math.min(...fraudScores) < Math.max(...legitScores));
});
