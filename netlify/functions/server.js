'use strict';
// Função única da Netlify: executa todo o site (Express) sob demanda.
const serverless = require('serverless-http');

let ready;
function init() {
  const config = require('../../backend/src/config');
  const { connect } = require('../../database');
  const { createApp } = require('../../backend/src/app');
  const app = createApp({ db: connect(config.databaseUrl), config });
  return serverless(app, { basePath: '/.netlify/functions/server' });
}

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  try {
    ready = ready || Promise.resolve().then(init);
    return await (await ready)(event, context);
  } catch (e) {
    ready = null; // permite nova tentativa na próxima requisição
    console.error('[netlify] falha ao iniciar:', e);
    return { statusCode: 500, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: 'Erro de configuração do servidor. Veja os logs da função no painel da Netlify.' };
  }
};
