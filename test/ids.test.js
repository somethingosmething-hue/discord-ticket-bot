'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ids = require('../src/ids');

test('random ids match the expected shapes', () => {
  assert.match(ids.panelSelectCustomId(), /^tk:panel:\d+_[a-z0-9]{4}$/);
  assert.match(ids.optionValue('roles'), /^tk:opt:roles:[a-z0-9]{7}$/);
  assert.equal(ids.isPanelSelectCustomId(ids.panelSelectCustomId()), true);
  assert.equal(ids.isPanelSelectCustomId('select_123_abcd'), false);
  assert.equal(ids.parseOptionValue(ids.optionValue('reports')), 'reports');
  assert.equal(ids.parseOptionValue('aaaaaaa'), null);
  assert.match(ids.claimCustomId(), /^tk:claim:[a-z0-9]{10}$/);
  assert.match(ids.closeCustomId(), /^tk:close:[a-z0-9]{10}$/);
  assert.match(ids.closeModalCustomId(), /^tk:closemodal:[a-z0-9]{10}$/);
  assert.match(ids.outcomeFieldCustomId(), /^tk:outcome:[a-z0-9]{8}$/);
});

test('random values do not collide on a small sample', () => {
  const keys = ['support', 'roles', 'reports', 'appeals'];
  const values = new Set(
    Array.from({ length: 500 }, (_, index) => ids.optionValue(keys[index % keys.length])),
  );
  assert.equal(values.size, 500);
});

test('ticket modal ids round-trip the category', () => {
  const customId = ids.ticketModalCustomId('reports');
  assert.equal(ids.parseTicketModalCustomId(customId), 'reports');
  assert.equal(ids.parseTicketModalCustomId('bad'), null);
});

test('field ids round-trip the field key', () => {
  const customId = ids.ticketFieldCustomId('report_user');
  assert.equal(ids.parseTicketFieldCustomId(customId), 'report_user');
  assert.equal(ids.parseTicketFieldCustomId('tk:f:report-user:abc'), null);
});

test('optionValue rejects unsafe category keys', () => {
  assert.throws(() => ids.optionValue(), TypeError);
  assert.throws(() => ids.optionValue('Roles'), TypeError);
  assert.throws(() => ids.optionValue('../roles'), TypeError);
});

test('outcome id detection', () => {
  assert.equal(ids.isOutcomeFieldCustomId(ids.outcomeFieldCustomId()), true);
  assert.equal(ids.isOutcomeFieldCustomId('tk:f:outcome:abcdef'), false);
});
