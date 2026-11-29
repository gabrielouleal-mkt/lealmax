'use strict';
const express = require('express');
const { csrfToken, csrfCheck, requireAdmin } = require('../../middleware/security');

module.exports = function adminRoutes(ctx) {
  const r = express.Router();
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.locals.admin = req.session.admin || null;
    res.locals.csrfToken = csrfToken(req);
    res.locals.meta = { noindex: true };
    res.locals.statusLabel = { pending: 'Pendente', confirmed: 'Confirmado', shipped: 'Enviado', completed: 'Concluído', cancelled: 'Cancelado' };
    res.locals.usageLabel = { reserved: 'Reservado', confirmed: 'Definitivo', cancelled: 'Liberado' };
    // formulários multipart têm o CSRF verificado depois do multer, na própria rota
    if (req.is('multipart/form-data')) return next();
    csrfCheck(req, res, next);
  });
  r.use(require('./core').public(ctx));            // login/logout (sem autenticação)
  r.use(requireAdmin);
  r.use(require('./core').protected(ctx));         // dashboard, configurações, conta
  r.use(require('./catalog')(ctx));                // produtos, categorias, banners
  r.use(require('./sales')(ctx));                  // pedidos, cupons, avaliações
  r.use((req, res) => res.status(404).render('admin/error', { message: 'Página não encontrada.' }));
  return r;
};
