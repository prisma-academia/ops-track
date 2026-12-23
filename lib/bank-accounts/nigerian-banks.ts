/**
 * D-06: the bank picker's fixed list (no online lookup). Codes are the NIP
 * institution codes; slugs pick a logo (unknown slugs fall back to a local mark).
 * Add a bank here when a customer needs one that is missing.
 */
export type NigerianBank = { name: string; code: string; slug: string };

export const NIGERIAN_BANKS: readonly NigerianBank[] = [
  { name: "Access Bank", code: "044", slug: "access-bank" },
  { name: "Citibank Nigeria", code: "023", slug: "citibank-nigeria" },
  { name: "Ecobank Nigeria", code: "050", slug: "ecobank-nigeria" },
  { name: "Fidelity Bank", code: "070", slug: "fidelity-bank" },
  { name: "First Bank of Nigeria", code: "011", slug: "first-bank-of-nigeria" },
  { name: "First City Monument Bank", code: "214", slug: "first-city-monument-bank" },
  { name: "Globus Bank", code: "00103", slug: "globus-bank" },
  { name: "Guaranty Trust Bank", code: "058", slug: "guaranty-trust-bank" },
  { name: "Jaiz Bank", code: "301", slug: "jaiz-bank" },
  { name: "Keystone Bank", code: "082", slug: "keystone-bank" },
  { name: "Kuda Bank", code: "50211", slug: "kuda-bank" },
  { name: "Lotus Bank", code: "303", slug: "lotus-bank" },
  { name: "Moniepoint MFB", code: "50515", slug: "moniepoint-mfb-ng" },
  { name: "OPay", code: "999992", slug: "paycom" },
  { name: "Optimus Bank", code: "107", slug: "optimus-bank" },
  { name: "PalmPay", code: "999991", slug: "palmpay" },
  { name: "Parallex Bank", code: "104", slug: "parallex-bank" },
  { name: "Polaris Bank", code: "076", slug: "polaris-bank" },
  { name: "PremiumTrust Bank", code: "105", slug: "premiumtrust-bank" },
  { name: "Providus Bank", code: "101", slug: "providus-bank" },
  { name: "Signature Bank", code: "106", slug: "signature-bank" },
  { name: "Stanbic IBTC Bank", code: "221", slug: "stanbic-ibtc-bank" },
  { name: "Standard Chartered Bank", code: "068", slug: "standard-chartered-bank" },
  { name: "Sterling Bank", code: "232", slug: "sterling-bank" },
  { name: "SunTrust Bank", code: "100", slug: "suntrust-bank" },
  { name: "TAJBank", code: "302", slug: "tajbank" },
  { name: "Titan Trust Bank", code: "102", slug: "titan-trust-bank" },
  { name: "Union Bank of Nigeria", code: "032", slug: "union-bank-of-nigeria" },
  { name: "United Bank for Africa", code: "033", slug: "united-bank-for-africa" },
  { name: "Unity Bank", code: "215", slug: "unity-bank" },
  { name: "VFD Microfinance Bank", code: "566", slug: "vfd-microfinance-bank" },
  { name: "Wema Bank", code: "035", slug: "wema-bank" },
  { name: "Zenith Bank", code: "057", slug: "zenith-bank" },
];
