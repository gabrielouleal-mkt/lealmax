
'use strict';

const express = require('express');
const { sameOrigin, requireAdmin } = require('../../middleware/security');

module.exports = function adminRoutes(ctx) {
  const r = express.Router();

  const core = require('./core');
  const bling = require('./bling')(ctx);

  // Proteção contra requisições de outras origens.
  r.use(sameOrigin);

  // Rotas públicas: login e callback OAuth do Bling.
  r.use(core.public(ctx));
  r.use(bling.public);

  // A partir daqui, exige autenticação administrativa.
  r.use(requireAdmin);

  // Rotas protegidas.
  r.use(core.protected(ctx));
  r.use(bling.protected);
  r.use(require('./catalog')(ctx));
  r.use(require('./sales')(ctx));

  return r;
};
