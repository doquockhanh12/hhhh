export class QuoteValidationError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'QuoteValidationError';
    this.code = code;
  }
}

/** Prices are illustrative VND integers. Round the final amount to the nearest VND. */
export function calculateQuote({ price, discountPercent } = {}) {
  if (!Number.isSafeInteger(price) || price < 0 || price > 1_000_000_000) {
    throw new QuoteValidationError('Học phí phải là số nguyên từ 0 đến 1.000.000.000 đồng.', 'INVALID_PRICE');
  }
  if (!Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new QuoteValidationError('Mức giảm phải là số nguyên từ 0 đến 100%.', 'INVALID_DISCOUNT');
  }
  // SEMINAR_SCENARIO_FORMULA: the controlled bug changes only - to + below.
  const total = Math.round(price * (100 + discountPercent) / 100);
  return { price, discountPercent, discountAmount: price - total, total, currency: 'VND' };
}
