'use strict';

const crypto = require('node:crypto');

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomString(length) {
  if (!Number.isInteger(length) || length < 1) {
    throw new RangeError('length must be a positive integer');
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  }
  return out;
}

function panelSelectCustomId() {
  return `select_${Date.now()}_${randomString(4)}`;
}

function optionValue() {
  return randomString(7);
}

function claimCustomId() {
  return `tk:claim:${randomString(10)}`;
}

function closeCustomId() {
  return `tk:close:${randomString(10)}`;
}

function ticketModalCustomId(categoryKey) {
  return `tk:modal:${categoryKey}:${randomString(10)}`;
}

function parseTicketModalCustomId(customId) {
  const match = /^tk:modal:([a-z]+):[a-z0-9]+$/.exec(String(customId ?? ''));
  return match ? match[1] : null;
}

function ticketFieldCustomId(fieldKey) {
  return `tk:f:${fieldKey}:${randomString(6)}`;
}

function parseTicketFieldCustomId(customId) {
  const match = /^tk:f:([a-z0-9_]+):[a-z0-9]+$/i.exec(String(customId ?? ''));
  return match ? match[1] : null;
}

function closeModalCustomId() {
  return `tk:closemodal:${randomString(10)}`;
}

function outcomeFieldCustomId() {
  return `tk:outcome:${randomString(8)}`;
}

function isOutcomeFieldCustomId(customId) {
  return /^tk:outcome:[a-z0-9]+$/.test(String(customId ?? ''));
}

module.exports = {
  randomString,
  panelSelectCustomId,
  optionValue,
  claimCustomId,
  closeCustomId,
  ticketModalCustomId,
  parseTicketModalCustomId,
  ticketFieldCustomId,
  parseTicketFieldCustomId,
  closeModalCustomId,
  outcomeFieldCustomId,
  isOutcomeFieldCustomId,
};
