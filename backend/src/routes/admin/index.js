
'use strict';

const express = require('express');
const crypto = require('crypto');
const { clean, slugify, nowIso } = require('../../lib/util');

const AUTHORIZE_URL = 'https://www.bling.com.br/Api/v3/oauth/authorize';
const TOKEN_URL = 'https://api.bling.com.br/Api/v3/oauth/token';
const API_URL = 'https://api.bling.com.br/Api/v3';
const PAGE_SIZE = 100;
const MAX_IMAGES = 12;
const MAX_IMAGE_SIZE = 8 * 1024 * 1024;

module.exports = function blingRoutes(ctx) {
  const publicRouter = express.Router();
  const protectedRouter = express.Router();

  const { db, config, images } = ctx;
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

    return [
      iv.toString('base64'),
      cipher.getAuthTag().toString('base64'),
      encrypted.toString('base64')
    ].join('.');
  }

  function decryptToken(value) {
    const parts = String(value || '').split('.');

    if (parts.length !== 3) {
      throw new Error('Token armazenado em formato inválido.');
    }

    const key = Buffer.from(bling.tokenEncryptionKey, 'hex');
    const iv = Buffer.from(parts[0], 'base64');
    const tag = Buffer.from(parts[1], 'base64');
    const encrypted = Buffer.from(parts[2], 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final()
    ]).toString('utf8');
  }

  function basicAuthorization() {
    return Buffer.from(
      `${bling.clientId}:${bling.clientSecret}`
    ).toString('base64');
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  async function exchangeCode(code) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code
    });

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuthorization()}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: '1.0',
        'enable-jwt': '1'
      },
      body
    });

    const data = await readJson(response);

    if (!response.ok || !data.access_token || !data.refresh_token) {
      throw new Error('Não foi possível obter os tokens do Bling.');
    }

    return data;
  }

  async function refreshAccessToken(account) {
    const refreshToken = decryptToken(account.refresh_token_encrypted);

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    });

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuthorization()}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: '1.0',
        'enable-jwt': '1'
      },
      body
    });

    const data = await readJson(response);

    if (!response.ok || !data.access_token) {
      throw new Error(
        'Não foi possível renovar o acesso ao Bling. Reconecte sua conta.'
      );
    }

    const now = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + Number(data.expires_in || 21600) * 1000
    ).toISOString();

    await db.run(
      `UPDATE bling_accounts
       SET access_token_encrypted = ?,
           refresh_token_encrypted = ?,
           expires_at = ?,
           scope = ?,
           updated_at = ?
       WHERE id = 1`,
      [
        encryptToken(data.access_token),
        encryptToken(data.refresh_token || refreshToken),
        expiresAt,
        data.scope || account.scope || '',
        now
      ]
    );

    return data.access_token;
  }

  async function getAccessToken(forceRefresh = false) {
    const account = await db.get(
      `SELECT access_token_encrypted, refresh_token_encrypted,
              expires_at, scope
       FROM bling_accounts
       WHERE id = 1`
    );

    if (!account) {
      throw new Error('A conta Bling não está conectada.');
    }

    const expiresAt = new Date(account.expires_at).getTime();

    if (
      !forceRefresh &&
      Number.isFinite(expiresAt) &&
      expiresAt > Date.now() + 60000
    ) {
      return decryptToken(account.access_token_encrypted);
    }

    return refreshAccessToken(account);
  }

  async function blingRequest(url, retry = true) {
    const accessToken = await getAccessToken();

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'enable-jwt': '1'
      }
    });

    if (response.status === 401 && retry) {
      const newAccessToken = await getAccessToken(true);

      const retryResponse = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${newAccessToken}`,
          Accept: 'application/json',
          'enable-jwt': '1'
        }
      });

      const retryData = await readJson(retryResponse);

      if (!retryResponse.ok) {
        throw new Error(
          retryData.error?.description ||
          retryData.error?.message ||
          'O Bling recusou a consulta dos produtos.'
        );
      }

      return retryData;
    }

    const data = await readJson(response);

    if (!response.ok) {
      if (response.status === 403) {
        throw new Error(
          'O aplicativo não tem permissão para consultar produtos no Bling. Verifique os escopos autorizados.'
        );
      }

      if (response.status === 429) {
        throw new Error(
          'O limite de consultas do Bling foi atingido. Aguarde um pouco e tente novamente.'
        );
      }

      throw new Error(
        data.error?.description ||
        data.error?.message ||
        `Erro ao consultar o Bling (HTTP ${response.status}).`
      );
    }

    return data;
  }

  async function getProducts(page) {
    const params = new URLSearchParams({
      pagina: String(page),
      limite: String(PAGE_SIZE)
    });

    const result = await blingRequest(
      `${API_URL}/produtos?${params.toString()}`
    );

    if (Array.isArray(result.data)) return result.data;
    if (Array.isArray(result.data?.data)) return result.data.data;
    if (Array.isArray(result.data?.produtos)) return result.data.produtos;

    return [];
  }

  async function getProductDetail(blingId) {
    const result = await blingRequest(
      `${API_URL}/produtos/${encodeURIComponent(blingId)}`
    );

    return result.data || result;
  }

  async function uniqueProductSlug(base) {
    let slug = slugify(base) || `produto-${Date.now()}`;
    let number = 1;

    while (
      await db.get(
        'SELECT 1 AS found FROM products WHERE slug = ?',
        [slug]
      )
    ) {
      slug = `${slugify(base) || 'produto'}-${++number}`;
    }

    return slug;
  }

  function productStock(product) {
    const stock = product.estoque;

    let value = 0;

    if (stock && typeof stock === 'object') {
      value =
        stock.saldoVirtualTotal ??
        stock.saldoFisicoTotal ??
        stock.saldoVirtual ??
        stock.saldoFisico ??
        0;
    } else {
      value =
        stock ??
        product.saldoVirtualTotal ??
        product.saldoFisicoTotal ??
        0;
    }

    const number = Number(value);

    return Number.isFinite(number)
      ? Math.max(0, Math.floor(number))
      : 0;
  }

  function getImageUrls(product) {
    const media = product?.midia?.imagens || {};

    const internal = Array.isArray(media.internas)
      ? media.internas
      : [];

    const external = Array.isArray(media.externas)
      ? media.externas
      : [];

    const urls = [];

    for (const image of internal) {
      if (image?.link) {
        urls.push(image.link);
      } else if (image?.linkminiatura) {
        urls.push(image.linkminiatura);
      }
    }

    for (const image of external) {
      if (image?.link) {
        urls.push(image.link);
      }
    }

    if (product?.imagemUrl) urls.push(product.imagemUrl);
    if (product?.imagemurl) urls.push(product.imagemurl);

    return [
      ...new Set(
        urls
          .filter((url) => typeof url === 'string')
          .map((url) => url.trim())
          .filter(Boolean)
      )
    ].slice(0, MAX_IMAGES);
  }

  function validImageUrl(value) {
    try {
      const url = new URL(value);

      if (url.protocol !== 'https:') return false;
      if (url.username || url.password) return false;

      const host = url.hostname.toLowerCase();

      if (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      ) {
        return false;
      }

      return true;
    } catch {
      return false;
    }
  }

  async function downloadImage(url) {
    if (!validImageUrl(url)) {
      throw new Error('URL de imagem inválida ou não segura.');
    }

    const response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'image/jpeg,image/png,image/webp'
      }
    });

    if (!response.ok) {
      throw new Error(
        `Falha ao baixar imagem (HTTP ${response.status}).`
      );
    }

    const contentType = String(
      response.headers.get('content-type') || ''
    )
      .split(';')[0]
      .trim()
      .toLowerCase();

    const allowedTypes = new Set([
      'image/jpeg',
      'image/png',
      'image/webp'
    ]);

    if (!allowedTypes.has(contentType)) {
      throw new Error('Formato de imagem não suportado.');
    }

    const contentLength = Number(
      response.headers.get('content-length') || 0
    );

    if (contentLength > MAX_IMAGE_SIZE) {
      throw new Error('Imagem maior que o limite permitido.');
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    if (!buffer.length || buffer.length > MAX_IMAGE_SIZE) {
      throw new Error('Tamanho de imagem inválido.');
    }

    return buffer;
  }

  async function importProductImages(productId, blingId) {
    if (!images || typeof images.save !== 'function') {
      throw new Error(
        'Serviço de armazenamento de imagens indisponível.'
      );
    }

    const existingImages = await db.get(
      `SELECT COUNT(*) AS total
       FROM product_images
       WHERE product_id = ?`,
      [productId]
    );

    if (Number(existingImages?.total || 0) > 0) {
      return {
        imported: 0,
        failed: 0,
        alreadyHadImages: true
      };
    }

    const detail = await getProductDetail(blingId);
    const urls = getImageUrls(detail);

    if (!urls.length) {
      return {
        imported: 0,
        failed: 0,
        alreadyHadImages: false
      };
    }

    let imported = 0;
    let failed = 0;

    for (const url of urls) {
      try {
        const buffer = await downloadImage(url);
        const imagePath = await images.save(buffer);

        await db.run(
          `INSERT INTO product_images (
            product_id,
            path,
            alt,
            sort_order
          ) VALUES (?, ?, ?, ?)`,
          [
            productId,
            imagePath,
            clean(detail.nome || 'Imagem do produto', 160),
            imported
          ]
        );

        imported++;
      } catch (error) {
        failed++;

        console.error(
          '[bling] Falha ao importar imagem:',
          blingId,
          error.message
        );
      }
    }

    return {
      imported,
      failed,
      alreadyHadImages: false
    };
  }

  async function importProduct(product) {
    const blingId = Number(product.id);
    const name = clean(product.nome, 160);
    const sku = clean(product.codigo, 40) || null;
    const price = Number(product.preco);

    if (!Number.isSafeInteger(blingId) || blingId <= 0) {
      return {
        status: 'skipped',
        images: 0,
        imageFailures: 0
      };
    }

    if (name.length < 2 || !Number.isFinite(price) || price < 0) {
      return {
        status: 'skipped',
        images: 0,
        imageFailures: 0
      };
    }

    if (product.tipo && product.tipo !== 'P') {
      return {
        status: 'skipped',
        images: 0,
        imageFailures: 0
      };
    }

    let linked = await db.get(
      'SELECT id FROM products WHERE bling_product_id = ?',
      [blingId]
    );

    if (linked) {
      try {
        const result = await importProductImages(linked.id, blingId);

        return {
          status: 'existing',
          images: result.imported,
          imageFailures: result.failed
        };
      } catch (error) {
        console.error(
          '[bling] Falha ao recuperar imagens do produto existente:',
          blingId,
          error.message
        );

        return {
          status: 'existing',
          images: 0,
          imageFailures: 1
        };
      }
    }

    if (sku) {
      const skuExists = await db.get(
        'SELECT id FROM products WHERE sku = ?',
        [sku]
      );

      if (skuExists) {
        return {
          status: 'existing',
          images: 0,
          imageFailures: 0
        };
      }
    }

    const now = nowIso();
    const priceCents = Math.round(price * 100);
    const stock = productStock(product);

    const shortDescription = clean(
      product.descricaoCurta || '',
      300
    );

    const description = String(
      product.descricaoComplementar ||
      product.descricao ||
      ''
    ).trim().slice(0, 8000);

    const active = product.situacao === 'I' ? 0 : 1;

    await db.run(
      `INSERT INTO products (
        category_id,
        name,
        slug,
        sku,
        short_description,
        description,
        price_cents,
        promo_price_cents,
        stock,
        specs,
        is_active,
        is_featured,
        coupon_eligible,
        created_at,
        updated_at,
        bling_product_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        null,
        name,
        await uniqueProductSlug(name),
        sku,
        shortDescription,
        description,
        priceCents,
        null,
        stock,
        '[]',
        active,
        0,
        1,
        now,
        now,
        blingId
      ]
    );

    linked = await db.get(
      'SELECT id FROM products WHERE bling_product_id = ?',
      [blingId]
    );

    let imageResult = {
      imported: 0,
      failed: 0
    };

    if (linked) {
      try {
        imageResult = await importProductImages(linked.id, blingId);
      } catch (error) {
        console.error(
          '[bling] Falha ao importar imagens:',
          blingId,
          error.message
        );

        imageResult.failed = 1;
      }
    }

    return {
      status: 'imported',
      images: imageResult.imported,
      imageFailures: imageResult.failed
    };
  }

  async function renderBlingPage(req, res, extra = {}) {
    const account = await db.get(
      'SELECT id, expires_at, scope FROM bling_accounts WHERE id = 1'
    );

    const connected = Boolean(account);

    const page = Math.max(
      1,
      Math.min(1000, parseInt(req.query.pagina, 10) || 1)
    );

    let products = [];
    let apiError = null;

    if (connected) {
      try {
        products = await getProducts(page);
      } catch (error) {
        apiError = error.message;
      }
    }

    return res.render('admin/bling', {
      connected,
      expiresAt: account ? account.expires_at : null,
      scope: account ? account.scope : null,
      products,
      page,
      hasMore: products.length === PAGE_SIZE,
      apiError,
      ...extra
    });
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
        Date.now() + Number(tokens.expires_in || 21600) * 1000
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

      return res.redirect('/admin/bling?connected=1');
    } catch (error) {
      console.error(
        '[bling] Falha no callback OAuth:',
        error.message
      );

      return res.status(502).send(
        'Não foi possível concluir a conexão com o Bling. Verifique as configurações e tente novamente.'
      );
    }
  });

  protectedRouter.get('/bling', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      return await renderBlingPage(req, res);
    } catch (error) {
      console.error(
        '[bling] Erro ao carregar painel:',
        error.message
      );

      return res.status(500).send(
        'Erro ao carregar a integração Bling.'
      );
    }
  });

  protectedRouter.post('/bling/importar', async (req, res) => {
    res.set('Cache-Control', 'no-store');

    try {
      const page = Math.max(
        1,
        Math.min(1000, parseInt(req.body.pagina, 10) || 1)
      );

      const rawIds = req.body.product_ids;

      const selectedIds = [
        ...new Set(
          (Array.isArray(rawIds) ? rawIds : [rawIds])
            .filter(Boolean)
            .map((id) => String(id))
        )
      ];

      if (!selectedIds.length) {
        req.flash(
          'error',
          'Selecione pelo menos um produto para importar.'
        );

        return res.redirect(`/admin/bling?pagina=${page}`);
      }

      if (selectedIds.length > PAGE_SIZE) {
        req.flash(
          'error',
          'Selecione no máximo 100 produtos por vez.'
        );

        return res.redirect(`/admin/bling?pagina=${page}`);
      }

      const products = await getProducts(page);

      const selected = products.filter((product) =>
        selectedIds.includes(String(product.id))
      );

      if (!selected.length) {
        req.flash(
          'error',
          'Não foi possível localizar os produtos selecionados. Atualize a lista e tente novamente.'
        );

        return res.redirect(`/admin/bling?pagina=${page}`);
      }

      let imported = 0;
      let existing = 0;
      let skipped = 0;
      let imagesImported = 0;
      let imageFailures = 0;

      for (const product of selected) {
        try {
          const result = await importProduct(product);

          if (result.status === 'imported') imported++;
          else if (result.status === 'existing') existing++;
          else skipped++;

          imagesImported += result.images || 0;
          imageFailures += result.imageFailures || 0;
        } catch (error) {
          console.error(
            '[bling] Erro ao importar produto:',
            product.id,
            error.message
          );

          skipped++;
        }
      }

      let message =
        `Importação concluída: ${imported} importado(s), ` +
        `${existing} já existente(s), ${skipped} ignorado(s).`;

      message += ` ${imagesImported} imagem(ns) importada(s).`;

      if (imageFailures > 0) {
        message += ` ${imageFailures} imagem(ns) não puderam ser baixadas.`;
      }

      req.flash('success', message);

      return res.redirect(`/admin/bling?pagina=${page}`);
    } catch (error) {
      console.error(
        '[bling] Erro na importação:',
        error.message
      );

      req.flash(
        'error',
        error.message || 'Não foi possível importar os produtos.'
      );

      return res.redirect('/admin/bling');
    }
  });

  protectedRouter.get('/bling/connect', (req, res) => {
    if (!configReady()) {
      return res.status(503).send(
        'Configure as quatro variáveis BLING no Railway. A chave de criptografia deve ter 64 caracteres hexadecimais.'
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
