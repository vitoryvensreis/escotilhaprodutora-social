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

  // Logo das artes: envia o arquivo e mostra a prévia nova.
  raiz.querySelectorAll('[data-enviar-logo]').forEach((input) => {
    input.addEventListener('change', async () => {
      const arquivo = input.files && input.files[0];
      if (!arquivo) return;
      const linha = input.closest('[data-logo]');
      const status = linha.querySelector('.logo-artes__status');
      status.textContent = 'Enviando...';
      try {
        const r = await fetch(`/marca/logo/${input.dataset.enviarLogo}`, { method: 'POST', headers: { 'X-CSRF': csrf }, body: arquivo });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.erro || 'Não foi possível enviar.');
        const previa = linha.querySelector('.logo-artes__previa');
        previa.replaceChildren();
        const img = document.createElement('img');
        img.src = j.url;
        img.alt = 'Logo atual';
        previa.appendChild(img);
        status.textContent = 'Logo salva.';
      } catch (e) {
        status.textContent = `Erro: ${e.message}`;
      } finally {
        input.value = '';
      }
    });
  });
})();
