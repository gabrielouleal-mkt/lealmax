
'use strict';
require('dotenv').config();
const fs = require('fs');
const path = require('path');

const env = process.env;
const isNetlify = Boolean(env.NETLIFY || env.LAMBDA_TASK_ROOT);
const isProd = env.NODE_ENV === 'production' || isNetlify;

// Raiz do projeto: em funções do Netlify os arquivos incluídos ficam em /var/task.
function resolveRoot() {
  const candidates = [
    env.LAMBDA_TASK_ROOT,
    process.cwd(),
    path.resolve(__dirname, '..', '..'),
    '/var/task'
  ].filter(Boolean);

  return candidates.find((c) =>
    fs.existsSync(path.join(c, 'frontend', 'views'))
  ) || path.resolve(__dirname, '..', '..');
}

const ROOT = resolveRoot();
const databaseUrl = env.DATABASE_URL || 'file:./data/leal-max.db';
const isPostgres = /^postgres(ql)?:\/\//i.test(databaseUrl);
const port = Number(env.PORT) || 3000;

const config = {
  ROOT,
  isProd,
  isNetlify,
  isPostgres,
  port,
  databaseUrl,

  uploadDir: path.resolve(ROOT, env.UPLOAD_DIR || './data/uploads'),

  siteUrl: (env.SITE_URL || env.URL || `http://localhost:${port}`)
    .replace(/\/+$/, ''),

  bling: {
    clientId: env.BLING_CLIENT_ID || '',
    clientSecret: env.BLING_CLIENT_SECRET || '',
    redirectUri: env.BLING_REDIRECT_URI || '',
    tokenEncryptionKey: env.BLING_TOKEN_ENCRYPTION_KEY || '',
  },

  sessionSecret: env.SESSION_SECRET || '',

  trustProxy: env.TRUST_PROXY
    ? (env.TRUST_PROXY === 'true' ? 1 : Number(env.TRUST_PROXY) || env.TRUST_PROXY)
    : (isProd ? 1 : false),

  // Em PostgreSQL/Supabase o esquema é criado uma única vez.
  autoMigrate: env.AUTO_MIGRATE
    ? env.AUTO_MIGRATE !== 'false'
    : !isPostgres,

  admin: {
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    name: env.ADMIN_NAME
  },

  supabase: {
    url: (env.SUPABASE_URL || '').replace(/\/+$/, ''),
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '',
    secretKey: env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '',
    bucket: env.SUPABASE_BUCKET || 'produtos',

    adminEmails: (env.ADMIN_EMAILS || env.ADMIN_EMAIL || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  },
};

config.useSupabaseAuth = Boolean(
  config.supabase.url && config.supabase.publishableKey
);

config.useSupabaseStorage = Boolean(
  config.supabase.url && config.supabase.secretKey
);

if (!config.sessionSecret || config.sessionSecret.length < 32) {
  if (isProd) {
    throw new Error(
      'Defina SESSION_SECRET com ao menos 32 caracteres (ex.: openssl rand -hex 32).'
    );
  }

  config.sessionSecret = 'dev-only-secret-change-me-dev-only-secret';
  console.warn('[config] SESSION_SECRET ausente — usando segredo de desenvolvimento.');
}

if (isNetlify && !env.SITE_URL && !env.URL) {
  console.warn('[config] Defina SITE_URL (endereço público do site) para SEO e sitemap corretos.');
}

if (isProd && config.useSupabaseAuth && !config.supabase.adminEmails.length) {
  throw new Error(
    'Defina ADMIN_EMAILS (e-mails autorizados a entrar no painel) para usar o login do Supabase.'
  );
}

module.exports = config;
