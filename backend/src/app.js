
'use strict';

const express = require('express');
const { requireAdmin } = require('../../middleware/security');

module.exports = function adminRoutes(ctx) {
  const r = express.Router();

  const core = require('./core');
  const bling = require('./bling')(ctx);

  // Rotas públicas: login e callback OAuth do Bling.
  r.use(core.public(ctx));
  r.use(bling.public);

  // Exige autenticação administrativa nas rotas seguintes.
  r.use(requireAdmin);

  // Rotas protegidas.
  r.use(core.protected(ctx));
  r.use(bling.protected);
  r.use(require('./catalog')(ctx));
  r.use(require('./sales')(ctx));

  return r;
};
