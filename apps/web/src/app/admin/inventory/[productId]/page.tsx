import { redirect } from 'next/navigation';

/** Stock now lives on the product's own page. */
export default async function ProductStockRedirect({ params }: PageProps<'/admin/inventory/[productId]'>) {
  const { productId } = await params;
  redirect(`/admin/products/${productId}#stock`);
}
