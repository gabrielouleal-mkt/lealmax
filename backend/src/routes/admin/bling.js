
'use strict';

const express = require('express');
const crypto = require('crypto');

const AUTHORIZE_URL = 'https://www.bling.com.br/Api/v3/oauth/authorize';
const TOKEN_URL = 'https://api.bling.com.br/Api/v3/oauth/token';

module.exports = function blingRoutes(ctx) {
  const publicRouter = express.Router();
  const protectedRouter = express.Router();

  const { db, config } = ctx;
  const bling = config.bling;

  function configReady() {
    return Boolean(
      bling &&
      bling.clientId &&
      bling.clientSecret &&
      bling.redirectUri &&
      /^[a-fA-F0-9]{64}$/.test(bling.tokenEncryptionKey || '')
    );
  }

  function encryptToken(value) {
    const key = Buffer.from(bling.tokenEncryptionKey, 'hex');
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final()
    ]);

    const tag = cipher.getAuthTag();

    return [
      iv.toString('base64'),
      tag.toString('base64'),
      encrypted.toString('base64')
    ].join('.');
  }

  async function exchangeCode(code) {
    const credentials = Buffer.from(
      `${bling.clientId}:${bling.clientSecret}`
    ).toString('base64');

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code
    });

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: '1.0',
        'enable-jwt': '1'
      },
      body
    });

    const data = await response.json();

    if (!response.ok || !data.access_token || !data.refresh_token) {
      throw new Error('Não foi possível obter os tokens do Bling.');
    }

    return data;
  }

  publicRouter.get('/bling/callback', async (req, res) => {
    try {
      const expectedState = req.session.blingOAuthState;
      const expiresAt = req.session.blingOAuthStateExpires;

      delete req.session.blingOAuthState;
      delete req.session.blingOAuthStateExpires;

      if (!expectedState || !expiresAt || Date.now() > expiresAt) {
        return res.status(400).send(
          'Autorização expirada. Volte ao painel e tente novamente.'
        );
      }

      if (!req.session.admin) {
        return res.status(403).send(
          'Sessão administrativa não encontrada. Entre novamente.'
        );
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
        return res.status(400).send(
          'O Bling não autorizou a conexão.'
        );
      }

      const code = String(req.query.code || '');

      if (!code || code.length > 2048) {
        return res.status(400).send(
          'Código de autorização inválido.'
        );
      }

      if (!configReady()) {
        return res.status(503).send(
          'Configuração do Bling incompleta no servidor.'
        );
      }

      const tokens = await exchangeCode(code);

      const now = new Date().toISOString();
      const expiresAtToken = new Date(
        Date.now() + Number(tokens.expires_in) * 1000
      ).toISOString();

      await db.run(
        `INSERT INTO bling_accounts (
          id,
          access_token_encrypted,
          refresh_token_encrypted,
          expires_at,
          scope,
          created_at,
          updated_at
        ) VALUES (1, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          access_token_encrypted = excluded.access_token_encrypted,
          refresh_token_encrypted = excluded.refresh_token_encrypted,
          expires_at = excluded.expires_at,
          scope = excluded.scope,
          updated_at = excluded.updated_at`,
        [
          encryptToken(tokens.access_token),
          encryptToken(tokens.refresh_token),
          expiresAtToken,
          tokens.scope || '',
          now,
          now
        ]
      );

      return res.redirect(
        '/admin/bling?connected=1'
      );
    } catch (error) {
      console.error('[bling] Falha no callback OAuth:', error.message);

      return res.status(502).send(
        'Não foi possível concluir a conexão com o Bling. Verifique as configurações e tente novamente.'
      );
    }
  });

  protectedRouter.get('/bling', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const account = await db.get(
        'SELECT id, expires_at, scope FROM bling_accounts WHERE id = 1'
      );

      return res.json({
        connected: Boolean(account),
        expiresAt: account ? account.expires_at : null,
        scope: account ? account.scope : null,
        message: req.query.connected === '1'
          ? 'Bling conectado com sucesso.'
          : null
      });
    } catch (error) {
      console.error('[bling] Erro ao consultar conexão:', error.message);
      return res.status(500).send('Erro ao consultar conexão.');
    }
  });

  protectedRouter.get('/bling/connect', (req, res) => {
    if (!configReady()) {
      return res.status(503).send(
        'Configure as quatro variáveis BLING no Netlify. A chave de criptografia deve ter 64 caracteres hexadecimais.'
      );
    }

    const state = crypto.randomBytes(32).toString('hex');

    req.session.blingOAuthState = state;
    req.session.blingOAuthStateExpires = Date.now() + 10 * 60 * 1000;

    req.session.save((error) => {
      if (error) {
        return res.status(500).send(
          'Não foi possível iniciar a autorização.'
        );
      }

      const params = new URLSearchParams({
        response_type: 'code',
        client_id: bling.clientId,
        state
      });

      return res.redirect(
        `${AUTHORIZE_URL}?${params.toString()}`
      );
    });
  });

  return {
    public: publicRouter,
    protected: protectedRouter
  };
};
