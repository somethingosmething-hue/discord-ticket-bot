'use strict';

const { InteractionContextType, SlashCommandBuilder } = require('discord.js');

function buildCommandsData() {
  const sendpanel = new SlashCommandBuilder()
    .setName('sendpanel')
    .setDescription('Send the ticket panel in this channel.')
    .setContexts(InteractionContextType.Guild);

  const claim = new SlashCommandBuilder()
    .setName('claim')
    .setDescription('Claim this ticket.')
    .setContexts(InteractionContextType.Guild);

  const close = new SlashCommandBuilder()
    .setName('close')
    .setDescription('Close this ticket.')
    .setContexts(InteractionContextType.Guild);

  const crs = new SlashCommandBuilder()
    .setName('crs')
    .setDescription('Create the Role Support roles listed in the ticket panel.')
    .setContexts(InteractionContextType.Guild);

  return [sendpanel.toJSON(), claim.toJSON(), close.toJSON(), crs.toJSON()];
}

module.exports = { buildCommandsData };
