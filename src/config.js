'use strict';

const path = require('node:path');
require('dotenv').config();

const guildId = process.env.GUILD_ID || '1587154022496735456';
const ticketsCategoryId = process.env.TICKETS_CATEGORY_ID || '1588019086418378875';
const staffRoleId = process.env.STAFF_ROLE_ID || '1587997730192761083';

const config = {
  token: process.env.DISCORD_TOKEN || process.env.BOT_TOKEN || process.env.TOKEN || '',
  guildId,
  ticketsCategoryId,
  staffRoleId,
  dataFile: process.env.DATA_FILE
    ? path.resolve(process.env.DATA_FILE)
    : path.join(__dirname, '..', 'data', 'store.json'),

  idleCloseMs: 72 * 60 * 60 * 1000,
  idleCheckIntervalMs: 60 * 1000,
  closedTicketRetentionMs: 30 * 24 * 60 * 60 * 1000,

  dashboardChannelId: '1587978266311004180',
  staffMention: `<@&${staffRoleId}>`,

  emojis: {
    mail: '<a:mailnoti:1588007604037222482>',
    candles: '<a:candleswhite:1588020414758522920>',
    greenCheck: '<:greencheck:1588022334827008010>',
    support: '<:support:1587999970542223360>',
    partnership: '<:partnership:1585052249170645022>',
    report: '<:report:1585052296734183515>',
    appeal: '<:appeal:1585052281768906957>',
  },
};

module.exports = config;
