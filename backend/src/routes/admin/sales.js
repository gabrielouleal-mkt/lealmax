'use strict';
const express = require('express');
const { wrap, clean, nowIso, parseMoney, isTrue } = require('../../lib/util');

const SP = 'America/Sao_Paulo';
const dayInput = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: SP }) : '');
const dayToIso = (d, end) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(`${d}T${end ? '23:59:59' : '00:00:00'}-03:00`).toISOString() : null);

module.exports = function salesAdmin({ db, orders }) {
  const r = express.Router();
  const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

  /* ───────── Pedidos ───────── */
  r.get('/pedidos', wrap(async (req, res) => {
    const st = orders.STATUS.includes(req.query.status) ? req.query.status : '', q = clean(req.query.q, 60);
    const page = Math.max(1, int(req.query.pagina) || 1), per = 25;
    const where = ['1=1'], params = [];
    if (st) { where.push('o.status = ?'); params.push(st); }
    if (q) { where.push('(LOWER(o.code) LIKE ? OR LOWER(o.customer_name) LIKE ? OR o.phone LIKE ?)'); params.push(`%${q.toLowerCase()}%`, `%${q.toLowerCase()}%`, `%${q.replace(/\D/g, '') || '__'}%`); }
    const total = (await db.get(`SELECT COUNT(*) AS n FROM orders o WHERE ${where.join(' AND ')}`, params)).n;
    const rows = await db.all(`SELECT o.* FROM orders o WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, [...params, per, (page - 1) * per]);
    res.render('admin/orders', { rows, total, page, pages: Math.max(1, Math.ceil(total / per)), st, q, qs: new URLSearchParams(Object.entries({ status: st, q }).filter(([, v]) => v)).toString() });
  }));
  r.get('/pedidos/:id', wrap(async (req, res) => {
    const o = await db.get('SELECT * FROM orders WHERE id = ?', [int(req.params.id)]);
    if (!o) return res.status(404).render('admin/error', { message: 'Pedido não encontrado.' });
    const items = await db.all('SELECT * FROM order_items WHERE order_id = ?', [o.id]);
    const usage = await db.get('SELECT * FROM coupon_usages WHERE order_id = ?', [o.id]);
    res.render('admin/order', { o, items, usage });
  }));
  r.post('/pedidos/:id/status', wrap(async (req, res) => {
    try {
      await orders.setStatus(int(req.params.id), req.body.status);
      req.flash('success', 'Status atualizado.');
    } catch (e) { if (!e.userFacing) throw e; req.flash('error', e.message); }
    res.redirect(`/admin/pedidos/${int(req.params.id)}`);
  }));

  /* ───────── Cupons ───────── */
  r.get('/cupons', wrap(async (req, res) => {
    const rows = await db.all(`SELECT c.*,
      (SELECT COUNT(*) FROM coupon_usages u WHERE u.coupon_id = c.id AND u.status = 'reserved') AS reserved,
      (SELECT COUNT(*) FROM coupon_usages u WHERE u.coupon_id = c.id AND u.status = 'confirmed') AS confirmed
      FROM coupons c ORDER BY c.created_at DESC`);
    res.render('admin/coupons', { rows });
  }));
  r.get('/cupons/novo', (req, res) => res.render('admin/coupon-form', { c: null, usages: [], errors: [], form: null, dayInput }));
  r.get('/cupons/:id', wrap(async (req, res) => {
    const c = await db.get('SELECT * FROM coupons WHERE id = ?', [int(req.params.id)]);
    if (!c) return res.status(404).render('admin/error', { message: 'Cupom não encontrado.' });
    const usages = await db.all('SELECT u.*, o.code AS order_code, o.customer_name, o.status AS order_status FROM coupon_usages u JOIN orders o ON o.id = u.order_id WHERE u.coupon_id = ? ORDER BY u.created_at DESC LIMIT 200', [c.id]);
    res.render('admin/coupon-form', { c, usages, errors: [], form: null, dayInput });
  }));

  async function parseCoupon(b, id) {
    const errors = [];
    const code = clean(b.code, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (code.length < 3) errors.push('O código deve ter ao menos 3 letras ou números.');
    if (code && await db.get('SELECT 1 AS x FROM coupons WHERE code = ? AND id <> ?', [code, id || 0])) errors.push('Já existe um cupom com este código.');
    const type = b.discount_type === 'fixed' ? 'fixed' : 'percent';
    let value;
    if (type === 'percent') { value = int(b.discount_value); if (!(value >= 1 && value <= 100)) errors.push('O percentual deve estar entre 1 e 100.'); }
    else { value = parseMoney(b.discount_value); if (!(value > 0)) errors.push('Informe um valor de desconto válido.'); }
    const from = dayToIso(b.valid_from, false), until = dayToIso(b.valid_until, true);
    if (from && until && until < from) errors.push('A validade final deve ser posterior ao início.');
    const maxUses = b.max_uses === '' || b.max_uses == null ? null : int(b.max_uses);
    if (maxUses != null && maxUses < 1) errors.push('O limite de utilizações deve ser 1 ou mais.');
    const min = parseMoney(b.min_order) || 0;
    return { errors, code, type, value, from, until, maxUses, min, description: clean(b.description, 200), active: isTrue(b.is_active) ? 1 : 0, single: isTrue(b.single_use_per_phone) ? 1 : 0 };
  }
  r.post('/cupons', wrap(async (req, res) => {
    const d = await parseCoupon(req.body, 0);
    if (d.errors.length) return res.status(422).render('admin/coupon-form', { c: null, usages: [], errors: d.errors, form: req.body, dayInput });
    const id = await db.insert('INSERT INTO coupons(code, description, discount_type, discount_value, is_active, valid_from, valid_until, max_uses, single_use_per_phone, min_order_cents, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [d.code, d.description, d.type, d.value, d.active, d.from, d.until, d.maxUses, d.single, d.min, nowIso()]);
    req.flash('success', 'Cupom criado.');
    res.redirect(`/admin/cupons/${id}`);
  }));
  r.post('/cupons/:id', wrap(async (req, res) => {
    const id = int(req.params.id), c = await db.get('SELECT * FROM coupons WHERE id = ?', [id]);
    if (!c) return res.status(404).render('admin/error', { message: 'Cupom não encontrado.' });
    const d = await parseCoupon({ ...req.body, code: c.code }, id); // o código não muda depois de criado
    if (d.errors.length) return res.status(422).render('admin/coupon-form', { c, usages: [], errors: d.errors, form: req.body, dayInput });
    await db.run('UPDATE coupons SET description=?, discount_type=?, discount_value=?, is_active=?, valid_from=?, valid_until=?, max_uses=?, single_use_per_phone=?, min_order_cents=? WHERE id=?',
      [d.description, d.type, d.value, d.active, d.from, d.until, d.maxUses, d.single, d.min, id]);
    req.flash('success', 'Cupom atualizado.');
    res.redirect(`/admin/cupons/${id}`);
  }));
  r.post('/cupons/:id/ativo', wrap(async (req, res) => { await db.run('UPDATE coupons SET is_active = 1 - is_active WHERE id = ?', [int(req.params.id)]); res.redirect('/admin/cupons'); }));
  r.post('/cupons/:id/excluir', wrap(async (req, res) => {
    const used = await db.get('SELECT 1 AS x FROM coupon_usages WHERE coupon_id = ?', [int(req.params.id)]);
    if (used) req.flash('error', 'Cupons com histórico de uso não podem ser excluídos. Desative-o.');
    else { await db.run('DELETE FROM coupons WHERE id = ?', [int(req.params.id)]); req.flash('success', 'Cupom excluído.'); }
    res.redirect('/admin/cupons');
  }));

  /* ───────── Avaliações ───────── */
  r.get('/avaliacoes', wrap(async (req, res) => {
    const st = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    const rows = await db.all('SELECT r.*, p.name AS product_name, p.slug AS product_slug FROM reviews r JOIN products p ON p.id = r.product_id WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 200', [st]);
    const counts = Object.fromEntries((await db.all('SELECT status, COUNT(*) AS n FROM reviews GROUP BY status')).map((x) => [x.status, x.n]));
    res.render('admin/reviews', { rows, st, counts });
  }));
  r.post('/avaliacoes/:id/:action', wrap(async (req, res) => {
    const id = int(req.params.id), a = req.params.action;
    if (a === 'excluir') await db.run('DELETE FROM reviews WHERE id = ?', [id]);
    else if (a === 'aprovar' || a === 'rejeitar') await db.run('UPDATE reviews SET status = ?, moderated_at = ? WHERE id = ?', [a === 'aprovar' ? 'approved' : 'rejected', nowIso(), id]);
    req.flash('success', 'Avaliação atualizada.');
    res.redirect(`/admin/avaliacoes?status=${clean(req.body.from, 10) || 'pending'}`);
  }));
  return r;
};
