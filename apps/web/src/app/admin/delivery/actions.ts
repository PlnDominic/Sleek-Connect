'use server';

import { refresh, updateTag } from 'next/cache';
import { done, failed, text, type ActionState } from '@/lib/admin/action-state';
import type { Json } from '@/lib/supabase/database.types';
import { createUserSupabase } from '@/lib/supabase/server';

/** Delivery is free; staff set only a delivery option's name and estimates. Checkout and product pages show them, so a change refreshes the catalogue cache. */
export async function saveOption(optionId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const supabase = await createUserSupabase();
  const { error } = await supabase.rpc('admin_save_delivery_option', {
    p: {
      id: optionId,
      label: text(form, 'label'),
      days_min: text(form, 'days_min'),
      days_max: text(form, 'days_max'),
      cutoff_time: text(form, 'cutoff'),
    } as Json,
  });
  if (error) return failed(error);
  updateTag('catalog');
  refresh();
  return done('Saved.');
}
