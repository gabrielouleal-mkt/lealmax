
'use strict';

const session = require('express-session');

class SqlSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
  }

  async get(sid, callback) {
    try {
      const row = await this.db.get(
        'SELECT data, expires_at FROM sessions WHERE sid = ?',
        [sid]
      );

      if (!row) return callback(null, null);

      if (new Date(row.expires_at).getTime() <= Date.now()) {
        await this.destroy(sid);
        return callback(null, null);
      }

      return callback(null, JSON.parse(row.data));
    } catch (error) {
      return callback(error);
    }
  }

  async set(sid, sessionData, callback = () => {}) {
    try {
      const cookie = sessionData.cookie || {};
      const expiresAt = cookie.expires
        ? new Date(cookie.expires)
        : new Date(Date.now() + (cookie.originalMaxAge || 7 * 864e5));

      await this.db.run(
        `INSERT INTO sessions (sid, data, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET
           data = excluded.data,
           expires_at = excluded.expires_at`,
        [sid, JSON.stringify(sessionData), expiresAt.toISOString()]
      );

      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  async destroy(sid, callback = () => {}) {
    try {
      await this.db.run(
        'DELETE FROM sessions WHERE sid = ?',
        [sid]
      );
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  async touch(sid, sessionData, callback = () => {}) {
    try {
      const cookie = sessionData.cookie || {};
      const expiresAt = cookie.expires
        ? new Date(cookie.expires)
        : new Date(Date.now() + (cookie.originalMaxAge || 7 * 864e5));

      await this.db.run(
        'UPDATE sessions SET expires_at = ? WHERE sid = ?',
        [expiresAt.toISOString(), sid]
      );

      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

module.exports = SqlSessionStore;
