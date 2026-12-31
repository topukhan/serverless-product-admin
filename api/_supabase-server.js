// Shared server-side helpers for Vercel Functions (/api/ai, /api/courier, /api/capi).
// Zero external dependencies — uses native Node 18+ fetch and crypto.

export function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, anonKey, serviceKey };
}

export function extractBearerToken(req) {
  const raw = String(req.headers?.authorization || req.headers?.Authorization || '').trim();
  if (!raw.toLowerCase().startsWith('bearer ')) return null;
  const tok = raw.slice(7).trim();
  return tok.length >= 20 ? tok : null;
}

export function readJsonBody(req, maxBytes = 64 * 1024) {
  const body = req.body;
  if (body == null) return {};
  if (typeof body === 'object') {
    const size = Buffer.byteLength(JSON.stringify(body), 'utf8');
    if (size > maxBytes) throw Object.assign(new Error('Payload too large'), { statusCode: 413 });
    return body;
  }
  const str = String(body);
  if (Buffer.byteLength(str, 'utf8') > maxBytes) {
    throw Object.assign(new Error('Payload too large'), { statusCode: 413 });
  }
  return JSON.parse(str);
}

/**
 * Authenticate the caller's Supabase JWT and verify they are in `public.admins`.
 * Never trusts client-supplied roles or user IDs.
 */
export async function verifyAdminRequest(req) {
  const { url, anonKey } = getSupabaseEnv();
  if (!url || !anonKey) {
    throw Object.assign(new Error('Supabase environment not configured on server.'), { statusCode: 503 });
  }
  const jwt = extractBearerToken(req);
  if (!jwt) {
    throw Object.assign(new Error('Missing authorization token.'), { statusCode: 401 });
  }

  const authHeaders = {
    apikey: anonKey,
    Authorization: `Bearer ${jwt}`,
    'Content-Type': 'application/json',
  };

  const [userRes, adminRes] = await Promise.all([
    fetch(`${url}/auth/v1/user`, { headers: authHeaders, signal: AbortSignal.timeout(5000) }),
    fetch(`${url}/rest/v1/rpc/is_admin`, {
      method: 'POST',
      headers: authHeaders,
      body: '{}',
      signal: AbortSignal.timeout(5000),
    }),
  ]);

  if (!userRes.ok) {
    throw Object.assign(new Error('Invalid or expired session.'), { statusCode: 401 });
  }
  const user = await userRes.json();
  const isAdmin = adminRes.ok ? await adminRes.json() : false;
  if (isAdmin !== true) {
    throw Object.assign(new Error('Administrator access required.'), { statusCode: 403 });
  }
  return { user, jwt };
}

/**
 * Call a Supabase RPC as the authenticated admin (e.g. record_courier_booking).
 */
export async function callAdminRpc(jwt, fnName, args = {}) {
  const { url, anonKey } = getSupabaseEnv();
  const res = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(8000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(data?.message || `RPC ${fnName} failed`), { statusCode: res.status });
  }
  return data;
}

/**
 * Call a `service_role`-only RPC (never exposed to browser/anon/authenticated).
 */
export async function callServiceRpc(fnName, args = {}) {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey) return null;
  const res = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

/**
 * Load integration config from Admin-saved write-only DB secrets (via service_role)
 * with graceful fallback to server-side Vercel Environment Variables.
 */
export async function loadIntegrationConfig(scope) {
  const dbCfg = (await callServiceRpc('server_get_integration_config', { p_scope: scope })) || {};

  if (scope === 'ai') {
    return {
      ai_enabled: dbCfg.ai_enabled ?? Boolean(process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || process.env.OPENROUTER_API_KEY),
      ai_provider: dbCfg.ai_provider || process.env.AI_PROVIDER || 'gemini',
      ai_model: dbCfg.ai_model || process.env.AI_MODEL || '',
      ai_daily_limit: Number(dbCfg.ai_daily_limit) || 50,
      gemini_api_key: dbCfg.gemini_api_key || process.env.GEMINI_API_KEY || '',
      openai_api_key: dbCfg.openai_api_key || process.env.OPENAI_API_KEY || '',
      openrouter_api_key: dbCfg.openrouter_api_key || process.env.OPENROUTER_API_KEY || '',
    };
  }

  if (scope === 'courier') {
    return {
      steadfast_enabled: dbCfg.steadfast_enabled ?? Boolean(process.env.STEADFAST_API_KEY && process.env.STEADFAST_SECRET_KEY),
      steadfast_api_key: dbCfg.steadfast_api_key || process.env.STEADFAST_API_KEY || '',
      steadfast_secret_key: dbCfg.steadfast_secret_key || process.env.STEADFAST_SECRET_KEY || '',
      pathao_enabled: dbCfg.pathao_enabled ?? Boolean(process.env.PATHAO_CLIENT_ID && process.env.PATHAO_CLIENT_SECRET),
      pathao_store_id: dbCfg.pathao_store_id || process.env.PATHAO_STORE_ID || '',
      pathao_sandbox: dbCfg.pathao_sandbox ?? (process.env.PATHAO_SANDBOX === 'true'),
      pathao_client_id: dbCfg.pathao_client_id || process.env.PATHAO_CLIENT_ID || '',
      pathao_client_secret: dbCfg.pathao_client_secret || process.env.PATHAO_CLIENT_SECRET || '',
      pathao_username: dbCfg.pathao_username || process.env.PATHAO_USERNAME || '',
      pathao_password: dbCfg.pathao_password || process.env.PATHAO_PASSWORD || '',
    };
  }

  if (scope === 'capi') {
    return {
      fb_capi_enabled: dbCfg.fb_capi_enabled ?? Boolean(process.env.FB_CAPI_ACCESS_TOKEN && process.env.FB_PIXEL_ID),
      fb_pixel_id: dbCfg.fb_pixel_id || process.env.FB_PIXEL_ID || '',
      fb_capi_access_token: dbCfg.fb_capi_access_token || process.env.FB_CAPI_ACCESS_TOKEN || '',
      fb_capi_test_code: dbCfg.fb_capi_test_code || process.env.FB_CAPI_TEST_CODE || '',
    };
  }

  return {};
}
