const crypto = require('node:crypto');
const { HttpError } = require('./errors');

// Business rules for the loyalty program and order lifecycle.
const POINT_VALUE_CENTS = 10; // redeeming 1 gift point takes 10 cents off the order
const WELCOME_POINTS = 100; // granted at registration so redemption is usable straight away
const CANCEL_WINDOW_MS = 48 * 60 * 60 * 1000;
const PAYMENT_METHODS = ['credit_card', 'debit_card'];
const DECLINED_TEST_CARD = '4000000000000002';

function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

// Simulated payment gateway. Validates the card and returns a payment reference.
// The full card number is never stored or logged: only the last four digits are kept.
function chargeCard(method, card, now = new Date()) {
  if (!PAYMENT_METHODS.includes(method)) {
    throw new HttpError(400, `payment_method must be one of: ${PAYMENT_METHODS.join(', ')}`);
  }
  const number = String(card?.number ?? '').replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(number) || !luhnValid(number)) throw new HttpError(400, 'Invalid card number');

  const { exp_month: month, exp_year: year } = card;
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) {
    throw new HttpError(400, 'exp_month (1-12) and exp_year are required');
  }
  if (year * 12 + month < now.getUTCFullYear() * 12 + now.getUTCMonth() + 1) {
    throw new HttpError(400, 'Card has expired');
  }
  if (!/^\d{3,4}$/.test(String(card.cvv ?? ''))) throw new HttpError(400, 'Invalid CVV');

  if (number === DECLINED_TEST_CARD) throw new HttpError(402, 'Card declined');
  return { reference: `PAY-${crypto.randomBytes(6).toString('hex').toUpperCase()}`, last4: number.slice(-4) };
}

function addDays(date, days) {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// SQLite CURRENT_TIMESTAMP is "YYYY-MM-DD HH:MM:SS" in UTC.
function parseSqliteUtc(ts) {
  return Date.parse(`${ts.replace(' ', 'T')}Z`);
}

module.exports = {
  POINT_VALUE_CENTS,
  WELCOME_POINTS,
  CANCEL_WINDOW_MS,
  PAYMENT_METHODS,
  DECLINED_TEST_CARD,
  chargeCard,
  addDays,
  parseSqliteUtc,
};
