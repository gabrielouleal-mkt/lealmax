'use strict';
const bcrypt = require('bcryptjs');

/** Cria (ou redefine a senha de) um administrador a partir de variáveis de ambiente. Nenhuma senha fica no código. */
async function upsertAdmin(db, { email, password, name }) {
  const mail = String(email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(mail)) throw new Error('ADMIN_EMAIL inválido.');
  if (!password || password.length < 10) throw new Error('ADMIN_PASSWORD deve ter ao menos 10 caracteres.');
  const hash = await bcrypt.hash(password, 12);
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO admin_users(email, name, password_hash, created_at) VALUES (?,?,?,?)
     ON CONFLICT(email) DO UPDATE SET password_hash = excluded.password_hash, failed_attempts = 0, locked_until = NULL`,
    [mail, name || 'Administrador', hash, now]);
  return mail;
}
module.exports = { upsertAdmin };

if (require.main === module) {
  const config = require('../backend/src/config');
  const db = require('./index').connect(config.databaseUrl);
  require('./migrate').migrate(db)
    .then(() => upsertAdmin(db, { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, name: process.env.ADMIN_NAME }))
    .then((m) => { console.log(`[admin] administrador pronto: ${m}`); db.close(); })
    .catch((e) => { console.error(`[admin] ${e.message}`); process.exit(1); });
}
