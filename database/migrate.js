'use strict';
const fs = require('fs');
const path = require('path');
const { MIGRATIONS_DIR } = require('./index');

async function migrate(db) {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const dir = path.join(MIGRATIONS_DIR, db.dialect);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const done = new Set((await db.all('SELECT name FROM schema_migrations')).map((r) => r.name));
  for (const f of files) {
    if (done.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.tx(async (t) => {
      await t.exec(sql);
      await t.run('INSERT INTO schema_migrations(name, applied_at) VALUES (?, ?)', [f, new Date().toISOString()]);
    });
    console.log(`[migrate] aplicada: ${f}`);
  }
}
module.exports = { migrate };

if (require.main === module) {
  const config = require('../backend/src/config');
  const db = require('./index').connect(config.databaseUrl);
  migrate(db).then(() => { console.log('[migrate] ok'); db.close(); }).catch((e) => { console.error(e); process.exit(1); });
}
