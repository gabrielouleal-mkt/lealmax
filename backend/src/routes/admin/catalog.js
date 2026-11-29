'use strict';
const express = require('express');
const multer = require('multer');
const { wrap, clean, slugify, nowIso, parseMoney, isTrue, safeUrl } = require('../../lib/util');
const { csrfCheck } = require('../../middleware/security');

module.exports = function catalogAdmin({ db, images, catalog }) {
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 12 }, fileFilter: (req, f, cb) => { const ok = images.ALLOWED.has(f.mimetype); if (!ok) req.badFormat = true; cb(null, ok); } });
  const multi = (spec) => [(req, res, next) => upload.fields(spec)(req, res, (err) => { req.uploadError = err ? (err.code === 'LIMIT_FILE_SIZE' ? 'Cada imagem deve ter no máximo 6 MB.' : 'Falha no envio das imagens.') : null; next(); }), csrfCheck];
  const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

  async function uniqueSlug(table, base, excludeId = 0) {
    let slug = slugify(base), n = 1;
    while (await db.get(`SELECT 1 AS x FROM ${table} WHERE slug = ? AND id <> ?`, [slug, excludeId])) slug = `${slugify(base)}-${++n}`;
    return slug;
  }
  const allCategories = () => db.all(`SELECT c.*, p.name AS parent_name FROM categories c LEFT JOIN categories p ON p.id = c.parent_id ORDER BY COALESCE(p.sort_order, c.sort_order), COALESCE(c.parent_id, c.id), c.parent_id IS NOT NULL, c.sort_order, c.name`);

  /* ───────── Produtos ───────── */
  r.get('/produtos', wrap(async (req, res) => {
    const q = clean(req.query.q, 80), st = req.query.status, page = Math.max(1, parseInt(req.query.pagina, 10) || 1), per = 25;
    const where = ['1=1'], params = [];
    if (q) { where.push('(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ?)'); params.push(`%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`); }
    if (st === 'ativo') where.push('p.is_active = 1'); if (st === 'inativo') where.push('p.is_active = 0'); if (st === 'baixo') where.push('p.stock <= 5');
    const total = (await db.get(`SELECT COUNT(*) AS n FROM products p WHERE ${where.join(' AND ')}`, params)).n;
    const rows = await db.all(
      `SELECT p.*, c.name AS category_name, (SELECT path FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS image
       FROM products p LEFT JOIN categories c ON c.id = p.category_id WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC LIMIT ? OFFSET ?`, [...params, per, (page - 1) * per]);
    res.render('admin/products', { rows, total, page, pages: Math.max(1, Math.ceil(total / per)), q, st: st || '', qs: new URLSearchParams(Object.entries({ q, status: st }).filter(([, v]) => v)).toString() });
  }));

  const formData = async (product, imgs = [], errors = [], form = null) => ({ product, imgs, errors, form, cats: await allCategories() });

  r.get('/produtos/novo', wrap(async (req, res) => res.render('admin/product-form', await formData(null))));
  r.get('/produtos/:id', wrap(async (req, res) => {
    const p = await db.get('SELECT * FROM products WHERE id = ?', [int(req.params.id)]);
    if (!p) return res.status(404).render('admin/error', { message: 'Produto não encontrado.' });
    res.render('admin/product-form', await formData(p, await catalog.images(p.id)));
  }));

  async function parse(b, id) {
    const errors = [];
    const name = clean(b.name, 160);
    if (name.length < 2) errors.push('Informe o nome do produto.');
    const price = parseMoney(b.price);
    if (price == null || Number.isNaN(price)) errors.push('Informe um preço válido.');
    const promo = parseMoney(b.promo_price);
    if (Number.isNaN(promo)) errors.push('Preço promocional inválido.');
    else if (promo != null && price != null && !Number.isNaN(price) && promo >= price) errors.push('O preço promocional deve ser menor que o preço normal.');
    const stock = int(b.stock);
    if (stock == null || stock < 0) errors.push('Estoque deve ser um número inteiro, zero ou maior.');
    const sku = clean(b.sku, 40) || null;
    if (sku && await db.get('SELECT 1 AS x FROM products WHERE sku = ? AND id <> ?', [sku, id || 0])) errors.push(`O SKU "${sku}" já está em uso.`);
    let category_id = int(b.category_id);
    if (category_id && !(await db.get('SELECT 1 AS x FROM categories WHERE id = ?', [category_id]))) category_id = null;
    const specs = String(b.specs || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 40).map((l) => {
      const i = l.indexOf(':');
      return i > 0 ? { label: clean(l.slice(0, i), 60), value: clean(l.slice(i + 1), 200) } : { label: '', value: clean(l, 200) };
    });
    return {
      errors, name, price, sku, category_id, stock, specs: JSON.stringify(specs),
      promo: Number.isNaN(promo) ? null : promo,
      short_description: clean(b.short_description, 300), description: String(b.description || '').trim().slice(0, 8000),
      is_active: isTrue(b.is_active) ? 1 : 0, is_featured: isTrue(b.is_featured) ? 1 : 0, coupon_eligible: isTrue(b.coupon_eligible) ? 1 : 0,
    };
  }
  async function addImages(productId, files, name) {
    const errs = [];
    let order = (await db.get('SELECT COALESCE(MAX(sort_order), -1) AS m FROM product_images WHERE product_id = ?', [productId])).m;
    for (const f of files || []) {
      try { await db.run('INSERT INTO product_images(product_id, path, alt, sort_order) VALUES (?,?,?,?)', [productId, await images.save(f.buffer), name, ++order]); }
      catch { errs.push(`"${f.originalname}" não é uma imagem válida.`); }
    }
    return errs;
  }
  const uploadErrors = (req) => [req.uploadError, req.badFormat && 'Alguns arquivos foram ignorados: use JPG, PNG ou WebP.'].filter(Boolean);

  r.post('/produtos', ...multi([{ name: 'images', maxCount: 12 }]), wrap(async (req, res) => {
    const d = await parse(req.body, 0);
    const errors = [...d.errors, ...uploadErrors(req)];
    if (d.errors.length) return res.status(422).render('admin/product-form', await formData(null, [], errors, req.body));
    const now = nowIso();
    const id = await db.insert(
      `INSERT INTO products(category_id, name, slug, sku, short_description, description, price_cents, promo_price_cents, stock, specs, is_active, is_featured, coupon_eligible, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [d.category_id, d.name, await uniqueSlug('products', d.name), d.sku, d.short_description, d.description, d.price, d.promo, d.stock, d.specs, d.is_active, d.is_featured, d.coupon_eligible, now, now]);
    const imgErr = await addImages(id, req.files && req.files.images, d.name);
    req.flash('success', 'Produto cadastrado.');
    if (imgErr.length || errors.length) req.flash('error', [...imgErr, ...errors].join(' '));
    res.redirect(`/admin/produtos/${id}`);
  }));

  r.post('/produtos/:id', ...multi([{ name: 'images', maxCount: 12 }]), wrap(async (req, res) => {
    const id = int(req.params.id);
    const p = await db.get('SELECT * FROM products WHERE id = ?', [id]);
    if (!p) return res.status(404).render('admin/error', { message: 'Produto não encontrado.' });
    const d = await parse(req.body, id);
    if (d.errors.length) return res.status(422).render('admin/product-form', await formData(p, await catalog.images(id), d.errors, req.body));
    await db.run(
      `UPDATE products SET category_id=?, name=?, sku=?, short_description=?, description=?, price_cents=?, promo_price_cents=?, stock=?, specs=?, is_active=?, is_featured=?, coupon_eligible=?, updated_at=? WHERE id=?`,
      [d.category_id, d.name, d.sku, d.short_description, d.description, d.price, d.promo, d.stock, d.specs, d.is_active, d.is_featured, d.coupon_eligible, nowIso(), id]);
    const imgErr = await addImages(id, req.files && req.files.images, d.name);
    req.flash('success', 'Produto atualizado. A loja já exibe as alterações.');
    const warn = [...imgErr, ...uploadErrors(req)];
    if (warn.length) req.flash('error', warn.join(' '));
    res.redirect(`/admin/produtos/${id}`);
  }));

  r.post('/produtos/:id/estoque', wrap(async (req, res) => {
    const stock = int(req.body.stock);
    if (stock != null && stock >= 0) await db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', [stock, nowIso(), int(req.params.id)]);
    req.flash('success', 'Estoque atualizado.');
    res.redirect(req.body.back === 'dashboard' ? '/admin' : '/admin/produtos');
  }));
  r.post('/produtos/:id/ativo', wrap(async (req, res) => {
    await db.run('UPDATE products SET is_active = 1 - is_active, updated_at = ? WHERE id = ?', [nowIso(), int(req.params.id)]);
    res.redirect('/admin/produtos');
  }));
  r.post('/produtos/:id/excluir', wrap(async (req, res) => {
    const id = int(req.params.id);
    const imgs = await catalog.images(id);
    await db.run('DELETE FROM products WHERE id = ?', [id]);
    for (const i of imgs) await images.remove(i.path);
    req.flash('success', 'Produto excluído. Pedidos antigos continuam com o registro do item.');
    res.redirect('/admin/produtos');
  }));
  r.post('/produtos/:id/imagens/:imgId/excluir', wrap(async (req, res) => {
    const img = await db.get('SELECT * FROM product_images WHERE id = ? AND product_id = ?', [int(req.params.imgId), int(req.params.id)]);
    if (img) { await db.run('DELETE FROM product_images WHERE id = ?', [img.id]); await images.remove(img.path); }
    res.redirect(`/admin/produtos/${int(req.params.id)}`);
  }));
  r.post('/produtos/:id/imagens/:imgId/principal', wrap(async (req, res) => {
    const m = await db.get('SELECT COALESCE(MIN(sort_order), 0) AS m FROM product_images WHERE product_id = ?', [int(req.params.id)]);
    await db.run('UPDATE product_images SET sort_order = ? WHERE id = ? AND product_id = ?', [m.m - 1, int(req.params.imgId), int(req.params.id)]);
    res.redirect(`/admin/produtos/${int(req.params.id)}`);
  }));

  /* ───────── Categorias ───────── */
  r.get('/categorias', wrap(async (req, res) => res.render('admin/categories', { cats: await allCategories() })));
  r.post('/categorias', wrap(async (req, res) => {
    const name = clean(req.body.name, 80);
    if (name.length < 2) { req.flash('error', 'Informe o nome da categoria.'); return res.redirect('/admin/categorias'); }
    let parent = int(req.body.parent_id);
    if (parent && !(await db.get('SELECT 1 AS x FROM categories WHERE id = ? AND parent_id IS NULL', [parent]))) parent = null;
    await db.run('INSERT INTO categories(parent_id, name, slug, sort_order, is_featured, created_at) VALUES (?,?,?,?,?,?)',
      [parent, name, await uniqueSlug('categories', name), int(req.body.sort_order) || 0, isTrue(req.body.is_featured) ? 1 : 0, nowIso()]);
    req.flash('success', 'Categoria criada.');
    res.redirect('/admin/categorias');
  }));
  r.post('/categorias/:id', wrap(async (req, res) => {
    const id = int(req.params.id), name = clean(req.body.name, 80);
    if (name.length < 2) { req.flash('error', 'Informe o nome da categoria.'); return res.redirect('/admin/categorias'); }
    let parent = int(req.body.parent_id);
    const hasKids = await db.get('SELECT 1 AS x FROM categories WHERE parent_id = ?', [id]);
    // somente dois níveis: categoria > subcategoria
    if (parent === id || hasKids || (parent && !(await db.get('SELECT 1 AS x FROM categories WHERE id = ? AND parent_id IS NULL', [parent])))) parent = null;
    await db.run('UPDATE categories SET name=?, parent_id=?, sort_order=?, is_active=?, is_featured=? WHERE id=?',
      [name, parent, int(req.body.sort_order) || 0, isTrue(req.body.is_active) ? 1 : 0, isTrue(req.body.is_featured) ? 1 : 0, id]);
    req.flash('success', 'Categoria atualizada.');
    res.redirect('/admin/categorias');
  }));
  r.post('/categorias/:id/excluir', wrap(async (req, res) => {
    await db.run('DELETE FROM categories WHERE id = ?', [int(req.params.id)]);
    req.flash('success', 'Categoria excluída. Produtos dela ficam sem categoria.');
    res.redirect('/admin/categorias');
  }));

  /* ───────── Banners ───────── */
  r.get('/banners', wrap(async (req, res) => res.render('admin/banners', { rows: await db.all('SELECT * FROM banners ORDER BY sort_order, id') })));
  const bannerData = (b) => ({ title: clean(b.title, 120), subtitle: clean(b.subtitle, 200), button_text: clean(b.button_text, 40), link_url: safeUrl(b.link_url), sort_order: int(b.sort_order) || 0, is_active: isTrue(b.is_active) ? 1 : 0 });
  r.post('/banners', ...multi([{ name: 'image', maxCount: 1 }]), wrap(async (req, res) => {
    const d = bannerData(req.body), f = req.files && req.files.image && req.files.image[0];
    if (d.title.length < 2 || !f) { req.flash('error', 'Informe o título e envie a imagem do banner (JPG, PNG ou WebP até 6 MB).'); return res.redirect('/admin/banners'); }
    let path;
    try { path = await images.save(f.buffer, { maxWidth: 1800 }); } catch { req.flash('error', 'Imagem inválida.'); return res.redirect('/admin/banners'); }
    await db.run('INSERT INTO banners(title, subtitle, button_text, link_url, image_path, sort_order, is_active, created_at) VALUES (?,?,?,?,?,?,?,?)',
      [d.title, d.subtitle, d.button_text, d.link_url, path, d.sort_order, d.is_active, nowIso()]);
    req.flash('success', 'Banner criado.');
    res.redirect('/admin/banners');
  }));
  r.post('/banners/:id', ...multi([{ name: 'image', maxCount: 1 }]), wrap(async (req, res) => {
    const id = int(req.params.id), d = bannerData(req.body), cur = await db.get('SELECT * FROM banners WHERE id = ?', [id]);
    if (!cur || d.title.length < 2) { req.flash('error', 'Dados do banner inválidos.'); return res.redirect('/admin/banners'); }
    let path = cur.image_path;
    const f = req.files && req.files.image && req.files.image[0];
    if (f) { try { path = await images.save(f.buffer, { maxWidth: 1800 }); await images.remove(cur.image_path); } catch { req.flash('error', 'Imagem inválida.'); return res.redirect('/admin/banners'); } }
    await db.run('UPDATE banners SET title=?, subtitle=?, button_text=?, link_url=?, image_path=?, sort_order=?, is_active=? WHERE id=?',
      [d.title, d.subtitle, d.button_text, d.link_url, path, d.sort_order, d.is_active, id]);
    req.flash('success', 'Banner atualizado.');
    res.redirect('/admin/banners');
  }));
  r.post('/banners/:id/excluir', wrap(async (req, res) => {
    const b = await db.get('SELECT * FROM banners WHERE id = ?', [int(req.params.id)]);
    if (b) { await db.run('DELETE FROM banners WHERE id = ?', [b.id]); await images.remove(b.image_path); }
    req.flash('success', 'Banner excluído.');
    res.redirect('/admin/banners');
  }));
  return r;
};
