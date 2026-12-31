'use strict';

const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class TicketStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { counters: {}, tickets: {}, panels: {} };
    this.load();
  }

  load() {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
      this.data = {
        counters: isPlainObject(parsed?.counters) ? parsed.counters : {},
        tickets: isPlainObject(parsed?.tickets) ? parsed.tickets : {},
        panels: isPlainObject(parsed?.panels) ? parsed.panels : {},
      };
    } catch (err) {
      const backup = `${this.filePath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(this.filePath, backup);
      } catch (renameErr) {
        logger.warn(`Could not back up corrupt store file: ${renameErr.message}`);
      }
      logger.error(`Store file was unreadable (${err.message}). Backed up to ${backup} and starting fresh.`);
      this.data = { counters: {}, tickets: {}, panels: {} };
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  // ---- Ticket numbering ----

  nextTicketNumber(categoryKey) {
    const current = Number.isInteger(this.data.counters[categoryKey]) ? this.data.counters[categoryKey] : 0;
    const next = current + 1;
    this.data.counters[categoryKey] = next;
    this.save();
    return next;
  }

  rollbackTicketNumber(categoryKey, number) {
    if (this.data.counters[categoryKey] === number) {
      this.data.counters[categoryKey] = Math.max(0, number - 1);
      this.save();
    }
  }

  getCounter(categoryKey) {
    return Number.isInteger(this.data.counters[categoryKey]) ? this.data.counters[categoryKey] : 0;
  }

  // ---- Tickets ----

  addTicket(ticket) {
    this.data.tickets[ticket.channelId] = ticket;
    this.save();
    return ticket;
  }

  getTicket(channelId) {
    return this.data.tickets[channelId] ?? null;
  }

  updateTicket(channelId, patch) {
    const ticket = this.getTicket(channelId);
    if (!ticket) return null;
    Object.assign(ticket, patch);
    this.save();
    return ticket;
  }

  removeTicket(channelId) {
    if (!this.data.tickets[channelId]) return false;
    delete this.data.tickets[channelId];
    this.save();
    return true;
  }

  findOpenTickets() {
    return Object.values(this.data.tickets).filter((ticket) => ticket && !ticket.closed);
  }

  pruneClosedTickets(maxAgeMs, now = Date.now()) {
    let removed = 0;
    for (const [channelId, ticket] of Object.entries(this.data.tickets)) {
      if (!ticket?.closed) continue;
      const closedAt = Number(ticket.closedAt || ticket.lastActivityAt || ticket.createdAt || 0);
      if (now - closedAt >= maxAgeMs) {
        delete this.data.tickets[channelId];
        removed += 1;
      }
    }
    if (removed > 0) this.save();
    return removed;
  }

  // ---- Panels ----

  registerPanel(selectCustomId, optionValues) {
    this.data.panels[selectCustomId] = {
      options: { ...optionValues },
      createdAt: Date.now(),
    };
    this.save();
  }

  unregisterPanel(selectCustomId) {
    if (!this.data.panels[selectCustomId]) return;
    delete this.data.panels[selectCustomId];
    this.save();
  }

  hasPanel(selectCustomId) {
    return Object.prototype.hasOwnProperty.call(this.data.panels, selectCustomId);
  }

  resolvePanelOption(selectCustomId, value) {
    const panel = this.data.panels[selectCustomId];
    if (!panel || !isPlainObject(panel.options)) return null;
    return panel.options[value] ?? null;
  }
}

module.exports = { TicketStore };
