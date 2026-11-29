'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { wrap, clean, parseMoney, nowIso } = require('../lib/util');

module.exports = function publicRoutes({ db, config, catalog }) {
  const r = express.Router();
  const PAGE = 12;

  r.use(wrap(async (req, res, next) => { res.locals.tree = await catalog.categoryTree(); next(); }));

  r.get('/', wrap(async (req, res) => {
    const [banners, featuredCats, best, offers, featured, news, reviews] = await Promise.all([
      catalog.banners(),
      db.all('SELECT * FROM categories WHERE is_active = 1 AND is_featured = 1 ORDER BY sort_order, name LIMIT 8'),
      catalog.bestSellers(8),
      catalog.list({ onSale: true, limit: 8, sort: 'new' }),
      catalog.list({ featured: true, limit: 8 }),
      catalog.list({ limit: 8, sort: 'new' }),
      catalog.latestReviews(6),
    ]);
    res.render('public/home', { banners, featuredCats, best, offers: offers.rows, featured: featured.rows, news: news.rows, reviews, meta: { path: '/' } });
  }));

  async function catalogPage(req, res, forcedCategory) {
    const q = clean(req.query.q, 80);
    const slug = forcedCategory || clean(req.query.categoria, 80);
    const cat = slug ? await catalog.categoryBySlug(slug) : null;
    if (forcedCategory && !cat) return res.status(404).render('public/error', { code: 404, message: 'Categoria não encontrada.', meta: { title: 'Categoria não encontrada', noindex: true } });
    const min = parseMoney(req.query.min), max = parseMoney(req.query.max);
    const sort = ['price_asc', 'price_desc', 'name', 'new'].includes(req.query.ordem) ? req.query.ordem : 'new';
    const page = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const { rows, total } = await catalog.list({
      q, categoryIds: cat ? await catalog.categoryIdsWithChildren(cat) : null,
      min: Number.isNaN(min) ? null : min, max: Number.isNaN(max) ? null : max,
      inStock: req.query.disp === '1', sort, limit: PAGE, offset: (page - 1) * PAGE,
    });
    const pages = Math.max(1, Math.ceil(total / PAGE));
    const qs = new URLSearchParams(Object.entries({ q, categoria: forcedCategory ? '' : slug, min: req.query.min, max: req.query.max, disp: req.query.disp, ordem: req.query.ordem }).filter(([, v]) => v));
    const title = cat ? cat.name : q ? `Busca por "${q}"` : 'Todos os produtos';
    res.render('public/catalog', {
      products: rows, total, page, pages, cat, q, query: req.query, qs: qs.toString(), basePath: forcedCategory ? `/categoria/${cat.slug}` : '/loja',
      meta: { title, description: cat ? `Compre ${cat.name} na LEAL MAX. Variedade que surpreende.` : undefined, path: forcedCategory ? `/categoria/${cat.slug}` : '/loja', noindex: Boolean(q) },
    });
  }
  r.get('/loja', wrap((req, res) => catalogPage(req, res)));
  r.get('/categoria/:slug', wrap((req, res) => catalogPage(req, res, req.params.slug)));

  r.get('/produto/:slug', wrap(async (req, res) => {
    const p = await catalog.bySlug(req.params.slug);
    if (!p) return res.status(404).render('public/error', { code: 404, message: 'Produto não encontrado ou indisponível.', meta: { title: 'Produto não encontrado', noindex: true } });
    const [imgs, reviews, related] = await Promise.all([
      catalog.images(p.id), catalog.reviewsFor(p.id),
      p.category_id ? catalog.list({ categoryIds: [p.category_id], limit: 5 }) : { rows: [] },
    ]);
    const url = `${config.siteUrl}/produto/${p.slug}`;
    const jsonld = {
      '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: (p.short_description || p.description || '').slice(0, 300),
      sku: p.sku || undefined, image: imgs.map((i) => (/^https?:/.test(i.path) ? i.path : config.siteUrl + i.path)),
      offers: { '@type': 'Offer', url, priceCurrency: 'BRL', price: (p.eff_price_cents / 100).toFixed(2), availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' },
    };
    if (p.rating_count) jsonld.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.rating_avg, reviewCount: p.rating_count };
    res.render('public/product', {
      p, imgs, reviews, related: related.rows.filter((x) => x.id !== p.id).slice(0, 4),
      meta: { title: p.name, description: (p.short_description || p.description || '').replace(/\s+/g, ' ').slice(0, 155), path: `/produto/${p.slug}`, image: imgs[0] && (/^https?:/.test(imgs[0].path) ? imgs[0].path : config.siteUrl + imgs[0].path), type: 'product', jsonld },
    });
  }));

  const reviewLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, handler: (req, res) => { req.flash('error', 'Muitas avaliações enviadas. Tente novamente mais tarde.'); res.redirect(`/produto/${req.params.slug}#avaliacoes`); } });
  r.post('/produto/:slug/avaliar', reviewLimiter, wrap(async (req, res) => {
    const p = await catalog.bySlug(req.params.slug);
    if (!p) return res.redirect('/loja');
    const back = `/produto/${p.slug}#avaliacoes`;
    if (req.body.website) return res.redirect(back); // honeypot
    const name = clean(req.body.name, 60), comment = clean(req.body.comment, 1000), rating = parseInt(req.body.rating, 10);
    if (name.length < 2 || comment.length < 5 || !(rating >= 1 && rating <= 5)) {
      req.flash('error', 'Preencha seu nome, uma nota de 1 a 5 e um comentário com ao menos 5 caracteres.');
      return res.redirect(back);
    }
    await db.run("INSERT INTO reviews(product_id, name, rating, comment, status, created_at) VALUES (?,?,?,?, 'pending', ?)", [p.id, name, rating, comment, nowIso()]);
    req.flash('success', 'Obrigado! Sua avaliação foi enviada e será publicada após aprovação da loja.');
    res.redirect(back);
  }));

  r.get('/carrinho', (req, res) => res.render('public/cart', { meta: { title: 'Carrinho', path: '/carrinho', noindex: true } }));
  r.get('/sobre', (req, res) => res.render('public/page', { heading: `Sobre a ${res.locals.settings.store_name}`, body: res.locals.settings.about, meta: { title: 'Sobre nós', path: '/sobre' } }));
  r.get('/privacidade', (req, res) => res.render('public/page', { heading: 'Política de Privacidade', body: res.locals.settings.privacy_text, meta: { title: 'Política de Privacidade', path: '/privacidade' } }));

  r.get('/robots.txt', (req, res) => res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /api\nDisallow: /carrinho\nSitemap: ${config.siteUrl}/sitemap.xml\n`));
  r.get('/sitemap.xml', wrap(async (req, res) => {
    const prods = await db.all('SELECT slug, updated_at FROM products WHERE is_active = 1');
    const cats = await db.all('SELECT slug FROM categories WHERE is_active = 1');
    const u = (loc, d) => `<url><loc>${config.siteUrl}${loc}</loc>${d ? `<lastmod>${d.slice(0, 10)}</lastmod>` : ''}</url>`;
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u('/')}${u('/loja')}${u('/sobre')}${cats.map((c) => u(`/categoria/${c.slug}`)).join('')}${prods.map((p) => u(`/produto/${p.slug}`, p.updated_at)).join('')}</urlset>`);
  }));
  return r;
};
