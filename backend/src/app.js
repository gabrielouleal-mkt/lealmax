
'use strict';

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const session = require('express-session');

const SqlSessionStore = require('./middleware/session-store');
const {
  sameOrigin,
  takeFlash,
  flash,
  csrfToken
} = require('./middleware/security');
const util = require('./lib/util');

function createApp({ db, config }) {
  const app = express();
  const settings = require('./repositories/settings')(db);
  const catalog = require('./repositories/catalog')(db);
  const images = require('./services/images')(config);
  const auth = require('./services/auth')({ db, config });
  const cart = require('./services/cart')({ db, catalog });
  const orders = require('./services/orders')({ db, settings });
  const ctx = { db, config, settings, catalog, images, cart, orders, auth };

  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.engine('ejs', require('ejs').__express);
  app.set('view engine', 'ejs');
  app.locals.siteHost = new URL(config.siteUrl).host;
  app.set('views', path.join(config.ROOT, 'frontend', 'views'));

  const directives = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'"],
    styleSrc: ["'self'"],
    imgSrc: ["'self'", 'data:', ...(config.supabase.url ? [config.supabase.url] : [])],
    fontSrc: ["'self'"],
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"],
  };

  if (config.isProd) directives.upgradeInsecureRequests = [];

  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  }));

  if (!config.isNetlify) app.use(compression());

  // Arquivos estáticos (frontend), uploads (volume persistente) e fonte local
  app.use('/assets', express.static(path.join(config.ROOT, 'frontend', 'public'), {
    maxAge: config.isProd ? '7d' : 0,
  }));

  app.use('/fonts', express.static(path.join(config.ROOT, 'frontend', 'public', 'fonts'), {
    maxAge: '365d',
    immutable: true,
  }));

  if (!config.useSupabaseStorage) {
    app.use('/uploads', express.static(config.uploadDir, {
      maxAge: '30d',
      immutable: true,
      index: false,
      dotfiles: 'ignore',
    }));
  }

  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use(sameOrigin);

  app.use(session({
    name: 'lm.sid',
    secret: config.sessionSecret,
    store: new SqlSessionStore(db),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd ? 'auto' : false,
      maxAge: 7 * 864e5,
    },
  }));

  // Variáveis e helpers disponíveis em todas as views
  app.use(async (req, res, next) => {
    try {
      res.locals.settings = await settings.all();
      res.locals.siteUrl = config.siteUrl;
      res.locals.abs = (p) => (/^https?:\/\//.test(p) ? p : config.siteUrl + p);
      res.locals.currentPath = req.path;
      res.locals.flashes = takeFlash(req);
      res.locals.csrfToken = csrfToken(req);
      res.locals.brl = util.brl;
      res.locals.formatPhone = util.formatPhone;
      res.locals.fmtDate = util.fmtDate;
      res.locals.fmtDay = util.fmtDay;
      res.locals.centsToInput = util.centsToInput;
      res.locals.thumb = images.thumb;
      res.locals.discountPct = (p) => Math.round((1 - p.eff_price_cents / p.price_cents) * 100);
      req.flash = (t, m) => flash(req, t, m);
      next();
    } catch (e) {
      next(e);
    }
  });

  app.use('/admin', require('./routes/admin')(ctx));
  app.use('/api', require('./routes/api')(ctx));
  app.use('/', require('./routes/public')(ctx));

  app.use((req, res) => res.status(404).render('public/error', {
    code: 404,
    message: 'Não encontramos esta página.',
    meta: { title: 'Página não encontrada', noindex: true },
    tree: [],
  }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.userFacing ? 400 : 500);

    if (status >= 500) console.error('[erro]', err);

    if (req.path.startsWith('/api/')) {
      return res.status(status).json({
        error: err.userFacing || status < 500
          ? err.message
          : 'Erro interno. Tente novamente.',
        field: err.field,
      });
    }

    res.status(status).render('public/error', {
      code: status,
      message: status < 500
        ? err.message
        : 'Algo deu errado. Tente novamente em instantes.',
      meta: { title: 'Erro', noindex: true },
      tree: [],
    });
  });

  return app;
}

module.exports = { createApp };
