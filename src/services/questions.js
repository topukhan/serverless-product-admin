import { supabase } from './supabase.js';
import { userFriendlyError } from '../lib/error-service.js';

export async function getQuestions(productId) {
  const { data, error } = await supabase
    .from('questions')
    .select('*')
    .eq('product_id', productId)
    .eq('enabled', true)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

// Submits a question via moderated server RPC (defaults to pending admin approval).
export async function createQuestion({ productId, question, website = '' }) {
  const { data, error } = await supabase.rpc('submit_question', {
    payload: {
      product_id: productId,
      question:   (question || '').trim(),
      website,
    },
  });
  if (error) {
    const m = (error.message || '').toLowerCase();
    if (m.includes('rate_limit')) throw Object.assign(new Error('You have asked too many questions recently. Please try again later.'), { userSafe: true });
    if (m.includes('invalid_question')) throw Object.assign(new Error('Please enter a question (5–1000 characters).'), { userSafe: true });
    throw Object.assign(new Error(userFriendlyError(error, { context: 'question' })), { userSafe: true });
  }
  return data;
}
