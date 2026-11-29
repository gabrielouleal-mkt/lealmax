'use strict';
// Teste de ponta a ponta com banco temporário.
//   npm test                 -> SQLite + login local
//   TEST_PG=postgres://usuario:senha@127.0.0.1:5432/postgres npm test   -> PostgreSQL + Supabase simulado (login e Storage)
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), http = require('http');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-'));
process.env.UPLOAD_DIR = `${tmp}/up`; process.env.ADMIN_EMAIL = 'admin@teste.com'; process.env.ADMIN_PASSWORD = 'senha-forte-123'; process.env.NODE_ENV = 'test';
const PG = process.env.TEST_PG;
const store = new Map(); let fake;

async function setupMode() {
  if (!PG) { process.env.DATABASE_URL = `file:${tmp}/t.db`; return; }
  // Supabase simulado: Auth (senha) e Storage (objetos)
  fake = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const body = Buffer.concat(chunks); const u = new URL(req.url, 'http://x');
      const send = (code, obj, type = 'application/json') => { res.writeHead(code, { 'content-type': type }); res.end(typeof obj === 'string' || Buffer.isBuffer(obj) ? obj : JSON.stringify(obj)); };
      if (!req.headers.apikey && !u.pathname.includes('/object/public/')) return send(401, { error: 'sem apikey' }); // leitura pública não exige chave
      if (u.pathname === '/auth/v1/token') {
        const j = JSON.parse(body.toString());
        return j.email === 'admin@teste.com' && j.password === 'senha-forte-123' ? send(200, { access_token: 'x', user: { id: 'u-1', email: j.email, email_confirmed_at: '2026-01-01T00:00:00Z' } }) : send(400, { error: 'invalid_credentials' });
      }
      let m;
      if (req.method === 'POST' && (m = u.pathname.match(/^\/storage\/v1\/object\/produtos\/(.+)$/))) { store.set(m[1], body); return send(200, { Key: m[1] }); }
      if (req.method === 'DELETE' && u.pathname === '/storage/v1/object/produtos') { JSON.parse(body.toString()).prefixes.forEach((n) => store.delete(n)); return send(200, []); }
      if (req.method === 'GET' && (m = u.pathname.match(/^\/storage\/v1\/object\/public\/produtos\/(.+)$/))) return store.has(m[1]) ? send(200, store.get(m[1]), 'image/webp') : send(404, {});
      send(404, { error: 'rota desconhecida ' + u.pathname });
    });
  });
  await new Promise((r) => fake.listen(0, r));
  Object.assign(process.env, { SUPABASE_URL: `http://127.0.0.1:${fake.address().port}`, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', SUPABASE_SECRET_KEY: 'sb_secret_test', ADMIN_EMAILS: 'admin@teste.com', PG_POOL_MAX: '6' });
  const { Client: PgClient } = require('pg'); const name = 'lm_' + Date.now();
  const admin = new PgClient({ connectionString: PG }); await admin.connect(); await admin.query(`CREATE DATABASE ${name}`); await admin.end();
  process.env.DATABASE_URL = PG.replace(/\/[^/]*$/, '/' + name);
}

class Client { // cliente HTTP com jar de cookies
  constructor(base) { this.base = base; this.cookie = ''; }
  async req(method, url, { json, form, headers = {} } = {}) {
    const h = { ...headers, cookie: this.cookie };
    let body;
    if (json) { h['content-type'] = 'application/json'; body = JSON.stringify(json); }
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    const raw = await fetch(this.base + url, { method, headers: h, body, redirect: 'manual' });
    const text = await raw.text(); // como um navegador: espera o fim da resposta (a sessão já foi gravada)
    const r = { status: raw.status, headers: raw.headers, text: async () => text, json: async () => JSON.parse(text) };
    (raw.headers.getSetCookie?.() || []).forEach((c) => { const [kv] = c.split(';'); const [k] = kv.split('='); this.cookie = this.cookie.split('; ').filter((x) => x && !x.startsWith(k + '=')).concat(kv).join('; '); });
    return r;
  }
}
let ok = 0; const t = async (name, fn) => { try { await fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } };

(async () => {
  await setupMode();
  const config = require('../backend/src/config');
  const { connect } = require('../database'); const { migrate } = require('../database/migrate'); const { seed } = require('../database/seed');
  const { createApp } = require('../backend/src/app');
  console.log('modo:', PG ? 'PostgreSQL + Supabase simulado' : 'SQLite local');
  const db = connect(config.databaseUrl); await migrate(db);
  const settings = require('../backend/src/repositories/settings')(db); await seed(db, config, settings);
  const server = createApp({ db, config }).listen(0); const base = `http://127.0.0.1:${server.address().port}`;
  const now = new Date().toISOString();
  const cat = (await db.get('SELECT id FROM categories LIMIT 1')).id;
  const mk = async (name, slug, price, promo, stock) => db.insert('INSERT INTO products(category_id,name,slug,sku,price_cents,promo_price_cents,stock,created_at,updated_at,is_featured) VALUES (?,?,?,?,?,?,?,?,?,1)', [cat, name, slug, slug.toUpperCase(), price, promo, stock, now, now]);
  const p1 = await mk('Fone Bluetooth', 'fone-bluetooth', 10000, 8000, 10), p2 = await mk('Luminária', 'luminaria', 5000, null, 1);
  console.log('LEAL MAX smoke');

  await t('páginas públicas respondem 200', async () => {
    for (const u of ['/', '/loja', '/loja?q=fone&min=10&max=200&disp=1', `/categoria/${(await db.get('SELECT slug FROM categories LIMIT 1')).slug}`, '/produto/fone-bluetooth', '/carrinho', '/sobre', '/privacidade', '/sitemap.xml', '/robots.txt', '/admin/login']) {
      const r = await new Client(base).req('GET', u); assert.strictEqual(r.status, 200, u + ' => ' + r.status);
    }
    assert.strictEqual((await new Client(base).req('GET', '/produto/nao-existe')).status, 404);
  });
  await t('admin exige login e rejeita senha errada', async () => {
    const c = new Client(base);
    assert.strictEqual((await c.req('GET', '/admin/produtos')).status, 302);
    const page = await (await c.req('GET', '/admin/login')).text(); const csrf = page.match(/name="_csrf" value="(\w+)"/)[1];
    assert.strictEqual((await c.req('POST', '/admin/login', { form: { _csrf: csrf, email: 'admin@teste.com', password: 'errada' } })).status, 401);
    assert.strictEqual((await c.req('POST', '/admin/login', { form: { email: 'admin@teste.com', password: 'senha-forte-123' } })).status, 403, 'sem CSRF deve falhar');
  });
  let admin;
  const tokenOf = async (c, u) => (await (await c.req('GET', u)).text()).match(/name="_csrf" value="(\w+)"/)[1];
  await t('login admin e páginas do painel', async () => {
    admin = new Client(base);
    const csrf = (await (await admin.req('GET', '/admin/login')).text()).match(/name="_csrf" value="(\w+)"/)[1];
    const r = await admin.req('POST', '/admin/login', { form: { _csrf: csrf, email: 'admin@teste.com', password: 'senha-forte-123' } });
    assert.strictEqual(r.status, 302);
    for (const u of ['/admin', '/admin/produtos', '/admin/produtos/novo', `/admin/produtos/${p1}`, '/admin/categorias', '/admin/banners', '/admin/pedidos', '/admin/cupons', '/admin/cupons/novo', '/admin/avaliacoes', '/admin/configuracoes', '/admin/conta']) {
      const x = await admin.req('GET', u); assert.strictEqual(x.status, 200, u + ' => ' + x.status);
    }
  });
  await t('seção LEAL ESSENCE: aparece, é configurável e some ao desativar pelo painel', async () => {
    let html = await (await new Client(base).req('GET', '/')).text();
    assert(html.includes('Procurando perfumes?') && html.includes('CONHECER LEAL ESSENCE') && html.includes('https://lealessence.netlify.app/'));
    const save = async (extra) => { const csrf = await tokenOf(admin, '/admin/configuracoes'); return admin.req('POST', '/admin/configuracoes', { form: { _csrf: csrf, store_name: 'LEAL MAX', slogan: 'S', whatsapp: '(45) 98404-1115', partner_url: 'https://lealessence.netlify.app/', low_stock_threshold: '5', about: 'x', privacy_text: 'y', ...extra } }); };
    assert.strictEqual((await save({})).status, 302);
    html = await (await new Client(base).req('GET', '/')).text(); assert(!html.includes('Procurando perfumes?'), 'desativada');
    await save({ partner_enabled: 'on' });
    html = await (await new Client(base).req('GET', '/')).text(); assert(html.includes('Procurando perfumes?'));
  });
  await t('admin cria produto pelo formulário (validação backend)', async () => {
    const csrf = await tokenOf(admin, '/admin/produtos/novo');
    const bad = await admin.req('POST', '/admin/produtos', { form: { _csrf: csrf, name: 'X', price: 'abc', promo_price: '', stock: '1' } });
    assert.strictEqual(bad.status, 422);
  });
  await t('imagens: upload pelo painel é otimizado e vai ao armazenamento (Supabase Storage / disco)', async () => {
    const sharp = require('sharp'); const png = await sharp({ create: { width: 900, height: 700, channels: 3, background: '#6b1b35' } }).png().toBuffer();
    const csrf = await tokenOf(admin, '/admin/produtos/novo');
    const fd = new FormData(); Object.entries({ _csrf: csrf, name: 'Caixa de Som', price: '199,90', stock: '3', is_active: 'on' }).forEach(([k, v]) => fd.append(k, v));
    fd.append('images', new Blob([png], { type: 'image/png' }), 'a.png'); fd.append('images', new Blob(['nao sou imagem'], { type: 'image/png' }), 'b.png');
    const r = await fetch(base + '/admin/produtos', { method: 'POST', headers: { cookie: admin.cookie }, body: fd, redirect: 'manual' });
    assert.strictEqual(r.status, 302, 'status ' + r.status);
    const imgs = await db.all('SELECT path FROM product_images'); assert.strictEqual(imgs.length, 1, 'só a imagem válida entra');
    if (PG) { assert(imgs[0].path.startsWith(process.env.SUPABASE_URL + '/storage/v1/object/public/produtos/'), imgs[0].path); assert.strictEqual(store.size, 2, 'bucket tem ' + store.size + ' ' + [...store.keys()]); }
    const html = await (await new Client(base).req('GET', '/produto/caixa-de-som')).text();
    assert(html.includes(imgs[0].path) && html.includes('application/ld+json'));
    assert((await (await new Client(base).req('GET', '/loja')).text()).includes('-sm.webp'), 'card usa a miniatura');
    const file = await fetch(imgs[0].path.startsWith('http') ? imgs[0].path : base + imgs[0].path); assert.strictEqual(file.status, 200);
    const pid = (await db.get("SELECT id FROM products WHERE slug = 'caixa-de-som'")).id; const iid = (await db.get('SELECT id FROM product_images')).id;
    const c2 = await tokenOf(admin, `/admin/produtos/${pid}`);
    await admin.req('POST', `/admin/produtos/${pid}/imagens/${iid}/excluir`, { form: { _csrf: c2 } });
    if (PG) assert.strictEqual(store.size, 0, 'restaram ' + [...store.keys()]);
    await admin.req('POST', `/admin/produtos/${pid}/excluir`, { form: { _csrf: await tokenOf(admin, `/admin/produtos/${pid}`) } });
  });
  const cust = new Client(base);
  const post = (c, u, j) => c.req('POST', u, { json: j, headers: { 'x-requested-with': 'fetch' } });
  await t('carrinho: adicionar, limite de estoque, preço vindo do banco', async () => {
    let r = await (await post(cust, '/api/cart/add', { productId: p1, quantity: 2 })).json();
    assert.strictEqual(r.subtotalCents, 16000);
    assert.strictEqual((await post(cust, '/api/cart/add', { productId: p2, quantity: 2 })).status, 409);
    r = await (await post(cust, '/api/cart/add', { productId: p2, quantity: 1 })).json(); assert.strictEqual(r.subtotalCents, 21000);
  });
  await t('cupom NATAL10: 10% e mensagem para código inválido', async () => {
    const r = await (await post(cust, '/api/cart/coupon', { code: 'natal10', phone: '' })).json();
    assert.strictEqual(r.discountCents, 2100); assert.strictEqual(r.totalCents, 18900);
    const bad = await (await post(new Client(base), '/api/cart/coupon', { code: 'NAOEXISTE' })).json(); assert.strictEqual(bad.coupon, null);
  });
  let order;
  await t('checkout grava pedido, reserva cupom e devolve link do WhatsApp', async () => {
    const r = await post(cust, '/api/checkout', { name: 'Maria Silva', phone: '(45) 99999-1234', delivery: 'combinar', consent: '1' });
    assert.strictEqual(r.status, 200); const j = await r.json();
    assert(j.whatsappUrl.startsWith('https://wa.me/5545984041115?text=')); const msg = decodeURIComponent(j.whatsappUrl.split('text=')[1]);
    assert(msg.includes('Maria Silva') && msg.includes('NATAL10') && msg.includes('Fone Bluetooth') && msg.includes('Total'));
    order = await db.get('SELECT * FROM orders WHERE code = ?', [j.code]);
    assert.strictEqual(order.total_cents, 18900); assert.strictEqual(order.status, 'pending');
    assert.strictEqual((await db.get('SELECT status FROM coupon_usages WHERE order_id = ?', [order.id])).status, 'reserved');
    assert.strictEqual((await db.get('SELECT stock FROM products WHERE id = ?', [p2])).stock, 0);
  });
  await t('mesmo telefone não reutiliza NATAL10 (formatos diferentes)', async () => {
    const c = new Client(base); await post(c, '/api/cart/add', { productId: p1, quantity: 1 });
    await post(c, '/api/cart/coupon', { code: 'NATAL10', phone: '' });
    const q = await (await post(c, '/api/cart', { phone: '+55 45 9 9999-1234' })).json(); assert(/já foi utilizado/.test(q.couponError), q.couponError);
    const r = await post(c, '/api/checkout', { name: 'Outra', phone: '45999991234', delivery: 'combinar', consent: '1' });
    assert.strictEqual(r.status, 409); assert(/já foi utilizado/.test((await r.json()).error));
  });
  await t('concorrência: 8 pedidos simultâneos do mesmo telefone, só 1 usa o cupom', async () => {
    const cs = await Promise.all(Array.from({ length: 8 }, async () => { const c = new Client(base); await post(c, '/api/cart/add', { productId: p1, quantity: 1 }); await post(c, '/api/cart/coupon', { code: 'NATAL10', phone: '' }); return c; }));
    const res = await Promise.all(cs.map((c) => post(c, '/api/checkout', { name: 'Concorrente', phone: '45988880000', delivery: 'combinar', consent: '1' })));
    const codes = res.map((r) => r.status); assert.strictEqual(codes.filter((s) => s === 200).length, 1, codes.join(','));
    assert.strictEqual((await db.get("SELECT COUNT(*) n FROM coupon_usages WHERE phone = '5545988880000' AND status <> 'cancelled'")).n, 1);
  });
  await t('endereço obrigatório na entrega e consentimento obrigatório', async () => {
    const c = new Client(base); await post(c, '/api/cart/add', { productId: p1, quantity: 1 });
    assert.strictEqual((await post(c, '/api/checkout', { name: 'Ana', phone: '45977770000', delivery: 'entrega', address: '', consent: '1' })).status, 400);
    assert.strictEqual((await post(c, '/api/checkout', { name: 'Ana', phone: '45977770000', delivery: 'combinar' })).status, 400);
  });
  await t('admin: confirmar torna uso definitivo; cancelar libera cupom e devolve estoque', async () => {
    let csrf = await tokenOf(admin, `/admin/pedidos/${order.id}`);
    await admin.req('POST', `/admin/pedidos/${order.id}/status`, { form: { _csrf: csrf, status: 'confirmed' } });
    assert.strictEqual((await db.get('SELECT status FROM coupon_usages WHERE order_id = ?', [order.id])).status, 'confirmed');
    csrf = await tokenOf(admin, `/admin/pedidos/${order.id}`);
    await admin.req('POST', `/admin/pedidos/${order.id}/status`, { form: { _csrf: csrf, status: 'cancelled' } });
    assert.strictEqual((await db.get('SELECT status FROM coupon_usages WHERE order_id = ?', [order.id])).status, 'cancelled');
    assert.strictEqual((await db.get('SELECT stock FROM products WHERE id = ?', [p2])).stock, 1);
    const c = new Client(base); await post(c, '/api/cart/add', { productId: p1, quantity: 1 }); await post(c, '/api/cart/coupon', { code: 'NATAL10', phone: '' });
    assert.strictEqual((await post(c, '/api/checkout', { name: 'Maria Silva', phone: '45999991234', delivery: 'combinar', consent: '1' })).status, 200, 'cupom liberado deve voltar a funcionar');
  });
  await t('avaliações: moderação, média e ausência de avaliações fictícias', async () => {
    let html = await (await new Client(base).req('GET', '/produto/fone-bluetooth')).text(); assert(html.includes('ainda não tem avaliações'));
    const c = new Client(base);
    const r = await c.req('POST', '/produto/fone-bluetooth/avaliar', { form: { rating: '5', name: 'João', comment: 'Muito bom, recomendo!' } }); assert.strictEqual(r.status, 302);
    html = await (await new Client(base).req('GET', '/produto/fone-bluetooth')).text(); assert(!html.includes('Muito bom'));
    const id = (await db.get('SELECT id FROM reviews')).id; const csrf = await tokenOf(admin, '/admin/avaliacoes');
    await admin.req('POST', `/admin/avaliacoes/${id}/aprovar`, { form: { _csrf: csrf, from: 'pending' } });
    html = await (await new Client(base).req('GET', '/produto/fone-bluetooth')).text(); assert(html.includes('Muito bom') && html.includes('1 avaliaç'));
  });
  await t('segurança: POST de outra origem é bloqueado e cabeçalhos presentes', async () => {
    const r = await new Client(base).req('POST', '/api/cart/add', { json: { productId: p1 }, headers: { origin: 'https://evil.example' } }); assert.strictEqual(r.status, 403);
    const h = await new Client(base).req('GET', '/'); assert(h.headers.get('content-security-policy').includes("script-src 'self'"));
  });
  await t('painel: configurações alteram o site público', async () => {
    const csrf = await tokenOf(admin, '/admin/configuracoes');
    const r = await admin.req('POST', '/admin/configuracoes', { form: { _csrf: csrf, store_name: 'LEAL MAX', slogan: 'VARIEDADE QUE SURPREENDE.', whatsapp: '(45) 98404-1115', partner_url: 'https://exemplo.com/perfumes', partner_enabled: 'on', low_stock_threshold: '5', about: 'x', privacy_text: 'y' } });
    assert.strictEqual(r.status, 302);
    const html = await (await new Client(base).req('GET', '/')).text(); assert(html.includes('https://exemplo.com/perfumes'));
  });
  console.log(`\n${ok} testes ok${process.exitCode ? ' (HÁ FALHAS)' : ''}`);
  server.close(); if (fake) fake.close(); await db.close(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(process.exitCode || 0), 100);
})();
