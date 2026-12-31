'use strict';

const { ChannelType, OverwriteType, PermissionFlagsBits: P } = require('discord.js');
const config = require('./config');
const ids = require('./ids');
const logger = require('./logger');
const {
  getCategory,
  buildTicketPayload,
  buildClosedPayload,
  buildAutoClosedPayload,
} = require('./tickets');

function buildTicketPermissionOverwrites(guild, openerId, botId) {
  return [
    {
      id: guild.roles.everyone.id,
      type: OverwriteType.Role,
      allow: [],
      deny: [P.ViewChannel],
    },
    {
      id: config.staffRoleId,
      type: OverwriteType.Role,
      allow: [
        P.ViewChannel,
        P.SendMessages,
        P.ReadMessageHistory,
        P.EmbedLinks,
        P.AttachFiles,
      ],
      deny: [],
    },
    {
      id: openerId,
      type: OverwriteType.Member,
      allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles],
      deny: [],
    },
    {
      id: botId,
      type: OverwriteType.Member,
      allow: [
        P.ViewChannel,
        P.SendMessages,
        P.ReadMessageHistory,
        P.ManageChannels,
        P.ManageRoles,
        P.EmbedLinks,
        P.AttachFiles,
      ],
      deny: [],
    },
  ];
}

async function openTicket({ client, guild, opener, categoryKey, questionText, store }) {
  const category = getCategory(categoryKey);
  if (!category) throw new Error(`Unknown ticket category: ${categoryKey}`);

  const number = store.nextTicketNumber(category.key);
  const claimCustomId = ids.claimCustomId();

  let channel;
  try {
    channel = await guild.channels.create({
      name: `${category.key}-${number}`,
      type: ChannelType.GuildText,
      parent: config.ticketsCategoryId,
      topic: `${category.name} ticket #${number} • Opened by ${opener.username} (${opener.id})`,
      permissionOverwrites: buildTicketPermissionOverwrites(guild, opener.id, client.user.id),
      reason: `Ticket ${category.key}-${number} opened by ${opener.username} (${opener.id})`,
    });
  } catch (err) {
    store.rollbackTicketNumber(category.key, number);
    throw err;
  }

  const now = Date.now();
  const ticket = {
    channelId: channel.id,
    guildId: guild.id,
    category: category.key,
    number,
    openerId: opener.id,
    questionText,
    claimCustomId,
    closeCustomId: null,
    messageId: null,
    createdAt: now,
    lastActivityAt: now,
    claimedBy: null,
    claimedAt: null,
    closed: false,
    closedBy: null,
    closedAt: null,
    closedReason: null,
    autoClosed: false,
  };

  let message;
  try {
    message = await channel.send(buildTicketPayload(ticket));
  } catch (err) {
    try {
      await channel.delete('Failed to send ticket message');
    } catch (deleteErr) {
      logger.warn(`Failed to delete incomplete ticket channel ${channel.id}: ${deleteErr.message}`);
    }
    store.rollbackTicketNumber(category.key, number);
    throw err;
  }

  ticket.messageId = message.id;
  store.addTicket(ticket);
  return { ticket, channel };
}

function applyClaim(ticket, claimerId, store) {
  if (ticket.closed) return { ok: false, reason: 'closed' };
  if (ticket.claimedBy) return { ok: false, reason: 'claimed', claimedBy: ticket.claimedBy };

  const updated = store.updateTicket(ticket.channelId, {
    claimedBy: claimerId,
    claimedAt: Date.now(),
    closeCustomId: ticket.closeCustomId || ids.closeCustomId(),
  });
  return { ok: true, ticket: updated };
}

async function lockClosedChannel(channel, guild, ticket) {
  const tasks = [
    {
      label: '@everyone',
      run: () =>
        channel.permissionOverwrites.edit(
          guild.roles.everyone.id,
          { ViewChannel: false, SendMessages: false },
          { type: OverwriteType.Role },
        ),
    },
    ...(ticket.openerId
      ? [
          {
            label: 'opener',
            run: () =>
              channel.permissionOverwrites.edit(
                ticket.openerId,
                {
                  ViewChannel: true,
                  SendMessages: false,
                  ReadMessageHistory: true,
                  AttachFiles: true,
                },
                { type: OverwriteType.Member },
              ),
          },
        ]
      : []),
    {
      label: 'staff role',
      run: () =>
        channel.permissionOverwrites.edit(
          config.staffRoleId,
          {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true,
            AttachFiles: true,
            EmbedLinks: true,
          },
          { type: OverwriteType.Role },
        ),
    },
  ];

  const results = await Promise.allSettled(tasks.map((task) => task.run()));
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      logger.warn(
        `Failed to update ${tasks[index].label} permissions in ticket ${ticket.channelId}: ` +
          `${result.reason?.message ?? result.reason}`,
      );
    }
  });
}

async function closeTicket({ guild, ticket, closerId, reason, auto, store }) {
  if (ticket.closed) return { ok: false, reason: 'closed' };

  const trimmedReason =
    String(reason ?? '').trim() || (auto ? '72 hour(s) has gone without a reply.' : 'No reason provided.');

  const updated = store.updateTicket(ticket.channelId, {
    closed: true,
    closedBy: auto ? null : closerId,
    closedAt: Date.now(),
    closedReason: trimmedReason,
    autoClosed: Boolean(auto),
  });

  let channel = null;
  try {
    channel = await guild.channels.fetch(ticket.channelId);
  } catch (err) {
    logger.warn(`Ticket channel ${ticket.channelId} could not be fetched: ${err.message}`);
  }
  if (!channel) return { ok: true, channelMissing: true, ticket: updated };

  const notice = auto ? buildAutoClosedPayload() : buildClosedPayload(closerId, trimmedReason);
  let noticeMessage = null;
  let noticeFailed = false;
  try {
    noticeMessage = await channel.send(notice);
  } catch (err) {
    noticeFailed = true;
    logger.error(`Failed to send close notice in ticket ${ticket.channelId}:`, err);
  }

  try {
    const message = await channel.messages.fetch(updated.messageId);
    if (message) await message.edit(buildTicketPayload(updated));
  } catch (err) {
    logger.warn(`Failed to update ticket message ${updated.messageId}: ${err.message}`);
  }

  await lockClosedChannel(channel, guild, updated);

  return { ok: true, ticket: updated, channel, noticeMessage, noticeFailed };
}

async function processIdleTickets(client, store, now = Date.now()) {
  let closedCount = 0;

  for (const ticket of store.findOpenTickets()) {
    if (ticket.closed) continue;
    const lastActivity = Number(ticket.lastActivityAt || ticket.createdAt || 0);
    if (now - lastActivity < config.idleCloseMs) continue;

    try {
      const guildId = ticket.guildId || config.guildId;
      const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
      const result = await closeTicket({
        guild,
        ticket,
        closerId: null,
        reason: '72 hour(s) has gone without a reply.',
        auto: true,
        store,
      });
      if (result.ok && result.channelMissing) {
        store.removeTicket(ticket.channelId);
        logger.info(`Removed stored ticket data for missing channel ${ticket.channelId}.`);
      } else if (result.ok) {
        closedCount += 1;
        logger.info(
          `Auto-closed ticket ${ticket.channelId} (${ticket.category}-${ticket.number}) after 72h of inactivity.`,
        );
      }
    } catch (err) {
      logger.error(`Failed to auto-close ticket ${ticket.channelId}:`, err);
    }
  }

  const pruned = store.pruneClosedTickets(config.closedTicketRetentionMs, now);
  if (pruned > 0) {
    logger.info(`Pruned ${pruned} closed ticket record(s) older than the retention window.`);
  }

  return closedCount;
}

module.exports = {
  buildTicketPermissionOverwrites,
  openTicket,
  applyClaim,
  lockClosedChannel,
  closeTicket,
  processIdleTickets,
};
