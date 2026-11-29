'use strict';

module.exports = function catalogRepo(db) {
  const EFF = 'CASE WHEN p.promo_price_cents IS NOT NULL AND p.promo_price_cents < p.price_cents THEN p.promo_price_cents ELSE p.price_cents END';
  const BASE = `
    SELECT p.*, c.name AS category_name, c.slug AS category_slug,
      ${EFF} AS eff_price_cents,
      (SELECT path FROM product_images i WHERE i.product_id = p.id ORDER BY i.sort_order, i.id LIMIT 1) AS image,
      (SELECT COUNT(*) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') AS rating_count,
      (SELECT AVG(r.rating) FROM reviews r WHERE r.product_id = p.id AND r.status = 'approved') AS rating_avg
    FROM products p LEFT JOIN categories c ON c.id = p.category_id`;

  const decorate = (p) => p && ({
    ...p,
    on_sale: p.eff_price_cents < p.price_cents,
    rating_avg: p.rating_avg ? Math.round(p.rating_avg * 10) / 10 : 0,
    specs_list: (() => { try { return JSON.parse(p.specs || '[]'); } catch { return []; } })(),
  });

  /** Lista produtos ATIVOS com filtros. */
  async function list(o = {}) {
    const where = ['p.is_active = 1'];
    const params = [];
    if (o.ids) { if (!o.ids.length) return { rows: [], total: 0 }; where.push(`p.id IN (${o.ids.map(() => '?').join(',')})`); params.push(...o.ids); }
    if (o.q) { where.push('(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(p.short_description) LIKE ?)'); const l = `%${String(o.q).toLowerCase()}%`; params.push(l, l, l); }
    if (o.categoryIds?.length) { where.push(`p.category_id IN (${o.categoryIds.map(() => '?').join(',')})`); params.push(...o.categoryIds); }
    if (o.min != null) { where.push(`${EFF} >= ?`); params.push(o.min); }
    if (o.max != null) { where.push(`${EFF} <= ?`); params.push(o.max); }
    if (o.inStock) where.push('p.stock > 0');
    if (o.featured) where.push('p.is_featured = 1');
    if (o.onSale) where.push('p.promo_price_cents IS NOT NULL AND p.promo_price_cents < p.price_cents');
    const order = {
      price_asc: `${EFF} ASC`, price_desc: `${EFF} DESC`, name: 'LOWER(p.name) ASC', new: 'p.created_at DESC',
    }[o.sort] || 'p.created_at DESC';
    const total = (await db.get(`SELECT COUNT(*) AS n FROM products p WHERE ${where.join(' AND ')}`, params)).n;
    const rows = await db.all(`${BASE} WHERE ${where.join(' AND ')} ORDER BY ${order}, p.id DESC LIMIT ? OFFSET ?`, [...params, o.limit || 12, o.offset || 0]);
    return { rows: rows.map(decorate), total };
  }

  const bySlug = async (slug) => decorate(await db.get(`${BASE} WHERE p.slug = ? AND p.is_active = 1`, [slug]));
  const byId = async (id) => decorate(await db.get(`${BASE} WHERE p.id = ?`, [id]));
  const images = (productId) => db.all('SELECT * FROM product_images WHERE product_id = ? ORDER BY sort_order, id', [productId]);

  async function bestSellers(limit = 8) {
    const top = await db.all(
      `SELECT oi.product_id AS id, SUM(oi.quantity) AS sold FROM order_items oi
       JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id
       WHERE o.status <> 'cancelled' AND p.is_active = 1 AND oi.product_id IS NOT NULL
       GROUP BY oi.product_id ORDER BY sold DESC LIMIT ?`, [limit]);
    const { rows } = await list({ ids: top.map((t) => t.id), limit });
    return top.map((t) => rows.find((r) => r.id === t.id)).filter(Boolean);
  }

  /** Categorias ativas em árvore (pai -> filhos), respeitando a ordem definida no painel. */
  async function categoryTree() {
    const rows = await db.all('SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order, name');
    const parents = rows.filter((c) => !c.parent_id || !rows.some((r) => r.id === c.parent_id));
    return parents.map((p) => ({ ...p, children: rows.filter((c) => c.parent_id === p.id) }));
  }
  const categoryBySlug = (slug) => db.get('SELECT * FROM categories WHERE slug = ? AND is_active = 1', [slug]);
  async function categoryIdsWithChildren(cat) {
    const kids = await db.all('SELECT id FROM categories WHERE parent_id = ? AND is_active = 1', [cat.id]);
    return [cat.id, ...kids.map((k) => k.id)];
  }

  const reviewsFor = (productId) => db.all("SELECT name, rating, comment, created_at FROM reviews WHERE product_id = ? AND status = 'approved' ORDER BY created_at DESC LIMIT 50", [productId]);
  const latestReviews = (limit = 6) => db.all(
    `SELECT r.name, r.rating, r.comment, r.created_at, p.name AS product_name, p.slug AS product_slug
     FROM reviews r JOIN products p ON p.id = r.product_id
     WHERE r.status = 'approved' AND p.is_active = 1 ORDER BY r.created_at DESC LIMIT ?`, [limit]);

  const banners = () => db.all('SELECT * FROM banners WHERE is_active = 1 ORDER BY sort_order, id');

  return { list, bySlug, byId, images, bestSellers, categoryTree, categoryBySlug, categoryIdsWithChildren, reviewsFor, latestReviews, banners, decorate, BASE };
};
