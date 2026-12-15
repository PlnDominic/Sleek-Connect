'use server';

import { refresh, updateTag } from 'next/cache';
import { done, failed, text, type ActionState } from '@/lib/admin/action-state';
import { flash } from '@/lib/admin/flash';
import { rowPayload, type ImportRow } from '@/lib/admin/product-import';
import { productRowColumns, rowToPayload, type ProductPayload, type ProductRow } from '@/lib/admin/product-payload';
import type { Json } from '@/lib/supabase/database.types';
import { createUserSupabase } from '@/lib/supabase/server';

const lines = (v: string) => v.split('\n').map((s) => s.trim()).filter(Boolean);

function payloadFromForm(form: FormData): ProductPayload {
  let sizes: ProductPayload['sizes'] = [];
  try {
    sizes = JSON.parse(text(form, 'sizes_json') || '[]');
  } catch {
    sizes = [];
  }
  return {
    id: text(form, 'id') || undefined,
    slug: text(form, 'slug'),
    name: text(form, 'name'),
    brand: text(form, 'brand'),
    department: text(form, 'department'),
    category_id: text(form, 'category_id'),
    kids_filter: text(form, 'kids_filter'),
    kind: text(form, 'kind'),
    price_ghs: text(form, 'price_ghs'),
    was_price_ghs: text(form, 'was_price_ghs') || null,
    badge: text(form, 'badge'),
    tag: text(form, 'tag'),
    summary: text(form, 'summary'),
    image_key: text(form, 'image_key'),
    description: text(form, 'description'),
    highlights: lines(text(form, 'highlights')),
    free_from: lines(text(form, 'free_from')),
    recommended_age: text(form, 'recommended_age'),
    warnings: text(form, 'warnings'),
    how_to_use: text(form, 'how_to_use'),
    ingredients: text(form, 'ingredients'),
    country_of_origin: text(form, 'country_of_origin'),
    regulatory_reference: text(form, 'regulatory_reference'),
    period_after_opening: text(form, 'period_after_opening'),
    skin_types: lines(text(form, 'skin_types').replace(/,/g, '\n')),
    shades: lines(text(form, 'shades').replace(/,/g, '\n')),
    warning_label: text(form, 'warning_label'),
    returnable: form.get('returnable') === 'on',
    return_note: text(form, 'return_note'),
    sizes: sizes.filter((s) => s.code || s.label || s.price_ghs !== ''),
    publish: form.get('publish') === 'on',
  };
}

interface SaveResult {
  id: string;
  slug: string;
  published: boolean;
  problems: string[];
}

export async function saveProduct(_: ActionState, form: FormData): Promise<ActionState> {
  const payload = payloadFromForm(form);
  const supabase = await createUserSupabase();
  const { data, error } = await supabase.rpc('admin_save_product', { p: payload as unknown as Json });
  if (error) return failed(error);
  const result = data as unknown as SaveResult;
  // The size guide is kept apart from the product's other details. A database without size guides yet just ignores it.
  if (form.has('size_guide_id') && text(form, 'size_guide_id') !== text(form, 'size_guide_before')) {
    const { error: guideError } = await supabase.rpc('admin_bulk_update_products', {
      p_ids: [result.id],
      p_changes: { size_guide_id: text(form, 'size_guide_id') || null },
    });
    if (guideError) console.error('size guide not saved', guideError.message);
  }
  // Opening stock typed on the Add product form: one batch, a quantity per size (or one quantity for a product without sizes).
  let stockNote = '';
  const batch = text(form, 'stock_batch');
  if (!payload.id && form.has('stock_batch')) {
    const rows = payload.sizes.length ? payload.sizes.map((s, i) => ({ size: s.code, qty: Number(text(form, `stock_qty_${i}`)) })) : [{ size: '', qty: Number(text(form, 'stock_qty_0')) }];
    const cost = text(form, 'stock_cost');
    let received = 0;
    for (const r of rows.filter((x) => x.qty > 0)) {
      const { error: stockError } = await supabase.rpc('admin_receive_stock_from', {
        p_product_id: result.id,
        p_size_code: r.size,
        p_batch_code: batch,
        p_expires_on: text(form, 'stock_expires') || (null as unknown as string),
        p_quantity: Number.isInteger(r.qty) ? r.qty : 0,
        p_supplier_id: text(form, 'stock_supplier') || undefined,
        p_unit_cost: cost === '' ? undefined : Number(cost),
        p_reference: 'Opening stock',
      });
      if (stockError) {
        stockNote = ` Stock wasn’t added: ${stockError.message} Add it under Stock below.`;
        break;
      }
      received += r.qty;
    }
    if (received > 0 && !stockNote) stockNote = ` ${received} in stock.`;
  }
  updateTag('catalog');
  const what = payload.id ? 'Saved' : 'Product created';
  // A new product with photos to upload: the browser needs its id before it can upload, so it redirects itself afterwards.
  if (form.get('stay') === '1') return { ok: true, message: `${what}.${stockNote}`, id: result.id };
  flash(
    `/admin/products/${result.id}`,
    (result.published
      ? `${what}. It’s live on the store.`
      : payload.publish
        ? `${what} as a draft. To publish it, add: ${result.problems.join(', ')}.`
        : `${what} as a draft (not on the store).`) + stockNote,
  );
}

export async function setPublished(productId: string, publish: boolean, _: ActionState, form: FormData): Promise<ActionState> {
  void form;
  const supabase = await createUserSupabase();
  const { data, error } = await supabase.rpc('admin_set_product_published', { p_product_id: productId, p_published: publish });
  if (error) return failed(error);
  if (data.length) return { ok: false, message: `Can’t publish yet. Add: ${data.join(', ')}.` };
  updateTag('catalog');
  refresh();
  return done(publish ? 'Published.' : 'Taken off the store.');
}

export async function recallProduct(productId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_recall_product', { p_product_id: productId, p_reason: text(form, 'reason') });
  if (error) return failed(error);
  updateTag('catalog');
  flash(`/admin/products/${productId}`, 'Recalled: removed from the store, all its stock taken off sale, and open orders flagged for review.');
}

export async function liftRecall(productId: string, _: ActionState, form: FormData): Promise<ActionState> {
  void form;
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_lift_recall', { p_product_id: productId });
  if (error) return failed(error);
  flash(`/admin/products/${productId}`, 'Recall lifted. Publish the product again when it’s ready; recalled batches stay off sale.');
}

export interface ImportResult {
  line: number;
  name: string;
  outcome: 'published' | 'draft' | 'error';
  message: string;
}

/** Saves imported rows one by one, so one bad row doesn't stop the rest (PRD FR-100: row-level errors). */
export async function importProducts(rows: ImportRow[]): Promise<ImportResult[]> {
  const supabase = await createUserSupabase();
  const slugs = rows.map((r) => r.values.slug).filter((s): s is string => Boolean(s));
  const { data: existing, error } = slugs.length
    ? await supabase.from('products').select(productRowColumns).in('slug', slugs)
    : { data: [], error: null };
  if (error) throw error;
  const bySlug = new Map((existing as unknown as ProductRow[]).map((p) => [p.slug, rowToPayload(p)]));

  const results: ImportResult[] = [];
  for (const row of rows) {
    const name = row.values.name ?? row.values.slug ?? '';
    if (row.errors.length) {
      results.push({ line: row.line, name, outcome: 'error', message: row.errors.join('; ') });
      continue;
    }
    const payload = rowPayload(row.values, row.values.slug ? bySlug.get(row.values.slug) : undefined);
    const { data, error: saveError } = await supabase.rpc('admin_save_product', { p: payload as unknown as Json });
    if (saveError) {
      results.push({ line: row.line, name, outcome: 'error', message: saveError.message });
      continue;
    }
    const result = data as unknown as SaveResult;
    results.push({
      line: row.line,
      name,
      outcome: result.published ? 'published' : 'draft',
      message: result.published
        ? 'Saved and published'
        : payload.publish
          ? `Saved as a draft. Missing: ${result.problems.join(', ')}`
          : 'Saved as a draft',
    });
  }
  updateTag('catalog');
  return results;
}

export type PhotoResult = { ok: boolean; message: string };

const photoError = (error: { code?: string; message: string }): PhotoResult =>
  error.code === '22023' || error.code === '42501'
    ? { ok: false, message: error.message }
    : (console.error(error), { ok: false, message: 'That didn’t work. Please try again.' });

/** Records a photo the browser has just uploaded to Storage. */
export async function addProductPhoto(productId: string, path: string): Promise<PhotoResult> {
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_add_product_image', { p_product_id: productId, p_path: path });
  if (error) {
    // Don't leave an orphaned file behind.
    await supabase.storage.from('product-images').remove([path]);
    return photoError(error);
  }
  updateTag('catalog');
  refresh();
  return { ok: true, message: 'Photo added.' };
}

export async function arrangeProductPhotos(productId: string, photos: { id: string; alt: string }[]): Promise<PhotoResult> {
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_arrange_product_images', { p_product_id: productId, p_photos: photos as unknown as Json });
  if (error) return photoError(error);
  updateTag('catalog');
  refresh();
  return { ok: true, message: 'Photos saved.' };
}

export async function removeProductPhoto(photoId: string): Promise<PhotoResult> {
  const supabase = await createUserSupabase();
  const { data: path, error } = await supabase.rpc('admin_remove_product_image', { p_id: photoId });
  if (error) return photoError(error);
  const { error: storageError } = await supabase.storage.from('product-images').remove([path]);
  if (storageError) console.error('Removing the photo file failed', storageError);
  updateTag('catalog');
  refresh();
  return { ok: true, message: 'Photo removed.' };
}

/**
 * Changes the products ticked on the products page, all in one go: show or hide, prices, a sale, category, skin types or
 * size guide. The database applies it product by product and says which it skipped and why.
 */
export async function bulkUpdateProducts(_: ActionState, form: FormData): Promise<ActionState> {
  const ids = form.getAll('ids').map(String).filter(Boolean);
  if (ids.length === 0) return { ok: false, message: 'Tick the products to change first.' };
  const action = text(form, 'action');
  const changes: Record<string, Json> = {};
  const number = (name: string) => Number(text(form, name).replace(/,/g, ''));

  switch (action) {
    case 'publish':
      changes.published = true;
      break;
    case 'unpublish':
      changes.published = false;
      break;
    case 'price': {
      const value = number('price_value');
      if (!text(form, 'price_value') || Number.isNaN(value)) return { ok: false, message: 'Enter the price change as a number.' };
      changes.price = { mode: text(form, 'price_mode') || 'percent', value };
      break;
    }
    case 'sale': {
      const value = number('sale_percent');
      if (!text(form, 'sale_percent') || Number.isNaN(value)) return { ok: false, message: 'Enter how many percent to take off.' };
      changes.price = { mode: 'sale_percent', value };
      break;
    }
    case 'end_sale':
      changes.price = { mode: 'end_sale' };
      break;
    case 'category':
      if (!text(form, 'category_id')) return { ok: false, message: 'Choose a category.' };
      changes.category_id = text(form, 'category_id');
      break;
    case 'skin_types':
      changes.skin_types = { mode: text(form, 'skin_mode') || 'add', values: lines(text(form, 'skin_values')) };
      break;
    case 'size_guide':
      changes.size_guide_id = text(form, 'size_guide_id') || null;
      break;
    default:
      return { ok: false, message: 'Choose what to change.' };
  }

  const supabase = await createUserSupabase();
  const { data, error } = await supabase.rpc('admin_bulk_update_products', { p_ids: ids, p_changes: changes as Json });
  if (error) return failed(error);
  const result = data as unknown as { updated: number; skipped: { name: string | null; reason: string }[] };
  updateTag('catalog');
  refresh();
  const updated = `${result.updated} product${result.updated === 1 ? '' : 's'} updated.`;
  if (result.skipped.length === 0) return done(updated);
  const shown = result.skipped.slice(0, 3).map((x) => `${x.name ?? 'A product'}: ${x.reason}`).join(' ');
  const more = result.skipped.length > 3 ? ` And ${result.skipped.length - 3} more.` : '';
  return { ok: result.updated > 0, message: `${updated} ${result.skipped.length} skipped. ${shown}${more}` };
}

/** Parses the size guide editor's table text: the first line is the headings, then one line per row, cells split by "|". */
function parseGuideTable(table: string): { columns: string[]; rows: string[][] } {
  const rows = table.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => line.split('|').map((cell) => cell.trim()));
  const [columns = [], ...body] = rows;
  return { columns, rows: body };
}

export async function saveSizeGuide(_: ActionState, form: FormData): Promise<ActionState> {
  const { columns, rows } = parseGuideTable(text(form, 'table'));
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_save_size_guide', {
    p: { id: text(form, 'id') || undefined, title: text(form, 'title'), intro: text(form, 'intro'), columns, rows } as unknown as Json,
  });
  if (error) return failed(error);
  updateTag('catalog');
  refresh();
  return done('Size guide saved.');
}

export async function deleteSizeGuide(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  void form;
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_delete_size_guide', { p_id: id });
  if (error) return failed(error);
  updateTag('catalog');
  refresh();
  return done('Size guide deleted.');
}

/** Deletes a product that was never ordered and has no stock, and removes its photo files. */
export async function deleteProduct(productId: string, _: ActionState, form: FormData): Promise<ActionState> {
  void form;
  const supabase = await createUserSupabase();
  const { data: paths, error } = await supabase.rpc('admin_delete_product', { p_id: productId });
  if (error) return failed(error);
  if (paths.length) {
    const { error: storageError } = await supabase.storage.from('product-images').remove(paths);
    if (storageError) console.error('Removing the product photos failed', storageError);
  }
  updateTag('catalog');
  flash('/admin/products', 'Product deleted.');
}

/** Copies a product as a new draft and opens it for editing. */
export async function duplicateProduct(productId: string, _: ActionState, form: FormData): Promise<ActionState> {
  void form;
  const supabase = await createUserSupabase();
  const { data: id, error } = await supabase.rpc('admin_duplicate_product', { p_id: productId });
  if (error) return failed(error);
  updateTag('catalog');
  flash(`/admin/products/${id}`, 'Copy created as a draft. Add photos and check the details, then publish it.');
}
