'use strict';
/** Chaves novas do Supabase (sb_...) vão só em `apikey`; as antigas (JWT) também em Authorization. */
function keyHeaders(key) {
  return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}
module.exports = { keyHeaders };
