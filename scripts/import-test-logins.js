// One-time: brings the Google and Discord logins from the login test into Mosaic.
// Usage: node scripts/import-test-logins.js <login-test data folder>
const path = require('node:path');
const { importLogins } = require('../src/import-logins');

const source = process.argv[2];
if (!source || !process.env.APPDATA) {
  console.error('Usage: node scripts/import-test-logins.js <login-test data folder>');
  process.exit(2);
}

try {
  const { imported } = importLogins({
    sourceUserData: path.resolve(source),
    targetUserData: path.join(process.env.APPDATA, 'mosaic'),
    sources: [
      { partitionDir: 'test-google', label: 'Google' },
      { partitionDir: 'test-discord', label: 'Discord' },
    ],
  });
  console.log(imported.length ? `Imported: ${imported.join(', ')}` : 'Nothing to import.');
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
