'use strict';
const crypto = require('crypto');


function sameOrigin(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  if (req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({ error: 'Origem não permitida.' });
  }

  const origin = req.get('origin');

  if (origin) {
    try {
      const originUrl = new URL(origin);
      const allowed = [
        req.get('host'),
        (req.get('x-forwarded-host') || '').split(',')[0].trim(),
        req.app.locals.siteHost,
        ...(process.env.SITE_URL ? [new URL(process.env.SITE_URL).host] : [])
      ].filter(Boolean);

      if (
        originUrl.protocol !== 'https:' ||
        !allowed.some(host => host.toLowerCase() === originUrl.host.toLowerCase())
      ) {
        return res.status(403).json({ error: 'Origem não permitida.' });
      }
    } catch {
      return res.status(403).json({ error: 'Origem inválida.' });
    }
  }

  next();
}
