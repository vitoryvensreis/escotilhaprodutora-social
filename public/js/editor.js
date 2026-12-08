// Editor de post: envio de mídias, ordem do carrossel e contador da legenda.
(() => {
  const form = document.getElementById('editor');
  if (!form) return;
  const lista = document.getElementById('midias');
  const campoIds = document.getElementById('midia_ids');
  const entrada = document.getElementById('arquivo');
  const status = document.getElementById('status-upload');
  const legenda = document.getElementById('legenda');
  const contador = document.getElementById('contador');
  const csrf = form.dataset.csrf;
  const bloqueado = form.querySelector('fieldset')?.disabled;

  let midias = [];
  try { midias = JSON.parse(lista.dataset.inicial || '[]'); } catch { midias = []; }

  function botao(texto, rotulo, acao) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'botao botao--mini';
    b.textContent = texto;
    b.setAttribute('aria-label', rotulo);
    b.addEventListener('click', acao);
    if (bloqueado) b.disabled = true;
    return b;
  }

  function desenhar() {
    lista.replaceChildren();
    midias.forEach((m, i) => {
      const item = document.createElement('figure');
      item.className = 'midia';
      if (m.tipo === 'video') {
        const v = document.createElement('video');
        v.src = m.url;
        v.muted = true;
        v.preload = 'metadata';
        item.append(v);
      } else {
        const img = document.createElement('img');
        img.src = m.url;
        img.alt = `Mídia ${i + 1}`;
        item.append(img);
      }
      const legendaItem = document.createElement('figcaption');
      legendaItem.textContent = String(i + 1);
      const acoes = document.createElement('div');
      acoes.className = 'midia__acoes';
      acoes.append(
        botao('←', `Mover mídia ${i + 1} para a esquerda`, () => mover(i, -1)),
        botao('→', `Mover mídia ${i + 1} para a direita`, () => mover(i, 1)),
        botao('Remover', `Remover mídia ${i + 1}`, () => { midias.splice(i, 1); atualizar(); }),
      );
      item.append(legendaItem, acoes);
      lista.append(item);
    });
    if (!midias.length) {
      const vazio = document.createElement('p');
      vazio.className = 'vazio';
      vazio.textContent = 'Nenhuma mídia ainda.';
      lista.append(vazio);
    }
  }

  function mover(i, delta) {
    const j = i + delta;
    if (j < 0 || j >= midias.length) return;
    [midias[i], midias[j]] = [midias[j], midias[i]];
    atualizar();
  }

  function atualizar() {
    campoIds.value = midias.map((m) => m.id).join(',');
    desenhar();
  }

  async function enviar(arquivo) {
    const resp = await fetch('/midias', {
      method: 'POST',
      headers: { 'X-Csrf': csrf, 'Content-Type': arquivo.type || 'application/octet-stream' },
      body: arquivo,
    });
    const dados = await resp.json().catch(() => ({ erro: 'Resposta inválida do servidor.' }));
    if (!resp.ok) throw new Error(dados.erro || `Erro ${resp.status}`);
    return dados;
  }

  entrada?.addEventListener('change', async () => {
    const arquivos = [...entrada.files];
    if (!arquivos.length) return;
    let feitos = 0;
    for (const arquivo of arquivos) {
      status.textContent = `Enviando ${arquivo.name} (${feitos + 1} de ${arquivos.length})...`;
      try {
        const m = await enviar(arquivo);
        midias.push({ id: m.id, url: m.url, tipo: m.tipo });
        atualizar();
        feitos++;
      } catch (e) {
        status.textContent = `${arquivo.name}: ${e.message}`;
        entrada.value = '';
        return;
      }
    }
    status.textContent = `${feitos} arquivo(s) enviado(s). Lembre de salvar.`;
    entrada.value = '';
  });

  function contar() {
    if (contador && legenda) contador.textContent = legenda.value.length.toLocaleString('pt-BR');
  }
  legenda?.addEventListener('input', contar);

  contar();
  atualizar();
})();
