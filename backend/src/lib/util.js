'use strict';
const crypto = require('crypto');

const nowIso = () => new Date().toISOString();

const slugify = (s) =>
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'item';

/** Telefone BR normalizado: 55 + DDD + número (somente dígitos). Retorna null se inválido. */
function normalizePhone(input) {
  let d = String(input || '').replace(/\D/g, '').replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return /^55\d{10,11}$/.test(d) ? d : null;
}

function formatPhone(p) {
  const d = String(p || '').replace(/^55/, '');
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return p || '';
}

const brl = (c) => ((c || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "1.299,90" | "19.90" | "19,9" -> centavos; '' -> null; inválido -> NaN */
function parseMoney(v) {
  if (v == null || String(v).trim() === '') return null;
  let s = String(v).trim().replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
}
const centsToInput = (c) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));

function orderCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'LM-' + [...crypto.randomBytes(6)].map((b) => alphabet[b % alphabet.length]).join('');
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : '');
const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const clean = (v, max = 500) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
const isTrue = (v) => v === '1' || v === 'on' || v === 'true' || v === true;

/** Aceita apenas URLs http(s) ou caminhos internos. */
function safeUrl(u) {
  const s = clean(u, 500);
  if (!s) return '';
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  try { const x = new URL(s); return ['http:', 'https:'].includes(x.protocol) ? x.toString() : ''; } catch { return ''; }
}

module.exports = { nowIso, slugify, normalizePhone, formatPhone, brl, parseMoney, centsToInput, orderCode, fmtDate, fmtDay, wrap, clean, isTrue, safeUrl };
