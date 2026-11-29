'use strict';
const fs = require('fs');
const config = require('./config');
const { connect } = require('../../database');
const { migrate } = require('../../database/migrate');
const { seed } = require('../../database/seed');
const { createApp } = require('./app');

(async () => {
  const db = connect(config.databaseUrl);
  if (config.autoMigrate) {
    await migrate(db);
    await seed(db, config, require('./repositories/settings')(db));
  }
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const app = createApp({ db, config });
  const server = app.listen(config.port, () => console.log(`[LEAL MAX] no ar em ${config.siteUrl} (porta ${config.port})`));
  const stop = () => server.close(() => { db.close(); process.exit(0); });
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
})().catch((e) => { console.error(e); process.exit(1); });
