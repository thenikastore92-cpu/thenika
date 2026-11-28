// Small enhancements — every page still works without JavaScript.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () => {
    const el = document.getElementById(b.dataset.toggle);
    const open = el.classList.toggle('open');
    b.setAttribute('aria-expanded', open);
    if (open && b.dataset.toggle === 'search') el.querySelector('input').focus();
  }));
  document.querySelectorAll('[data-autosubmit]').forEach((s) => s.addEventListener('change', () => s.form.submit()));
  document.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
    const i = b.parentElement.querySelector('input');
    i.value = Math.min(10, Math.max(1, (Number(i.value) || 1) + Number(b.dataset.step)));
  }));
  const gal = document.querySelector('[data-gallery]');
  if (gal) gal.querySelectorAll('.thumbs button').forEach((t) => t.addEventListener('click', () => {
    const main = gal.querySelector('.main');
    let img = main.querySelector('img');
    if (!img) { main.innerHTML = ''; img = document.createElement('img'); img.alt = ''; main.appendChild(img); }
    img.src = t.dataset.src;
    gal.querySelectorAll('.thumbs button').forEach((x) => x.setAttribute('aria-current', x === t));
  }));
  const label = document.querySelector('[data-colour-label]');
  if (label) document.querySelectorAll('input[name="colour"]').forEach((r) => r.addEventListener('change', () => { label.textContent = r.value; }));
  // Checkout: re-price when switching between online and cash on delivery (adds/removes COD fee)
  document.querySelectorAll('[data-method]').forEach((r) => r.addEventListener('change', () => {
    const f = document.getElementById('co');
    sessionStorage && f && f.querySelectorAll('input.f').forEach((i) => { try { sessionStorage.setItem('co_' + i.name, i.value); } catch (e) {} });
    location.href = '/checkout?method=' + r.value;
  }));
  const co = document.getElementById('co');
  if (co) co.querySelectorAll('input.f').forEach((i) => { try { const v = sessionStorage.getItem('co_' + i.name); if (v && !i.value) i.value = v; } catch (e) {} });
  // Admin: confirm destructive actions
  document.querySelectorAll('[data-confirm]').forEach((b) => b.addEventListener('click', (e) => { if (!confirm(b.dataset.confirm)) e.preventDefault(); }));
});
