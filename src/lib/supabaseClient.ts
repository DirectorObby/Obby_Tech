/// <reference types="vite/client" />
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { CategoryName, Product } from '../types';

export interface SupabaseProductRow {
  id: string | number;
  created_at?: string | null;
  name: string;
  price: number | string;
  image_url?: string | null;
}

const DEFAULT_FALLBACK_IMAGE =
  'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=800';

function normalizeEnvValue(raw?: string): string {
  if (!raw) return '';
  let val = String(raw).trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function normalizeSupabaseUrl(raw?: string): string {
  let val = normalizeEnvValue(raw);
  if (!val) return '';

  const mdMatch = val.match(/^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)$/i);
  if (mdMatch?.[1]) {
    val = mdMatch[1].trim();
  }

  val = val.replace(/\/+$/, '');

  try {
    const parsed = new URL(val);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname) {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
    }
  } catch {
    return '';
  }
  return '';
}

const supabaseUrl = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
const supabaseAnonKey = normalizeEnvValue(import.meta.env.VITE_SUPABASE_ANON_KEY);

let cachedClient: SupabaseClient | null = null;

function sanitizeImageUrl(url?: string | null): string {
  if (!url) return DEFAULT_FALLBACK_IMAGE;
  const trimmed = String(url).trim();
  if (!trimmed) return DEFAULT_FALLBACK_IMAGE;
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/uploads/') ||
    trimmed.startsWith('/assets/') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  return DEFAULT_FALLBACK_IMAGE;
}

function inferCategoryFromName(name: string): CategoryName {
  const lower = (name || '').toLowerCase();
  if (
    lower.includes('laptop') ||
    lower.includes('macbook') ||
    lower.includes('thinkpad') ||
    lower.includes('desktop') ||
    lower.includes('pc') ||
    lower.includes('dell') ||
    lower.includes('hp ') ||
    lower.includes('lenovo') ||
    lower.includes('monitor')
  ) {
    return 'PC & Laptops';
  }
  if (lower.includes('cctv') || lower.includes('camera') || lower.includes('nvr') || lower.includes('dvr')) {
    return 'CCTV';
  }
  if (
    lower.includes('charger') ||
    lower.includes('cable') ||
    lower.includes('adapter') ||
    lower.includes('headphone') ||
    lower.includes('airpods') ||
    lower.includes('earbud') ||
    lower.includes('mouse') ||
    lower.includes('keyboard') ||
    lower.includes('power bank') ||
    lower.includes('case') ||
    lower.includes('ssd') ||
    lower.includes('ram') ||
    lower.includes('router') ||
    lower.includes('flash')
  ) {
    return 'Accessories';
  }
  return 'Phones';
}

export function mapSupabaseRowToProduct(row: SupabaseProductRow): Product {
  const safeImage = sanitizeImageUrl(row.image_url);
  const createdAt = row.created_at ? String(row.created_at) : new Date().toISOString();
  const safeName = String(row.name || '').trim();
  const parsedPrice = Number(row.price);
  const price = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;

  return {
    id: String(row.id),
    name: safeName,
    category: inferCategoryFromName(safeName),
    price,
    description: '',
    specifications: [],
    stock: 10,
    availability: 'IN_STOCK',
    condition: 'Brand New',
    images: [safeImage],
    primaryImage: safeImage,
    location: 'Dodoma',
    createdAt,
    updatedAt: createdAt,
  };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(supabaseUrl && supabaseAnonKey);
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (cachedClient) return cachedClient;

  cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: (input, init) => {
        const headers = new Headers(init?.headers || {});
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        headers.set('Pragma', 'no-cache');
        return fetch(input, {
          ...init,
          headers,
          cache: 'no-store',
        });
      },
    },
  });

  return cachedClient;
}

export async function fetchProductsFromSupabase(
  category?: string,
  search?: string
): Promise<Product[]> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase frontend environment variables are not configured.');
  }

  let query = client
    .from('products')
    .select('id, created_at, name, price, image_url')
    .order('created_at', { ascending: false });

  const trimmedSearch = search?.trim();
  if (trimmedSearch) {
    const safePattern = trimmedSearch.replace(/[%_,]/g, '');
    if (safePattern) {
      query = query.ilike('name', `%${safePattern}%`);
    }
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(error.message || 'Failed to read products from Supabase.');
  }

  let products = (Array.isArray(data) ? (data as SupabaseProductRow[]) : []).map(
    mapSupabaseRowToProduct
  );

  if (category && category !== 'All') {
    products = products.filter((p) => p.category.toLowerCase() === category.toLowerCase());
  }

  return products;
}

export async function fetchProductByIdFromSupabase(id: string): Promise<Product | null> {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('Supabase frontend environment variables are not configured.');
  }

  const { data, error } = await client
    .from('products')
    .select('id, created_at, name, price, image_url')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    throw new Error(error.message || 'Failed to read product details from Supabase.');
  }

  if (!data) return null;
  return mapSupabaseRowToProduct(data as SupabaseProductRow);
}
