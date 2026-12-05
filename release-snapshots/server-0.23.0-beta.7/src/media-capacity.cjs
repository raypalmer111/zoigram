'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {snapshotName} = require('./backups.cjs');

function filesystem(directory) {
  let probe = path.resolve(directory);
  for (;;) {
    try {
      const {dev} = fs.statSync(probe);
      const {bavail, bsize} = fs.statfsSync(probe);
      return {dev, free: bavail * bsize};
    } catch (error) {
      const parent = path.dirname(probe);
      if (error.code !== 'ENOENT' || probe === parent) throw error;
      probe = parent;
    }
  }
}

function retainedBytes(directory, keep) {
  let entries;
  try { entries = fs.readdirSync(directory, {withFileTypes: true}); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const names = entries.filter(e => e.isDirectory() && snapshotName.test(e.name))
    .map(e => e.name).sort().reverse().slice(0, keep);
  return names.map(name => {
    const root = path.join(directory, name);
    try {
      const file = fs.lstatSync(path.join(root, 'zoigram.sqlite'));
      const metadata = fs.lstatSync(path.join(root, 'manifest.json'));
      if (!file.isFile() || file.nlink !== 1 || !metadata.isFile() || metadata.size > 65536) return 0;
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
      if (manifest.format !== 'zoigram-backup-v1' || manifest.files?.['zoigram.sqlite']?.bytes !== file.size) return 0;
      return Math.min(file.size, (file.blocks || 0) * 512);
    } catch { return 0; } // A concurrently pruned or incomplete snapshot supplies no credit.
  });
}

function hasCapacity({databaseBytes, data, backups, retained}, growth, scratch, keep, reserve) {
  // Allow for SQLite overflow pages and for the data to be written to WAL.
  const pageBytes = n => n ? Math.ceil(n * 1.02 / 4096) * 4096 + 8192 : 0;
  const newPages = pageBytes(growth);
  const target = databaseBytes + newPages;
  let backupNeed = target; // The next rotating snapshot or restore rehearsal.
  for (let i = 0; i < keep; i++) backupNeed += Math.max(0, target - (retained[i] || 0));
  const dataNeed = newPages * 2 + pageBytes(scratch);
  if (data.dev === backups.dev) return Math.min(data.free, backups.free) >= reserve + dataNeed + backupNeed;
  return data.free >= reserve + dataNeed && backups.free >= reserve + backupNeed;
}

function createDiskGuard({database, backupDirectory, keep = 3, reserve = 1024 ** 3, db}) {
  if (!database || database === ':memory:' || !backupDirectory) throw Error('Media capacity guard requires database and backup paths');
  if (!Number.isInteger(keep) || keep < 1 || keep > 90 || !Number.isSafeInteger(reserve) || reserve < 0) throw Error('Invalid media capacity guard settings');
  const pageSize = db.prepare('PRAGMA page_size').get().page_size;
  const pageCount = db.prepare('PRAGMA page_count');
  return (growth, scratch = 0) => {
    const data = filesystem(path.dirname(database)), backups = filesystem(backupDirectory);
    const databaseBytes = Math.max(fs.statSync(database).size, pageSize * pageCount.get().page_count);
    return hasCapacity({databaseBytes, data, backups, retained: retainedBytes(backupDirectory, keep)}, growth, scratch, keep, reserve);
  };
}
module.exports = {createDiskGuard, hasCapacity};
