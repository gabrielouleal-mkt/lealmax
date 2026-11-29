/* LEAL MAX — JavaScript da loja. O carrinho vive no servidor (sessão no banco); aqui só há interface. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const brl = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(path, body) {
    const res = await fetch('/api' + path, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Não foi possível concluir. Tente novamente.'), { field: data.field });
    return data;
  }
  const setCount = (n) => $$('[data-cart-count]').forEach((el) => { el.textContent = n; el.hidden = !n; });
  let toastTimer;
  function toast(html) {
    const t = $('#toast'); if (!t) return;
    t.innerHTML = html; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  // Contador do carrinho no cabeçalho
  api('/cart/count').then((d) => setCount(d.count)).catch(() => {});

  // Menu mobile
  const navBtn = $('[data-nav-toggle]');
  if (navBtn) navBtn.addEventListener('click', () => {
    const open = $('#nav').classList.toggle('is-open');
    navBtn.setAttribute('aria-expanded', open); navBtn.setAttribute('aria-label', open ? 'Fechar menu' : 'Abrir menu');
  });

  // Seletores que enviam o formulário ao mudar
  $$('[data-autosubmit]').forEach((s) => s.addEventListener('change', () => s.form.submit()));

  // Adicionar ao carrinho
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-add-to-cart]');
    if (!b) return;
    const box = b.closest('.pdp__info');
    const qty = box ? parseInt($('[data-qty]', box).value, 10) || 1 : 1;
    b.disabled = true;
    try {
      const cart = await api('/cart/add', { productId: Number(b.dataset.addToCart), quantity: qty });
      setCount(cart.count);
      toast('Adicionado ao carrinho. <a href="/carrinho">Ver carrinho</a>');
    } catch (err) { toast(esc(err.message)); }
    b.disabled = false;
  });

  // Quantidade na página do produto
  $$('[data-qty-box]').forEach((box) => {
    const input = $('[data-qty]', box), max = Number(input.max) || 99;
    const clamp = () => { input.value = Math.min(max, Math.max(1, parseInt(input.value, 10) || 1)); };
    $('[data-qty-dec]', box).addEventListener('click', () => { input.value = (parseInt(input.value, 10) || 1) - 1; clamp(); });
    $('[data-qty-inc]', box).addEventListener('click', () => { input.value = (parseInt(input.value, 10) || 1) + 1; clamp(); });
    input.addEventListener('change', clamp);
  });

  // Galeria
  $$('[data-gallery]').forEach((g) => {
    const main = $('[data-gallery-main]', g);
    $$('[data-gallery-thumb]', g).forEach((t) => t.addEventListener('click', () => {
      main.src = t.dataset.galleryThumb;
      $$('[data-gallery-thumb]', g).forEach((x) => x.setAttribute('aria-current', x === t));
    }));
  });

  // Banner rotativo (respeita redução de movimento)
  $$('[data-slider]').forEach((s) => {
    const slides = $$('.slide', s), dots = $$('[data-dot]', s);
    if (slides.length < 2) return;
    let i = 0, timer;
    const show = (n) => {
      i = (n + slides.length) % slides.length;
      slides.forEach((el, k) => { el.hidden = k !== i; el.classList.toggle('is-active', k === i); });
      dots.forEach((d, k) => d.setAttribute('aria-current', k === i));
    };
    dots.forEach((d) => d.addEventListener('click', () => { show(Number(d.dataset.dot)); restart(); }));
    const restart = () => { clearInterval(timer); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => show(i + 1), 6000); };
    restart();
  });

  // Página do carrinho
  const root = $('[data-cart]');
  if (!root) return;
  const lines = $('[data-cart-lines]'), form = $('[data-checkout]'), side = $('[data-cart-side]');
  const couponForm = $('[data-coupon]'), couponMsg = $('[data-coupon-msg]');
  let state = null;

  const phoneValue = () => form.elements.phone.value;
  async function call(path, body = {}) {
    state = await api(path, { ...body, phone: phoneValue() });
    setCount(state.count); render();
  }

  function render() {
    $('[data-cart-loading]').hidden = true;
    const empty = !state.items.length;
    $('[data-cart-empty]').hidden = !empty || !$('[data-done]').hidden;
    form.hidden = empty; side.hidden = empty; lines.hidden = empty;
    const w = $('[data-cart-warn]'); w.hidden = !state.warnings.length; w.textContent = state.warnings.join(' ');
    lines.innerHTML = state.items.map((i) => `
      <li class="line">
        <a class="line__img" href="/produto/${esc(i.slug)}">${i.image ? `<img src="${esc(i.image.replace('.webp', '-sm.webp'))}" alt="" width="76" height="76">` : ''}</a>
        <div><a class="line__name" href="/produto/${esc(i.slug)}">${esc(i.name)}</a><span class="line__unit">${brl(i.unitPriceCents)} cada</span></div>
        <div class="line__total">${brl(i.lineTotalCents)}</div>
        <div class="line__ctrl">
          <div class="qty">
            <button type="button" data-act="dec" data-id="${i.id}" aria-label="Diminuir quantidade de ${esc(i.name)}"><svg class="i"><use href="#i-minus"/></svg></button>
            <span aria-live="polite">${i.quantity}</span>
            <button type="button" data-act="inc" data-id="${i.id}" aria-label="Aumentar quantidade de ${esc(i.name)}" ${i.quantity >= i.stock ? 'disabled' : ''}><svg class="i"><use href="#i-plus"/></svg></button>
          </div>
          <button type="button" class="linkbtn" data-act="rm" data-id="${i.id}"><svg class="i"><use href="#i-trash"/></svg> Remover</button>
        </div>
      </li>`).join('');
    $('[data-subtotal]').textContent = brl(state.subtotalCents);
    $('[data-total]').textContent = brl(state.totalCents);
    $('[data-discount-row]').hidden = !state.coupon;
    if (state.coupon) { $('[data-coupon-code]').textContent = `(${state.coupon.code})`; $('[data-discount]').textContent = '− ' + brl(state.discountCents); }
    if (state.coupon) {
      couponMsg.className = 'coupon__msg is-ok';
      couponMsg.textContent = `Cupom ${state.coupon.code} aplicado: ${state.coupon.label}.` + (state.coupon.phoneChecked ? '' : ' Conferimos o uso no seu telefone ao finalizar.');
    } else if (state.couponError) { couponMsg.className = 'coupon__msg is-err'; couponMsg.textContent = state.couponError; }
  }

  lines.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const item = state.items.find((i) => i.id === Number(b.dataset.id)); if (!item) return;
    const q = b.dataset.act === 'inc' ? item.quantity + 1 : b.dataset.act === 'dec' ? item.quantity - 1 : 0;
    call('/cart/set', { productId: item.id, quantity: q }).catch((err) => toast(esc(err.message)));
  });

  couponForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = couponForm.elements.code.value.trim();
    if (!code) return;
    try {
      await call('/cart/coupon', { code });
      if (!state.coupon) { couponMsg.className = 'coupon__msg is-err'; couponMsg.textContent = state.couponError || 'Cupom inválido.'; }
      else couponForm.elements.code.value = '';
    } catch (err) { couponMsg.className = 'coupon__msg is-err'; couponMsg.textContent = err.message; }
  });
  $('[data-coupon-remove]').addEventListener('click', async () => { await call('/cart/coupon/remove'); couponMsg.textContent = ''; couponMsg.className = 'coupon__msg'; });

  // Máscara de telefone + reavaliação do cupom quando o telefone fica completo
  const phone = form.elements.phone;
  phone.addEventListener('input', () => {
    let d = phone.value.replace(/\D/g, '').slice(0, 11);
    phone.value = d.length > 6 ? `(${d.slice(0, 2)}) ${d.slice(2, d.length > 10 ? 7 : 6)}-${d.slice(d.length > 10 ? 7 : 6)}` : d.length > 2 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : d;
  });
  phone.addEventListener('change', () => { if (state && state.couponCode) call('/cart').catch(() => {}); });

  // Entrega: mostra o endereço apenas quando necessário
  const addrBox = $('[data-address-box]');
  $$('input[name=delivery]', form).forEach((r) => r.addEventListener('change', () => {
    const on = form.elements.delivery.value === 'entrega';
    addrBox.hidden = !on; form.elements.address.required = on;
  }));

  // Finalizar: o pedido é gravado no banco ANTES de abrir o WhatsApp
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('[data-checkout-error]'), btn = $('[data-checkout-btn]');
    err.hidden = true;
    if (!form.reportValidity()) return;
    btn.disabled = true;
    try {
      const f = form.elements;
      const r = await api('/checkout', { name: f.name.value, phone: f.phone.value, delivery: f.delivery.value, address: f.address.value, notes: f.notes.value, consent: f.consent.checked ? '1' : '' });
      setCount(0);
      form.hidden = true; side.hidden = true; lines.hidden = true;
      $('[data-done]').hidden = false; $('[data-done-code]').textContent = r.code; $('[data-done-link]').href = r.whatsappUrl;
      window.location.href = r.whatsappUrl;
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false; btn.disabled = false;
      if (ex.field === 'coupon') call('/cart').catch(() => {});
    }
  });

  api('/cart', { phone: '' }).then((s) => { state = s; setCount(s.count); render(); }).catch(() => { $('[data-cart-loading]').textContent = 'Não foi possível carregar o carrinho. Atualize a página.'; });
})();
