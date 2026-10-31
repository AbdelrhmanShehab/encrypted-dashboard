export default function OrderDiscount({ order, compact = false }) {
  const discount = Number(order?.totals?.discount || 0);
  if (!Number.isFinite(discount) || discount <= 0) return null;
  const label = order.coupon?.code ? `Promo ${order.coupon.code}` : 'Discount';
  if (compact) return <span className="block mt-1 text-xs font-medium text-purple-700 dark:text-purple-300">{label}: −{discount.toLocaleString()} EGP</span>;
  return <div className="flex justify-between text-sm text-purple-700 dark:text-purple-300"><span>{label}</span><span className="font-medium">−{discount.toLocaleString()} EGP</span></div>;
}
