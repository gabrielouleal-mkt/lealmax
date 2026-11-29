'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { wrap, clean, isTrue } = require('../lib/util');

module.exports = function apiRoutes({ cart, orders }) {
  const r = express.Router();
  const limiter = (limit, windowMs = 10 * 60 * 1000) => rateLimit({ windowMs, limit, standardHeaders: true, legacyHeaders: false, message: { error: 'Muitas tentativas. Aguarde alguns minutos.' } });
  r.use(limiter(300));
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const reply = async (req, res) => res.json(await cart.build(req, req.body && req.body.phone));
  const int = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };

  r.get('/cart/count', (req, res) => res.json({ count: cart.count(req) }));
  r.post('/cart', wrap(reply));
  r.post('/cart/add', wrap(async (req, res) => { await cart.add(req, int(req.body.productId), Math.max(1, int(req.body.quantity, 1))); await reply(req, res); }));
  r.post('/cart/set', wrap(async (req, res) => { await cart.set(req, int(req.body.productId), int(req.body.quantity)); await reply(req, res); }));

  r.post('/cart/coupon', limiter(40), wrap(async (req, res) => {
    const code = clean(req.body.code, 40).toUpperCase();
    if (!code) { cart.setCoupon(req, null); return reply(req, res); }
    cart.setCoupon(req, code);
    const data = await cart.build(req, req.body.phone);
    if (data.couponError) { cart.setCoupon(req, null); data.couponCode = null; }
    res.json(data);
  }));
  r.post('/cart/coupon/remove', wrap(async (req, res) => { cart.setCoupon(req, null); await reply(req, res); }));

  r.post('/checkout', limiter(15, 60 * 60 * 1000), wrap(async (req, res) => {
    const raw = cart.getRaw(req);
    const order = await orders.create({
      cartItems: raw.items, couponCode: raw.coupon,
      form: { name: req.body.name, phone: req.body.phone, delivery: req.body.delivery, address: req.body.address, notes: req.body.notes, consent: isTrue(req.body.consent) },
    });
    const url = await orders.whatsappLink(order);
    cart.clear(req); // pedido já gravado: esvazia o carrinho
    res.json({ ok: true, code: order.code, whatsappUrl: url });
  }));

  r.use((req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));
  return r;
};
