'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OverwriteType, PermissionFlagsBits: P } = require('discord.js');
const config = require('../src/config');
const { TicketStore } = require('../src/store');
const service = require('../src/ticketService');

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-service-'));
  return new TicketStore(path.join(dir, 'store.json'));
}

function makeChannel(id, guild, name = 'channel') {
  const channel = {
    id,
    name,
    guild,
    deleted: false,
    sent: [],
    edits: [],
    overwriteCalls: [],
    permissionOverwrites: {
      async edit(targetId, options, overwriteOptions) {
        channel.overwriteCalls.push({ targetId, options, overwriteOptions });
        return channel;
      },
    },
    messages: {
      async fetch(messageId) {
        if (!channel.message) throw new Error(`Unknown message ${messageId}`);
        return channel.message;
      },
    },
    async send(payload) {
      const message = {
        id: `msg-${channel.sent.length + 1}`,
        payload,
        edits: [],
        async edit(next) {
          message.edits.push(next);
          channel.edits.push(next);
          return message;
        },
      };
      channel.sent.push(payload);
      channel.message = message;
      return message;
    },
    async delete() {
      channel.deleted = true;
    },
  };
  return channel;
}

function makeGuild() {
  const guild = {
    id: config.guildId,
    roles: {
      everyone: { id: 'everyone-role' },
    },
    createdChannels: [],
    channels: {
      created: new Map(),
      async create(options) {
        const id = `chan-${guild.createdChannels.length + 1}`;
        const channel = makeChannel(id, guild, options.name);
        channel.createOptions = options;
        guild.createdChannels.push(options);
        guild.channels.created.set(id, channel);
        return channel;
      },
      async fetch(id) {
        return guild.channels.created.get(id) ?? null;
      },
    },
  };
  return guild;
}

const client = { user: { id: 'bot-1', username: 'TicketBot' }, guilds: { cache: new Map(), async fetch() { return null; } } };

test('openTicket creates the channel with the right name and permissions', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const { ticket, channel } = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-1', username: 'olivia' },
    categoryKey: 'reports',
    questionText: '**Q**\n`A`',
    store,
  });

  assert.equal(channel.createOptions.name, 'reports-1');
  assert.equal(channel.createOptions.parent, config.ticketsCategoryId);
  const overwrites = channel.createOptions.permissionOverwrites;
  const everyone = overwrites.find((o) => o.id === 'everyone-role');
  assert.equal(everyone.type, OverwriteType.Role);
  assert.deepEqual(everyone.deny, [P.ViewChannel]);
  const op = overwrites.find((o) => o.id === 'opener-1');
  assert.deepEqual(op.allow, [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles]);
  const staff = overwrites.find((o) => o.id === config.staffRoleId);
  assert.ok(staff.allow.includes(P.SendMessages));
  assert.ok(staff.allow.includes(P.ViewChannel));

  assert.equal(ticket.category, 'reports');
  assert.equal(ticket.number, 1);
  assert.equal(ticket.openerId, 'opener-1');
  assert.equal(ticket.lastActivityAt, ticket.createdAt);
  assert.equal(channel.sent.length, 1);
  assert.equal(channel.sent[0].flags, 32768);
  assert.equal(ticket.messageId, 'msg-1');
  assert.equal(store.getTicket(channel.id).messageId, 'msg-1');
  assert.equal(store.getCounter('reports'), 1);
});

test('ticket numbers are counted per category', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const open = (categoryKey) =>
    service.openTicket({
      client,
      guild,
      opener: { id: 'opener-1', username: 'olivia' },
      categoryKey,
      questionText: 'Q',
      store,
    });

  await open('reports');
  await open('reports');
  await open('appeals');
  const roles = await open('roles');
  assert.equal(roles.channel.createOptions.name, 'roles-1');
  assert.equal(store.getCounter('reports'), 2);
  assert.equal(store.getCounter('appeals'), 1);
});

test('channel create failure rolls back the counter', async () => {
  const store = tempStore();
  const guild = makeGuild();
  guild.channels.create = async () => {
    throw new Error('missing permissions');
  };

  await assert.rejects(
    service.openTicket({
      client,
      guild,
      opener: { id: 'opener-1', username: 'olivia' },
      categoryKey: 'support',
      questionText: 'Q',
      store,
    }),
    /missing permissions/,
  );
  assert.equal(store.getCounter('support'), 0);
});

test('claiming updates the ticket, assigns a close id and blocks double claim', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const { ticket } = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-1', username: 'olivia' },
    categoryKey: 'support',
    questionText: 'Q',
    store,
  });

  const first = service.applyClaim(ticket, 'staff-1', store);
  assert.equal(first.ok, true);
  assert.equal(first.ticket.claimedBy, 'staff-1');
  assert.ok(first.ticket.closeCustomId.startsWith('tk:close:'));
  assert.equal(first.ticket.claimedAt > 0, true);

  const second = service.applyClaim(first.ticket, 'staff-2', store);
  assert.deepEqual(second, { ok: false, reason: 'claimed', claimedBy: 'staff-1' });
});

test('closing sends the notice, disables buttons and locks permissions', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const { ticket, channel } = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-1', username: 'olivia' },
    categoryKey: 'appeals',
    questionText: 'Q',
    store,
  });
  service.applyClaim(ticket, 'staff-1', store);

  const result = await service.closeTicket({
    guild,
    ticket: store.getTicket(channel.id),
    closerId: 'staff-1',
    reason: 'Accepted appeal',
    auto: false,
    store,
  });

  assert.equal(result.ok, true);
  assert.equal(result.ticket.closed, true);
  assert.equal(result.ticket.closerId, undefined);
  assert.equal(result.ticket.closedBy, 'staff-1');
  assert.equal(channel.sent.length, 2);
  assert.equal(
    channel.sent[1].components[0].components[0].content,
    '<:greencheck:1588022334827008010> Ticket closed by <@staff-1>.\n**Reason:** Accepted appeal',
  );
  assert.equal(channel.edits.length, 1);
  const row = channel.edits[0].components[channel.edits[0].components.length - 1];
  assert.equal(row.components.every((button) => button.disabled), true);

  const everyone = channel.overwriteCalls.find((c) => c.targetId === 'everyone-role');
  assert.deepEqual(everyone.options, { ViewChannel: false, SendMessages: false });
  assert.deepEqual(everyone.overwriteOptions, { type: OverwriteType.Role });
  const opener = channel.overwriteCalls.find((c) => c.targetId === 'opener-1');
  assert.equal(opener.options.SendMessages, false);
  assert.equal(opener.options.ViewChannel, true);
  assert.deepEqual(opener.overwriteOptions, { type: OverwriteType.Member });
  const staff = channel.overwriteCalls.find((c) => c.targetId === config.staffRoleId);
  assert.equal(staff.options.SendMessages, true);

  const again = await service.closeTicket({
    guild,
    ticket: store.getTicket(channel.id),
    closerId: 'staff-2',
    reason: 'again',
    auto: false,
    store,
  });
  assert.deepEqual(again, { ok: false, reason: 'closed' });
  assert.equal(channel.sent.length, 2);
});

test('idle scheduler closes tickets older than 72h and leaves fresh ones alone', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const old = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-1', username: 'olivia' },
    categoryKey: 'reports',
    questionText: 'old',
    store,
  });
  const fresh = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-2', username: 'olivia' },
    categoryKey: 'reports',
    questionText: 'fresh',
    store,
  });

  const now = Date.now();
  store.updateTicket(old.channel.id, { lastActivityAt: now - config.idleCloseMs - 1 });
  store.updateTicket(fresh.channel.id, { lastActivityAt: now - config.idleCloseMs + 60_000 });

  client.guilds.cache.set(config.guildId, guild);
  const closed = await service.processIdleTickets(client, store, now);
  assert.equal(closed, 1);

  const oldAfter = store.getTicket(old.channel.id);
  assert.equal(oldAfter.closed, true);
  assert.equal(oldAfter.autoClosed, true);
  assert.equal(oldAfter.closedReason, '72 hour(s) has gone without a reply.');
  assert.equal(
    old.channel.sent[1].components[0].components[0].content,
    '<:greencheck:1588022334827008010> Ticket closed automatically.\n**Reason:** 72 hour(s) has gone without a reply.',
  );
  const oldRow = old.channel.edits[0].components[old.channel.edits[0].components.length - 1];
  assert.equal(oldRow.components.every((button) => button.disabled), true);
  assert.equal(old.channel.overwriteCalls.find((c) => c.targetId === 'opener-1').options.SendMessages, false);

  assert.equal(store.getTicket(fresh.channel.id).closed, false);
  assert.equal(fresh.channel.sent.length, 1);

  // A second run does not double-close the already closed ticket.
  const closedAgain = await service.processIdleTickets(client, store, now + 1_000);
  assert.equal(closedAgain, 0);
  assert.equal(old.channel.sent.length, 2);

  // Persisted state survives a restart.
  const reloaded = new TicketStore(store.filePath);
  assert.equal(reloaded.getTicket(old.channel.id).closed, true);
  assert.equal(reloaded.getTicket(old.channel.id).autoClosed, true);
  assert.equal(reloaded.getTicket(fresh.channel.id).closed, false);
});

test('a missing ticket channel has its stored data removed by the idle sweep', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const { ticket, channel } = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-1', username: 'olivia' },
    categoryKey: 'support',
    questionText: 'Q',
    store,
  });
  const now = Date.now();
  store.updateTicket(channel.id, { lastActivityAt: now - config.idleCloseMs - 1 });
  guild.channels.created.delete(channel.id);

  client.guilds.cache.set(config.guildId, guild);
  const closed = await service.processIdleTickets(client, store, now);
  assert.equal(closed, 0);
  assert.equal(store.getTicket(channel.id), null);
  const reloaded = new TicketStore(store.filePath);
  assert.equal(reloaded.getTicket(channel.id), null);
});

test('activity timestamp written between restarts resets the 72h countdown', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const { ticket } = await service.openTicket({
    client,
    guild,
    opener: { id: 'opener-1', username: 'olivia' },
    categoryKey: 'support',
    questionText: 'Q',
    store,
  });
  store.updateTicket(ticket.channelId, { lastActivityAt: Date.now() });

  const reloaded = new TicketStore(store.filePath);
  const reloadedTicket = reloaded.getTicket(ticket.channelId);
  assert.ok(Date.now() - reloadedTicket.lastActivityAt < 5_000);
  assert.equal(reloadedTicket.closed, false);
});
