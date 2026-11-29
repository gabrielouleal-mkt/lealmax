'use strict';
const session = require('express-session');

/** Armazena sessões na tabela `sessions` do próprio banco (persistente entre reinícios e deploys). */
class SqlSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.timer = setInterval(() => this.db.run('DELETE FROM sessions WHERE expires_at < ?', [new Date().toISOString()]).catch(() => {}), 60 * 60 * 1000);
    this.timer.unref();
  }
  get(sid, cb) {
    this.db.get('SELECT data, expires_at FROM sessions WHERE sid = ?', [sid])
      .then((r) => (!r || r.expires_at < new Date().toISOString() ? cb(null, null) : cb(null, JSON.parse(r.data))))
      .catch(cb);
  }
  set(sid, sess, cb) {
    const exp = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 7 * 864e5);
    this.db.run(
      'INSERT INTO sessions(sid, data, expires_at) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at',
      [sid, JSON.stringify(sess), exp.toISOString()]).then(() => cb && cb(null)).catch((e) => cb && cb(e));
  }
  // Renovar a validade NÃO regrava os dados: evita que uma requisição antiga sobrescreva um carrinho mais novo.
  touch(sid, sess, cb) {
    const exp = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 7 * 864e5);
    this.db.run('UPDATE sessions SET expires_at = ? WHERE sid = ?', [exp.toISOString(), sid]).then(() => cb && cb(null)).catch((e) => cb && cb(e));
  }
  destroy(sid, cb) { this.db.run('DELETE FROM sessions WHERE sid = ?', [sid]).then(() => cb && cb(null)).catch((e) => cb && cb(e)); }
}
module.exports = SqlSessionStore;
