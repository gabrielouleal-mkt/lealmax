
'use strict';

const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const { wrap, clean, nowIso, normalizePhone, isTrue, safeUrl } = require('../../lib/util');
const { csrfCheck } = require('../../middleware/security');

function publicPart({ auth }) {
  const r = express.Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    keyGenerator: (req) => {
      const ip = req.get('x-nf-client-connection-ip') || req.ip;
      return ip ? ipKeyGenerator(ip) : 'unknown';
    },
    handler: (req, res) =>
      res.status(429).render('admin/login', {
        error: 'Muitas tentativas. Aguarde 15 minutos.',
        email: ''
      })
  });

  r.get('/login', (req, res) =>
    res.render('admin/login', { error: null, email: '' })
  );

  r.post('/login', loginLimiter, csrfCheck, wrap(async (req, res) => {
    const email = clean(req.body.email, 120).toLowerCase();
    const result = await auth.login(email, String(req.body.password || ''));

    if (!result.ok) {
      return res.status(401).render('admin/login', {
        error: result.error,
        email
      });
    }

    const u = result.user;

    req.session.regenerate((err) => {
      if (err) throw err;

      req.session.admin = {
        id: u.id,
        email: u.email,
        name: u.name,
        seen: Date.now()
      };

      req.session.save(() => res.redirect('/admin'));
    });
  }));

  r.post('/logout', (req, res) =>
    req.session.destroy(() => {
      res.clearCookie('lm.sid');
      res.redirect('/admin/login');
    })
  );

  return r;
}

function protectedPart({ db, settings, images, config, auth }) {
  const r = express.Router();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 6 * 1024 * 1024, files: 1 },
    fileFilter: (req, f, cb) => {
      const ok = images.ALLOWED.has(f.mimetype);
      if (!ok) req.badFormat = true;
      cb(null, ok);
    }
  });

  r.get('/', wrap(async (req, res) => {
    const th = parseInt((await settings.all()).low_stock_threshold, 10) || 5;
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const [o, rev, month, prod, low, usage, top, recent, pendingReviews] = await Promise.all([
      db.get(`SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) AS pending, COALESCE(SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END),0) AS completed, COALESCE(SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END),0) AS cancelled FROM orders`),
      db.get("SELECT COALESCE(SUM(total_cents),0) AS total, COUNT(*) AS n FROM orders WHERE status IN ('confirmed','shipped','completed')"),
      db.get("SELECT COALESCE(SUM(total_cents),0) AS total, COUNT(*) AS n FROM orders WHERE status IN ('confirmed','shipped','completed') AND created_at >= ?", [monthStart.toISOString()]),
      db.get('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_active=1 THEN 1 ELSE 0 END),0) AS active FROM products'),
      db.all('SELECT id, name, sku, stock FROM products WHERE is_active = 1 AND stock <= ? ORDER BY stock, name LIMIT 8', [th]),
      db.all('SELECT status, COUNT(*) AS n, COALESCE(SUM(discount_cents),0) AS cents FROM coupon_usages GROUP BY status'),
      db.all(`SELECT oi.name, SUM(oi.quantity) AS qty FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status IN ('confirmed','shipped','completed') GROUP BY oi.name ORDER BY qty DESC LIMIT 5`),
      db.all('SELECT id, code, customer_name, total_cents, status, created_at FROM orders ORDER BY created_at DESC LIMIT 6'),
      db.get("SELECT COUNT(*) AS n FROM reviews WHERE status = 'pending'")
    ]);

    const u = Object.fromEntries(usage.map((x) => [x.status, x]));

    res.render('admin/dashboard', {
      o,
      rev,
      month,
      prod,
      low,
      th,
      u,
      top,
      recent,
      pendingReviews: pendingReviews.n,
      avg: rev.n ? Math.round(rev.total / rev.n) : 0
    });
  }));

  r.get('/configuracoes', (req, res) =>
    res.render('admin/settings', { errors: [] })
  );

  r.post('/configuracoes',
    (req, res, next) =>
      upload.single('logo')(req, res, (err) => {
        req.uploadError = err ? 'Logotipo acima de 6 MB.' : null;
        next();
      }),
    csrfCheck,
    wrap(async (req, res) => {
      const b = req.body;
      const errors = [];
      const wa = normalizePhone(b.whatsapp);

      if (!wa) {
        errors.push('WhatsApp inválido. Use o formato com DDD, por exemplo (45) 98404-1115.');
      }

      const partnerUrl = safeUrl(b.partner_url);

      if (b.partner_url && !/^https?:\/\//.test(partnerUrl)) {
        errors.push('O endereço da LEAL ESSENCE deve começar com http:// ou https://.');
      }

      let insta = clean(b.instagram, 200);

      if (insta && !/^https?:\/\//i.test(insta)) {
        insta = `https://instagram.com/${insta.replace(/^@/, '')}`;
      }

      if (insta && !safeUrl(insta)) {
        errors.push('Instagram inválido.');
      }

      if (req.uploadError) errors.push(req.uploadError);
      if (req.badFormat) errors.push('Logotipo: use JPG, PNG ou WebP.');

      if (clean(b.store_name, 60).length < 2) {
        errors.push('Informe o nome da loja.');
      }

      let logo = null;

      if (!errors.length && req.file) {
        try {
          logo = await images.save(req.file.buffer, { maxWidth: 600 });
        } catch {
          errors.push('Não foi possível processar o logotipo.');
        }
      }

      if (errors.length) {
        return res.status(422).render('admin/settings', {
          errors,
          settings: { ...res.locals.settings, ...b }
        });
      }

      const cur = await settings.all();

      const data = {
        store_name: clean(b.store_name, 60),
        slogan: clean(b.slogan, 120),
        whatsapp: wa,
        instagram: insta,
        contact_email: clean(b.contact_email, 120),
        about: clean(b.about, 3000),
        seo_description: clean(b.seo_description, 300),
        privacy_text: String(b.privacy_text || '').slice(0, 20000),
        partner_enabled: isTrue(b.partner_enabled) ? '1' : '0',
        partner_url: partnerUrl,
        low_stock_threshold: String(Math.max(0, parseInt(b.low_stock_threshold, 10) || 5))
      };

      if (isTrue(b.remove_logo)) {
        await images.remove(cur.logo_path);
        data.logo_path = '';
      }

      if (logo) {
        await images.remove(cur.logo_path);
        data.logo_path = logo;
      }

      await settings.setMany(data);

      req.flash('success', 'Configurações salvas. O site público já reflete as alterações.');
      res.redirect('/admin/configuracoes');
    })
  );

  r.get('/conta', (req, res) =>
    res.render('admin/account', { error: null, mode: auth.mode })
  );

  r.post('/conta', wrap(async (req, res) => {
    if (auth.mode !== 'local') return res.redirect('/admin/conta');

    const { current, next, confirm } = req.body;

    const err = String(next || '').length < 10
      ? 'A nova senha deve ter ao menos 10 caracteres.'
      : next !== confirm
        ? 'A confirmação não confere.'
        : await auth.changePassword(req.session.admin.id, current, next);

    if (err) {
      return res.status(422).render('admin/account', {
        error: err,
        mode: auth.mode
      });
    }

    req.flash('success', 'Senha alterada.');
    res.redirect('/admin/conta');
  }));

  return r;
}

module.exports = {
  public: publicPart,
  protected: protectedPart
};
