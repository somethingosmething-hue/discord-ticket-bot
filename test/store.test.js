'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TicketStore } = require('../src/store');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-store-'));
  return path.join(dir, 'store.json');
}

test('counters increment per category and persist across reloads', () => {
  const file = tempFile();
  const store = new TicketStore(file);
  assert.equal(store.nextTicketNumber('reports'), 1);
  assert.equal(store.nextTicketNumber('reports'), 2);
  assert.equal(store.nextTicketNumber('appeals'), 1);
  assert.equal(store.nextTicketNumber('roles'), 1);

  store.rollbackTicketNumber('reports', 2);
  assert.equal(store.getCounter('reports'), 1);

  const reloaded = new TicketStore(file);
  assert.equal(reloaded.getCounter('reports'), 1);
  assert.equal(reloaded.getCounter('appeals'), 1);
  assert.equal(reloaded.nextTicketNumber('reports'), 2);
});

test('panels map random option values back to categories after reload', () => {
  const file = tempFile();
  const store = new TicketStore(file);
  store.registerPanel('select_1_abcd', { aaaaaaa: 'support', bbbbbbb: 'reports' });

  const reloaded = new TicketStore(file);
  assert.equal(reloaded.hasPanel('select_1_abcd'), true);
  assert.equal(reloaded.resolvePanelOption('select_1_abcd', 'bbbbbbb'), 'reports');
  assert.equal(reloaded.resolvePanelOption('select_1_abcd', 'missing'), null);
  assert.equal(reloaded.resolvePanelOption('select_other_abcd', 'aaaaaaa'), null);
});

test('tickets can be added, updated and filtered by open state', () => {
  const file = tempFile();
  const store = new TicketStore(file);
  store.addTicket({ channelId: 'c1', closed: false, lastActivityAt: 100 });
  store.addTicket({ channelId: 'c2', closed: false, lastActivityAt: 200 });

  store.updateTicket('c1', { closed: true, closedAt: 500 });
  assert.equal(store.getTicket('c1').closed, true);
  assert.deepEqual(
    store.findOpenTickets().map((ticket) => ticket.channelId),
    ['c2'],
  );

  const reloaded = new TicketStore(file);
  assert.equal(reloaded.getTicket('c1').closed, true);
  assert.equal(reloaded.getTicket('c2').lastActivityAt, 200);
});

test('removing a ticket deletes its record and persists the deletion', () => {
  const file = tempFile();
  const store = new TicketStore(file);
  store.addTicket({ channelId: 'gone', category: 'reports', closed: false });
  assert.equal(store.removeTicket('gone'), true);
  assert.equal(store.removeTicket('gone'), false);
  assert.equal(store.getTicket('gone'), null);
  const reloaded = new TicketStore(file);
  assert.equal(reloaded.getTicket('gone'), null);
});

test('closed tickets past retention are pruned', () => {
  const file = tempFile();
  const store = new TicketStore(file);
  store.addTicket({ channelId: 'old', closed: true, closedAt: 1_000 });
  store.addTicket({ channelId: 'new', closed: true, closedAt: 10_000 });
  store.addTicket({ channelId: 'open', closed: false, createdAt: 1_000 });

  const removed = store.pruneClosedTickets(5_000, 11_000);
  assert.equal(removed, 1);
  assert.equal(store.getTicket('old'), null);
  assert.ok(store.getTicket('new'));
  assert.ok(store.getTicket('open'));
});

test('corrupt store file is backed up and replaced with a clean state', () => {
  const file = tempFile();
  fs.writeFileSync(file, '{not json', 'utf8');
  const store = new TicketStore(file);
  assert.deepEqual(store.data, { counters: {}, tickets: {}, panels: {} });
  const backups = fs.readdirSync(path.dirname(file)).filter((name) => name.includes('.corrupt-'));
  assert.equal(backups.length, 1);
});
