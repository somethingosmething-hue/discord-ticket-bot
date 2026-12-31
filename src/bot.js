'use strict';

const os = require('node:os');
const {
  Client,
  ComponentType,
  Events,
  GatewayIntentBits,
  MessageFlags,
  PermissionFlagsBits,
} = require('discord.js');
const config = require('./config');
const ids = require('./ids');
const logger = require('./logger');
const { acquireInstanceLock, lockPathFor } = require('./instanceLock');
const { TicketStore } = require('./store');
const { buildCommandsData } = require('./commands');
const {
  getCategory,
  buildTicketModal,
  buildCloseModal,
  buildPanel,
  buildTicketPayload,
  extractAnswers,
  extractOutcome,
  formatQuestionAnswers,
  roleSupportRoleNames,
} = require('./tickets');
const {
  openTicket,
  applyClaim,
  closeTicket,
  processIdleTickets,
} = require('./ticketService');

function isStaffMember(interaction) {
  if (interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  const roles = interaction.member?.roles;
  if (!roles) return false;
  if (Array.isArray(roles)) return roles.includes(config.staffRoleId);
  if (roles.cache) return roles.cache.has(config.staffRoleId);
  return false;
}

const UNKNOWN_INTERACTION = 10062;
const ALREADY_ACKNOWLEDGED = 40060;

function isAlreadyHandledError(err) {
  return err?.code === UNKNOWN_INTERACTION || err?.code === ALREADY_ACKNOWLEDGED;
}

async function safeReply(interaction, content) {
  if (!interaction || interaction.isAutocomplete?.()) return;
  try {
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply({ content });
    } else if (interaction.replied) {
      await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
    } else {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    }
  } catch (err) {
    if (isAlreadyHandledError(err)) return;
    logger.warn(`Failed to send interaction response: ${err.message}`);
  }
}

function claimFailureMessage(result) {
  if (result.reason === 'claimed') {
    return `This ticket has already been claimed by <@${result.claimedBy}>.`;
  }
  return 'This ticket is already closed.';
}

function staffAndOpenError(interaction, ticket, action) {
  if (!isStaffMember(interaction)) return `Only staff members can ${action} tickets.`;
  if (ticket.closed) return 'This ticket is already closed.';
  return null;
}

async function handleSendPanel(interaction, store) {
  if (!isStaffMember(interaction) && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return safeReply(interaction, 'Only staff members can use this command.');
  }

  const channel = interaction.channel;
  if (
    !channel ||
    typeof channel.send !== 'function' ||
    (typeof channel.isSendable === 'function' && !channel.isSendable())
  ) {
    return safeReply(interaction, 'The ticket panel can only be sent in a text channel.');
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const panel = buildPanel();
  store.registerPanel(panel.selectCustomId, panel.optionValues);

  try {
    await channel.send(panel.payload);
  } catch (err) {
    store.unregisterPanel(panel.selectCustomId);
    throw err;
  }

  return interaction.editReply({ content: 'Ticket panel sent.' });
}

async function handlePanelSelect(interaction, store) {
  const value = interaction.values?.[0];
  const storedKey = store.resolvePanelOption(interaction.customId, value);
  const categoryKey = storedKey ?? ids.parseOptionValue(value);
  const category = categoryKey ? getCategory(categoryKey) : null;
  if (!category) {
    return safeReply(
      interaction,
      'This ticket panel is outdated. Ask a staff member to send a new one with `/sendpanel`.',
    );
  }
  return interaction.showModal(buildTicketModal(category));
}

async function handleTicketModalSubmit(interaction, store) {
  const categoryKey = ids.parseTicketModalCustomId(interaction.customId);
  const category = categoryKey ? getCategory(categoryKey) : null;
  if (!category) {
    return safeReply(interaction, 'This ticket form is no longer valid. Please try again.');
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const answers = extractAnswers(category, interaction.fields.fields);
  const questionText = formatQuestionAnswers(answers);

  try {
    const { channel } = await openTicket({
      client: interaction.client,
      guild: interaction.guild,
      opener: interaction.user,
      categoryKey: category.key,
      questionText,
      store,
    });
    await interaction.editReply({ content: `Your ticket is ready: <#${channel.id}>` });
  } catch (err) {
    logger.error('Failed to open ticket:', err);
    await interaction.editReply({
      content: 'Something went wrong while creating your ticket. Please try again.',
    });
  }
}

async function handleClaimCommand(interaction, store) {
  const ticket = store.getTicket(interaction.channelId);
  if (!ticket) return safeReply(interaction, 'This channel is not a ticket.');

  const error = staffAndOpenError(interaction, ticket, 'claim');
  if (error) return safeReply(interaction, error);

  const result = applyClaim(ticket, interaction.user.id, store);
  if (!result.ok) return safeReply(interaction, claimFailureMessage(result));

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    const message = await interaction.channel.messages.fetch(result.ticket.messageId);
    await message.edit(buildTicketPayload(result.ticket));
  } catch (err) {
    logger.warn(`Could not update ticket message in channel ${ticket.channelId}: ${err.message}`);
  }

  return interaction.editReply({ content: 'You have claimed this ticket.' });
}

async function handleClaimButton(interaction, store) {
  const ticket = store.getTicket(interaction.channelId);
  if (!ticket) return safeReply(interaction, 'This ticket could not be found.');

  const error = staffAndOpenError(interaction, ticket, 'claim');
  if (error) return safeReply(interaction, error);

  const result = applyClaim(ticket, interaction.user.id, store);
  if (!result.ok) return safeReply(interaction, claimFailureMessage(result));

  return interaction.update(buildTicketPayload(result.ticket));
}

async function handleCloseCommand(interaction, store) {
  const ticket = store.getTicket(interaction.channelId);
  if (!ticket) return safeReply(interaction, 'This channel is not a ticket.');

  const error = staffAndOpenError(interaction, ticket, 'close');
  if (error) return safeReply(interaction, error);

  return interaction.showModal(buildCloseModal());
}

async function handleCloseButton(interaction, store) {
  const ticket = store.getTicket(interaction.channelId);
  if (!ticket) return safeReply(interaction, 'This ticket could not be found.');

  const error = staffAndOpenError(interaction, ticket, 'close');
  if (error) return safeReply(interaction, error);

  return interaction.showModal(buildCloseModal());
}

async function handleCloseModalSubmit(interaction, store) {
  const ticket = store.getTicket(interaction.channelId);
  if (!ticket) return safeReply(interaction, 'This ticket could not be found.');

  const error = staffAndOpenError(interaction, ticket, 'close');
  if (error) return safeReply(interaction, error);

  const reason = extractOutcome(interaction);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const result = await closeTicket({
      guild: interaction.guild,
      ticket,
      closerId: interaction.user.id,
      reason,
      auto: false,
      store,
    });

    if (!result.ok) {
      await interaction.editReply({ content: 'This ticket is already closed.' });
      return;
    }
    if (result.noticeFailed) {
      await interaction.editReply({
        content: 'Ticket closed, but I could not post the closure notice. Please check my permissions.',
      });
      return;
    }
    await interaction.editReply({ content: 'Ticket closed.' });
  } catch (err) {
    logger.error('Failed to close ticket:', err);
    await interaction.editReply({
      content: 'Something went wrong while closing this ticket.',
    });
  }
}

async function handleCreateRoles(interaction) {
  if (!isStaffMember(interaction)) {
    return safeReply(interaction, 'Only staff members can create roles.');
  }

  const guild = interaction.guild;
  if (!guild) return safeReply(interaction, 'This command only works in a server.');

  const roleNames = roleSupportRoleNames();
  const created = [];
  const existing = [];
  const failed = [];

  for (const name of roleNames) {
    try {
      const role = guild.roles.cache.find((r) => r.name === name);
      if (role) {
        existing.push(role);
      } else {
        const createdRole = await guild.roles.create({ name });
        created.push(createdRole);
      }
    } catch (err) {
      failed.push({ name, message: err.message });
    }
  }

  const lines = [];
  if (created.length) {
    lines.push(`Created ${created.length} role(s): ${created.map((r) => `<@&${r.id}>`).join(', ')}`);
  }
  if (existing.length) {
    lines.push(`Already existed: ${existing.map((r) => `<@&${r.id}>`).join(', ')}`);
  }
  if (failed.length) {
    lines.push(`Failed: ${failed.map((f) => `${f.name} (${f.message})`).join(', ')}`);
  }

  const content = lines.length ? lines.join('\n') : 'No roles to create.';
  return safeReply(interaction, content);
}

async function routeInteraction(interaction, store) {  if (!interaction.guildId || interaction.guildId !== config.guildId) {
    if (
      interaction.isChatInputCommand() &&
      ['sendpanel', 'claim', 'close'].includes(interaction.commandName)
    ) {
      await safeReply(interaction, 'This bot only works in its configured server.');
    }
    return;
  }

  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === 'sendpanel') return handleSendPanel(interaction, store);
    if (interaction.commandName === 'claim') return handleClaimCommand(interaction, store);
    if (interaction.commandName === 'close') return handleCloseCommand(interaction, store);
    if (interaction.commandName === 'crs') return handleCreateRoles(interaction);
    return undefined;
  }

  if (interaction.isStringSelectMenu()) {
    // Only touch our own panels. Registered panels cover older select_* IDs;
    // the tk:panel prefix recognizes panels from this version even when the
    // host wiped store.json on redeploy. Other bots' selects stay untouched.
    if (store.hasPanel(interaction.customId) || ids.isPanelSelectCustomId(interaction.customId)) {
      return handlePanelSelect(interaction, store);
    }
    return undefined;
  }

  if (interaction.isButton()) {
    if (interaction.customId.startsWith('tk:claim:')) return handleClaimButton(interaction, store);
    if (interaction.customId.startsWith('tk:close:')) return handleCloseButton(interaction, store);
    return undefined;
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('tk:modal:')) {
      return handleTicketModalSubmit(interaction, store);
    }
    if (interaction.customId.startsWith('tk:closemodal:')) {
      return handleCloseModalSubmit(interaction, store);
    }
    return undefined;
  }

  return undefined;
}

function startIdleScheduler(client, store) {
  const run = () => {
    processIdleTickets(client, store).catch((err) => {
      logger.error('Idle ticket check failed:', err);
    });
  };
  run();
  return setInterval(run, config.idleCheckIntervalMs);
}

function attachHandlers(client, store) {
  client.once(Events.ClientReady, async (readyClient) => {
    logger.info(`Logged in as ${readyClient.user.tag} (${readyClient.user.id}, pid ${process.pid}).`);

    try {
      const commands = buildCommandsData();
      await readyClient.application.commands.set(commands, config.guildId);
      logger.info(`Registered ${commands.length} slash commands in guild ${config.guildId}.`);
    } catch (err) {
      logger.error('Failed to register slash commands:', err);
    }

    const scheduler = startIdleScheduler(readyClient, store);
    client.__idleScheduler = scheduler;
  });

  const inFlightInteractions = new Set();
  client.on(Events.InteractionCreate, async (interaction) => {
    const interactionId = interaction.id;
    if (interactionId && inFlightInteractions.has(interactionId)) return;
    if (interactionId) inFlightInteractions.add(interactionId);

    try {
      await routeInteraction(interaction, store);
    } catch (err) {
      if (isAlreadyHandledError(err)) {
        // Another process using the same bot token already answered this
        // interaction (common when a host leaves an old instance running).
        logger.warn(
          `Interaction ${interactionId ?? ''} was already acknowledged elsewhere (code ${err.code}, pid ${process.pid}); check for a duplicate bot instance.`,
        );
        return;
      }
      const context = interaction.customId ?? interaction.commandName ?? 'unknown';
      logger.error(`Interaction handler failed (${context}):`, err);
      await safeReply(interaction, 'Something went wrong. Please try again.');
    } finally {
      if (interactionId) inFlightInteractions.delete(interactionId);
    }
  });

  client.on(Events.MessageCreate, (message) => {
    try {
      if (!message.guild || message.author?.bot || message.system) return;
      const ticket = store.getTicket(message.channelId);
      if (!ticket || ticket.closed) return;
      store.updateTicket(ticket.channelId, { lastActivityAt: Date.now() });
    } catch (err) {
      logger.warn(`Failed to record ticket activity: ${err.message}`);
    }
  });

  client.on(Events.ChannelDelete, (channel) => {
    try {
      if (store.removeTicket(channel.id)) {
        logger.info(`Removed stored ticket data for deleted channel ${channel.id}.`);
      }
    } catch (err) {
      logger.warn(`Failed to remove ticket data for deleted channel ${channel.id}: ${err.message}`);
    }
  });

  client.on(Events.ShardDisconnect, (event, shardId) => {
    logger.warn(
      `Gateway connection closed (shard ${shardId}, code ${event.code ?? 'unknown'}${event.reason ? `: ${event.reason}` : ''}, pid ${process.pid}).`,
    );
  });
  client.on(Events.ShardReconnecting, (shardId) => {
    logger.warn(`Gateway reconnecting (shard ${shardId}, pid ${process.pid}).`);
  });
  client.on(Events.Error, (err) => logger.error('Discord client error:', err));
  client.on(Events.Warn, (message) => logger.warn('Discord client warning:', message));
}

async function start() {
  // config.js calls dotenv.config() itself before reading process.env.
  const runtimeConfig = config;
  if (!runtimeConfig.token) {
    logger.error('Missing bot token. Set DISCORD_TOKEN in .env (see .env.example).');
    process.exitCode = 1;
    return;
  }

  logger.info(`Starting bot process (pid ${process.pid}, host ${os.hostname()}, node ${process.version}).`);

  let instanceLock;
  try {
    instanceLock = acquireInstanceLock(runtimeConfig.dataFile);
  } catch (err) {
    if (err.code === 'BOT_ALREADY_RUNNING') {
      logger.error(err.message);
      logger.error('Refusing to connect to Discord. Stop the other bot process and restart.');
      process.exitCode = 1;
      return;
    }
    throw err;
  }
  logger.info(`Acquired instance lock ${lockPathFor(runtimeConfig.dataFile)} (pid ${process.pid}).`);

  const store = new TicketStore(runtimeConfig.dataFile);
  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages],
  });

  attachHandlers(client, store);

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down...`);
    if (client.__idleScheduler) clearInterval(client.__idleScheduler);
    try {
      await client.destroy();
    } catch (err) {
      logger.warn(`Error while closing Discord client: ${err.message}`);
    }
    instanceLock.release();
    process.exit(0);
  };
  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });

  try {
    await client.login(runtimeConfig.token);
  } catch (err) {
    instanceLock.release();
    throw err;
  }
}

module.exports = {
  attachHandlers,
  routeInteraction,
  start,
  isStaffMember,
  isAlreadyHandledError,
  safeReply,
};
