// SentinelPay scoring engine — pure logic, no dependencies.
// Runs unchanged in the browser (ES module) and in Node (tests).
//
// Design: eight explainable signals. Each signal returns the points it
// contributed, its maximum, and human-readable evidence, so an analyst can
// always answer "why did this transaction score X?". Signal maxima sum to
// 100, so contributions sum exactly to the total score — no hidden scaling,
// no black box. This is a defensive demo on synthetic data; it is not a
// production fraud model and makes no claim about real-world performance.

export const SIGNAL_MAX = Object.freeze({
  velocity: 15,
  amountAnomaly: 15,
  impossibleTravel: 15,
  deviceIp: 10,
  cardTesting: 15,
  accountTakeover: 15,
  beneficiaryChange: 5,
  muleAccount: 10,
});

export const RULES = Object.freeze([
  {
    id: "velocity",
    name: "Velocity (count & amount windows)",
    typology: "Burst spending / cash-out after compromise",
    maxPoints: SIGNAL_MAX.velocity,
    description:
      "Prior transactions for the same customer in the last 1h and 24h: count tiers plus prior amount in the window relative to the customer's median transaction.",
  },
  {
    id: "amountAnomaly",
    name: "Amount anomaly vs customer profile",
    typology: "Account takeover cash-out / authorised-push-payment scam",
    maxPoints: SIGNAL_MAX.amountAnomaly,
    description:
      "Amount compared with the customer's own history using median and MAD (robust z-score). Needs at least 5 prior amounts; otherwise it reports insufficient profile and scores 0.",
  },
  {
    id: "impossibleTravel",
    name: "Impossible travel",
    typology: "Stolen card / credential use in another location",
    maxPoints: SIGNAL_MAX.impossibleTravel,
    description:
      "Haversine distance from the customer's most recent located transaction divided by elapsed time. Implied speed above ~900 km/h cannot be explained by commercial flight.",
  },
  {
    id: "deviceIp",
    name: "Device / IP risk (demo fields)",
    typology: "Account takeover / anonymised access",
    maxPoints: SIGNAL_MAX.deviceIp,
    description:
      "Demo flags supplied with the transaction: new device, Tor exit node, VPN, proxy, datacentre IP. In production these come from a device-intelligence provider; here they are explicit sample fields.",
  },
  {
    id: "cardTesting",
    name: "Card-testing pattern",
    typology: "Card testing / enumeration before a larger purchase",
    maxPoints: SIGNAL_MAX.cardTesting,
    description:
      "Many small declined attempts (<= 10 units) in the 2h before this transaction, followed by a success. A declined current transaction scores at most half.",
  },
  {
    id: "accountTakeover",
    name: "Account-takeover sequence",
    typology: "Account takeover (ATO)",
    maxPoints: SIGNAL_MAX.accountTakeover,
    description:
      "Ordered account events in the 24h before payment: password reset -> contact-detail change -> new beneficiary added -> payment. Partial sequences score less; out-of-order events do not count as the full sequence.",
  },
  {
    id: "beneficiaryChange",
    name: "New beneficiary + immediate payment",
    typology: "ATO cash-out / APP scam to a new payee",
    maxPoints: SIGNAL_MAX.beneficiaryChange,
    description:
      "How soon after a beneficiary was added the payment was made. Minutes matter: <=15 min scores the maximum for this signal.",
  },
  {
    id: "muleAccount",
    name: "Mule-account indicators",
    typology: "Money-mule account (receive and forward)",
    maxPoints: SIGNAL_MAX.muleAccount,
    description:
      "Account-level demo fields: inbound transfers from many distinct senders in 24h, rapid onward payment of most of the inbound amount, and round amounts. Scores 0 when no account-activity data is supplied.",
  },
]);

export const DEFAULT_THRESHOLD = 30;

const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

// ---------- small statistics / geo helpers ----------

export function median(values) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function medianAbsoluteDeviation(values) {
  const med = median(values);
  if (med === null) return null;
  return median(values.filter(Number.isFinite).map((v) => Math.abs(v - med)));
}

// Robust z-score (Iglewicz-Hoaglin). Returns null when MAD is 0 or unknown,
// because dividing by a zero MAD would produce a meaningless infinity.
export function robustZScore(value, values) {
  const med = median(values);
  const mad = medianAbsoluteDeviation(values);
  if (med === null || mad === null || mad === 0) return null;
  return (0.6745 * (value - med)) / mad;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function riskBand(score) {
  if (score >= 50) return "critical";
  if (score >= 30) return "high";
  if (score >= 15) return "medium";
  return "low";
}

export function recommendationFor(score) {
  if (score >= 50) return "Hold for analyst review (demo recommendation)";
  if (score >= 30) return "Analyst review before release (demo recommendation)";
  if (score >= 15) return "Step-up verification / monitor (demo recommendation)";
  return "Allow and monitor (demo recommendation)";
}

// ---------- input normalisation ----------

function parseTime(value, field) {
  const t = typeof value === "number" ? value : Date.parse(value);
  if (!Number.isFinite(t)) {
    throw new TypeError(`Invalid timestamp for ${field}: ${String(value)}`);
  }
  return t;
}

function asBool(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return ["true", "1", "yes"].includes(value.trim().toLowerCase());
  return Boolean(value);
}

function asNumberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normaliseEvents(raw) {
  if (!Array.isArray(raw)) return [];
  const aliases = {
    password_reset: "password_reset",
    email_change: "contact_change",
    phone_change: "contact_change",
    contact_change: "contact_change",
    beneficiary_added: "beneficiary_added",
    new_beneficiary: "beneficiary_added",
  };
  return raw
    .map((e) => {
      const type = aliases[String(e?.type ?? "").trim().toLowerCase()];
      if (!type) return null;
      const at = Date.parse(e.timestamp ?? e.at);
      if (!Number.isFinite(at)) return null;
      return { type, at, timestamp: new Date(at).toISOString() };
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at);
}

function normaliseTransaction(tx) {
  if (!tx || typeof tx !== "object") throw new TypeError("Transaction must be an object");
  const amount = Number(tx.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new TypeError(`Transaction amount must be a positive number, got: ${String(tx.amount)}`);
  }
  const at = parseTime(tx.timestamp, "timestamp");
  const ip = tx.ipRisk && typeof tx.ipRisk === "object" ? tx.ipRisk : {};
  return {
    id: String(tx.id ?? "tx-unknown"),
    customerId: String(tx.customerId ?? "customer-unknown"),
    timestamp: new Date(at).toISOString(),
    at,
    amount,
    currency: String(tx.currency ?? "USD"),
    channel: String(tx.channel ?? "online"),
    status: String(tx.status ?? "approved").toLowerCase(),
    beneficiaryId: tx.beneficiaryId ? String(tx.beneficiaryId) : null,
    beneficiaryIsNew: asBool(tx.beneficiaryIsNew),
    beneficiaryAddedAt: tx.beneficiaryAddedAt ?? null,
    lat: asNumberOrNull(tx.lat),
    lon: asNumberOrNull(tx.lon),
    city: tx.city ? String(tx.city) : null,
    deviceIsNew: asBool(tx.deviceIsNew),
    ipVpn: asBool(tx.ipVpn ?? ip.vpn),
    ipTor: asBool(tx.ipTor ?? ip.tor),
    ipProxy: asBool(tx.ipProxy ?? ip.proxy),
    ipDatacenter: asBool(tx.ipDatacenter ?? ip.datacenter),
    priorSmallDeclines: asNumberOrNull(tx.priorSmallDeclines),
    label: tx.label === "fraud" || tx.label === "legit" ? tx.label : null,
    scenario: tx.scenario ? String(tx.scenario) : null,
  };
}

function normaliseHistory(raw, beforeAt) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((h) => {
      const at = Date.parse(h?.timestamp);
      const amount = Number(h?.amount);
      if (!Number.isFinite(at) || at >= beforeAt || !Number.isFinite(amount)) return null;
      return {
        at,
        timestamp: new Date(at).toISOString(),
        amount,
        status: String(h.status ?? "approved").toLowerCase(),
        lat: asNumberOrNull(h.lat),
        lon: asNumberOrNull(h.lon),
        city: h.city ? String(h.city) : null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.at - b.at);
}

const fmt = (n, digits = 0) =>
  Number(n).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

// ---------- individual signals ----------
// Each returns { id, name, typology, points, maxPoints, triggered, evidence }.

function signal(id, points, evidence) {
  const rule = RULES.find((r) => r.id === id);
  const capped = Math.max(0, Math.min(rule.maxPoints, Math.round(points)));
  return {
    id,
    name: rule.name,
    typology: rule.typology,
    points: capped,
    maxPoints: rule.maxPoints,
    triggered: capped > 0,
    evidence,
  };
}

function velocitySignal(tx, history, profileMedian) {
  const inWindow = (ms) => history.filter((h) => tx.at - h.at <= ms);
  const last1h = inWindow(HOUR_MS);
  const last24h = inWindow(DAY_MS);
  const sum = (rows) => rows.reduce((acc, h) => acc + h.amount, 0);
  const sum1h = sum(last1h);
  const sum24h = sum(last24h);

  const countTier1h =
    last1h.length >= 6 ? 9 : last1h.length >= 4 ? 7 : last1h.length >= 3 ? 5 : last1h.length >= 2 ? 3 : 0;
  const countTier24h =
    last24h.length >= 10 ? 7 : last24h.length >= 7 ? 5 : last24h.length >= 5 ? 3 : 0;
  const countPoints = Math.max(countTier1h, countTier24h);

  let amountPoints = 0;
  let amountNote = "no customer median available, amount velocity not scored";
  if (profileMedian && profileMedian > 0) {
    const ratio1h = sum1h / profileMedian;
    const ratio24h = sum24h / profileMedian;
    const tier1h = ratio1h >= 8 ? 6 : ratio1h >= 5 ? 4 : ratio1h >= 3 ? 2 : 0;
    const tier24h = ratio24h >= 15 ? 4 : ratio24h >= 10 ? 2 : 0;
    amountPoints = Math.max(tier1h, tier24h);
    amountNote =
      `prior amount 1h ${fmt(sum1h)} (${ratio1h.toFixed(1)}x median), ` +
      `24h ${fmt(sum24h)} (${ratio24h.toFixed(1)}x median)`;
  }

  return signal(
    "velocity",
    countPoints + amountPoints,
    `${last1h.length} prior transaction(s) in 1h, ${last24h.length} in 24h; ${amountNote}.`
  );
}

function amountAnomalySignal(tx, profileAmounts) {
  if (profileAmounts.length < 5) {
    return signal(
      "amountAnomaly",
      0,
      `Insufficient profile: ${profileAmounts.length} prior amount(s), need at least 5. Not scored.`
    );
  }
  const med = median(profileAmounts);
  const mad = medianAbsoluteDeviation(profileAmounts);
  const z = robustZScore(tx.amount, profileAmounts);
  const ratio = med > 0 ? tx.amount / med : 0;
  let points =
    ratio >= 8 ? 15 : ratio >= 5 ? 12 : ratio >= 3.5 ? 9 : ratio >= 2.5 ? 6 : ratio >= 1.8 ? 3 : 0;
  // A very consistent profile (high robust z) makes a moderately large
  // amount more anomalous than the ratio alone suggests.
  if (z !== null && z >= 8 && ratio >= 2.5) points = Math.max(points, 12);
  const zNote = z === null ? "robust z unavailable (MAD = 0)" : `robust z ${z.toFixed(1)}`;
  return signal(
    "amountAnomaly",
    points,
    `Amount ${fmt(tx.amount)} ${tx.currency} vs customer median ${fmt(med)} ` +
      `(MAD ${fmt(mad)}, ${profileAmounts.length} baseline prior): ${ratio.toFixed(1)}x median, ${zNote}.`
  );
}

function impossibleTravelSignal(tx, history) {
  if (tx.lat === null || tx.lon === null) {
    return signal("impossibleTravel", 0, "No location on this transaction. Not scored.");
  }
  const located = history.filter(
    (h) => h.lat !== null && h.lon !== null && tx.at - h.at <= 72 * HOUR_MS
  );
  // Baseline = most recent approved located transaction. Declined probes at
  // a new location must not become the baseline and mask the travel jump.
  const approvedLocated = located.filter((h) => h.status !== "declined");
  const prev = (approvedLocated.length ? approvedLocated : located).at(-1);
  if (!prev) {
    return signal(
      "impossibleTravel",
      0,
      "No located prior transaction within 72h to compare against. Not scored."
    );
  }
  const distanceKm = haversineKm(prev.lat, prev.lon, tx.lat, tx.lon);
  const hours = (tx.at - prev.at) / HOUR_MS;
  const speed = hours > 0 ? distanceKm / hours : distanceKm > 50 ? Infinity : 0;
  const points = speed > 900 ? 15 : speed > 750 ? 11 : speed > 550 ? 7 : speed > 350 ? 3 : 0;
  const from = prev.city ?? `${prev.lat},${prev.lon}`;
  const to = tx.city ?? `${tx.lat},${tx.lon}`;
  const speedNote = Number.isFinite(speed) ? `${fmt(speed)} km/h implied` : "same instant, distant locations";
  return signal(
    "impossibleTravel",
    points,
    `${from} -> ${to}: ${fmt(distanceKm)} km in ${hours.toFixed(1)}h (${speedNote}). ` +
      "Speeds up to ~900 km/h can be a flight; check channel and itinerary before acting."
  );
}

function deviceIpSignal(tx) {
  const parts = [];
  let points = 0;
  if (tx.deviceIsNew) { points += 4; parts.push("new device (+4)"); }
  if (tx.ipTor) { points += 6; parts.push("Tor exit node (+6)"); }
  if (tx.ipVpn) { points += 2; parts.push("VPN (+2)"); }
  if (tx.ipProxy) { points += 2; parts.push("proxy (+2)"); }
  if (tx.ipDatacenter) { points += 3; parts.push("datacentre IP (+3)"); }
  return signal(
    "deviceIp",
    points,
    parts.length
      ? `Demo device/IP flags: ${parts.join(", ")}.`
      : "Known device, no VPN/Tor/proxy/datacentre flags (demo fields)."
  );
}

function cardTestingSignal(tx, history) {
  const smallDeclines = history.filter(
    (h) => h.status === "declined" && h.amount <= 10 && tx.at - h.at <= 2 * HOUR_MS
  );
  // Imported flat rows may carry a pre-counted field when no history rows exist.
  const count =
    smallDeclines.length > 0
      ? smallDeclines.length
      : Math.max(0, Math.trunc(tx.priorSmallDeclines ?? 0));
  let points = count >= 8 ? 15 : count >= 5 ? 12 : count >= 3 ? 9 : count >= 2 ? 5 : count >= 1 ? 2 : 0;
  const succeeded = tx.status !== "declined";
  if (!succeeded) points = Math.ceil(points / 2);
  return signal(
    "cardTesting",
    points,
    count === 0
      ? "No small declined attempts in the 2h before this transaction."
      : `${count} small declined attempt(s) (<=10) in the 2h before this ` +
          `${succeeded ? "successful" : "declined"} transaction${succeeded ? "" : " (halved: no success yet)"}.`
  );
}

function accountTakeoverSignal(tx, events) {
  const recent = events.filter((e) => tx.at - e.at <= DAY_MS && e.at < tx.at);
  const latest = (type) => {
    const rows = recent.filter((e) => e.type === type);
    return rows.length ? rows[rows.length - 1] : null;
  };
  const reset = latest("password_reset");
  const contact = latest("contact_change");
  const beneficiary = latest("beneficiary_added");
  const mins = (e) => Math.round((tx.at - e.at) / 60000);
  const describe = (label, e) => (e ? `${label} ${mins(e)} min before payment` : `no ${label} in 24h`);
  const base = `${describe("password reset", reset)}; ${describe("contact change", contact)}; ${describe("beneficiary added", beneficiary)}.`;

  let points = 0;
  let verdict = "No takeover sequence detected.";
  if (reset && contact && beneficiary && reset.at < contact.at && contact.at < beneficiary.at) {
    points = 15;
    verdict = "Full ordered sequence: password reset -> contact change -> new beneficiary -> payment.";
  } else if (reset && contact && reset.at < contact.at) {
    points = 10;
    verdict = "Password reset followed by contact change before payment.";
  } else if (reset && beneficiary && reset.at < beneficiary.at) {
    points = 9;
    verdict = "Password reset followed by new beneficiary before payment.";
  } else if (contact && beneficiary && contact.at < beneficiary.at) {
    points = 8;
    verdict = "Contact change followed by new beneficiary before payment.";
  } else if (reset && mins(reset) <= 120) {
    points = 5;
    verdict = "Recent password reset only.";
  } else if (contact && mins(contact) <= 120) {
    points = 4;
    verdict = "Recent contact change only.";
  } else if (reset) {
    points = 3;
    verdict = "Password reset within 24h only.";
  }
  return signal("accountTakeover", points, `${verdict} ${base}`);
}

function beneficiaryChangeSignal(tx, events) {
  let addedAt = null;
  if (tx.beneficiaryAddedAt) {
    const parsed = Date.parse(tx.beneficiaryAddedAt);
    if (Number.isFinite(parsed)) addedAt = parsed;
  }
  if (addedAt === null) {
    const rows = events.filter((e) => e.type === "beneficiary_added" && e.at < tx.at);
    if (rows.length) addedAt = rows[rows.length - 1].at;
  }
  if (addedAt !== null) {
    const minutes = (tx.at - addedAt) / 60000;
    if (minutes < 0) return signal("beneficiaryChange", 0, "Beneficiary timestamp is after payment; ignored.");
    const points = minutes <= 15 ? 5 : minutes <= 60 ? 4 : minutes <= 240 ? 3 : minutes <= 1440 ? 1 : 0;
    return signal(
      "beneficiaryChange",
      points,
      `Beneficiary added ${fmt(minutes)} min before this payment${tx.beneficiaryIsNew ? " (flagged new)" : ""}.`
    );
  }
  if (tx.beneficiaryIsNew) {
    return signal("beneficiaryChange", 3, "Beneficiary flagged new, but no added-at timestamp supplied.");
  }
  return signal("beneficiaryChange", 0, "Existing beneficiary; no recent beneficiary change.");
}

function muleAccountSignal(tx, activity) {
  if (!activity || typeof activity !== "object") {
    return signal(
      "muleAccount",
      0,
      "No account-activity data supplied (inbound senders / amounts). Not scored."
    );
  }
  const senders = asNumberOrNull(activity.distinctInboundSenders24h) ?? 0;
  const inboundAmount = asNumberOrNull(activity.inboundAmount24h) ?? 0;
  const inboundCount = asNumberOrNull(activity.inboundCount24h);
  const minutesSinceInbound = asNumberOrNull(activity.minutesSinceLastInbound);

  const senderPoints = senders >= 15 ? 4 : senders >= 8 ? 3 : senders >= 4 ? 2 : senders >= 3 ? 1 : 0;

  let rapidPoints = 0;
  let rapidNote = "no inbound amount to compare";
  if (inboundAmount > 0) {
    const ratio = tx.amount / inboundAmount;
    const mins = minutesSinceInbound ?? Infinity;
    rapidPoints =
      ratio >= 0.9 && mins <= 60 ? 4
      : ratio >= 0.75 && mins <= 180 ? 3
      : ratio >= 0.5 && mins <= 60 ? 2
      : ratio >= 0.75 ? 1
      : 0;
    rapidNote =
      `payment is ${(ratio * 100).toFixed(0)}% of 24h inbound ${fmt(inboundAmount)}` +
      (minutesSinceInbound === null ? "" : `, last inbound ${fmt(minutesSinceInbound)} min ago`);
  }

  const roundPoints =
    tx.amount >= 500 && tx.amount % 100 === 0 ? 2 : tx.amount >= 100 && tx.amount % 50 === 0 ? 1 : 0;

  return signal(
    "muleAccount",
    senderPoints + rapidPoints + roundPoints,
    `${fmt(senders)} distinct inbound sender(s) in 24h` +
      (inboundCount === null ? "" : ` across ${fmt(inboundCount)} inbound transfer(s)`) +
      `; ${rapidNote}; amount ${fmt(tx.amount)} is ${roundPoints ? "a round amount" : "not notably round"}.`
  );
}

// ---------- main scoring ----------

/**
 * Score one transaction.
 * tx: flat transaction fields (see README schema). May embed history,
 * events and accountActivity.
 * context: optional overrides { history, events, accountActivity }.
 */
export function scoreTransaction(tx, context = {}) {
  const t = normaliseTransaction(tx);
  const history = normaliseHistory(context.history ?? tx.history, t.at);
  const events = normaliseEvents(context.events ?? tx.events);
  const activity = context.accountActivity ?? tx.accountActivity ?? null;
  // Customer profile: approved amounts from before the last 24h, so today's
  // burst or probe transactions do not contaminate the baseline. Falls back
  // to all approved history when the baseline is too small.
  const approved = history.filter((h) => h.status !== "declined");
  const baseline = approved.filter((h) => t.at - h.at > DAY_MS);
  const profileAmounts = (baseline.length >= 5 ? baseline : approved).map((h) => h.amount);
  const profileMedian = profileAmounts.length >= 5 ? median(profileAmounts) : null;

  const signals = [
    velocitySignal(t, history, profileMedian),
    amountAnomalySignal(t, profileAmounts),
    impossibleTravelSignal(t, history),
    deviceIpSignal(t),
    cardTestingSignal(t, history),
    accountTakeoverSignal(t, events),
    beneficiaryChangeSignal(t, events),
    muleAccountSignal(t, activity),
  ];
  const score = signals.reduce((acc, s) => acc + s.points, 0);
  return {
    id: t.id,
    customerId: t.customerId,
    timestamp: t.timestamp,
    amount: t.amount,
    currency: t.currency,
    channel: t.channel,
    status: t.status,
    city: t.city,
    beneficiaryId: t.beneficiaryId,
    label: t.label,
    scenario: t.scenario,
    score,
    band: riskBand(score),
    recommendation: recommendationFor(score),
    signals,
  };
}

/**
 * Score a batch. Rows without embedded history get their history built from
 * earlier rows for the same customer (chronological), which is how flat
 * CSV/JSON imports acquire velocity/travel/card-testing context.
 * Results are returned in the original input order.
 */
export function scoreBatch(transactions) {
  if (!Array.isArray(transactions)) throw new TypeError("scoreBatch expects an array");
  const indexed = transactions.map((tx, index) => ({ tx, index }));
  const chronological = [...indexed].sort(
    (a, b) => Date.parse(a.tx.timestamp) - Date.parse(b.tx.timestamp)
  );
  const historyByCustomer = new Map();
  const results = new Array(transactions.length);
  for (const { tx, index } of chronological) {
    const customerId = String(tx.customerId ?? "customer-unknown");
    const accumulated = historyByCustomer.get(customerId) ?? [];
    const hasOwnHistory = Array.isArray(tx.history) && tx.history.length > 0;
    results[index] = scoreTransaction(tx, {
      history: hasOwnHistory ? tx.history : accumulated,
    });
    accumulated.push({
      timestamp: tx.timestamp,
      amount: tx.amount,
      status: tx.status ?? "approved",
      lat: tx.lat,
      lon: tx.lon,
      city: tx.city,
    });
    historyByCustomer.set(customerId, accumulated);
  }
  return results;
}

// ---------- threshold analysis (labelled sets only) ----------

export function evaluateThreshold(scored, threshold) {
  const labelled = scored.filter((s) => s.label === "fraud" || s.label === "legit");
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const s of labelled) {
    const alert = s.score >= threshold;
    if (alert && s.label === "fraud") tp += 1;
    else if (alert && s.label === "legit") fp += 1;
    else if (!alert && s.label === "legit") tn += 1;
    else fn += 1;
  }
  const alerts = tp + fp;
  return {
    threshold,
    labelled: labelled.length,
    fraudTotal: tp + fn,
    legitTotal: tn + fp,
    tp, fp, tn, fn,
    alerts,
    alertRate: labelled.length ? alerts / labelled.length : null,
    catchRate: tp + fn ? tp / (tp + fn) : null, // recall on labelled fraud
    falsePositiveRate: tn + fp ? fp / (tn + fp) : null,
    precision: alerts ? tp / alerts : null,
  };
}

export function sweepThresholds(scored, step = 5) {
  const rows = [];
  for (let t = 0; t <= 100; t += step) rows.push(evaluateThreshold(scored, t));
  if (rows[rows.length - 1].threshold !== 100) rows.push(evaluateThreshold(scored, 100));
  return rows;
}

// ---------- import parsing (CSV / JSON) ----------

const NUMERIC_FIELDS = new Set([
  "amount", "lat", "lon", "priorSmallDeclines",
  "distinctInboundSenders24h", "inboundCount24h", "inboundAmount24h",
  "minutesSinceLastInbound",
]);
const BOOLEAN_FIELDS = new Set([
  "beneficiaryIsNew", "deviceIsNew", "ipVpn", "ipTor", "ipProxy", "ipDatacenter",
]);

function coerceRow(row) {
  const out = {};
  const activity = {};
  let hasActivity = false;
  for (const [key, value] of Object.entries(row)) {
    if (value === "" || value === null || value === undefined) continue;
    if (["distinctInboundSenders24h", "inboundCount24h", "inboundAmount24h", "minutesSinceLastInbound"].includes(key)) {
      activity[key] = Number(value);
      hasActivity = true;
    } else if (NUMERIC_FIELDS.has(key)) {
      out[key] = Number(value);
    } else if (BOOLEAN_FIELDS.has(key)) {
      out[key] = asBool(value);
    } else if (key === "events" && typeof value === "string") {
      // CSV form: password_reset@2026-12-01T10:00:00Z;contact_change@...
      out.events = value.split(";").map((part) => {
        const [type, timestamp] = part.split("@").map((s) => s.trim());
        return { type, timestamp };
      }).filter((e) => e.type && e.timestamp);
    } else {
      out[key] = value;
    }
  }
  if (hasActivity) out.accountActivity = activity;
  return out;
}

// Minimal RFC-4180-style CSV parser: quoted fields, embedded commas/newlines,
// doubled quotes. No dependency needed for this size of import.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const src = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field); field = "";
    } else if (ch === "\n") {
      row.push(field); field = "";
      rows.push(row); row = [];
    } else field += ch;
  }
  row.push(field);
  rows.push(row);
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (nonEmpty.length < 2) throw new TypeError("CSV import needs a header row and at least one data row");
  const headers = nonEmpty[0].map((h) => h.trim());
  return nonEmpty.slice(1).map((cells) => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (cells[i] ?? "").trim(); });
    return coerceRow(obj);
  });
}

export function parseImport(text, filename = "") {
  const trimmed = String(text).trim();
  if (!trimmed) throw new TypeError("Import file is empty");
  const looksJson = trimmed.startsWith("[") || trimmed.startsWith("{") || filename.toLowerCase().endsWith(".json");
  if (looksJson) {
    const parsed = JSON.parse(trimmed);
    const rows = Array.isArray(parsed) ? parsed : parsed.transactions;
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new TypeError("JSON import must be an array of transactions or { \"transactions\": [...] }");
    }
    return rows.map((r) => coerceRow(r));
  }
  return parseCsv(trimmed);
}
