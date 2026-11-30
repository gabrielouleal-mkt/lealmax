
'use strict';

const express = require('express');
const crypto = require('crypto');

const AUTHORIZE_URL = 'https://www.bling.com.br/Api/v3/oauth/authorize';

module.exports = function blingRoutes(ctx) {
  const publicRouter = express.Router();
  const protectedRouter = express.Router();

  const { db, config } = ctx;
  const { bling } = config;

  function configReady() {
    return Boolean(
      bling &&
      bling.clientId &&
      bling.clientSecret &&
      bling.redirectUri &&
      bling.tokenEncryptionKey
    );
  }

  publicRouter.get('/bling/callback', async (req, res, next) => {
    try {
      const expectedState = req.session.blingOAuthState;
      const expiresAt = req.session.blingOAuthStateExpires;

      delete req.session.blingOAuthState;
      delete req.session.blingOAuthStateExpires;

      if (!expectedState || !expiresAt || Date.now() > expiresAt) {
        return res.status(400).send('Autorização expirada. Volte ao painel e tente novamente.');
      }

      if (!req.session.admin) {
        return res.status(403).send('Sessão administrativa não encontrada. Entre novamente no painel.');
      }

      const receivedState = String(req.query.state || '');
      const validState =
        receivedState.length === expectedState.length &&
        crypto.timingSafeEqual(
          Buffer.from(receivedState),
          Buffer.from(expectedState)
        );

      if (!validState) {
        return res.status(403).send('Estado OAuth inválido.');
      }

      if (req.query.error) {
        return res.status(400).send('O Bling não autorizou a conexão.');
      }

      if (!req.query.code) {
        return res.status(400).send('Código de autorização não recebido.');
      }

      return res.status(501).send(
        'Callback recebido. A troca segura do código por tokens será ativada na próxima etapa.'
      );
    } catch (error) {
      next(error);
    }
  });

  protectedRouter.get('/bling', (req, res) => {
    res.set('Cache-Control', 'no-store');

    if (!configReady()) {
      return res.status(503).send(
        'Configure as variáveis BLING_CLIENT_ID, BLING_CLIENT_SECRET, BLING_REDIRECT_URI e BLING_TOKEN_ENCRYPTION_KEY no Netlify.'
      );
    }

    return res.send('Integração Bling preparada. A autorização será ativada na próxima etapa.');
  });

  protectedRouter.get('/bling/connect', (req, res) => {
    if (!configReady()) {
      return res.status(503).send('Configuração do Bling incompleta no Netlify.');
    }

    const state = crypto.randomBytes(32).toString('hex');

    req.session.blingOAuthState = state;
    req.session.blingOAuthStateExpires = Date.now() + 10 * 60 * 1000;

    req.session.save((error) => {
      if (error) return res.status(500).send('Não foi possível salvar a sessão OAuth.');

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: bling.clientId,
        state,
        redirect_uri: bling.redirectUri
      });

      return res.redirect(`${AUTHORIZE_URL}?${params.toString()}`);
    });
  });

  return {
    public: publicRouter,
    protected: protectedRouter
  };
};
