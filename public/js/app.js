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

// Miniatura que o Drive ainda não gerou (vídeo recém-enviado) ou que não carregou: mostra um fundo neutro
// no lugar da imagem quebrada.
function semMiniatura(img) {
  if (!(img instanceof HTMLImageElement) || !img.src.includes('/miniatura/') || img.dataset.semMiniatura) return;
  img.dataset.semMiniatura = '1';
  img.removeAttribute('src');
  img.alt = 'Miniatura ainda não disponível';
  img.classList.add('sem-miniatura');
}
document.addEventListener('error', (ev) => semMiniatura(ev.target), true);
// Erros que aconteceram antes deste script carregar.
window.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('img[src*="/miniatura/"]').forEach((img) => { if (img.complete && img.naturalWidth === 0) semMiniatura(img); });
});
