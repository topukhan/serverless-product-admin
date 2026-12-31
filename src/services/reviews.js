import { supabase } from './supabase.js';
import { userFriendlyError } from '../lib/error-service.js';

export async function getReviews(productId) {
  const { data, error } = await supabase
    .from('reviews')
    .select('*')
    .eq('product_id', productId)
    .eq('enabled', true)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

// Submits a review via moderated server RPC (defaults to pending admin approval).
export async function createReview({ productId, userName, rating, comment, website = '' }) {
  const { data, error } = await supabase.rpc('submit_review', {
    payload: {
      product_id: productId,
      user_name:  (userName || '').trim(),
      rating:     Number(rating),
      comment:    (comment || '').trim(),
      website,
    },
  });
  if (error) {
    const m = (error.message || '').toLowerCase();
    if (m.includes('rate_limit')) throw Object.assign(new Error('You have submitted too many reviews recently. Please try again later.'), { userSafe: true });
    if (m.includes('invalid_name')) throw Object.assign(new Error('Please enter your name (2–80 characters).'), { userSafe: true });
    if (m.includes('invalid_comment')) throw Object.assign(new Error('Please write a short review (2–1500 characters).'), { userSafe: true });
    if (m.includes('invalid_rating')) throw Object.assign(new Error('Please choose a rating between 1 and 5 stars.'), { userSafe: true });
    throw Object.assign(new Error(userFriendlyError(error, { context: 'review' })), { userSafe: true });
  }
  return data;
}

export function reviewStats(reviews) {
  if (!reviews || reviews.length === 0) return { count: 0, average: 0 };
  const total = reviews.reduce((s, r) => s + (r.rating || 0), 0);
  return {
    count:   reviews.length,
    average: Math.round((total / reviews.length) * 10) / 10,
  };
}
