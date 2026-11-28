// Finance form: show only the categories for income or expense.
(function () {
  const sel = document.getElementById('fc');
  if (!sel) return;
  const sync = () => {
    const kind = (document.querySelector('[data-kind]:checked') || {}).value || 'income';
    sel.querySelectorAll('optgroup').forEach((g) => { const on = g.dataset.for === kind; g.hidden = !on; g.disabled = !on; });
    const first = sel.querySelector(`optgroup[data-for="${kind}"] option`);
    if (sel.selectedOptions[0] && sel.selectedOptions[0].parentElement.dataset.for !== kind && first) first.selected = true;
  };
  document.querySelectorAll('[data-kind]').forEach((r) => r.addEventListener('change', sync));
  sync();
})();
