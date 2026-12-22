/** A cash order pays before confirmation only when it has a customized-hoodie deposit. Orders from before this rule may have one too. */
export function hasDeposit(order) {
  return !order.isManual && order.payment?.method === 'cod' && order.payment.depositType === 'deposit' && Number(order.payment.depositAmount) > 0;
}

/** True while staff must still check an InstaPay transfer before confirming the order. */
export function needsPaymentCheck(order) {
  const payment = order.payment || {};
  if (payment.paid || payment.fullyPaid || order.isManual) return false;
  return hasDeposit(order) || !['cash', 'cod'].includes(payment.method);
}

export function paymentStatusLabel(order) {
  const payment = order.payment || {};
  if (payment.fullyPaid) return '✓ Fully Paid';
  if (payment.paid) return hasDeposit(order) ? '✓ Deposit Paid' : '✓ Paid';
  if (hasDeposit(order)) return 'Deposit to verify';
  if (needsPaymentCheck(order)) return 'Payment to verify';
  return ['cash', 'cod'].includes(payment.method) ? 'Pay on delivery' : 'Not paid';
}

export function depositLabel(payment) {
  if (payment.depositType !== 'deposit') return 'Amount';
  return payment.depositPercent ? 'Deposit (' + payment.depositPercent + '% of the customized hoodie)' : 'Deposit';
}
