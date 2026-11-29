'use strict';
const crypto = require('crypto');

/** Bloqueia requisições que mudam estado vindas de outra origem (defesa em profundidade, além de SameSite=Lax). */
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Origem não permitida.' });
  const origin = req.get('origin');
  if (origin) {
    const allowed = [req.get('host'), (req.get('x-forwarded-host') || '').split(',')[0].trim(), req.app.locals.siteHost];
    try { if (!allowed.includes(new URL(origin).host)) return res.status(403).json({ error: 'Origem não permitida.' }); }
    catch { return res.status(403).json({ error: 'Origem inválida.' }); }
  }
  next();
}

/** Token CSRF por sessão (usado no painel administrativo). */
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}
function csrfCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token') || '';
  const real = req.session.csrf || '';
  const ok = sent.length === real.length && real.length > 0 && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(real));
  if (!ok) return res.status(403).render('public/error', { code: 403, message: 'Sessão expirada ou requisição inválida. Volte e tente novamente.', meta: { title: 'Acesso negado', noindex: true } });
  next();
}

function requireAdmin(req, res, next) {
  const a = req.session.admin;
  const IDLE = 2 * 60 * 60 * 1000;
  if (!a || Date.now() - (a.seen || 0) > IDLE) {
    if (a) delete req.session.admin;
    return res.redirect('/admin/login');
  }
  a.seen = Date.now();
  next();
}

const flash = (req, type, msg) => { (req.session.flash ||= []).push({ type, msg }); };
const takeFlash = (req) => { const f = req.session && req.session.flash; if (f) { delete req.session.flash; return f; } return []; };

module.exports = { sameOrigin, csrfToken, csrfCheck, requireAdmin, flash, takeFlash };
