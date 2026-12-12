const { resolve } = require('node:path');
const { createClient } = require('@supabase/supabase-js');

require('dotenv').config({ path: resolve(__dirname, '../.env'), quiet: true });

/** Create per operation so one user's session cannot leak into another request. */
function createSupabaseAuthClient({ env = process.env, clientFactory = createClient } = {}) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('Set SUPABASE_URL to your Supabase project URL.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash
    || !['', '/'].includes(parsed.pathname)) {
    throw new Error('SUPABASE_URL must be an HTTPS project URL without credentials or extra paths.');
  }
  if (typeof key !== 'string' || !key.trim()) throw new Error('Set SUPABASE_PUBLISHABLE_KEY in backend/.env.');

  let publicKey = key.startsWith('sb_publishable_');
  if (!publicKey) {
    try { publicKey = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')).role === 'anon'; }
    catch { /* Keep supplied key values out of configuration errors. */ }
  }
  if (!publicKey) throw new Error('Use a publishable or legacy anon key for public authentication.');

  return clientFactory(parsed.origin, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

module.exports = { createSupabaseAuthClient };
