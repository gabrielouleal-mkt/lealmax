'use strict';
const { normalizePhone } = require('../lib/util');
const coupons = require('./coupons');

const MAX_QTY = 99;

/** Carrinho guardado na SESSÃO do servidor (tabela sessions) — só ids e quantidades; preços vêm sempre do banco. */
module.exports = function cartService({ db, catalog }) {
  const getRaw = (req) => (req.session.cart ||= { items: {}, coupon: null });

  async function build(req, phoneInput) {
    const raw = getRaw(req);
    const ids = Object.keys(raw.items).map(Number);
    const { rows } = await catalog.list({ ids, limit: 200 });
    const items = [];
    const warnings = [];
    for (const id of ids) {
      const p = rows.find((r) => r.id === id);
      if (!p || p.stock <= 0) { delete raw.items[id]; warnings.push(`${p ? p.name : 'Um produto'} não está mais disponível e foi removido.`); continue; }
      let qty = raw.items[id];
      if (qty > p.stock) { qty = p.stock; raw.items[id] = qty; warnings.push(`Quantidade de ${p.name} ajustada ao estoque (${p.stock}).`); }
      items.push({
        id: p.id, name: p.name, slug: p.slug, image: p.image, sku: p.sku, stock: p.stock,
        unitPriceCents: p.eff_price_cents, quantity: qty, lineTotalCents: p.eff_price_cents * qty,
        couponEligible: Boolean(p.coupon_eligible),
      });
    }
    const subtotalCents = items.reduce((s, i) => s + i.lineTotalCents, 0);
    const eligibleCents = items.filter((i) => i.couponEligible).reduce((s, i) => s + i.lineTotalCents, 0);
    let discountCents = 0, coupon = null, couponError = null;
    if (raw.coupon && items.length) {
      const r = await coupons.evaluate(db, { code: raw.coupon, phone: normalizePhone(phoneInput), eligibleCents, subtotalCents });
      if (r.ok) { discountCents = r.discountCents; coupon = { code: r.coupon.code, label: r.label, phoneChecked: r.phoneChecked }; }
      else couponError = r.error;
    }
    return {
      items, count: items.reduce((s, i) => s + i.quantity, 0),
      subtotalCents, discountCents, totalCents: subtotalCents - discountCents,
      coupon, couponError, couponCode: raw.coupon, warnings,
    };
  }

  async function add(req, productId, qty) {
    const { rows } = await catalog.list({ ids: [productId], limit: 1 });
    const p = rows[0];
    if (!p) throw Object.assign(new Error('Produto indisponível.'), { status: 404 });
    const raw = getRaw(req);
    const next = Math.min((raw.items[p.id] || 0) + qty, MAX_QTY);
    if (next > p.stock) throw Object.assign(new Error(p.stock > 0 ? `Só há ${p.stock} unidade(s) em estoque.` : 'Produto esgotado.'), { status: 409 });
    raw.items[p.id] = next;
  }
  async function set(req, productId, qty) {
    const raw = getRaw(req);
    if (qty <= 0) { delete raw.items[productId]; return; }
    const { rows } = await catalog.list({ ids: [productId], limit: 1 });
    const p = rows[0];
    if (!p) { delete raw.items[productId]; return; }
    if (qty > p.stock) throw Object.assign(new Error(`Só há ${p.stock} unidade(s) em estoque.`), { status: 409 });
    raw.items[p.id] = Math.min(qty, MAX_QTY);
  }
  const count = (req) => Object.values(req.session.cart?.items || {}).reduce((s, n) => s + n, 0);
  const setCoupon = (req, code) => { getRaw(req).coupon = code ? String(code).trim().toUpperCase().slice(0, 40) : null; };
  const clear = (req) => { req.session.cart = { items: {}, coupon: null }; };
  const hasCoupon = (req) => Boolean(req.session.cart?.coupon);

  return { build, add, set, count, setCoupon, clear, getRaw, hasCoupon };
};
