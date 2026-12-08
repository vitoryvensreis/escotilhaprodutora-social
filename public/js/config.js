// Configurações: escolher a pasta da biblioteca no Drive.
(() => {
  const raiz = document.getElementById('config');
  if (!raiz) return;
  const csrf = raiz.dataset.csrf;
  raiz.querySelectorAll('[data-abrir-drive="pasta"]').forEach((b) => {
    b.addEventListener('click', () => {
      window.SocialDrive.abrir({
        modo: 'pasta', csrf, pasta: 'root',
        aoConfirmar: (r) => {
          const url = new URL(window.location.href);
          url.searchParams.set('aviso', `Pasta da biblioteca: ${r.nome}`);
          window.location.href = url.toString();
        },
      });
    });
  });
})();
