// SentinelPay synthetic sample set — invented data, labelled by construction.
// 20 fraud scenarios + 20 legitimate scenarios, each with the history /
// events / account-activity context the engine needs. Labels are ground
// truth for THIS sample only; metrics computed on it describe the sample,
// never production performance. Several fraud cases deliberately score low
// (single-signal or low-and-slow) and a few legitimate cases score high,
// so the threshold trade-off shown in the UI is honest, not staged perfect.

const LAGOS = { city: "Lagos", lat: 6.5244, lon: 3.3792 };
const ACCRA = { city: "Accra", lat: 5.6037, lon: -0.187 };
const LONDON = { city: "London", lat: 51.5074, lon: -0.1278 };
const PARIS = { city: "Paris", lat: 48.8566, lon: 2.3522 };
const DUBAI = { city: "Dubai", lat: 25.2048, lon: 55.2708 };
const NEW_YORK = { city: "New York", lat: 40.7128, lon: -74.006 };

const MIN = 60_000;
const DAY = 24 * 3600_000;
const iso = (ms) => new Date(ms).toISOString();
const at = (timestamp) => Date.parse(timestamp);

// Prior approved amounts, spaced days apart, ending 3 days before payment,
// so they build a profile without polluting velocity/travel windows.
function profile(txTime, amounts, loc = LAGOS) {
  return amounts.map((amount, i) => ({
    timestamp: iso(at(txTime) - (3 + (amounts.length - 1 - i) * 4) * DAY),
    amount,
    status: "approved",
    ...loc,
  }));
}

// Recent history entries: { minsAgo, amount, status?, loc? }
function recent(txTime, entries) {
  return entries.map((e) => ({
    timestamp: iso(at(txTime) - e.minsAgo * MIN),
    amount: e.amount,
    status: e.status ?? "approved",
    ...(e.loc ?? LAGOS),
  }));
}

function events(txTime, list) {
  return list.map(([type, minsAgo]) => ({
    type,
    timestamp: iso(at(txTime) - minsAgo * MIN),
  }));
}

const SMALL_PROFILE = [45, 60, 52, 80, 38, 65, 55, 70]; // median ~57.5
const MID_PROFILE = [180, 240, 210, 320, 160, 260, 225, 290]; // median ~232
const HIGH_PROFILE = [400, 520, 610, 480, 550, 700, 460, 590]; // median ~535
const BUSINESS_PROFILE = [1200, 1800, 1500, 2200, 900, 1600, 1400, 2000]; // median ~1550

function makeCase(fields) {
  return {
    currency: "USD",
    channel: "online",
    status: "approved",
    beneficiaryIsNew: false,
    deviceIsNew: false,
    ipVpn: false,
    ipTor: false,
    ipProxy: false,
    ipDatacenter: false,
    ...LAGOS,
    history: [],
    events: [],
    ...fields,
  };
}

export const SAMPLE_CASES = [
  // ---------------- labelled fraud (synthetic) ----------------
  makeCase({
    id: "F01", customerId: "CUST-F01", label: "fraud",
    scenario: "ATO: reset -> contact change -> new beneficiary -> cash-out over Tor",
    timestamp: "2026-12-02T02:14:00Z", amount: 3800,
    beneficiaryId: "BEN-NEW-01", beneficiaryIsNew: true,
    deviceIsNew: true, ipTor: true,
    history: [
      ...profile("2026-12-02T02:14:00Z", SMALL_PROFILE),
      ...recent("2026-12-02T02:14:00Z", [
        { minsAgo: 25, amount: 20 }, { minsAgo: 15, amount: 35 },
      ]),
    ],
    events: events("2026-12-02T02:14:00Z", [
      ["password_reset", 50], ["contact_change", 38], ["beneficiary_added", 9],
    ]),
  }),
  makeCase({
    id: "F02", customerId: "CUST-F02", label: "fraud",
    scenario: "Card testing: 9 small declines in under an hour, then a purchase",
    timestamp: "2026-12-02T11:40:00Z", amount: 520, channel: "ecommerce",
    deviceIsNew: true,
    history: [
      ...profile("2026-12-02T11:40:00Z", [60, 85, 70, 95, 55, 80, 75, 90]),
      ...recent("2026-12-02T11:40:00Z",
        [55, 49, 43, 37, 31, 25, 19, 13, 7].map((minsAgo) => ({
          minsAgo, amount: 1, status: "declined",
        }))),
    ],
  }),
  makeCase({
    id: "F03", customerId: "CUST-F03", label: "fraud",
    scenario: "Stolen card used in London 2h after a Lagos transaction",
    timestamp: "2026-12-03T16:05:00Z", amount: 900, channel: "card_present",
    deviceIsNew: true, ipVpn: true, ...LONDON,
    history: [
      ...profile("2026-12-03T16:05:00Z", SMALL_PROFILE),
      ...recent("2026-12-03T16:05:00Z", [{ minsAgo: 120, amount: 60, loc: LAGOS }]),
    ],
  }),
  makeCase({
    id: "F04", customerId: "CUST-F04", label: "fraud",
    scenario: "Velocity burst: 6 transfers in 50 minutes, then a larger one",
    timestamp: "2026-12-03T21:30:00Z", amount: 800,
    beneficiaryId: "BEN-NEW-04", beneficiaryIsNew: true, deviceIsNew: true,
    history: [
      ...profile("2026-12-03T21:30:00Z", SMALL_PROFILE),
      ...recent("2026-12-03T21:30:00Z",
        [50, 42, 34, 26, 18, 10].map((minsAgo) => ({ minsAgo, amount: 300 }))),
    ],
  }),
  makeCase({
    id: "F05", customerId: "CUST-F05", label: "fraud",
    scenario: "Mule account: inbound from 18 senders, 95% forwarded in minutes",
    timestamp: "2026-12-04T09:12:00Z", amount: 9000,
    beneficiaryId: "BEN-NEW-05", beneficiaryIsNew: true, deviceIsNew: true,
    history: profile("2026-12-04T09:12:00Z", [150, 220, 190, 260, 140, 210, 175, 240]),
    events: events("2026-12-04T09:12:00Z", [["beneficiary_added", 30]]),
    accountActivity: {
      distinctInboundSenders24h: 18, inboundCount24h: 22,
      inboundAmount24h: 9500, minutesSinceLastInbound: 25,
    },
  }),
  makeCase({
    id: "F06", customerId: "CUST-F06", label: "fraud",
    scenario: "APP scam: victim pays a new beneficiary on their own device (hard to catch)",
    timestamp: "2026-12-04T14:48:00Z", amount: 5200,
    beneficiaryId: "BEN-NEW-06", beneficiaryIsNew: true,
    history: [
      ...profile("2026-12-04T14:48:00Z", MID_PROFILE),
      ...recent("2026-12-04T14:48:00Z", [
        { minsAgo: 35, amount: 10 }, { minsAgo: 20, amount: 25 },
      ]),
    ],
    events: events("2026-12-04T14:48:00Z", [["beneficiary_added", 8]]),
  }),
  makeCase({
    id: "F07", customerId: "CUST-F07", label: "fraud",
    scenario: "New device over Tor after a password reset, large transfer",
    timestamp: "2026-12-05T03:22:00Z", amount: 2600,
    beneficiaryId: "BEN-NEW-07", beneficiaryIsNew: true,
    deviceIsNew: true, ipTor: true,
    history: profile("2026-12-05T03:22:00Z", MID_PROFILE),
    events: events("2026-12-05T03:22:00Z", [["password_reset", 90]]),
  }),
  makeCase({
    id: "F08", customerId: "CUST-F08", label: "fraud",
    scenario: "ATO partial: reset + contact change, probes, then payment",
    timestamp: "2026-12-05T18:10:00Z", amount: 950,
    beneficiaryId: "BEN-NEW-08", beneficiaryIsNew: true,
    deviceIsNew: true, ipVpn: true,
    history: [
      ...profile("2026-12-05T18:10:00Z", MID_PROFILE),
      ...recent("2026-12-05T18:10:00Z", [
        { minsAgo: 40, amount: 15 }, { minsAgo: 22, amount: 40 },
      ]),
    ],
    events: events("2026-12-05T18:10:00Z", [
      ["password_reset", 180], ["contact_change", 150], ["beneficiary_added", 170],
    ]),
  }),
  makeCase({
    id: "F09", customerId: "CUST-F09", label: "fraud",
    scenario: "Small-scale card testing: 4 declines then a modest purchase",
    timestamp: "2026-12-06T08:35:00Z", amount: 180, channel: "ecommerce",
    deviceIsNew: true,
    history: [
      ...profile("2026-12-06T08:35:00Z", SMALL_PROFILE),
      ...recent("2026-12-06T08:35:00Z",
        [45, 35, 25, 12].map((minsAgo) => ({ minsAgo, amount: 2, status: "declined" }))),
    ],
  }),
  makeCase({
    id: "F10", customerId: "CUST-F10", label: "fraud",
    scenario: "Card testing from Dubai hours after Lagos activity",
    timestamp: "2026-12-06T20:15:00Z", amount: 1400, channel: "ecommerce",
    deviceIsNew: true, ipProxy: true, ...DUBAI,
    history: [
      ...profile("2026-12-06T20:15:00Z", SMALL_PROFILE),
      ...recent("2026-12-06T20:15:00Z", [
        { minsAgo: 180, amount: 55, loc: LAGOS },
        ...[50, 40, 30, 20, 10].map((minsAgo) => ({
          minsAgo, amount: 1, status: "declined", loc: DUBAI,
        })),
      ]),
    ],
  }),
  makeCase({
    id: "F11", customerId: "CUST-F11", label: "fraud",
    scenario: "New beneficiary paid within minutes over VPN after reset",
    timestamp: "2026-12-07T01:05:00Z", amount: 1750,
    beneficiaryId: "BEN-NEW-11", beneficiaryIsNew: true, ipVpn: true,
    history: profile("2026-12-07T01:05:00Z", MID_PROFILE),
    events: events("2026-12-07T01:05:00Z", [
      ["password_reset", 70], ["beneficiary_added", 6],
    ]),
  }),
  makeCase({
    id: "F12", customerId: "CUST-F12", label: "fraud",
    scenario: "Mule forwarding with outbound velocity",
    timestamp: "2026-12-07T13:44:00Z", amount: 4000,
    beneficiaryId: "BEN-NEW-12", beneficiaryIsNew: true,
    history: [
      ...profile("2026-12-07T13:44:00Z", [420, 560, 480, 640, 390, 520, 460, 600]),
      ...recent("2026-12-07T13:44:00Z",
        [55, 38, 20].map((minsAgo) => ({ minsAgo, amount: 1500 }))),
    ],
    accountActivity: {
      distinctInboundSenders24h: 11, inboundCount24h: 14,
      inboundAmount24h: 4300, minutesSinceLastInbound: 40,
    },
  }),
  makeCase({
    id: "F13", customerId: "CUST-F13", label: "fraud",
    scenario: "Velocity + Tor + amount anomaly cash-out",
    timestamp: "2026-12-08T04:18:00Z", amount: 3200,
    deviceIsNew: true, ipTor: true, ipDatacenter: true,
    history: [
      ...profile("2026-12-08T04:18:00Z", MID_PROFILE),
      ...recent("2026-12-08T04:18:00Z",
        [48, 39, 30, 21, 12].map((minsAgo) => ({ minsAgo, amount: 600 }))),
    ],
  }),
  makeCase({
    id: "F14", customerId: "CUST-F14", label: "fraud",
    scenario: "Full ATO sequence but a deliberately modest amount",
    timestamp: "2026-12-08T19:26:00Z", amount: 460,
    beneficiaryId: "BEN-NEW-14", beneficiaryIsNew: true,
    deviceIsNew: true, ipVpn: true,
    history: [
      ...profile("2026-12-08T19:26:00Z", MID_PROFILE),
      ...recent("2026-12-08T19:26:00Z", [
        { minsAgo: 30, amount: 12 }, { minsAgo: 18, amount: 28 },
      ]),
    ],
    events: events("2026-12-08T19:26:00Z", [
      ["password_reset", 65], ["contact_change", 45], ["beneficiary_added", 12],
    ]),
  }),
  makeCase({
    id: "F15", customerId: "CUST-F15", label: "fraud",
    scenario: "Paris purchase at flight-plausible speed after Lagos (borderline)",
    timestamp: "2026-12-09T10:02:00Z", amount: 1150, channel: "card_present",
    deviceIsNew: true, ...PARIS,
    history: [
      ...profile("2026-12-09T10:02:00Z", MID_PROFILE),
      ...recent("2026-12-09T10:02:00Z", [{ minsAgo: 390, amount: 70, loc: LAGOS }]),
    ],
  }),
  makeCase({
    id: "F16", customerId: "CUST-F16", label: "fraud",
    scenario: "Heavy card testing: 12 small declines, then electronics purchase",
    timestamp: "2026-12-09T22:51:00Z", amount: 980, channel: "ecommerce",
    deviceIsNew: true, ipProxy: true,
    history: [
      ...profile("2026-12-09T22:51:00Z", [70, 95, 80, 110, 65, 90, 85, 100]),
      ...recent("2026-12-09T22:51:00Z",
        [58, 53, 48, 43, 38, 33, 28, 23, 18, 13, 9, 5].map((minsAgo) => ({
          minsAgo, amount: 1, status: "declined",
        }))),
    ],
  }),
  makeCase({
    id: "F17", customerId: "CUST-F17", label: "fraud",
    scenario: "Taken-over account used as mule: ATO sequence + many senders",
    timestamp: "2026-12-10T06:37:00Z", amount: 6000,
    beneficiaryId: "BEN-NEW-17", beneficiaryIsNew: true,
    deviceIsNew: true, ipVpn: true,
    history: profile("2026-12-10T06:37:00Z", MID_PROFILE),
    events: events("2026-12-10T06:37:00Z", [
      ["password_reset", 240], ["contact_change", 200], ["beneficiary_added", 25],
    ]),
    accountActivity: {
      distinctInboundSenders24h: 9, inboundCount24h: 11,
      inboundAmount24h: 6400, minutesSinceLastInbound: 55,
    },
  }),
  makeCase({
    id: "F18", customerId: "CUST-F18", label: "fraud",
    scenario: "Single-signal fraud: huge amount, everything else looks normal",
    timestamp: "2026-12-10T15:19:00Z", amount: 7500,
    beneficiaryId: "BEN-EXISTING-18",
    history: profile("2026-12-10T15:19:00Z", HIGH_PROFILE),
  }),
  makeCase({
    id: "F19", customerId: "CUST-F19", label: "fraud",
    scenario: "Contact change + new beneficiary + new device, large payment",
    timestamp: "2026-12-11T00:44:00Z", amount: 2900,
    beneficiaryId: "BEN-NEW-19", beneficiaryIsNew: true,
    deviceIsNew: true, ipDatacenter: true,
    history: profile("2026-12-11T00:44:00Z", MID_PROFILE),
    events: events("2026-12-11T00:44:00Z", [
      ["contact_change", 95], ["beneficiary_added", 14],
    ]),
  }),
  makeCase({
    id: "F20", customerId: "CUST-F20", label: "fraud",
    scenario: "Low-and-slow fraud: near-normal amount over VPN (expected miss)",
    timestamp: "2026-12-11T12:08:00Z", amount: 440, ipVpn: true,
    beneficiaryId: "BEN-EXISTING-20",
    history: profile("2026-12-11T12:08:00Z", MID_PROFILE),
  }),

  // ---------------- labelled legitimate (synthetic) ----------------
  makeCase({
    id: "L01", customerId: "CUST-L01", label: "legit",
    scenario: "Weekly groceries, known device, typical amount",
    timestamp: "2026-12-02T10:20:00Z", amount: 64, channel: "card_present",
    history: profile("2026-12-02T10:20:00Z", SMALL_PROFILE),
  }),
  makeCase({
    id: "L02", customerId: "CUST-L02", label: "legit",
    scenario: "Higher spender's normal large purchase",
    timestamp: "2026-12-02T15:33:00Z", amount: 900, channel: "ecommerce",
    history: profile("2026-12-02T15:33:00Z", HIGH_PROFILE),
  }),
  makeCase({
    id: "L03", customerId: "CUST-L03", label: "legit",
    scenario: "Flight to London, hotel payment 9h after Lagos transaction",
    timestamp: "2026-12-03T08:12:00Z", amount: 420, channel: "card_present", ...LONDON,
    history: [
      ...profile("2026-12-03T08:12:00Z", MID_PROFILE),
      ...recent("2026-12-03T08:12:00Z", [{ minsAgo: 540, amount: 85, loc: LAGOS }]),
    ],
  }),
  makeCase({
    id: "L04", customerId: "CUST-L04", label: "legit",
    scenario: "New phone, home VPN, typical amount",
    timestamp: "2026-12-03T19:47:00Z", amount: 130,
    deviceIsNew: true, ipVpn: true,
    history: profile("2026-12-03T19:47:00Z", [90, 140, 110, 160, 85, 125, 105, 150]),
  }),
  makeCase({
    id: "L05", customerId: "CUST-L05", label: "legit",
    scenario: "Monthly rent: round amount to an existing landlord",
    timestamp: "2026-12-04T09:00:00Z", amount: 1500,
    beneficiaryId: "BEN-LANDLORD",
    history: profile("2026-12-04T09:00:00Z", [320, 450, 380, 520, 300, 410, 360, 480]),
    accountActivity: {
      distinctInboundSenders24h: 1, inboundCount24h: 1,
      inboundAmount24h: 6000, minutesSinceLastInbound: 600,
    },
  }),
  makeCase({
    id: "L06", customerId: "CUST-L06", label: "legit",
    scenario: "New landlord beneficiary added the day before paying",
    timestamp: "2026-12-04T16:25:00Z", amount: 580,
    beneficiaryId: "BEN-NEW-L06", beneficiaryIsNew: true,
    history: profile("2026-12-04T16:25:00Z", MID_PROFILE),
    events: events("2026-12-04T16:25:00Z", [["beneficiary_added", 1300]]),
  }),
  makeCase({
    id: "L07", customerId: "CUST-L07", label: "legit",
    scenario: "Business paying a supplier after customer receipts (mule-like shape)",
    timestamp: "2026-12-05T11:15:00Z", amount: 16000,
    beneficiaryId: "BEN-SUPPLIER",
    history: [
      ...profile("2026-12-05T11:15:00Z", BUSINESS_PROFILE),
      ...recent("2026-12-05T11:15:00Z", [
        { minsAgo: 300, amount: 900 }, { minsAgo: 180, amount: 1100 },
      ]),
    ],
    accountActivity: {
      distinctInboundSenders24h: 12, inboundCount24h: 15,
      inboundAmount24h: 20000, minutesSinceLastInbound: 300,
    },
  }),
  makeCase({
    id: "L08", customerId: "CUST-L08", label: "legit",
    scenario: "Shopping spree: several small purchases in an hour",
    timestamp: "2026-12-05T17:40:00Z", amount: 115, channel: "ecommerce",
    history: [
      ...profile("2026-12-05T17:40:00Z", SMALL_PROFILE),
      ...recent("2026-12-05T17:40:00Z",
        [52, 38, 24, 11].map((minsAgo) => ({ minsAgo, amount: 30 }))),
    ],
  }),
  makeCase({
    id: "L09", customerId: "CUST-L09", label: "legit",
    scenario: "Accra to Lagos flight, payment after landing",
    timestamp: "2026-12-06T13:05:00Z", amount: 95, channel: "card_present",
    history: [
      ...profile("2026-12-06T13:05:00Z", SMALL_PROFILE, ACCRA),
      ...recent("2026-12-06T13:05:00Z", [{ minsAgo: 150, amount: 40, loc: ACCRA }]),
    ],
  }),
  makeCase({
    id: "L10", customerId: "CUST-L10", label: "legit",
    scenario: "Privacy-conscious user paying over Tor, typical amount",
    timestamp: "2026-12-06T21:18:00Z", amount: 210, ipTor: true,
    history: profile("2026-12-06T21:18:00Z", MID_PROFILE),
  }),
  makeCase({
    id: "L11", customerId: "CUST-L11", label: "legit",
    scenario: "Forgot password, reset, then a normal payment",
    timestamp: "2026-12-07T09:31:00Z", amount: 175,
    beneficiaryId: "BEN-EXISTING-L11",
    history: profile("2026-12-07T09:31:00Z", MID_PROFILE),
    events: events("2026-12-07T09:31:00Z", [["password_reset", 30]]),
  }),
  makeCase({
    id: "L12", customerId: "CUST-L12", label: "legit",
    scenario: "Changed email yesterday, slightly larger than usual payment",
    timestamp: "2026-12-07T14:56:00Z", amount: 445,
    history: profile("2026-12-07T14:56:00Z", MID_PROFILE),
    events: events("2026-12-07T14:56:00Z", [["contact_change", 1200]]),
  }),
  makeCase({
    id: "L13", customerId: "CUST-L13", label: "legit",
    scenario: "Tuition payment to a beneficiary added two days earlier",
    timestamp: "2026-12-08T10:44:00Z", amount: 1400,
    beneficiaryId: "BEN-UNIVERSITY", beneficiaryIsNew: true,
    history: profile("2026-12-08T10:44:00Z", MID_PROFILE),
    events: events("2026-12-08T10:44:00Z", [["beneficiary_added", 2880]]),
  }),
  makeCase({
    id: "L14", customerId: "CUST-L14", label: "legit",
    scenario: "Two small declines (wrong PIN amounts) then success",
    timestamp: "2026-12-08T16:29:00Z", amount: 72, channel: "card_present",
    history: [
      ...profile("2026-12-08T16:29:00Z", SMALL_PROFILE),
      ...recent("2026-12-08T16:29:00Z",
        [20, 9].map((minsAgo) => ({ minsAgo, amount: 5, status: "declined" }))),
    ],
  }),
  makeCase({
    id: "L15", customerId: "CUST-L15", label: "legit",
    scenario: "Family pooling contributions, forwarded for a project",
    timestamp: "2026-12-09T12:37:00Z", amount: 2700,
    beneficiaryId: "BEN-FAMILY-PROJECT",
    history: profile("2026-12-09T12:37:00Z", [190, 280, 240, 330, 175, 260, 225, 300]),
    accountActivity: {
      distinctInboundSenders24h: 5, inboundCount24h: 6,
      inboundAmount24h: 3000, minutesSinceLastInbound: 45,
    },
  }),
  makeCase({
    id: "L16", customerId: "CUST-L16", label: "legit",
    scenario: "New device, new beneficiary added 45 min ago, moderate amount",
    timestamp: "2026-12-09T18:03:00Z", amount: 700,
    beneficiaryId: "BEN-NEW-L16", beneficiaryIsNew: true, deviceIsNew: true,
    history: profile("2026-12-09T18:03:00Z", MID_PROFILE),
    events: events("2026-12-09T18:03:00Z", [["beneficiary_added", 45]]),
  }),
  makeCase({
    id: "L17", customerId: "CUST-L17", label: "legit",
    scenario: "Business trip to New York, VPN, larger hotel bill",
    timestamp: "2026-12-10T23:14:00Z", amount: 610, ipVpn: true, ...NEW_YORK,
    history: [
      ...profile("2026-12-10T23:14:00Z", MID_PROFILE),
      ...recent("2026-12-10T23:14:00Z", [{ minsAgo: 840, amount: 120, loc: LAGOS }]),
    ],
  }),
  makeCase({
    id: "L18", customerId: "CUST-L18", label: "legit",
    scenario: "Payroll batch: many outbound payments in an hour",
    timestamp: "2026-12-11T09:05:00Z", amount: 2500,
    beneficiaryId: "BEN-EMPLOYEE",
    history: [
      ...profile("2026-12-11T09:05:00Z", BUSINESS_PROFILE),
      ...recent("2026-12-11T09:05:00Z",
        [55, 48, 41, 34, 27, 20, 14, 7].map((minsAgo) => ({ minsAgo, amount: 1500 }))),
    ],
  }),
  makeCase({
    id: "L19", customerId: "CUST-L19", label: "legit",
    scenario: "Market trader restocking after a day of customer transfers",
    timestamp: "2026-12-11T17:52:00Z", amount: 5000,
    beneficiaryId: "BEN-WHOLESALER",
    history: profile("2026-12-11T17:52:00Z", [650, 880, 760, 1020, 590, 830, 720, 940]),
    accountActivity: {
      distinctInboundSenders24h: 9, inboundCount24h: 13,
      inboundAmount24h: 7000, minutesSinceLastInbound: 30,
    },
  }),
  makeCase({
    id: "L20", customerId: "CUST-L20", label: "legit",
    scenario: "House deposit: forgot password, new solicitor beneficiary, new device (false-positive shape)",
    timestamp: "2026-12-12T11:27:00Z", amount: 4800,
    beneficiaryId: "BEN-SOLICITOR", beneficiaryIsNew: true, deviceIsNew: true,
    history: profile("2026-12-12T11:27:00Z", [420, 560, 500, 640, 390, 540, 470, 600]),
    events: events("2026-12-12T11:27:00Z", [
      ["password_reset", 180], ["beneficiary_added", 20],
    ]),
  }),
];
