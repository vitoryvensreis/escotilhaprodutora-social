// Seletor do Google Drive (arquivos para o post, capa do reels ou pasta da biblioteca).
window.SocialDrive = (() => {
  const dlg = document.getElementById('dialogo-drive');
  if (!dlg) return { abrir() {} };
  const grade = document.getElementById('drive-grade');
  const trilha = document.getElementById('drive-trilha');
  const rotuloSel = document.getElementById('drive-selecao');
  const confirmar = document.getElementById('drive-confirmar');
  const titulo = document.getElementById('dialogo-drive-titulo');

  let estado = { modo: 'feed', csrf: '', pilha: [], selecao: new Map(), aoConfirmar: null, limite: 10 };

  function icone(nome) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ic');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `/static/icones.svg#${nome}`);
    svg.append(use);
    return svg;
  }

  function atualizarRodape() {
    if (estado.modo === 'pasta') {
      const atual = estado.pilha[estado.pilha.length - 1];
      rotuloSel.textContent = atual ? `Pasta: ${atual.nome}` : '';
      confirmar.textContent = 'Usar esta pasta';
      confirmar.disabled = !atual;
      return;
    }
    const n = estado.selecao.size;
    rotuloSel.textContent = n ? `${n} selecionado(s)` : (estado.modo === 'capa' ? 'Escolha uma imagem' : 'Escolha até 10 imagens ou um vídeo');
    confirmar.textContent = estado.modo === 'capa' ? 'Usar como capa' : `Adicionar${n ? ` ${n}` : ''}`;
    confirmar.disabled = n === 0;
  }

  function desenharTrilha() {
    trilha.replaceChildren();
    const raiz = document.createElement('button');
    raiz.type = 'button';
    raiz.textContent = 'Meu Drive';
    raiz.addEventListener('click', () => { estado.pilha = []; carregar('root'); });
    trilha.append(raiz);
    estado.pilha.forEach((p, i) => {
      if (p.id === 'root') return;
      const sep = document.createElement('span');
      sep.textContent = '/';
      sep.className = 'discreto';
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = p.nome;
      b.addEventListener('click', () => { estado.pilha = estado.pilha.slice(0, i); carregar(p.id); });
      trilha.append(sep, b);
    });
  }

  function desenhar(itens) {
    grade.replaceChildren();
    const visiveis = itens.filter((i) => i.tipo === 'pasta' || (estado.modo === 'feed') || (estado.modo === 'capa' && i.tipo === 'imagem'));
    if (!visiveis.length) {
      const p = document.createElement('p');
      p.className = 'discreto';
      p.textContent = estado.modo === 'pasta' ? 'Sem subpastas aqui.' : 'Nenhuma imagem ou vídeo nesta pasta.';
      grade.append(p);
    }
    for (const item of visiveis) {
      if (estado.modo === 'pasta' && item.tipo !== 'pasta') continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'drive-item';
      b.title = item.nome;
      let visual;
      if (item.tipo !== 'pasta' && item.miniatura) {
        visual = document.createElement('img');
        visual.src = item.miniatura;
        visual.alt = '';
        visual.loading = 'lazy';
      } else {
        visual = document.createElement('span');
        visual.append(icone(item.tipo === 'pasta' ? 'pasta' : item.tipo === 'video' ? 'reels' : 'imagem'));
      }
      visual.className = 'drive-item__img';
      const nome = document.createElement('span');
      nome.className = 'drive-item__nome';
      nome.textContent = item.nome;
      const marca = document.createElement('span');
      marca.className = 'drive-item__marca';
      marca.append(icone('check'));
      b.append(visual, nome, marca);
      if (estado.selecao.has(item.id)) b.classList.add('drive-item--selecionado');
      b.addEventListener('click', () => {
        if (item.tipo === 'pasta') { carregar(item.id); return; }
        if (estado.selecao.has(item.id)) {
          estado.selecao.delete(item.id);
          b.classList.remove('drive-item--selecionado');
        } else {
          if (estado.modo === 'capa') {
            estado.selecao.clear();
            grade.querySelectorAll('.drive-item--selecionado').forEach((x) => x.classList.remove('drive-item--selecionado'));
          } else if (estado.selecao.size >= estado.limite) {
            rotuloSel.textContent = `No máximo ${estado.limite} itens.`;
            return;
          }
          estado.selecao.set(item.id, item);
          b.classList.add('drive-item--selecionado');
        }
        atualizarRodape();
      });
      grade.append(b);
    }
  }

  async function carregar(pastaId) {
    grade.replaceChildren(Object.assign(document.createElement('p'), { className: 'discreto', textContent: 'Carregando...' }));
    try {
      const resp = await fetch(`/api/drive/listar${pastaId ? `?pasta=${encodeURIComponent(pastaId)}` : ''}`);
      const dados = await resp.json();
      if (!resp.ok) throw new Error(dados.erro || 'Erro ao abrir o Drive.');
      if (!estado.pilha.length || estado.pilha[estado.pilha.length - 1].id !== dados.pasta.id) {
        estado.pilha.push({ id: dados.pasta.id, nome: dados.pasta.nome });
      }
      desenharTrilha();
      desenhar(dados.itens);
      atualizarRodape();
    } catch (e) {
      grade.replaceChildren(Object.assign(document.createElement('p'), { className: 'status-envio status-envio--erro', textContent: e.message }));
    }
  }

  confirmar.addEventListener('click', async () => {
    confirmar.disabled = true;
    const textoAntes = confirmar.textContent;
    confirmar.textContent = estado.modo === 'pasta' ? 'Salvando...' : 'Trazendo do Drive...';
    try {
      if (estado.modo === 'pasta') {
        const atual = estado.pilha[estado.pilha.length - 1];
        const resp = await fetch('/api/drive/biblioteca', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Csrf': estado.csrf }, body: JSON.stringify({ id: atual.id }),
        });
        const dados = await resp.json();
        if (!resp.ok) throw new Error(dados.erro);
        estado.aoConfirmar?.(dados);
      } else {
        const resp = await fetch('/api/drive/importar', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Csrf': estado.csrf },
          body: JSON.stringify({ ids: [...estado.selecao.keys()], finalidade: estado.modo }),
        });
        const dados = await resp.json();
        if (!resp.ok) throw new Error(dados.erro);
        estado.aoConfirmar?.(dados.midias);
      }
      dlg.close();
    } catch (e) {
      rotuloSel.textContent = e.message;
      confirmar.textContent = textoAntes;
      confirmar.disabled = false;
    }
  });

  function abrir(op) {
    estado = { modo: op.modo || 'feed', csrf: op.csrf, pilha: [], selecao: new Map(), aoConfirmar: op.aoConfirmar, limite: op.limite || 10 };
    titulo.lastChild.textContent = op.modo === 'pasta' ? ' Escolher pasta da biblioteca' : op.modo === 'capa' ? ' Capa do Drive' : ' Escolher do Drive';
    dlg.showModal();
    carregar(op.pasta || '');
  }

  return { abrir };
})();
