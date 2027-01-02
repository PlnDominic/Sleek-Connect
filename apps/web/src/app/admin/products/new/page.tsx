import type { Metadata } from 'next';
import { can, requireStaffPage } from '@/lib/admin/session';
import { productFormOptions } from '../data';
import { ProductForm } from '../ProductForm';
import styles from '../../admin.module.css';

export const metadata: Metadata = { title: 'Add product' };

export default async function NewProductPage() {
  const staff = await requireStaffPage();
  if (!staff) return null;
  const options = await productFormOptions(staff.supabase);
  const canStock = can(staff.role, 'stock.edit');
  const { data: supplierRows } = canStock ? await staff.supabase.rpc('admin_supplier_options') : { data: null };
  const suppliers = canStock ? ((supplierRows ?? []) as unknown as { id: string; name: string }[]) : null;
  return (
    <>
      <div className={styles.pageHead}>
        <div>
          <h1>Add product</h1>
          <p className={styles.muted}>New products start as drafts. Enter the stock you have below.</p>
        </div>
      </div>
      <ProductForm {...options} problems={[]} canEdit={can(staff.role, 'catalogue.edit')} suppliers={suppliers} />
    </>
  );
}
