'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

module.exports = function sqliteAdapter(url) {
  const file = url.replace(/^file:/, '') || './data/leal-max.db';
  if (file !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const raw = new Database(file);
  raw.pragma('journal_mode = WAL');
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');

  // Uma única conexão: escritas e transações são serializadas numa fila para que
  // nenhuma consulta de outra requisição entre no meio de uma transação aberta.
  let chain = Promise.resolve();
  const serial = (fn) => {
    const p = chain.then(fn);
    chain = p.catch(() => {});
    return p;
  };

  const fix = (sql) => sql.replace(/\s+FOR UPDATE\b/gi, ''); // bloqueio de linha só existe no PostgreSQL
  const q = {
    all: async (sql, params = []) => raw.prepare(fix(sql)).all(...params),
    get: async (sql, params = []) => raw.prepare(fix(sql)).get(...params),
    run: async (sql, params = []) => ({ changes: raw.prepare(sql).run(...params).changes }),
    insert: async (sql, params = []) => raw.prepare(`${sql} RETURNING id`).get(...params).id,
    exec: async (sql) => { raw.exec(sql); },
  };

  return {
    dialect: 'sqlite',
    raw,
    all: q.all,
    get: q.get,
    exec: q.exec,
    run: (sql, params) => serial(() => q.run(sql, params)),
    insert: (sql, params) => serial(() => q.insert(sql, params)),
    tx: (fn) => serial(async () => {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(q);
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    }),
    close: () => raw.close(),
  };
};
