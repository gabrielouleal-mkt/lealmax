'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keyHeaders } = require('../lib/supabase');

let sharp = null;
try { sharp = require('sharp'); } catch { console.warn('[images] sharp indisponível: usando as imagens como enviadas (já reduzidas pelo painel).'); }

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Armazenamento de imagens. Interface: save(buffer, opts) -> caminho/URL pública da versão grande;
 * remove(caminho); thumb(caminho) -> miniatura.
 *  - Supabase Storage (bucket público): URLs absolutas https://<projeto>.supabase.co/storage/v1/object/public/<bucket>/<id>.webp
 *  - Disco local: /uploads/<id>.webp
 */
module.exports = function imageService(config) {
  const sb = config.supabase;
  const remote = config.useSupabaseStorage;
  const publicBase = `${sb.url}/storage/v1/object/public/${sb.bucket}/`;
  if (!remote) fs.mkdirSync(config.uploadDir, { recursive: true });

  async function variants(buffer, maxWidth, square) {
    if (!sharp) return { big: buffer, small: buffer };
    const base = sharp(buffer, { failOn: 'error' }).rotate();
    const big = await base.clone().resize({ width: maxWidth, height: square ? maxWidth : undefined, fit: square ? 'cover' : 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    const small = await base.clone().resize({ width: 480, height: 480, fit: 'cover' }).webp({ quality: 76 }).toBuffer();
    return { big, small };
  }

  async function put(name, buffer) {
    if (!remote) { await fs.promises.writeFile(path.join(config.uploadDir, name), buffer); return; }
    const res = await fetch(`${sb.url}/storage/v1/object/${sb.bucket}/${name}`, {
      method: 'POST', headers: { ...keyHeaders(sb.secretKey), 'Content-Type': 'image/webp', 'x-upsert': 'true', 'Cache-Control': 'max-age=31536000' }, body: buffer,
    });
    if (!res.ok) throw new Error(`Falha ao enviar imagem ao Supabase Storage (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }

  async function save(buffer, { maxWidth = 1200, square = false } = {}) {
    const id = crypto.randomBytes(10).toString('hex');
    const { big, small } = await variants(buffer, maxWidth, square);
    await put(`${id}.webp`, big);
    await put(`${id}-sm.webp`, small);
    return remote ? `${publicBase}${id}.webp` : `/uploads/${id}.webp`;
  }

  const nameOf = (p) => { const m = String(p || '').match(/(?:^\/uploads\/|\/object\/public\/[^/]+\/)([a-f0-9]+)\.webp$/); return m ? m[1] : null; };
  async function remove(p) {
    const id = nameOf(p);
    if (!id) return;
    const names = [`${id}.webp`, `${id}-sm.webp`];
    if (!remote) { for (const n of names) await fs.promises.unlink(path.join(config.uploadDir, n)).catch(() => {}); return; }
    await fetch(`${sb.url}/storage/v1/object/${sb.bucket}`, {
      method: 'DELETE', headers: { ...keyHeaders(sb.secretKey), 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: names }),
    }).catch((e) => console.error('[images] falha ao remover:', e.message));
  }
  const thumb = (p) => (p ? p.replace(/\.webp$/, '-sm.webp') : '');
  return { save, remove, thumb, ALLOWED, remote };
};
