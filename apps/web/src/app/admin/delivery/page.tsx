import type { Metadata } from 'next';
import { can, requireStaffPage } from '@/lib/admin/session';
import { ActionForm } from '../ActionForm';
import { saveOption } from './actions';
import styles from '../admin.module.css';

export const metadata: Metadata = { title: 'Delivery' };

export default async function DeliveryPage() {
  const staff = await requireStaffPage();
  if (!staff) return null;
  if (!can(staff.role, 'settings.edit')) {
    return <p className={styles.notice}>Only admins can change delivery estimates.</p>;
  }
  const { data: options, error } = await staff.supabase.from('delivery_options').select('id, label, days_min, days_max, cutoff_time').order('sort_order');
  if (error) throw error;

  return (
    <>
      <div className={styles.pageHead}>
        <div>
          <h1>Delivery</h1>
          <p className={styles.muted}>Delivery is free, and shoppers type their own area. Here you set the estimates they see. Changes show at checkout straight away.</p>
        </div>
      </div>

      <section className={styles.panel} aria-labelledby="options-title">
        <h2 id="options-title">Delivery estimates</h2>
        <p className={styles.muted}>Estimates are working days after dispatch. Empty fields show a placeholder to shoppers.</p>
        {options.map((o) => (
          <ActionForm key={o.id} action={saveOption.bind(null, o.id)}>
            <div className={styles.row}>
              <label className={styles.field}>
                <span>Name</span>
                <input name="label" required maxLength={40} defaultValue={o.label} />
              </label>
              <label className={styles.field}>
                <span>Fastest (days)</span>
                <input name="days_min" type="number" min={0} max={30} defaultValue={o.days_min ?? ''} />
              </label>
              <label className={styles.field}>
                <span>Slowest (days)</span>
                <input name="days_max" type="number" min={0} max={30} defaultValue={o.days_max ?? ''} />
              </label>
              <label className={styles.field}>
                <span>Cut-off time</span>
                <input name="cutoff" type="time" defaultValue={o.cutoff_time?.slice(0, 5) ?? ''} />
              </label>
              <button type="submit" className={styles.secondary}>Save {o.label}</button>
            </div>
          </ActionForm>
        ))}
      </section>
    </>
  );
}
