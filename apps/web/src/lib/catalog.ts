import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { categoryFromRow, departmentIds, productFromRow, productSelect, readCataloguePages, type Category, type Product } from '@sleek/shared';
import type { DeliveryConfig } from './delivery';
import { photoUrl } from './photos';
import { createSupabase } from './supabase/server';
import type { Database } from './supabase/database.types';

type Tables = Database['public']['Tables'];
type ProductRow = Tables['products']['Row'] & {
  product_sizes: Pick<Tables['product_sizes']['Row'], 'code' | 'label' | 'price_ghs' | 'is_default' | 'sort_order'>[];
  inventory_levels: { size_code: string; in_stock: boolean | null }[];
  product_images: Pick<Tables['product_images']['Row'], 'path' | 'alt' | 'sort_order'>[];
};

const productColumns = productSelect;
const photoBase = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images`;

function unwrap<T>({ data, error }: { data: T | null; error: { message: string } | null }): T {
  if (error) throw new Error(`Supabase query failed: ${error.message}`);
  return data as T;
}

function toProduct(row: ProductRow): Product {
  return productFromRow(row, photoUrl);
}

/** Products in a merchandising slot (e.g. `home_new_arrivals`), in position order. */
async function slotProducts(slot: string): Promise<Product[]> {
  const rows = unwrap(
    await createSupabase()
      .from('merchandising_slots')
      .select(`position, products(${productColumns})`)
      .eq('slot', slot)
      .order('position'),
  );
  return rows.flatMap((r) => (r.products ? [toProduct(r.products as ProductRow)] : []));
}

/** Adds each product's average rating, review count and sales rank (the shop lists do the same), so cards can show stars. */
async function withMetrics(products: Product[]): Promise<Product[]> {
  const { data } = await createSupabase().rpc('get_product_discovery_metrics' as never);
  const bySlug = new Map(((data ?? []) as unknown as { slug: string; average_rating: number; review_count: number; popularity: number }[]).map((m) => [m.slug, m]));
  return products.map((p) => {
    const m = bySlug.get(p.slug);
    return m ? { ...p, rating: Number(m.average_rating), reviewCount: m.review_count, popularity: Number(m.popularity) } : p;
  });
}

export async function getHomeCatalog() {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const [categoryRows, newArrivalsRaw, bestSellersRaw, everythingRaw] = await Promise.all([
    createSupabase().from('categories').select('*').order('sort_order').then(unwrap),
    slotProducts('home_new_arrivals'),
    slotProducts('home_best_sellers'),
    allPublishedProducts(),
  ]);
  const everything = await withMetrics(everythingRaw);
  const rated = new Map(everything.map((p) => [p.slug, p]));
  const newArrivals = newArrivalsRaw.map((p) => rated.get(p.slug) ?? p);
  const bestSellers = bestSellersRaw.map((p) => rated.get(p.slug) ?? p);
  // Products with an old price crossed out, for the Deals rail.
  const deals = everything.filter((p) => p.was !== undefined && p.was > p.price && p.inStock !== false).slice(0, 8);

  const categories: Category[] = categoryRows.map((r) => categoryFromRow(r, photoBase));

  return { categories, newArrivals, bestSellers, deals };
}

export async function getProductsBySlugs(slugs: string[]): Promise<Product[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const rows = unwrap(await createSupabase().from('products').select(productColumns).in('slug', slugs));
  const bySlug = new Map(rows.map((r) => [r.slug, toProduct(r as ProductRow)]));
  return slugs.flatMap((slug) => bySlug.get(slug) ?? []);
}

export async function getProduct(slug: string): Promise<Product | null> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const supabase = createSupabase();
  const [row, batches] = await Promise.all([
    supabase.from('products').select(productColumns).eq('slug', slug).maybeSingle().then(unwrap),
    supabase.rpc('product_current_batches', { p_slug: slug }).then(unwrap),
  ]);
  if (!row) return null;
  return {
    ...toProduct(row as ProductRow),
    currentBatches: batches.map((b) => ({ sizeId: b.size_code || undefined, batch: b.batch_code, expiresOn: b.expires_on ?? undefined })),
  };
}

export async function getRelatedProducts(excludeSlug: string): Promise<Product[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const [curated, target, all] = await Promise.all([slotProducts('product_related'), getProduct(excludeSlug), allPublishedProducts().then(withMetrics)]);
  const selected = new Map<string, Product>();
  curated.filter((p) => p.slug !== excludeSlug).forEach((p) => selected.set(p.slug, p));
  if (target) {
    const score = (p: Product) =>
      (p.category === target.category ? 5 : 0) +
      (p.brand && target.brand && p.brand === target.brand ? 4 : 0) +
      (p.department === target.department ? 2 : 0) +
      (p.inStock === false ? -3 : 0) +
      (p.popularity ?? 0) / 1000;
    [...all].filter((p) => p.slug !== excludeSlug).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name)).forEach((p) => selected.set(p.slug, p));
  }
  return [...selected.values()].slice(0, 6);
}

/** A chart of sizes against measurements, shown on a product page. */
export interface SizeGuide {
  id: string;
  title: string;
  intro: string | null;
  columns: string[];
  rows: string[][];
}

/**
 * The size guide a product has, or null. Read apart from the product itself, so a store whose database doesn't have size
 * guides yet (the migration hasn't run) shows no guide instead of failing.
 */
export async function getSizeGuide(slug: string): Promise<SizeGuide | null> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const supabase = createSupabase();
  const { data: product, error } = await supabase.from('products').select('size_guide_id').eq('slug', slug).maybeSingle();
  if (error || !product?.size_guide_id) return null;
  const { data: guide } = await supabase.from('size_guides').select('id, title, intro, columns, rows').eq('id', product.size_guide_id).maybeSingle();
  if (!guide || !Array.isArray(guide.rows)) return null;
  return { id: guide.id, title: guide.title, intro: guide.intro, columns: guide.columns, rows: (guide.rows as unknown[]).map((r) => (Array.isArray(r) ? r.map(String) : [])) };
}

export async function listProductSlugs(): Promise<string[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const supabase = createSupabase();
  const rows = await readCataloguePages((from, to) => supabase.from('products').select('slug').order('slug').range(from, to));
  return rows.map((r) => r.slug);
}

/** Delivery areas, zones, fees, free-delivery threshold and estimates, as admins set them in Admin → Delivery. */
export async function getDeliveryConfig(): Promise<DeliveryConfig> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const supabase = createSupabase();
  const [areas, zones, rates, options, settings, cod] = await Promise.all([
    supabase.from('delivery_areas').select('name, zone_id').eq('is_active', true).order('sort_order').then(unwrap),
    supabase.from('delivery_zones').select('id, name').order('sort_order').then(unwrap),
    supabase.from('delivery_rates').select('zone_id, option_id, fee_ghs, is_available').then(unwrap),
    supabase
      .from('delivery_options')
      .select('id, label, fee_ghs, free_eligible, days_min, days_max, cutoff_time')
      .order('sort_order')
      .then(unwrap),
    supabase.from('store_settings').select('free_delivery_threshold_ghs').single().then(unwrap),
    // Read apart from the rest: checkout keeps working (without the option) on a database that doesn't have it yet.
    supabase.from('store_settings').select('pay_on_delivery_enabled, pay_on_delivery_max_ghs').single(),
  ]);
  return {
    areas: areas.map((a) => ({ name: a.name, zoneId: a.zone_id })),
    zones,
    rates: rates.map((r) => ({ zoneId: r.zone_id, optionId: r.option_id, fee: r.fee_ghs, available: r.is_available })),
    options: options.map((o) => ({
      id: o.id,
      label: o.label,
      fee: o.fee_ghs,
      freeEligible: o.free_eligible,
      daysMin: o.days_min,
      daysMax: o.days_max,
      cutoff: o.cutoff_time?.slice(0, 5) ?? null,
    })),
    freeThreshold: settings?.free_delivery_threshold_ghs ?? null,
    payOnDelivery: {
      enabled: cod.data?.pay_on_delivery_enabled ?? false,
      maxGhs: cod.data?.pay_on_delivery_max_ghs ?? null,
    },
  };
}

/** Every published product, by name. */
export async function allPublishedProducts(): Promise<Product[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const supabase = createSupabase();
  const rows = await readCataloguePages((from, to) =>
    supabase.from('products').select(productColumns).order('name').order('slug').range(from, to),
  );
  return rows.map((r) => toProduct(r as ProductRow));
}

export async function getCategories(): Promise<Category[]> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const rows = unwrap(await createSupabase().from('categories').select('*').order('sort_order'));
  return rows.map((r) => categoryFromRow(r, photoBase));
}

/** The departments and categories the menus offer: only those with a published product, so no link leads to an empty page. */
export async function getShopMenu() {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const supabase = createSupabase();
  const [categories, products] = await Promise.all([
    getCategories(),
    readCataloguePages((from, to) => supabase.from('products').select('department, category_id').order('slug').range(from, to)),
  ]);
  const categoryIds = new Set(products.map((product) => product.category_id));
  const departments = new Set(products.map((product) => product.department));
  return {
    categories: categories.filter((category) => categoryIds.has(category.id)),
    departments: departmentIds.filter((department) => departments.has(department)),
  };
}

export interface StoreInfo {
  returnWindowDays: number;
  reservationMinutes: number;
  freeDeliveryThreshold?: number;
  supportPhone?: string;
  supportWhatsapp?: string;
  supportEmail?: string;
  supportHours?: string;
}

/** The return window, payment hold and support contacts, as admins set them in the admin console. */
export async function getStoreInfo(): Promise<StoreInfo> {
  'use cache';
  cacheLife('minutes');
  cacheTag('catalog');

  const { data: s, error } = await createSupabase()
    .from('store_settings')
    .select('return_window_days, reservation_minutes, free_delivery_threshold_ghs, support_phone, support_whatsapp, support_email, support_hours')
    .single();
  if (error) throw new Error(`Supabase query failed: ${error.message}`);
  return {
    returnWindowDays: s.return_window_days,
    reservationMinutes: s.reservation_minutes,
    freeDeliveryThreshold: s.free_delivery_threshold_ghs ?? undefined,
    supportPhone: s.support_phone ?? undefined,
    supportWhatsapp: s.support_whatsapp ?? undefined,
    supportEmail: s.support_email ?? undefined,
    supportHours: s.support_hours ?? undefined,
  };
}
