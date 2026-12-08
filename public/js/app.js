// Comportamentos gerais do painel.
document.addEventListener('submit', (ev) => {
  const form = ev.target;
  if (!(form instanceof HTMLFormElement)) return;
  const pergunta = form.dataset.confirmar;
  if (pergunta && !window.confirm(pergunta)) {
    ev.preventDefault();
    return;
  }
  // Evita clique duplo.
  const botao = form.querySelector('button:not([type="button"])');
  if (botao) setTimeout(() => { botao.disabled = true; }, 0);
});

document.addEventListener('click', (ev) => {
  const alvo = ev.target instanceof Element ? ev.target.closest('[data-fechar]') : null;
  if (alvo) alvo.closest('dialog')?.close();
});

// Some com a mensagem de sucesso depois de alguns segundos e limpa a URL.
window.addEventListener('DOMContentLoaded', () => {
  const url = new URL(window.location.href);
  if (url.searchParams.has('aviso') || url.searchParams.has('erro')) {
    url.searchParams.delete('aviso');
    url.searchParams.delete('erro');
    window.history.replaceState(null, '', url.pathname + (url.search || ''));
  }
  const ok = document.querySelector('.alerta--ok');
  if (ok) setTimeout(() => ok.remove(), 6000);
});
