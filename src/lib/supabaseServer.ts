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

export const SUPABASE_RLS_CODE = 'SUPABASE_RLS_BLOCKED';

export class SupabaseRlsError extends Error {
  code = SUPABASE_RLS_CODE;
  status = 403;
  constructor(message?: string) {
    super(
      message ||
        'Supabase RLS imezuia mabadiliko haya (INSERT/UPDATE/DELETE). Weka SUPABASE_SERVICE_ROLE_KEY kwenye Environment Variables za Render (upande wa server pekee) au weka sera sahihi ya RLS kwenye jedwali la products.'
    );
    this.name = 'SupabaseRlsError';
  }
}

let warnedMalformedUrl = false;

function normalizeEnvValue(raw?: string): string {
  if (!raw) return '';
  let val = String(raw).trim();
  // Strip accidental surrounding single or double quotes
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

  // Unwrap accidental markdown link format like [https://...](https://...)
  const mdMatch = val.match(/^\[[^\]]*\]\((https?:\/\/[^)\s]+)\)$/i);
  if (mdMatch?.[1]) {
    val = mdMatch[1].trim();
  }

  // Strip trailing slashes
  val = val.replace(/\/+$/, '');

  try {
    const parsed = new URL(val);
    if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.hostname) {
      return `${parsed.protocol}//${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`.replace(/\/+$/, '');
    }
  } catch {
    // invalid URL handled below
  }

  if (!warnedMalformedUrl) {
    warnedMalformedUrl = true;
    console.warn(
      'Supabase URL env variable is malformed. Expected format: https://<project-ref>.supabase.co — falling back to local/Firestore products until fixed.'
    );
  }
  return '';
}

function getSupabaseServerConfig(): {
  url: string;
  readKey: string;
  writeKey: string;
  hasServiceRoleKey: boolean;
} {
  const url =
    normalizeSupabaseUrl(process.env.SUPABASE_URL) ||
    normalizeSupabaseUrl(process.env.VITE_SUPABASE_URL);
  const anonKey =
    normalizeEnvValue(process.env.SUPABASE_ANON_KEY) ||
    normalizeEnvValue(process.env.VITE_SUPABASE_ANON_KEY);
  const serviceRoleKey = normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);

  return {
    url,
    readKey: serviceRoleKey || anonKey,
    writeKey: serviceRoleKey || anonKey,
    hasServiceRoleKey: Boolean(serviceRoleKey),
  };
}

export function isSupabaseServerConfigured(): boolean {
  const cfg = getSupabaseServerConfig();
  return Boolean(cfg.url && cfg.readKey);
}

export function hasSupabaseServiceRoleKey(): boolean {
  return getSupabaseServerConfig().hasServiceRoleKey;
}

function createNoCacheClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, {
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
}

function getReadClient(): SupabaseClient {
  const cfg = getSupabaseServerConfig();
  if (!cfg.url || !cfg.readKey) {
    throw new Error('Supabase server environment variables are missing or invalid.');
  }
  return createNoCacheClient(cfg.url, cfg.readKey);
}

function getWriteClient(): SupabaseClient {
  const cfg = getSupabaseServerConfig();
  if (!cfg.url || !cfg.writeKey) {
    throw new Error('Supabase server environment variables are missing or invalid.');
  }
  return createNoCacheClient(cfg.url, cfg.writeKey);
}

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

function isRlsViolation(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  const details = String(err?.details || '').toLowerCase();
  return (
    code === '42501' ||
    msg.includes('row-level security') ||
    msg.includes('permission denied') ||
    details.includes('row-level security')
  );
}

export async function listSupabaseProducts(
  category?: string,
  search?: string
): Promise<Product[]> {
  const client = getReadClient();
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
    if (isRlsViolation(error)) {
      throw new SupabaseRlsError('Supabase RLS imezuia kusoma bidhaa (SELECT) kwenye jedwali la products.');
    }
    throw new Error(error.message || 'Unable to load products from Supabase.');
  }

  let products = (Array.isArray(data) ? (data as SupabaseProductRow[]) : []).map(
    mapSupabaseRowToProduct
  );

  if (category && category !== 'All') {
    products = products.filter((p) => p.category.toLowerCase() === category.toLowerCase());
  }

  return products;
}

export async function getSupabaseProductById(id: string): Promise<Product | null> {
  const client = getReadClient();
  const { data, error } = await client
    .from('products')
    .select('id, created_at, name, price, image_url')
    .eq('id', id)
    .maybeSingle();

  if (error) {
    if (isRlsViolation(error)) {
      throw new SupabaseRlsError();
    }
    throw new Error(error.message || 'Unable to load product from Supabase.');
  }

  if (!data) return null;
  return mapSupabaseRowToProduct(data as SupabaseProductRow);
}

export async function insertSupabaseProduct(input: {
  name: string;
  price: number;
  image_url: string;
}): Promise<Product> {
  const client = getWriteClient();
  const { data, error } = await client
    .from('products')
    .insert({
      name: input.name,
      price: input.price,
      image_url: input.image_url,
    })
    .select('id, created_at, name, price, image_url')
    .single();

  if (error) {
    if (isRlsViolation(error)) {
      throw new SupabaseRlsError(
        'Supabase RLS imezuia kuongeza bidhaa (INSERT). Weka SUPABASE_SERVICE_ROLE_KEY kwenye Environment Variables za Render (server-side pekee) au ruhusu sera ya INSERT kwa admin kwenye Supabase.'
      );
    }
    throw new Error(error.message || 'Unable to create product in Supabase.');
  }

  return mapSupabaseRowToProduct(data as SupabaseProductRow);
}

export async function updateSupabaseProduct(
  id: string,
  input: { name?: string; price?: number; image_url?: string }
): Promise<Product | null> {
  const client = getWriteClient();
  const patch: Record<string, string | number> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.price !== undefined) patch.price = input.price;
  if (input.image_url !== undefined) patch.image_url = input.image_url;

  const { data, error } = await client
    .from('products')
    .update(patch)
    .eq('id', id)
    .select('id, created_at, name, price, image_url')
    .maybeSingle();

  if (error) {
    if (isRlsViolation(error)) {
      throw new SupabaseRlsError(
        'Supabase RLS imezuia kuhariri bidhaa (UPDATE). Weka SUPABASE_SERVICE_ROLE_KEY kwenye Environment Variables za Render (server-side pekee) au ruhusu sera ya UPDATE kwa admin kwenye Supabase.'
      );
    }
    throw new Error(error.message || 'Unable to update product in Supabase.');
  }

  if (!data) return null;
  return mapSupabaseRowToProduct(data as SupabaseProductRow);
}

export async function deleteSupabaseProduct(id: string): Promise<boolean> {
  const client = getWriteClient();
  const { data, error } = await client
    .from('products')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) {
    if (isRlsViolation(error)) {
      throw new SupabaseRlsError(
        'Supabase RLS imezuia kufuta bidhaa (DELETE). Weka SUPABASE_SERVICE_ROLE_KEY kwenye Environment Variables za Render (server-side pekee) au ruhusu sera ya DELETE kwa admin kwenye Supabase.'
      );
    }
    throw new Error(error.message || 'Unable to delete product from Supabase.');
  }

  return Array.isArray(data) && data.length > 0;
}
