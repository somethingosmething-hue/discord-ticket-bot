'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  acquireInstanceLock,
  lockPathFor,
  readLock,
  isProcessAlive,
} = require('../src/instanceLock');

function tempDataFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-lock-'));
  return path.join(dir, 'store.json');
}

test('second instance is refused while the first holds the lock', () => {
  const dataFile = tempDataFile();
  const first = acquireInstanceLock(dataFile);
  try {
    const lockPath = lockPathFor(dataFile);
    const info = readLock(lockPath);
    assert.equal(info.pid, process.pid);
    assert.equal(info.hostname, os.hostname());

    assert.throws(
      () => acquireInstanceLock(dataFile),
      (err) => {
        assert.equal(err.code, 'BOT_ALREADY_RUNNING');
        assert.match(err.message, new RegExp(`pid ${process.pid}`));
        return true;
      },
    );
  } finally {
    first.release();
  }

  assert.equal(fs.existsSync(lockPathFor(dataFile)), false);
  const second = acquireInstanceLock(dataFile);
  second.release();
});

test('a stale lock from a dead process is reclaimed', () => {
  const dataFile = tempDataFile();
  const lockPath = lockPathFor(dataFile);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(
    lockPath,
    JSON.stringify({
      pid: 2 ** 30,
      hostname: os.hostname(),
      token: 'stale',
      startedAt: Date.now(),
      heartbeatAt: Date.now(),
    }),
  );
  assert.equal(isProcessAlive(2 ** 30), false);

  const lock = acquireInstanceLock(dataFile);
  try {
    assert.equal(readLock(lockPath).pid, process.pid);
  } finally {
    lock.release();
  }
});

test('a lock with an expired heartbeat is reclaimed', () => {
  const dataFile = tempDataFile();
  const lockPath = lockPathFor(dataFile);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(
    lockPath,
    JSON.stringify({
      pid: process.pid,
      hostname: 'different-host',
      token: 'expired',
      startedAt: Date.now() - 60_000,
      heartbeatAt: Date.now() - 60_000,
    }),
  );

  const lock = acquireInstanceLock(dataFile);
  try {
    assert.equal(readLock(lockPath).token, lock.token);
  } finally {
    lock.release();
  }
});

test('a fresh lock from another host is respected', () => {
  const dataFile = tempDataFile();
  const lockPath = lockPathFor(dataFile);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.writeFileSync(
    lockPath,
    JSON.stringify({
      pid: 12345,
      hostname: 'different-host',
      token: 'other',
      startedAt: Date.now(),
      heartbeatAt: Date.now(),
    }),
  );

  assert.throws(
    () => acquireInstanceLock(dataFile),
    (err) => err.code === 'BOT_ALREADY_RUNNING' && /different-host/.test(err.message),
  );
});

test('heartbeat keeps the lock fresh and release only removes its own lock', async () => {
  const dataFile = tempDataFile();
  const lock = acquireInstanceLock(dataFile, { heartbeatMs: 10, staleMs: 5_000 });
  const lockPath = lockPathFor(dataFile);
  const firstBeat = readLock(lockPath).heartbeatAt;
  try {
    let updated = false;
    for (let attempt = 0; attempt < 40 && !updated; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      updated = readLock(lockPath).heartbeatAt > firstBeat;
    }
    assert.equal(updated, true);
  } finally {
    lock.release();
  }
  assert.equal(fs.existsSync(lockPath), false);
});

test('a lock replaced by another token is not overwritten or deleted', () => {
  const dataFile = tempDataFile();
  const lock = acquireInstanceLock(dataFile);
  const lockPath = lockPathFor(dataFile);
  const foreign = {
    pid: process.pid,
    hostname: os.hostname(),
    token: 'foreign',
    startedAt: Date.now(),
    heartbeatAt: Date.now(),
  };
  fs.writeFileSync(lockPath, JSON.stringify(foreign));
  assert.equal(lock.ownsLock(), false);
  lock.release();
  assert.equal(readLock(lockPath).token, 'foreign');
});
