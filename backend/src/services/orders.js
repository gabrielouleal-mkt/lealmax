
'use strict';
const { nowIso, orderCode, normalizePhone, formatPhone, brl, clean } = require('../lib/util');
const coupons = require('./coupons');

const STATUS = ['pending', 'confirmed', 'shipped', 'completed', 'cancelled'];
const USAGE_FOR = { pending: 'reserved', confirmed: 'confirmed', shipped: 'confirmed', completed: 'confirmed', cancelled: 'cancelled' };

class UserError extends Error {
  constructor(msg, status = 400, field) {
    super(msg);
    this.status = status;
    this.field = field;
    this.userFacing = true;
  }
}

module.exports = function ordersService({ db, settings }) {
  /**
   * Cria o pedido, baixa o estoque e RESERVA o cupom — tudo numa única transação.
   * O BEGIN IMMEDIATE (SQLite) serializa escritores e o índice único parcial ux_coupon_phone_active
   * é a barreira final contra duas reservas simultâneas do mesmo telefone.
   */
  async function create({ cartItems, couponCode, form }) {
    const name = clean(form.name, 80);
    const phone = normalizePhone(form.phone);
    const delivery = form.delivery === 'entrega' ? 'entrega' : 'combinar';
    const address = clean(form.address, 300);
    const notes = clean(form.notes, 300);

    if (name.length < 2) throw new UserError('Informe seu nome.', 400, 'name');
    if (!phone) throw new UserError('Informe um telefone válido com DDD.', 400, 'phone');
    if (delivery === 'entrega' && address.length < 8) throw new UserError('Informe o endereço completo para entrega.', 400, 'address');
    if (!form.consent) throw new UserError('É necessário aceitar a Política de Privacidade para continuar.', 400, 'consent');

    const ids = Object.keys(cartItems).map(Number);
    if (!ids.length) throw new UserError('Seu carrinho está vazio.');

    const now = nowIso();

    const order = await db.tx(async (t) => {
      const products = await t.all(
        `SELECT id, name, sku, price_cents, promo_price_cents, stock, is_active, coupon_eligible FROM products WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id FOR UPDATE`,
        ids
      );

      const lines = [];

      for (const id of ids) {
        const p = products.find((x) => x.id === id);
        const qty = cartItems[id];

        if (!p || !p.is_active) throw new UserError('Um dos produtos não está mais disponível. Revise o carrinho.', 409);
        if (p.stock < qty) throw new UserError(`Estoque insuficiente para "${p.name}" (disponível: ${p.stock}).`, 409);

        const unit = p.promo_price_cents != null && p.promo_price_cents < p.price_cents
          ? p.promo_price_cents
          : p.price_cents;

        lines.push({ p, qty, unit });
      }

      const subtotal = lines.reduce((s, l) => s + l.unit * l.qty, 0);
      const eligible = lines.filter((l) => l.p.coupon_eligible).reduce((s, l) => s + l.unit * l.qty, 0);

      let discount = 0;
      let coupon = null;

      if (couponCode) {
        const r = await coupons.evaluate(t, {
          code: couponCode,
          phone,
          eligibleCents: eligible,
          subtotalCents: subtotal,
          lock: true
        });

        if (!r.ok) throw new UserError(r.error, 409, 'coupon');

        discount = r.discountCents;
        coupon = r.coupon;
      }

      await t.run(
        'INSERT INTO customers(name, phone, created_at) VALUES (?,?,?) ON CONFLICT(phone) DO UPDATE SET name = excluded.name',
        [name, phone, now]
      );

      const customer = await t.get('SELECT id FROM customers WHERE phone = ?', [phone]);

      let code;
      let orderId;

      for (let i = 0; i < 5; i++) {
        code = orderCode();
        if (!(await t.get('SELECT 1 AS x FROM orders WHERE code = ?', [code]))) break;
      }

      orderId = (await t.get(
        `INSERT INTO orders(code, customer_id, customer_name, phone, delivery_method, address, notes, subtotal_cents, discount_cents, total_cents, coupon_code, status, consent_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?) RETURNING id`,
        [
          code,
          customer.id,
          name,
          phone,
          delivery,
          delivery === 'entrega' ? address : '',
          notes,
          subtotal,
          discount,
          subtotal - discount,
          coupon ? coupon.code : null,
          now,
          now,
          now
        ]
      )).id;

      for (const l of lines) {
        await t.run(
          'INSERT INTO order_items(order_id, product_id, name, sku, unit_price_cents, quantity) VALUES (?,?,?,?,?,?)',
          [orderId, l.p.id, l.p.name, l.p.sku, l.unit, l.qty]
        );

        const r = await t.run(
          'UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND stock >= ?',
          [l.qty, now, l.p.id, l.qty]
        );

        if (!r.changes) throw new UserError(`Estoque insuficiente para "${l.p.name}".`, 409);
      }

      if (coupon) {
        try {
          await t.run(
            `INSERT INTO coupon_usages(coupon_id, order_id, phone, phone_key, discount_cents, status, created_at, updated_at) VALUES (?,?,?,?,?,'reserved',?,?)`,
            [coupon.id, orderId, phone, coupon.single_use_per_phone ? phone : null, discount, now, now]
          );
        } catch (e) {
          if (/UNIQUE/i.test(String(e.message))) {
            throw new UserError(`O cupom ${coupon.code} já foi utilizado com este telefone.`, 409, 'coupon');
          }
          throw e;
        }
      }

      return {
        id: orderId,
        code,
        subtotal,
        discount,
        total: subtotal - discount,
        coupon: coupon ? coupon.code : null,
        name,
        phone,
        delivery,
        address,
        notes,
        lines
      };
    });

    return order;
  }

  /**
   * Monta a mensagem amigável que o cliente envia à loja pelo WhatsApp.
   */
  async function whatsappLink(order) {
    const s = await settings.all();
    const L = [];

    L.push('Olá! Tudo bem? 😊');
    L.push('');
    L.push(`Gostaria de realizar um pedido na ${s.store_name}!`);
    L.push('');
    L.push(`*Meu pedido: ${order.code}*`);
    L.push('');
    L.push('*Meus dados:*');
    L.push(`Nome: ${order.name}`);
    L.push(`Telefone: ${formatPhone(order.phone)}`);

    if (order.delivery === 'entrega') {
      L.push(`Endereço: ${order.address}`);
    } else {
      L.push('Entrega: Gostaria de combinar pelo WhatsApp');
    }

    L.push('');
    L.push('*Produtos:*');

    order.lines.forEach((l, i) => {
      L.push(`${i + 1}. ${l.p.name}`);

      if (l.p.sku) {
        L.push(`Código: ${l.p.sku}`);
      }

      L.push(`Quantidade: ${l.qty}`);
      L.push(`Valor unitário: ${brl(l.unit)}`);
      L.push(`Total do item: ${brl(l.unit * l.qty)}`);
      L.push('');
    });

    L.push('*Resumo do pedido:*');
    L.push(`Subtotal: ${brl(order.subtotal)}`);

    if (order.coupon) {
      L.push(`Cupom: ${order.coupon}`);
      L.push(`Desconto: ${brl(order.discount)}`);
    }

    L.push(`*Total: ${brl(order.total)}*`);

    if (order.notes) {
      L.push('');
      L.push(`Observações: ${order.notes}`);
    }

    L.push('');
    L.push('Poderiam confirmar a disponibilidade e as informações para pagamento, por favor?');
    L.push('');
    L.push('Obrigado(a)! 🛍️');

    const number = normalizePhone(s.whatsapp) || String(s.whatsapp).replace(/\D/g, '');

    return `https://wa.me/${number}?text=${encodeURIComponent(L.join('\n'))}`;
  }

  /**
   * Altera o status e mantém cupom e estoque coerentes.
   * Confirmar = uso definitivo; cancelar = libera cupom e devolve estoque.
   */
  async function setStatus(orderId, status) {
    if (!STATUS.includes(status)) throw new UserError('Status inválido.');

    const now = nowIso();

    return db.tx(async (t) => {
      const o = await t.get('SELECT id, status FROM orders WHERE id = ?', [orderId]);

      if (!o) throw new UserError('Pedido não encontrado.', 404);
      if (o.status === status) return o;

      if (o.status === 'cancelled') {
        throw new UserError('Pedidos cancelados não podem ser reabertos. Peça ao cliente que faça um novo pedido.', 409);
      }

      if (status === 'cancelled') {
        const items = await t.all('SELECT product_id, quantity FROM order_items WHERE order_id = ?', [orderId]);

        for (const it of items) {
          if (it.product_id) {
            await t.run(
              'UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ?',
              [it.quantity, now, it.product_id]
            );
          }
        }
      }

      await t.run('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', [status, now, orderId]);
      await t.run('UPDATE coupon_usages SET status = ?, updated_at = ? WHERE order_id = ?', [USAGE_FOR[status], now, orderId]);

      return { ...o, status };
    });
  }

  return { create, whatsappLink, setStatus, STATUS, UserError };
};
