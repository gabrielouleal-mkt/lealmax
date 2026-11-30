
'use strict';

const crypto = require('crypto');

/**
 * Bloqueia requisições que modificam dados quando vêm de outra origem.
 * Compatível com os cabeçalhos do proxy Netlify.
 */
function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  if (req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({ error: 'Origem não permitida.' });
  }

  const origin = req.get('origin');
  const referer = req.get('referer');

  // Quando Origin é null ou não existe, verifica o Referer.
  const source = (!origin || origin === 'null') ? referer : origin;

  // A proteção CSRF também valida as requisições que alteram dados.
  if (!source) {
    return next();
  }

  try {
    const sourceUrl = new URL(source);

    const allowedHosts = [
      req.get('host'),
      (req.get('x-forwarded-host') || '').split(',')[0].trim(),
      req.app.locals.siteHost
    ];

    if (process.env.SITE_URL) {
      allowedHosts.push(new URL(process.env.SITE_URL).host);
    }

    const allowed = allowedHosts
      .filter(Boolean)
      .map(host => host.toLowerCase());

    if (
      !['https:', 'http:'].includes(sourceUrl.protocol) ||
      !allowed.includes(sourceUrl.host.toLowerCase())
    ) {
      return res.status(403).json({ error: 'Origem não permitida.' });
    }

    return next();
  } catch (err) {
    return res.status(403).json({ error: 'Origem inválida.' });
  }
}

/** Token CSRF por sessão. */
function csrfToken(req) {
  if (!req.session.csrf) {
    req.session.csrf = crypto.randomBytes(24).toString('hex');
  }

  return req.session.csrf;
}

/** Valida token CSRF nas requisições que modificam dados. */
function csrfCheck(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token') || '';
  const real = req.session.csrf || '';

  const ok =
    typeof sent === 'string' &&
    sent.length === real.length &&
    real.length > 0 &&
    crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(real));

  if (!ok) {
    return res.status(403).render('public/error', {
      code: 403,
      message: 'Sessão expirada ou requisição inválida. Volte e tente novamente.',
      meta: { title: 'Acesso negado', noindex: true }
    });
  }

  return next();
}

/** Proteção de acesso administrativo com expiração por inatividade. */
function requireAdmin(req, res, next) {
  const admin = req.session.admin;
  const IDLE = 2 * 60 * 60 * 1000;

  if (!admin || Date.now() - (admin.seen || 0) > IDLE) {
    if (admin) {
      delete req.session.admin;
    }

    return res.redirect('/admin/login');
  }

  admin.seen = Date.now();
  return next();
}

const flash = (req, type, msg) => {
  (req.session.flash ||= []).push({ type, msg });
};

const takeFlash = (req) => {
  const messages = req.session && req.session.flash;

  if (messages) {
    delete req.session.flash;
    return messages;
  }

  return [];
};

module.exports = {
  sameOrigin,
  csrfToken,
  csrfCheck,
  requireAdmin,
  flash,
  takeFlash
};
