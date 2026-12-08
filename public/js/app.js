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
  const botao = form.querySelector('button');
  if (botao) {
    setTimeout(() => { botao.disabled = true; }, 0);
  }
});
