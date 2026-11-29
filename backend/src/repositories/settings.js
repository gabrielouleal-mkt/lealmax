'use strict';
const privacyDefault = require('../lib/privacy-default');

const DEFAULTS = {
  store_name: 'LEAL MAX',
  slogan: 'VARIEDADE QUE SURPREENDE.',
  whatsapp: '5545984041115',
  instagram: '',
  logo_path: '',
  about: 'A LEAL MAX é uma loja multicategorias com eletrônicos e tecnologia, casa e decoração, acessórios, presentes, utilidades e muitas novidades. Atendemos pelo WhatsApp, com atenção de ponta a ponta.',
  contact_email: '',
  seo_description: 'LEAL MAX: variedade que surpreende. Eletrônicos, casa e decoração, acessórios, presentes e utilidades. Peça pelo WhatsApp.',
  partner_enabled: '1',
  partner_url: 'https://lealessence.netlify.app/',
  low_stock_threshold: '5',
  privacy_text: privacyDefault,
};

module.exports = function settingsRepo(db) {
  let cache = null;
  async function all() {
    if (cache) return cache;
    const rows = await db.all('SELECT key, value FROM settings');
    const out = { ...DEFAULTS };
    for (const r of rows) out[r.key] = r.value;
    cache = out;
    return out;
  }
  async function setMany(obj) {
    for (const [k, v] of Object.entries(obj)) {
      if (!(k in DEFAULTS)) continue;
      await db.run('INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(v ?? '')]);
    }
    cache = null;
  }
  return { all, setMany, DEFAULTS, invalidate: () => { cache = null; } };
};
