
'use strict';

const crypto = require('crypto');

/**
 * Bloqueia requisições que modificam dados quando vêm de outra origem.
 * Considera o domínio público configurado e os cabeçalhos do proxy Netlify.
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

  const allowedHosts = [
    req.get('host'),
    (req.get('x-forwarded-host') || '').split(',')[0].trim(),
    req.app.locals.siteHost
  ];

  if (process.env.SITE_URL) {
    try {
      allowedHosts.push(new URL(process.env.SITE_URL).host);
    } catch {
      return res.status(500).json({ error: 'Configuração de origem inválida.' });
    }
  }

  const allowed = allowedHosts
    .filter(Boolean)
    .map(host => host.toLowerCase());

  try {
    // Quando Origin é "null", usa o Referer para verificar a origem.
    const source = !origin || origin === 'null' ? referer : origin;

    if (!source) {
      return res.status(403).json({ error: 'Origem não identificada.' });
    }

    const sourceUrl = new URL(source);

    if (
      !['https:', 'http:'].includes(sourceUrl.protocol) ||
      !allowed.includes(sourceUrl.host.toLowerCase())
    ) {
      return res.status(403).json({ error: 'Origem não permitida.' });
    }

    return next();
  } catch {
    return res.status(403).json({ error: 'Origem inválida.' });
  }
}


  if (req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({ error: 'Origem não permitida.' });
  }

  const origin = req.get('origin');

console.log('[DEBUG ORIGIN]', {
  origin: req.get('origin'),
  host: req.get('host'),
  forwardedHost: req.get('x-forwarded-host'),
  siteHost: req.app.locals.siteHost,
  siteUrl: process.env.SITE_URL
});
  
  if (!origin) {
    return next();
  }

  try {
    const originUrl = new URL(origin);

    const allowedHosts = [
      req.get('host'),
      (req.get('x-forwarded-host') || '').split(',')[0].trim(),
      req.app.locals.siteHost
    ];

    if (process.env.SITE_URL) {
      allowedHosts.push(new URL(process.env.SITE_URL).host);
    }

    const normalizedOrigin = originUrl.host.toLowerCase();

    const validOrigin =
      originUrl.protocol === 'https:' &&
      allowedHosts
        .filter(Boolean)
        .some(host => host.toLowerCase() === normalizedOrigin);

    if (!validOrigin) {
      return res.status(403).json({ error: 'Origem não permitida.' });
    }

    return next();
  } catch {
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
    if (admin) delete req.session.admin;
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
