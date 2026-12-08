// Editor de post: mídias (envio, Drive, ordem por arrastar), tipo automático, capa do reels e prévia.
(() => {
  const form = document.getElementById('editor');
  if (!form) return;
  const estadoInicial = JSON.parse(form.dataset.estado || '{}');
  const csrf = form.dataset.csrf;
  const editavel = estadoInicial.editavel !== false;
  const el = (id) => document.getElementById(id);
  const lista = el('midias');
  const statusEnvio = el('status-envio');
  const tipoDetectado = el('tipo-detectado');
  const soltar = el('soltar');
  const capa = el('capa');
  const video = el('video-capa');
  const barra = el('quadro');
  const quadroTexto = el('quadro-texto');
  const capaImagem = el('capa-imagem');
  const removerCapa = el('remover-capa');
  const legenda = el('legenda');

  let midias = estadoInicial.midias || [];
  let capaMidia = estadoInicial.capa || null;
  let quadroMs = estadoInicial.quadroMs;
  let abaCapa = capaMidia ? 'imagem' : 'quadro';
  let formato = estadoInicial.formato === 'story' ? 'story' : 'feed';
  const escolhaFormato = el('formato-escolha');
  const repetirStory = el('repetir-story');

  function icone(nome, classe = 'ic') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', classe);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `/static/icones.svg#${nome}`);
    svg.append(use);
    return svg;
  }

  function botaoIcone(nome, rotulo, acao) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'botao-icone';
    b.setAttribute('aria-label', rotulo);
    b.title = rotulo;
    b.append(icone(nome));
    b.disabled = !editavel;
    b.addEventListener('click', acao);
    return b;
  }

  function mostrarStatus(texto, erro = false) {
    statusEnvio.textContent = texto;
    statusEnvio.classList.toggle('status-envio--erro', erro);
  }

  function tipoAtual() {
    if (!midias.length) return formato === 'story' ? 'story' : null;
    if (midias.length === 1) {
      if (formato === 'story') return 'story';
      return midias[0].tipo === 'video' ? 'reels' : 'imagem';
    }
    return 'carrossel';
  }

  // 1 mídia: pergunta se vai para o feed (post ou reels) ou para os stories.
  function desenharFormato() {
    const uma = midias.length === 1;
    escolhaFormato.hidden = !uma;
    if (uma) {
      const video = midias[0].tipo === 'video';
      el('formato-pergunta').textContent = video ? 'Este vídeo vai como reels ou stories?' : 'Esta imagem vai como post ou stories?';
      escolhaFormato.querySelector('[data-rotulo-feed]').textContent = video ? 'Reels' : 'Post no feed';
      escolhaFormato.querySelector('[data-detalhe-feed]').textContent = video ? 'Fica no perfil e no feed, com legenda' : 'Fica no perfil, com legenda';
      escolhaFormato.querySelector('[data-formato="feed"] use').setAttribute('href', `/static/icones.svg#${video ? 'reels' : 'imagem'}`);
      escolhaFormato.querySelectorAll('[data-formato]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.formato === formato)));
    }
    const story = tipoAtual() === 'story';
    repetirStory.hidden = !midias.length || story;
    el('campo-legenda').hidden = story;
    el('contadores').hidden = story;
    el('aviso-story').hidden = !story;
    el('previa').classList.toggle('previa--story', story);
    el('previa-legenda').hidden = story;
  }
  escolhaFormato.querySelectorAll('[data-formato]').forEach((b) => b.addEventListener('click', () => {
    if (!editavel) return;
    formato = b.dataset.formato;
    atualizar();
  }));

  // ---------- lista de mídias ----------
  let arrastando = null;
  function desenharMidias() {
    lista.replaceChildren();
    midias.forEach((m, i) => {
      const li = document.createElement('li');
      li.className = 'midia';
      li.draggable = editavel;
      li.dataset.indice = String(i);
      let visual;
      if (m.miniatura || (m.tipo === 'imagem' && m.url)) {
        visual = document.createElement('img');
        visual.src = m.miniatura || m.url;
        visual.alt = m.nome ? `Mídia ${i + 1}: ${m.nome}` : `Mídia ${i + 1}`;
      } else {
        visual = document.createElement('span');
        visual.append(icone(m.tipo === 'video' ? 'reels' : 'imagem', 'ic ic--grande'));
      }
      visual.className = 'midia__img';
      const num = Object.assign(document.createElement('span'), { className: 'midia__num', textContent: String(i + 1) });
      li.append(visual, num);
      if (m.tipo === 'video') {
        const t = document.createElement('span');
        t.className = 'midia__tipo';
        t.append(icone('reels', 'ic ic--p'), document.createTextNode('Vídeo'));
        li.append(t);
      }
      const acoes = document.createElement('div');
      acoes.className = 'midia__acoes';
      acoes.append(
        botaoIcone('esquerda', `Mover mídia ${i + 1} para antes`, () => mover(i, i - 1)),
        botaoIcone('lixeira', `Remover mídia ${i + 1}`, () => { midias.splice(i, 1); atualizar(); }),
        botaoIcone('direita', `Mover mídia ${i + 1} para depois`, () => mover(i, i + 1)),
      );
      li.append(acoes);
      li.addEventListener('dragstart', (ev) => { arrastando = i; li.classList.add('midia--arrastando'); ev.dataTransfer.effectAllowed = 'move'; });
      li.addEventListener('dragend', () => { arrastando = null; li.classList.remove('midia--arrastando'); });
      li.addEventListener('dragover', (ev) => { if (arrastando !== null) { ev.preventDefault(); li.classList.add('midia--alvo'); } });
      li.addEventListener('dragleave', () => li.classList.remove('midia--alvo'));
      li.addEventListener('drop', (ev) => {
        ev.preventDefault();
        li.classList.remove('midia--alvo');
        if (arrastando !== null && arrastando !== i) mover(arrastando, i);
      });
      lista.append(li);
    });
  }

  function mover(de, para) {
    if (para < 0 || para >= midias.length) return;
    const [m] = midias.splice(de, 1);
    midias.splice(para, 0, m);
    atualizar();
  }

  function rotuloTipo() {
    const t = tipoAtual();
    tipoDetectado.replaceChildren();
    if (!t) return;
    const nomes = { imagem: 'Post com 1 imagem', reels: 'Reels', carrossel: `Carrossel com ${midias.length} itens`, story: 'Stories' };
    const icones = { imagem: 'imagem', reels: 'reels', carrossel: 'carrossel', story: 'story' };
    tipoDetectado.append(icone(icones[t], 'ic ic--p'), document.createTextNode(` ${nomes[t]}`));
    if (midias.length > 10) tipoDetectado.append(document.createTextNode(' (máximo 10)'));
  }

  // ---------- capa do reels ----------
  function formatarTempo(ms) {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.${Math.floor((ms % 1000) / 100)}`;
  }

  function desenharCapa() {
    const reels = tipoAtual() === 'reels';
    capa.hidden = !reels;
    if (!reels) return;
    const vid = midias[0];
    if (vid.url && video.dataset.src !== vid.url) {
      video.dataset.src = vid.url;
      video.src = vid.url;
    }
    capa.querySelectorAll('[data-aba-capa]').forEach((b) => {
      const ativa = b.dataset.abaCapa === abaCapa;
      b.classList.toggle('alternar__opcao--ativa', ativa);
      b.setAttribute('aria-selected', String(ativa));
    });
    capa.querySelectorAll('[data-painel-capa]').forEach((p) => { p.hidden = p.dataset.painelCapa !== abaCapa; });
    capaImagem.replaceChildren();
    if (capaMidia) {
      const img = document.createElement('img');
      img.src = capaMidia.miniatura || capaMidia.url;
      img.alt = 'Capa escolhida';
      capaImagem.append(img);
    } else {
      capaImagem.append(Object.assign(document.createElement('p'), { className: 'discreto', textContent: 'Nenhuma imagem de capa. Será usado o quadro escolhido do vídeo.' }));
    }
    removerCapa.hidden = !capaMidia;
    if (!vid.url) quadroTexto.textContent = 'O vídeo já foi guardado no Drive; não dá para escolher outro quadro.';
  }

  video?.addEventListener('loadedmetadata', () => {
    barra.max = String(Math.floor(video.duration * 1000));
    const inicial = Math.min(quadroMs ?? 0, Number(barra.max));
    barra.value = String(inicial);
    video.currentTime = inicial / 1000;
    quadroTexto.textContent = `Quadro em ${formatarTempo(inicial)}`;
  });
  barra?.addEventListener('input', () => {
    quadroMs = Number(barra.value);
    video.currentTime = quadroMs / 1000;
    quadroTexto.textContent = `Quadro em ${formatarTempo(quadroMs)}`;
  });
  capa?.querySelectorAll('[data-aba-capa]').forEach((b) => b.addEventListener('click', () => { abaCapa = b.dataset.abaCapa; desenharCapa(); }));
  removerCapa?.addEventListener('click', () => { capaMidia = null; desenharCapa(); });

  // ---------- prévia e contadores ----------
  function atualizarPrevia() {
    const alvo = el('previa-midia');
    alvo.replaceChildren();
    const fonte = tipoAtual() === 'reels' && capaMidia ? capaMidia : midias[0];
    const src = fonte ? (fonte.miniatura || (fonte.tipo === 'imagem' ? fonte.url : null)) : null;
    if (src) {
      alvo.append(Object.assign(document.createElement('img'), { src, alt: '' }));
    } else {
      alvo.append(icone(fonte?.tipo === 'video' ? 'reels' : 'imagem', 'ic ic--grande'));
    }
    el('previa-legenda').textContent = legenda.value.slice(0, 300);
  }

  function contar() {
    el('contador').textContent = legenda.value.length.toLocaleString('pt-BR');
    el('hashtags').textContent = String((legenda.value.match(/#[\p{L}\p{N}_]+/gu) || []).length);
    atualizarPrevia();
  }
  legenda.addEventListener('input', contar);

  function atualizar() {
    desenharMidias();
    rotuloTipo();
    desenharCapa();
    desenharFormato();
    atualizarPrevia();
  }

  // ---------- envio de arquivos ----------
  async function capturarMiniaturaVideo(m) {
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      v.src = m.url;
      await new Promise((ok, falha) => { v.addEventListener('loadeddata', ok, { once: true }); v.addEventListener('error', falha, { once: true }); });
      v.currentTime = Math.min(0.5, v.duration / 2);
      await new Promise((ok) => v.addEventListener('seeked', ok, { once: true }));
      const c = document.createElement('canvas');
      c.width = 480;
      c.height = Math.round(480 * (v.videoHeight / v.videoWidth)) || 853;
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
      const resp = await fetch(`/midias/${m.id}/miniatura`, { method: 'POST', headers: { 'X-Csrf': csrf, 'Content-Type': 'image/jpeg' }, body: blob });
      const dados = await resp.json();
      if (dados.miniatura) { m.miniatura = dados.miniatura; atualizar(); }
    } catch { /* sem miniatura: o vídeo continua normal */ }
  }

  async function enviarArquivo(arquivo, finalidade) {
    const resp = await fetch(`/midias?finalidade=${finalidade}&nome=${encodeURIComponent(arquivo.name)}`, {
      method: 'POST',
      headers: { 'X-Csrf': csrf, 'Content-Type': arquivo.type || 'application/octet-stream' },
      body: arquivo,
    });
    const dados = await resp.json().catch(() => ({ erro: 'Resposta inválida do servidor.' }));
    if (!resp.ok) throw new Error(dados.erro || `Erro ${resp.status}`);
    return { id: dados.id, tipo: dados.tipo, url: dados.url, miniatura: dados.miniatura, nome: arquivo.name };
  }

  async function enviarVarios(arquivos) {
    let feitos = 0;
    for (const arquivo of arquivos) {
      if (midias.length >= 10) { mostrarStatus('Carrossel aceita no máximo 10 itens.', true); break; }
      mostrarStatus(`Enviando ${arquivo.name} (${feitos + 1} de ${arquivos.length})...`);
      try {
        const m = await enviarArquivo(arquivo, 'feed');
        midias.push(m);
        atualizar();
        feitos++;
        if (m.tipo === 'video' && !m.miniatura) capturarMiniaturaVideo(m);
      } catch (e) {
        mostrarStatus(`${arquivo.name}: ${e.message}`, true);
        return;
      }
    }
    if (feitos) mostrarStatus(`${feitos} arquivo(s) adicionado(s). Lembre de salvar.`);
  }

  el('arquivo')?.addEventListener('change', (ev) => { enviarVarios([...ev.target.files]); ev.target.value = ''; });
  el('arquivo-capa')?.addEventListener('change', async (ev) => {
    const arquivo = ev.target.files[0];
    ev.target.value = '';
    if (!arquivo) return;
    mostrarStatus('Enviando capa...');
    try {
      capaMidia = await enviarArquivo(arquivo, 'capa');
      mostrarStatus('Capa adicionada. Lembre de salvar.');
      atualizar();
    } catch (e) { mostrarStatus(e.message, true); }
  });

  if (editavel) {
    ['dragenter', 'dragover'].forEach((t) => soltar.addEventListener(t, (ev) => {
      if (ev.dataTransfer?.types?.includes('Files')) { ev.preventDefault(); soltar.classList.add('soltar--ativo'); }
    }));
    ['dragleave', 'drop'].forEach((t) => soltar.addEventListener(t, () => soltar.classList.remove('soltar--ativo')));
    soltar.addEventListener('drop', (ev) => {
      if (!ev.dataTransfer?.files?.length) return;
      ev.preventDefault();
      enviarVarios([...ev.dataTransfer.files]);
    });
  }

  // ---------- Google Drive ----------
  document.querySelectorAll('[data-abrir-drive]').forEach((b) => b.addEventListener('click', () => {
    const modo = b.dataset.abrirDrive;
    window.SocialDrive.abrir({
      modo, csrf, limite: Math.max(1, 10 - midias.length),
      aoConfirmar: (lista) => {
        const novos = lista.map((m) => ({ id: m.id, tipo: m.tipo, url: m.url, miniatura: m.url_miniatura, nome: m.nome }));
        if (modo === 'capa') {
          capaMidia = novos[0] || capaMidia;
          abaCapa = 'imagem';
        } else {
          for (const m of novos) if (!midias.some((x) => x.id === m.id)) midias.push(m);
          novos.filter((m) => m.tipo === 'video' && !m.miniatura).forEach(capturarMiniaturaVideo);
        }
        mostrarStatus(`${novos.length} arquivo(s) trazido(s) do Drive. Lembre de salvar.`);
        atualizar();
      },
    });
  }));

  // ---------- salvar ----------
  form.addEventListener('submit', () => {
    el('midia_ids').value = midias.map((m) => m.id).join(',');
    el('formato').value = tipoAtual() === 'story' ? 'story' : 'feed';
    const reels = tipoAtual() === 'reels';
    el('capa_midia_id').value = reels && capaMidia ? String(capaMidia.id) : '';
    el('thumb_offset_ms').value = reels && quadroMs !== null && quadroMs !== undefined ? String(quadroMs) : '';
  });

  contar();
  atualizar();
})();
