/**
 * DM-001: no JavaScript numbers for money in new code.
 *
 * Bans `Number(x)`, `parseFloat(x)` and unary `+x` where `x` is named like a
 * money value (amount, price, total, balance, fee, cost, …). Use
 * `lib/shared/money.ts` (`money()`, `zMoney()`, `moneyString()`) instead.
 *
 * Applied to the folders listed in MONEY_SAFE_FILES; add new money modules
 * (ledger, posting rules, …) there. Legacy code is not covered yet.
 */

export const MONEY_NAME = "/(amount|price|total|balance|fee|cost|paid|debt|cash|credit|deposit|payment|tender|revenue|naira|kobo)/i";

const MESSAGE = "Money must not become a JavaScript number. Use money()/zMoney()/moneyString() from lib/shared/money.ts.";

const casts = ["Number", "parseFloat"];

export const moneySelectors = [
  ...casts.flatMap((fn) => [
    { selector: `CallExpression[callee.name='${fn}'][arguments.0.type='Identifier'][arguments.0.name=${MONEY_NAME}]`, message: MESSAGE },
    { selector: `CallExpression[callee.name='${fn}'][arguments.0.type='MemberExpression'][arguments.0.property.name=${MONEY_NAME}]`, message: MESSAGE },
  ]),
  { selector: `UnaryExpression[operator='+'][argument.type='Identifier'][argument.name=${MONEY_NAME}]`, message: MESSAGE },
  { selector: `UnaryExpression[operator='+'][argument.type='MemberExpression'][argument.property.name=${MONEY_NAME}]`, message: MESSAGE },
];

export const MONEY_SAFE_FILES = ["lib/shared/**/*.{ts,tsx}", "lib/accounting/**/*.{ts,tsx}", "lib/ledger/**/*.{ts,tsx}"];

export const moneyRulesConfig = {
  files: MONEY_SAFE_FILES,
  rules: { "no-restricted-syntax": ["error", ...moneySelectors] },
};
