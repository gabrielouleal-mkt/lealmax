
'use strict';

const config = require('./config');
const { connect } = require('../../database');
const { createApp } = require('./app');

const db = connect(config.databaseUrl);
const app = createApp({ db, config });

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`[LEAL MAX] Servidor iniciado na porta ${config.port}`);
});

server.on('error', (error) => {
  console.error('[LEAL MAX] Erro ao iniciar servidor:', error);
  process.exit(1);
});
