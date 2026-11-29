'use strict';
/**
 * Adaptador de banco de dados.
 * Toda a aplicação usa apenas esta interface assíncrona:
 *   db.all(sql, params) / db.get(sql, params) / db.run(sql, params) / db.insert(sql, params) / db.tx(async (t) => ...)
 * O SQL usa placeholders "?" e sintaxe comum a SQLite e PostgreSQL (INSERT ... RETURNING, ON CONFLICT).
 * SQLite (arquivo) ou PostgreSQL/Supabase (postgres://...) conforme DATABASE_URL.
 */
const fs = require('fs');
const path = require('path');

function connect(databaseUrl) {
  if (/^postgres(ql)?:\/\//i.test(databaseUrl)) return require('./adapters/postgres')(databaseUrl);
  return require('./adapters/sqlite')(databaseUrl);
}

module.exports = { connect, MIGRATIONS_DIR: path.join(__dirname, 'migrations') };
