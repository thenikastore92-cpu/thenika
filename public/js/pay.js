// Opens Razorpay Checkout (UPI, cards, net banking, wallets) and posts the result back for verification.
(function () {
  const b = document.getElementById('rzp');
  if (!b || !window.Razorpay) return;
  const done = document.getElementById('rzp-done');
  const rzp = new window.Razorpay({
    key: b.dataset.key, order_id: b.dataset.order, amount: b.dataset.amount, currency: 'INR', name: b.dataset.name,
    prefill: { name: b.dataset.prefillName, email: b.dataset.prefillEmail, contact: b.dataset.prefillPhone },
    theme: { color: b.dataset.color },
    handler: (r) => {
      done.razorpay_order_id.value = r.razorpay_order_id;
      done.razorpay_payment_id.value = r.razorpay_payment_id;
      done.razorpay_signature.value = r.razorpay_signature;
      done.submit();
    },
  });
  rzp.on('payment.failed', () => { location.href = '/pay?failed=1'; });
  b.addEventListener('click', () => rzp.open());
  rzp.open();
})();
