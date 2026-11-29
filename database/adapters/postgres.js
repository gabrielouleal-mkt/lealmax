'use strict';
const { Pool, types } = require('pg');

// COUNT/SUM chegam como bigint/numeric (texto) — converte para número.
types.setTypeParser(20, (v) => parseInt(v, 10));
types.setTypeParser(1700, (v) => parseFloat(v));

/** Converte placeholders "?" em $1, $2… (a aplicação escreve SQL com "?"). */
const toPg = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };

module.exports = function postgresAdapter(url) {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  // Em funções serverless cada instância usa 1 conexão; o pooler do Supabase (porta 6543) multiplexa.
  const pool = new Pool({
    connectionString: url, max: Number(process.env.PG_POOL_MAX) || 1, idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000, allowExitOnIdle: true, ssl: local ? false : { rejectUnauthorized: false },
  });
  pool.on('error', (e) => console.error('[pg] erro no pool:', e.message));

  const make = (client) => ({
    all: async (sql, params = []) => (await client.query(toPg(sql), params)).rows,
    get: async (sql, params = []) => (await client.query(toPg(sql), params)).rows[0],
    run: async (sql, params = []) => ({ changes: (await client.query(toPg(sql), params)).rowCount }),
    insert: async (sql, params = []) => (await client.query(`${toPg(sql)} RETURNING id`, params)).rows[0].id,
    exec: async (sql) => { await client.query(sql); },
  });
  const direct = make(pool);

  return {
    dialect: 'postgres',
    ...direct,
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(make(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  };
};
