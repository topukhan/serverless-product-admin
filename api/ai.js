// Vercel Serverless Function: Admin-only AI Assistant Proxy (/api/ai)
// Supports Gemini (default), OpenAI, and OpenRouter.
// Server owns provider credentials, prompt templates, token caps, and daily quota.

import {
  verifyAdminRequest,
  loadIntegrationConfig,
  callServiceRpc,
  readJsonBody,
} from './_supabase-server.js';

const DEFAULT_MODELS = {
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
  openrouter: 'google/gemini-2.5-flash',
};

const VALID_ACTIONS = new Set([
  'product_description',
  'facebook_caption',
  'customer_reply',
  'sales_summary',
]);

function clip(val, max = 500) {
  return String(val ?? '').trim().slice(0, max);
}

function buildPrompt(action, input = {}) {
  const lang = input.lang === 'en' ? 'English' : input.lang === 'both' ? 'Bangla first, then concise English' : 'natural Bangladeshi Bangla';

  if (action === 'product_description') {
    const name = clip(input.name, 140);
    if (!name) throw Object.assign(new Error('Product name is required.'), { statusCode: 400 });
    return {
      system: 'You write clear, trustworthy, conversion-focused e-commerce product descriptions for small Bangladesh online stores. Output clean simple HTML using only <p>, <h3>, <ul>, <li>, <strong> tags (no markdown code fences, no script tags).',
      user: `Write a product description in ${lang} for:\nProduct: ${name}\nPrice: ৳${clip(input.price, 20)}\nCategory: ${clip(input.category, 80) || 'General'}\nKey details/notes: ${clip(input.notes, 600) || 'Standard quality, cash on delivery available.'}\nKeep it concise (100-180 words) with bullet points for key highlights.`,
      maxTokens: 550,
    };
  }

  if (action === 'facebook_caption') {
    const name = clip(input.name, 140);
    if (!name) throw Object.assign(new Error('Product name is required.'), { statusCode: 400 });
    return {
      system: 'You write engaging, high-converting Facebook page product post captions for Bangladesh F-commerce merchants. Plain text with tasteful emojis, clear price, COD mention, and 4-6 relevant hashtags. No markdown fences.',
      user: `Write a Facebook post caption in ${lang} for:\nProduct: ${name}\nPrice: ৳${clip(input.price, 20)}\nDiscounted Price: ${input.discount_price ? '৳' + clip(input.discount_price, 20) : 'None'}\nProduct Link: ${clip(input.url, 200) || '(link in comments)'}\nNotes: ${clip(input.notes, 400)}`,
      maxTokens: 450,
    };
  }

  if (action === 'customer_reply') {
    return {
      system: 'You draft polite, warm, concise customer service replies for Bangladesh online shop owners to copy into WhatsApp or Facebook Messenger. Output ONLY the reply text (no preamble).',
      user: `Draft a polite reply in ${lang} for this order:\nOrder #: ${clip(input.order_number, 40)}\nCustomer first name: ${clip(input.customer_name, 60)}\nOrder status: ${clip(input.status, 30)}\nPayment status: ${clip(input.payment_status, 30)}\nTracking ID: ${clip(input.tracking_id, 80) || 'Not shipped yet'}\nScenario / customer question: ${clip(input.scenario, 400) || 'Order confirmation and delivery timeline update'}`,
      maxTokens: 350,
    };
  }

  // sales_summary — receives ONLY aggregated deterministic SQL stats (zero PII).
  const ctx = input.context && typeof input.context === 'object' ? input.context : {};
  return {
    system: 'You are a practical business advisor for a small e-commerce merchant. Summarize the provided deterministic sales metrics in clear bullet points with 3 actionable next steps. Never invent numbers that are not in the input.',
    user: `Summarize these store metrics in ${lang}:\n${JSON.stringify(ctx).slice(0, 3500)}`,
    maxTokens: 600,
  };
}

async function callGemini({ apiKey, model, system, user, maxTokens }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7 },
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(data?.error?.message || `Gemini API error (${res.status})`), { statusCode: 502 });
  }
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).filter(Boolean).join('\n').trim();
  if (!text) throw Object.assign(new Error('Gemini returned an empty response.'), { statusCode: 502 });
  return text;
}

async function callOpenAICompatible({ baseUrl, apiKey, model, system, user, maxTokens, extraHeaders = {} }) {
  const res = await fetch(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0.7,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw Object.assign(new Error(data?.error?.message || `AI provider error (${res.status})`), { statusCode: 502 });
  }
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw Object.assign(new Error('AI provider returned an empty response.'), { statusCode: 502 });
  return text;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const { user } = await verifyAdminRequest(req);
    const body = readJsonBody(req, 32 * 1024);
    const action = String(body.action || '').trim();
    if (!VALID_ACTIONS.has(action)) {
      res.status(400).json({ error: 'Unsupported AI action.' });
      return;
    }

    const cfg = await loadIntegrationConfig('ai');
    if (!cfg.ai_enabled) {
      res.status(400).json({ error: 'AI Assistant is disabled. Enable it in Admin → Integrations.' });
      return;
    }

    const provider = ['gemini', 'openai', 'openrouter'].includes(cfg.ai_provider)
      ? cfg.ai_provider
      : 'gemini';
    const model = cfg.ai_model || DEFAULT_MODELS[provider];
    const apiKey =
      provider === 'gemini' ? cfg.gemini_api_key
      : provider === 'openai' ? cfg.openai_api_key
      : cfg.openrouter_api_key;

    if (!apiKey) {
      res.status(400).json({
        error: `No API key configured for ${provider}. Add it in Admin → Integrations (and ensure SUPABASE_SERVICE_ROLE_KEY is set on Vercel) or set it in Vercel Environment Variables.`,
      });
      return;
    }

    // Enforce server-side daily quota when service_role is available.
    const quota = await callServiceRpc('server_consume_ai_quota', {
      p_user_id: user.id,
      p_action: action,
      p_provider: provider,
      p_model: model,
    });
    if (quota && quota.allowed === false) {
      res.status(429).json({
        error: `Daily AI limit reached (${quota.used}/${quota.limit}). Adjust your daily limit in Admin → Integrations.`,
      });
      return;
    }

    const prompt = buildPrompt(action, body.input || {});
    let text;
    if (provider === 'gemini') {
      text = await callGemini({ apiKey, model, ...prompt });
    } else if (provider === 'openai') {
      text = await callOpenAICompatible({
        baseUrl: 'https://api.openai.com/v1/chat/completions',
        apiKey,
        model,
        ...prompt,
      });
    } else {
      text = await callOpenAICompatible({
        baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey,
        model,
        ...prompt,
        extraHeaders: { 'X-Title': 'Serverless Product Admin' },
      });
    }

    // Strip accidental markdown fences if any model wrapped HTML in ```html ... ```.
    text = text.replace(/^```(?:html)?\s*/i, '').replace(/\s*```$/i, '').trim();

    res.status(200).json({
      ok: true,
      provider,
      model,
      text,
      quota: quota || null,
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ error: err.message || 'AI request failed.' });
  }
}
