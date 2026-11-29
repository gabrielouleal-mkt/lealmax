'use strict';
const { slugify, nowIso } = require('../backend/src/lib/util');

const CATEGORIES = [
  'Eletrônicos e tecnologia', 'Casa e decoração', 'Acessórios', 'Presentes', 'Utilidades', 'Novidades e oportunidades',
];

/** Idempotente: só cria o que ainda não existe. Não cadastra produtos, avaliações ou pedidos de exemplo. */
async function seed(db, config, settingsRepo) {
  const now = nowIso();
  if (!(await db.get('SELECT 1 AS x FROM categories LIMIT 1'))) {
    let i = 0;
    for (const name of CATEGORIES) {
      await db.run('INSERT INTO categories(name, slug, sort_order, is_featured, created_at) VALUES (?,?,?,?,?)', [name, slugify(name), i++, 1, now]);
    }
  }
  // Valores padrão de configuração (apenas chaves ausentes)
  const have = new Set((await db.all('SELECT key FROM settings')).map((r) => r.key));
  for (const [k, v] of Object.entries(settingsRepo.DEFAULTS)) {
    if (!have.has(k)) await db.run('INSERT INTO settings(key, value) VALUES (?,?)', [k, v]);
  }
  // Cupom inicial (somente na primeira execução: se o admin excluir ou editar, não é recriado).
  if (!(await db.get("SELECT 1 AS x FROM settings WHERE key = 'seed_coupons_v2'"))) {
    const old = await db.get("SELECT id FROM coupons WHERE code = 'LEAL10'");
    if (old) {
      const used = await db.get('SELECT 1 AS x FROM coupon_usages WHERE coupon_id = ?', [old.id]);
      if (used) await db.run('UPDATE coupons SET is_active = 0 WHERE id = ?', [old.id]); // preserva o histórico
      else await db.run('DELETE FROM coupons WHERE id = ?', [old.id]);
    }
    if (!(await db.get("SELECT 1 AS x FROM coupons WHERE code = 'NATAL10'"))) {
      await db.run(
        `INSERT INTO coupons(code, description, discount_type, discount_value, is_active, single_use_per_phone, created_at)
         VALUES ('NATAL10', 'Desconto de Natal: 10% (uso único por telefone)', 'percent', 10, 1, 1, ?)`, [now]);
    }
    await db.run("INSERT INTO settings(key, value) VALUES ('seed_coupons_v2', '1')");
  }
  // Administrador inicial vindo do ambiente
  const localAuth = db.dialect === 'sqlite' && !config.useSupabaseAuth; // com Supabase, o login fica no Supabase Auth
  const hasAdmin = localAuth ? await db.get('SELECT 1 AS x FROM admin_users LIMIT 1') : true;
  if (!hasAdmin) {
    if (config.admin.email && config.admin.password) {
      const m = await require('./create-admin').upsertAdmin(db, config.admin);
      console.log(`[seed] administrador criado: ${m}. Remova ADMIN_PASSWORD do ambiente após o primeiro acesso.`);
    } else {
      console.warn('[seed] Nenhum administrador existe. Defina ADMIN_EMAIL e ADMIN_PASSWORD e reinicie (ou rode: npm run admin:create).');
    }
  }
}
module.exports = { seed };

if (require.main === module) {
  const config = require('../backend/src/config');
  const db = require('./index').connect(config.databaseUrl);
  const settings = require('../backend/src/repositories/settings')(db);
  require('./migrate').migrate(db).then(() => seed(db, config, settings)).then(() => { console.log('[seed] ok'); db.close(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
