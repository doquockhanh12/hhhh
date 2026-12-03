import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateQuote, QuoteValidationError } from '../src/quote.mjs';

test('100.000 đồng giảm 10% phải còn 90.000 đồng', () => {
  assert.deepEqual(calculateQuote({ price: 100000, discountPercent: 10 }), { price: 100000, discountPercent: 10, discountAmount: 10000, total: 90000, currency: 'VND' });
});
test('Không giảm giữ nguyên giá, giảm 100% đưa tổng về 0', () => {
  assert.equal(calculateQuote({ price: 150000, discountPercent: 0 }).total, 150000);
  assert.equal(calculateQuote({ price: 150000, discountPercent: 100 }).total, 0);
});
test('Giá 0 hợp lệ và số tiền cuối được làm tròn đến đồng gần nhất', () => {
  assert.equal(calculateQuote({ price: 0, discountPercent: 20 }).total, 0);
  const quote = calculateQuote({ price: 101, discountPercent: 50 });
  assert.equal(quote.total, 51);
  assert.equal(quote.discountAmount + quote.total, quote.price);
});
test('Giá âm, vượt giới hạn, số lẻ hoặc chuỗi đều bị từ chối', () => {
  for (const price of [-1, 1_000_000_001, 1.5, '100000', NaN, Infinity, undefined]) {
    assert.throws(() => calculateQuote({ price, discountPercent: 10 }), error => error instanceof QuoteValidationError && error.code === 'INVALID_PRICE');
  }
});
test('Mức giảm ngoài 0..100 hoặc không phải số nguyên bị từ chối', () => {
  for (const discountPercent of [-1, 101, 0.5, '10', NaN, Infinity, undefined]) {
    assert.throws(() => calculateQuote({ price: 100000, discountPercent }), error => error instanceof QuoteValidationError && error.code === 'INVALID_DISCOUNT');
  }
});
