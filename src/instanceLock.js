'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_STALE_MS = 20_000;
const DEFAULT_HEARTBEAT_MS = 5_000;
const MAX_ACQUIRE_ATTEMPTS = 5;

function lockPathFor(dataFile) {
  return path.join(path.dirname(path.resolve(dataFile)), 'bot.lock');
}

function readLock(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8').trim();
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function lockIsStale(info, lockPath, staleMs, now) {
  if (!info) {
    // An empty or half-written file is treated as busy while fresh, because
    // another process may be between opening and writing it.
    try {
      return now - fs.statSync(lockPath).mtimeMs > staleMs;
    } catch {
      return true;
    }
  }
  const heartbeat = Number(info.heartbeatAt ?? info.startedAt ?? 0);
  if (!Number.isFinite(heartbeat) || now - heartbeat > staleMs) return true;
  if (info.hostname === os.hostname() && !isProcessAlive(Number(info.pid))) return true;
  return false;
}

function describeHolder(info, now) {
  if (!info) return 'another process currently creating the lock';
  const age = Math.max(0, now - Number(info.heartbeatAt ?? info.startedAt ?? now));
  return `pid ${info.pid} on ${info.hostname}, heartbeat ${age}ms ago`;
}

function acquireInstanceLock(dataFile, options = {}) {
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const lockPath = options.lockPath ?? lockPathFor(dataFile);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const token = crypto.randomUUID();
  let acquired = false;

  for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS && !acquired; attempt += 1) {
    const now = Date.now();
    const payload = {
      pid: process.pid,
      hostname: os.hostname(),
      token,
      startedAt: now,
      heartbeatAt: now,
    };
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(fd, JSON.stringify(payload));
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const existing = readLock(lockPath);
      if (!lockIsStale(existing, lockPath, staleMs, Date.now())) {
        const busy = new Error(
          `Another bot instance is already running (${describeHolder(existing, Date.now())}).`,
        );
        busy.code = 'BOT_ALREADY_RUNNING';
        busy.holder = existing;
        throw busy;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch (unlinkErr) {
        if (unlinkErr.code !== 'ENOENT') throw unlinkErr;
      }
    }
  }

  if (!acquired) {
    const busy = new Error('Could not acquire the bot instance lock after several attempts.');
    busy.code = 'BOT_ALREADY_RUNNING';
    throw busy;
  }

  const ownsLock = () => {
    const current = readLock(lockPath);
    return Boolean(current && current.token === token);
  };

  const writeHeartbeat = () => {
    if (!ownsLock()) return false;
    const current = readLock(lockPath) ?? {};
    const payload = {
      ...current,
      token,
      pid: process.pid,
      hostname: os.hostname(),
      heartbeatAt: Date.now(),
    };
    const tmpPath = `${lockPath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(payload));
      fs.renameSync(tmpPath, lockPath);
      return true;
    } catch {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // temp file may not exist; nothing to clean up
      }
      return false;
    }
  };

  const heartbeat = setInterval(() => {
    if (!writeHeartbeat()) clearInterval(heartbeat);
  }, heartbeatMs);
  heartbeat.unref?.();

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    clearInterval(heartbeat);
    process.removeListener('exit', release);
    try {
      if (ownsLock()) fs.unlinkSync(lockPath);
    } catch {
      // best effort during shutdown
    }
  };
  process.once('exit', release);

  return { lockPath, token, release, ownsLock };
}

module.exports = {
  acquireInstanceLock,
  lockPathFor,
  readLock,
  isProcessAlive,
  lockIsStale,
  DEFAULT_STALE_MS,
  DEFAULT_HEARTBEAT_MS,
};
