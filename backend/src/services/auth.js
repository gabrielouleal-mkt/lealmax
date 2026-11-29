'use strict';
const bcrypt = require('bcryptjs');
const { nowIso } = require('../lib/util');
const { keyHeaders } = require('../lib/supabase');

const DUMMY_HASH = bcrypt.hashSync('timing-equalizer', 12);
const MAX_FAILS = 5, LOCK_MIN = 15;

/**
 * Autenticação do painel. Duas implementações com a mesma interface login(email, senha):
 *  - Supabase Auth (produção na Netlify): a senha é verificada pelo Supabase; só e-mails da lista ADMIN_EMAILS entram.
 *  - Local (SQLite, desenvolvimento): tabela admin_users com bcrypt e bloqueio após 5 erros.
 * Resultado: { ok: true, user: { id, email, name } } ou { ok: false, error }.
 */
module.exports = function createAuth({ db, config }) {
  if (config.useSupabaseAuth) {
    const { url, publishableKey, adminEmails } = config.supabase;
    return {
      mode: 'supabase',
      async login(email, password) {
        const mail = String(email || '').trim().toLowerCase();
        const bad = { ok: false, error: 'E-mail ou senha incorretos.' };
        if (!mail || !password) return bad;
        // Confere a lista de autorizados ANTES de consultar o Supabase.
        if (!adminEmails.includes(mail)) { await bcrypt.compare(String(password), DUMMY_HASH); return bad; }
        let res;
        try {
          res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...keyHeaders(publishableKey) },
            body: JSON.stringify({ email: mail, password: String(password) }),
          });
        } catch (e) { console.error('[auth] Supabase indisponível:', e.message); return { ok: false, error: 'Não foi possível falar com o servidor de login. Tente novamente.' }; }
        if (res.status === 429) return { ok: false, error: 'Muitas tentativas. Aguarde alguns minutos.' };
        if (!res.ok) return bad;
        const data = await res.json().catch(() => ({}));
        const u = data.user;
        if (!u || String(u.email || '').toLowerCase() !== mail || !u.email_confirmed_at) return bad;
        return { ok: true, user: { id: u.id, email: mail, name: (u.user_metadata && u.user_metadata.name) || 'Administrador' } };
      },
    };
  }
  return {
    mode: 'local',
    async login(email, password) {
      const mail = String(email || '').trim().toLowerCase();
      const u = await db.get('SELECT * FROM admin_users WHERE email = ?', [mail]);
      if (u && u.locked_until && u.locked_until > nowIso()) return { ok: false, error: 'Acesso temporariamente bloqueado por excesso de tentativas. Tente mais tarde.' };
      const ok = await bcrypt.compare(String(password || ''), u ? u.password_hash : DUMMY_HASH);
      if (!u || !ok) {
        if (u) {
          const n = u.failed_attempts + 1;
          await db.run('UPDATE admin_users SET failed_attempts = ?, locked_until = ? WHERE id = ?', [n >= MAX_FAILS ? 0 : n, n >= MAX_FAILS ? new Date(Date.now() + LOCK_MIN * 60000).toISOString() : null, u.id]);
        }
        return { ok: false, error: 'E-mail ou senha incorretos.' };
      }
      await db.run('UPDATE admin_users SET failed_attempts = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [nowIso(), u.id]);
      return { ok: true, user: { id: u.id, email: u.email, name: u.name } };
    },
    async changePassword(userId, current, next) {
      const u = await db.get('SELECT * FROM admin_users WHERE id = ?', [userId]);
      if (!(await bcrypt.compare(String(current || ''), u.password_hash))) return 'Senha atual incorreta.';
      await db.run('UPDATE admin_users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(next, 12), u.id]);
      return null;
    },
  };
};
