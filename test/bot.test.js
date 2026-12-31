'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Collection, MessageFlags, PermissionFlagsBits } = require('discord.js');
const config = require('../src/config');
const ids = require('../src/ids');
const tickets = require('../src/tickets');
const { TicketStore } = require('../src/store');
const { routeInteraction, attachHandlers, isAlreadyHandledError } = require('../src/bot');

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-bot-'));
  return new TicketStore(path.join(dir, 'store.json'));
}

function makeMessage(channel, payload) {
  const message = {
    id: `msg-${channel.sent.length + 1}`,
    payload,
    async edit(next) {
      channel.edits.push(next);
      return message;
    },
  };
  return message;
}

function makeChannel(id, guild, name = 'channel') {
  const channel = {
    id,
    name,
    guild,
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
      async fetch() {
        if (!channel.message) throw new Error('unknown message');
        return channel.message;
      },
    },
    async send(payload) {
      channel.sent.push(payload);
      channel.message = makeMessage(channel, payload);
      return channel.message;
    },
    async delete() {},
  };
  return channel;
}

function makeGuild() {
  const guild = {
    id: config.guildId,
    roles: { everyone: { id: 'everyone-role' } },
    createdChannels: [],
    channels: {
      map: new Map(),
      async create(options) {
        const channel = makeChannel(`chan-${guild.createdChannels.length + 1}`, guild, options.name);
        channel.createOptions = options;
        guild.createdChannels.push(options);
        guild.channels.map.set(channel.id, channel);
        return channel;
      },
      async fetch(id) {
        return guild.channels.map.get(id) ?? null;
      },
    },
  };
  return guild;
}

function baseInteraction(overrides) {
  return {
    guildId: config.guildId,
    user: { id: 'opener-1', username: 'olivia' },
    member: { roles: { cache: new Set([config.staffRoleId, 'everyone-role']) } },
    memberPermissions: { has: () => false },
    replied: false,
    deferred: false,
    isChatInputCommand: () => false,
    isStringSelectMenu: () => false,
    isButton: () => false,
    isModalSubmit: () => false,
    isAutocomplete: () => false,
    async reply(payload) {
      this.replies = this.replies ?? [];
      this.replies.push(payload);
      this.replied = true;
      return payload;
    },
    async followUp(payload) {
      this.followUps = this.followUps ?? [];
      this.followUps.push(payload);
      return payload;
    },
    async deferReply(payload) {
      this.deferPayload = payload;
      this.deferred = true;
      this.deferredFlags = payload?.flags;
    },
    async editReply(payload) {
      this.edits = this.edits ?? [];
      this.edits.push(payload);
      return payload;
    },
    async showModal(modal) {
      this.modal = modal;
      this.replied = true;
      return modal;
    },
    ...overrides,
  };
}

test('panel select opens the matching modal using the stored random option value', async () => {
  const store = tempStore();
  store.registerPanel('select_1_abcd', { tbmqici: 'support', tunqc7p: 'appeals' });

  const interaction = baseInteraction({
    customId: 'select_1_abcd',
    values: ['tunqc7p'],
    isStringSelectMenu: () => true,
  });
  await routeInteraction(interaction, store);

  assert.ok(interaction.modal);
  assert.equal(interaction.modal.title, 'Appeals');
  assert.match(interaction.modal.custom_id, /^tk:modal:appeals:/);
});

test('a registered panel with an unknown option value returns outdated', async () => {
  const store = tempStore();
  store.registerPanel('select_1_abcd', { aaaaaaa: 'support' });
  const interaction = baseInteraction({
    customId: 'select_1_abcd',
    values: ['missing'],
    isStringSelectMenu: () => true,
  });
  await routeInteraction(interaction, store);
  assert.equal(interaction.replies.length, 1);
  assert.match(interaction.replies[0].content, /outdated/);
  assert.equal(interaction.replies[0].flags, MessageFlags.Ephemeral);
});

test('a fresh panel still opens every category modal after the store is wiped', async () => {
  for (const category of ['support', 'roles', 'reports', 'appeals']) {
    const { buildPanel } = require('../src/tickets');
    const panel = buildPanel();
    const select = panel.payload.components[1].components[0];
    const option = select.options.find((o) => panel.optionValues[o.value] === category);
    const store = tempStore();
    const interaction = baseInteraction({
      customId: select.custom_id,
      values: [option.value],
      isStringSelectMenu: () => true,
    });
    await routeInteraction(interaction, store);
    assert.ok(interaction.modal, `${category} modal did not open`);
    assert.match(interaction.modal.custom_id, new RegExp(`^tk:modal:${category}:`));
  }
});

test('new panel IDs with an unrecognized option value return outdated', async () => {
  const store = tempStore();
  const interaction = baseInteraction({
    customId: ids.panelSelectCustomId(),
    values: ['missing'],
    isStringSelectMenu: () => true,
  });
  await routeInteraction(interaction, store);
  assert.equal(interaction.replies.length, 1);
  assert.match(interaction.replies[0].content, /outdated/);
});

test('select menus from other bots or panels are ignored even with a select_ prefix', async () => {
  const store = tempStore();
  for (const customId of ['select_other_bot_1234', 'other_panel_select']) {
    const interaction = baseInteraction({
      customId,
      values: ['some-value'],
      isStringSelectMenu: () => true,
    });
    await routeInteraction(interaction, store);
    assert.equal(interaction.replies, undefined);
    assert.equal(interaction.modal, undefined);
  }
});

test('support modal submission opens a numbered ticket channel and confirms ephemerally', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const client = { user: { id: 'bot-1' }, guilds: { cache: new Map(), async fetch() { return null; } } };

  const issueId = ids.ticketFieldCustomId('issue');
  const usernamesId = ids.ticketFieldCustomId('usernames');
  const fields = new Collection([
    [issueId, { type: 4, customId: issueId, value: 'Ducky vanished from my inventory.' }],
    [usernamesId, { type: 4, customId: usernamesId, value: '' }],
  ]);

  const interaction = baseInteraction({
    client,
    guild,
    channelId: 'panel-channel',
    customId: ids.ticketModalCustomId('support'),
    fields: { fields },
    isModalSubmit: () => true,
  });

  await routeInteraction(interaction, store);

  assert.equal(interaction.deferredFlags, MessageFlags.Ephemeral);
  assert.equal(guild.createdChannels.length, 1);
  assert.equal(guild.createdChannels[0].name, 'support-1');
  const channel = guild.channels.map.get('chan-1');
  assert.equal(store.getTicket(channel.id).category, 'support');
  assert.equal(interaction.edits.length, 1);
  assert.equal(interaction.edits[0].content, 'Your ticket is ready: <#chan-1>');

  const questionText = store.getTicket(channel.id).questionText;
  assert.match(questionText, /\*\*Please describe what you need support with\.\*\*\n`Ducky vanished from my inventory\.`/);
  assert.match(questionText, /\*\*Include any associated usernames\. \(Optional\)\*\*\n`N\/A`/);
});

test('claim button updates the ticket message and close button/modal closes it', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const client = { user: { id: 'bot-1' }, guilds: { cache: new Map(), async fetch() { return null; } } };

  const panelSelect = baseInteraction({
    customId: 'select_2_abcd',
    values: ['appeals-value'],
    isStringSelectMenu: () => true,
  });
  store.registerPanel('select_2_abcd', { 'appeals-value': 'appeals' });
  await routeInteraction(panelSelect, store);
  assert.equal(panelSelect.modal.title, 'Appeals');

  const fields = new Collection();
  const addField = (key, value) => {
    const customId = ids.ticketFieldCustomId(key);
    fields.set(customId, { type: 4, customId, value });
  };
  addField('punishment', 'Ban');
  addField('why_received', 'Broke a rule');
  addField('why_revoke', 'Mistake');

  const submit = baseInteraction({
    client,
    guild,
    customId: ids.ticketModalCustomId('appeals'),
    fields: { fields },
    isModalSubmit: () => true,
  });
  await routeInteraction(submit, store);

  const channel = guild.channels.map.get('chan-1');
  const ticket = store.getTicket(channel.id);
  assert.equal(channel.createOptions.name, 'appeals-1');

  const staff = baseInteraction({
    client,
    guild,
    channelId: channel.id,
    channel,
    user: { id: 'staff-1', username: 'mod' },
    customId: ticket.claimCustomId,
    isButton: () => true,
    async update(payload) {
      this.updated = payload;
      channel.edits.push(payload);
      return payload;
    },
  });
  await routeInteraction(staff, store);
  assert.ok(staff.updated);
  assert.ok(staff.updated.components.some((c) => c.type === 10 && c.content === 'Claimed by <@staff-1>'));
  const claimedRow = staff.updated.components[staff.updated.components.length - 1];
  assert.equal(claimedRow.components[0].label, 'Claimed by');
  assert.equal(claimedRow.components[0].disabled, true);
  assert.equal(claimedRow.components[1].style, 4);
  assert.equal(claimedRow.components[1].label, 'Close ticket');

  const refreshed = store.getTicket(channel.id);
  assert.equal(refreshed.claimedBy, 'staff-1');
  assert.match(refreshed.closeCustomId, /^tk:close:/);

  const closeClick = baseInteraction({
    client,
    guild,
    channelId: channel.id,
    channel,
    user: { id: 'staff-1', username: 'mod' },
    customId: refreshed.closeCustomId,
    isButton: () => true,
  });
  await routeInteraction(closeClick, store);
  assert.equal(closeClick.modal.title, 'Close Ticket');
  assert.equal(closeClick.modal.components[0].component.required, true);

  const outcomeId = closeClick.modal.components[0].component.custom_id;
  const closeFields = new Collection([[outcomeId, { type: 4, customId: outcomeId, value: 'Punishment lifted' }]]);
  const closeSubmit = baseInteraction({
    client,
    guild,
    channelId: channel.id,
    channel,
    user: { id: 'staff-1', username: 'mod' },
    customId: ids.closeModalCustomId(),
    fields: { fields: closeFields },
    isModalSubmit: () => true,
  });
  await routeInteraction(closeSubmit, store);

  assert.equal(store.getTicket(channel.id).closed, true);
  assert.equal(store.getTicket(channel.id).closedReason, 'Punishment lifted');
  assert.equal(closeSubmit.edits[0].content, 'Ticket closed.');
  assert.equal(channel.sent.length, 2);
  assert.equal(
    channel.sent[1].components[0].components[0].content,
    '<:greencheck:1588022334827008010> Ticket closed by <@staff-1>.\n**Reason:** Punishment lifted',
  );
  const closedRow = channel.edits[channel.edits.length - 1].components.at(-1);
  assert.equal(closedRow.components.every((b) => b.disabled), true);
  assert.ok(channel.overwriteCalls.some((c) => c.targetId === 'everyone-role' && c.options.SendMessages === false));
});

test('/claim rejects a non-staff member and /close rejects a non-ticket channel', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const client = { user: { id: 'bot-1' }, guilds: { cache: new Map(), async fetch() { return null; } } };

  const channel = makeChannel('chan-9', guild);
  channel.sent.push({});
  const ticket = {
    channelId: channel.id,
    guildId: config.guildId,
    category: 'support',
    number: 1,
    openerId: 'opener-1',
    questionText: 'Q',
    claimCustomId: 'tk:claim:aaaaaaaaaa',
    closeCustomId: null,
    messageId: 'msg-1',
    createdAt: Date.now(),
    lastActivityAt: Date.now(),
    claimedBy: null,
    claimedAt: null,
    closed: false,
  };
  store.addTicket(ticket);

  const regular = baseInteraction({
    client,
    guild,
    channelId: channel.id,
    channel,
    member: { roles: { cache: new Set(['everyone-role']) } },
    commandName: 'claim',
    isChatInputCommand: () => true,
  });
  await routeInteraction(regular, store);
  assert.match(regular.replies[0].content, /Only staff members/);
  assert.equal(store.getTicket(channel.id).claimedBy, null);

  const staff = baseInteraction({
    client,
    guild,
    channelId: channel.id,
    channel,
    user: { id: 'staff-1', username: 'mod' },
    commandName: 'claim',
    isChatInputCommand: () => true,
  });
  await routeInteraction(staff, store);
  assert.equal(staff.deferredFlags, MessageFlags.Ephemeral);
  assert.equal(staff.edits[0].content, 'You have claimed this ticket.');
  assert.equal(store.getTicket(channel.id).claimedBy, 'staff-1');

  const notTicket = baseInteraction({
    client,
    guild,
    channelId: 'not-a-ticket',
    commandName: 'close',
    isChatInputCommand: () => true,
  });
  await routeInteraction(notTicket, store);
  assert.equal(notTicket.replies[0].content, 'This channel is not a ticket.');
});

test('interaction already acknowledged by another process is not answered twice', async () => {
  const store = tempStore();
  const client = new EventEmitter();
  attachHandlers(client, store);
  const listener = client.listeners('interactionCreate')[0];

  const options = tickets.buildPanel().payload.components[1].components[0].options;
  const interaction = baseInteraction({
    id: 'interaction-duplicate',
    customId: ids.panelSelectCustomId(),
    values: [options[1].value],
    isStringSelectMenu: () => true,
    async showModal() {
      const err = new Error('Unknown interaction');
      err.code = 10062;
      throw err;
    },
  });

  const warnings = [];
  const errors = [];
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = (...args) => warnings.push(args.join(' '));
  console.error = (...args) => errors.push(args.join(' '));
  try {
    await listener(interaction);
  } finally {
    console.warn = originalWarn;
    console.error = originalError;
  }

  assert.equal(interaction.replies, undefined);
  assert.equal(errors.length, 0);
  assert.ok(warnings.some((line) => /duplicate bot instance/.test(line)));
  assert.equal(isAlreadyHandledError({ code: 10062 }), true);
  assert.equal(isAlreadyHandledError({ code: 40060 }), true);
  assert.equal(isAlreadyHandledError({ code: 50035 }), false);
});

test('deleting a ticket channel removes its stored ticket data', () => {
  const store = tempStore();
  store.addTicket({
    channelId: 'deleted-channel',
    guildId: config.guildId,
    category: 'reports',
    number: 5,
    openerId: 'opener-1',
    closed: false,
    lastActivityAt: Date.now(),
  });
  store.addTicket({
    channelId: 'kept-channel',
    guildId: config.guildId,
    category: 'reports',
    number: 6,
    openerId: 'opener-2',
    closed: false,
    lastActivityAt: Date.now(),
  });

  const client = new EventEmitter();
  attachHandlers(client, store);
  client.emit('channelDelete', { id: 'deleted-channel' });

  assert.equal(store.getTicket('deleted-channel'), null);
  assert.ok(store.getTicket('kept-channel'));
  const reloaded = new TicketStore(store.filePath);
  assert.equal(reloaded.getTicket('deleted-channel'), null);
  assert.ok(reloaded.getTicket('kept-channel'));
});

test('/crs creates all Role Support roles and lists them', async () => {
  const guild = makeGuild();
  const created = [];
  const cache = new Map();
  cache.find = (fn) => {
    for (const [, v] of cache) if (fn(v)) return v;
    return undefined;
  };
  guild.roles = {
    cache,
    async create(options) {
      const role = { id: `role-${created.length + 1}`, name: options.name };
      created.push(role);
      cache.set(role.id, role);
      return role;
    },
  };

  const staff = baseInteraction({
    guild,
    commandName: 'crs',
    isChatInputCommand: () => true,
  });
  await routeInteraction(staff, {});

  const expected = tickets.roleSupportRoleNames();
  assert.equal(created.length, expected.length);
  assert.equal(
    created.map((r) => r.name).sort().join(','),
    expected.sort().join(','),
  );
  assert.match(staff.replies[0].content, /Created/);
  assert.ok(!staff.replies[0].content.includes('Already existed'));

  // Running again should report all roles as already existing.
  const createdAgain = [];
  const cacheAgain = new Map(cache);
  cacheAgain.find = (fn) => {
    for (const [, v] of cacheAgain) if (fn(v)) return v;
    return undefined;
  };
  guild.roles = {
    cache: cacheAgain,
    async create(options) {
      const role = { id: `role-${createdAgain.length + 1}`, name: options.name };
      createdAgain.push(role);
      cacheAgain.set(role.id, role);
      return role;
    },
  };
  const again = baseInteraction({
    guild,
    commandName: 'crs',
    isChatInputCommand: () => true,
  });
  await routeInteraction(again, {});
  assert.equal(createdAgain.length, 0);
  assert.match(again.replies[0].content, /Already existed/);
  assert.ok(!again.replies[0].content.includes('Created'));
});

test('/crs rejects non-staff members', async () => {
  const guild = makeGuild();
  const created = [];
  const cache = new Map();
  cache.find = (fn) => {
    for (const [, v] of cache) if (fn(v)) return v;
    return undefined;
  };
  guild.roles = {
    cache,
    async create(options) {
      created.push(options.name);
      return { id: 'role-1', name: options.name };
    },
  };

  const regular = baseInteraction({
    guild,
    member: { roles: { cache: new Set(['everyone-role']) } },
    commandName: 'crs',
    isChatInputCommand: () => true,
  });
  await routeInteraction(regular, {});
  assert.match(regular.replies[0].content, /Only staff members/);
  assert.equal(created.length, 0);
});

test('/sendpanel requires staff and sends a Components V2 panel with stored mappings', async () => {
  const store = tempStore();
  const guild = makeGuild();
  const sent = [];
  const channel = {
    id: 'panel-channel',
    isSendable: () => true,
    async send(payload) {
      sent.push(payload);
      return { id: 'panel-msg' };
    },
  };

  const nonStaff = baseInteraction({
    guild,
    channelId: channel.id,
    channel,
    member: { roles: { cache: new Set(['everyone-role']) } },
    commandName: 'sendpanel',
    isChatInputCommand: () => true,
  });
  await routeInteraction(nonStaff, store);
  assert.match(nonStaff.replies[0].content, /Only staff members/);
  assert.equal(sent.length, 0);

  const admin = baseInteraction({
    guild,
    channelId: channel.id,
    channel,
    memberPermissions: { has: (bit) => bit === PermissionFlagsBits.Administrator },
    commandName: 'sendpanel',
    isChatInputCommand: () => true,
  });
  await routeInteraction(admin, store);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].flags, 32768);
  const select = sent[0].components[1].components[0];
  assert.ok(store.hasPanel(select.custom_id));
  const mapped = Object.values(store.data.panels[select.custom_id].options).sort();
  assert.deepEqual(mapped, ['appeals', 'reports', 'roles', 'support']);
  assert.equal(admin.edits[0].content, 'Ticket panel sent.');
});
