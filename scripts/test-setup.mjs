import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Always isolate automated tests from the pharmacy's real local database.
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aldawa-automated-tests-'));
process.env.ALDAWA_DATA_DIR = path.join(testRoot, 'data');
process.env.ALDAWA_BACKUP_DIR = path.join(testRoot, 'backups');

process.on('exit', () => {
  try {
    fs.rmSync(testRoot, { recursive: true, force: true });
  } catch {
    // Test cleanup must not hide the test result.
  }
});
