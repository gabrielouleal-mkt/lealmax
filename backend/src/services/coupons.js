'use strict';
const { brl } = require('../lib/util');

/**
 * Avalia um cupom. Pode rodar fora de transação (pré-visualização no carrinho) ou
 * dentro de uma (finalização), recebendo o executor `q` (db ou t).
 * A decisão definitiva é SEMPRE a da finalização no backend; esta função é a fonte única das regras.
 *
 * @param q        executor com get()
 * @param code     código digitado
 * @param phone    telefone normalizado (ou null se ainda não informado — pré-visualização)
 * @param eligibleCents  soma dos itens elegíveis ao desconto
 * @param subtotalCents  subtotal do pedido
 */
async function evaluate(q, { code, phone, eligibleCents, subtotalCents, lock = false }) {
  const fail = (error) => ({ ok: false, error });
  const c = String(code || '').trim().toUpperCase();
  if (!c) return fail('Informe um código de cupom.');
  const coupon = await q.get(`SELECT * FROM coupons WHERE code = ?${lock ? ' FOR UPDATE' : ''}`, [c]);
  if (!coupon || !coupon.is_active) return fail('Cupom inválido ou inativo.');
  const now = new Date().toISOString();
  if (coupon.valid_from && now < coupon.valid_from) return fail('Este cupom ainda não está disponível.');
  if (coupon.valid_until && now > coupon.valid_until) return fail('Este cupom expirou.');
  if (coupon.min_order_cents && subtotalCents < coupon.min_order_cents) return fail(`Pedido mínimo de ${brl(coupon.min_order_cents)} para usar este cupom.`);
  if (coupon.max_uses != null) {
    const used = (await q.get("SELECT COUNT(*) AS n FROM coupon_usages WHERE coupon_id = ? AND status IN ('reserved','confirmed')", [coupon.id])).n;
    if (used >= coupon.max_uses) return fail('Este cupom atingiu o limite de utilizações.');
  }
  if (coupon.single_use_per_phone && phone) {
    const prev = await q.get("SELECT status FROM coupon_usages WHERE coupon_id = ? AND phone_key = ? AND status IN ('reserved','confirmed')", [coupon.id, phone]);
    if (prev) return fail(`O cupom ${coupon.code} já foi utilizado com este telefone e não pode ser usado novamente.`);
  }
  if (eligibleCents <= 0) return fail('Nenhum item do carrinho é elegível a este cupom.');
  const discount = coupon.discount_type === 'percent'
    ? Math.floor((eligibleCents * coupon.discount_value) / 100)
    : Math.min(coupon.discount_value, eligibleCents);
  const label = coupon.discount_type === 'percent' ? `${coupon.discount_value}% de desconto` : `${brl(coupon.discount_value)} de desconto`;
  return { ok: true, coupon, discountCents: discount, label, phoneChecked: Boolean(phone) };
}

module.exports = { evaluate };
