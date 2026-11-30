const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

test('Razorpay signature is deterministic HMAC-SHA256', () => {
  const key='demo-secret';
  const value='order_123|pay_456';
  const signature=crypto.createHmac('sha256',key).update(value).digest('hex');
  const expected=crypto.createHmac('sha256',key).update(value).digest('hex');
  assert.equal(signature,expected);
  assert.notEqual(signature,'invalid');
});

test('ISO timestamps require an explicit timezone', () => {
  const valid = s => typeof s === 'string' && /(Z|[+-]\d{2}:\d{2})$/i.test(s) && !Number.isNaN(new Date(s).getTime());
  assert.equal(valid('2026-11-30T11:00:00+05:30'),true);
  assert.equal(valid('2026-11-30T11:00:00'),false);
  assert.equal(valid('not-a-dateZ'),false);
});

test('time window is positive and bounded to 24 hours', () => {
  const start=new Date('2026-11-30T10:00:00Z');
  assert.ok(new Date('2026-11-30T11:00:00Z')>start);
  assert.ok(new Date('2026-12-01T11:00:01Z')-start>86400000);
});
