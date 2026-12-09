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

  // ---------- prévia (parecida com o Instagram) ----------
  const previa = el('previa');
  let abaPrevia = 'feed';
  let slide = 0;

  function no(tag, classe, texto) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined) n.textContent = texto;
    return n;
  }
  function avatar() { const a = no('span', 'ig__avatar'); a.append(no('span', '', 'D')); return a; }
  function fonteImagem(m) { return m ? (m.tipo === 'imagem' ? m.url || m.miniatura : m.miniatura) : null; }
  function proporcao(m) { return m && m.largura && m.altura ? m.largura / m.altura : 0.8; }

  // Legenda com o nome em negrito e hashtags em azul; corta em 2 linhas com "mais".
  function legendaIg(classe, limite = 90) {
    const p = no('p', classe);
    p.append(no('strong', '', 'deliveryzim'), document.createTextNode(' '));
    const completo = legenda.value.trim();
    // Como no app: só o começo da legenda, com "mais" quando houver continuação.
    const quebra = completo.indexOf('\n');
    let texto = quebra >= 0 ? completo.slice(0, quebra) : completo;
    if (texto.length > limite) texto = texto.slice(0, limite).replace(/\s+\S*$/, '');
    const cortado = texto.length < completo.length;
    for (const parte of texto.split(/(#[\p{L}\p{N}_]+)/u)) {
      if (!parte) continue;
      p.append(parte.startsWith('#') ? no('span', 'ig__tag', parte) : document.createTextNode(parte));
    }
    if (cortado) p.append(no('span', 'ig__vazio', '... mais'));
    if (!completo) p.append(no('span', 'ig__vazio', 'A legenda aparece aqui.'));
    return p;
  }

  function quandoTexto() {
    const agora = form.querySelector('input[name="quando"][value="agora"]')?.checked;
    const v = form.querySelector('input[name="agendado_para"]')?.value;
    if (agora) return 'Agora';
    if (!v) return 'Sem data';
    const [d, h] = v.split('T');
    const [, mes, dia] = d.split('-');
    return `${dia}/${mes} às ${h}`;
  }

  function previaFeed() {
    const card = no('div', 'ig ig--feed');
    const topo = no('div', 'ig__topo');
    topo.append(avatar(), no('strong', '', 'deliveryzim'), icone('reticencias', 'ic ig__mais'));
    const area = no('div', 'ig__midia');
    area.style.aspectRatio = String(Math.min(1.91, Math.max(0.8, proporcao(midias[0]))));
    const fotos = midias.filter(Boolean);
    if (!fotos.length) area.append(icone('imagem', 'ic ic--grande'));
    slide = Math.min(slide, Math.max(0, fotos.length - 1));
    fotos.forEach((m, i) => {
      const src = fonteImagem(m);
      const item = src ? Object.assign(no('img', 'ig__foto'), { src, alt: '' }) : no('div', 'ig__foto ig__foto--vazia');
      if (!src) item.append(icone(m.tipo === 'video' ? 'reels' : 'imagem', 'ic ic--grande'));
      item.hidden = i !== slide;
      area.append(item);
    });
    if (fotos.length > 1) {
      area.append(no('span', 'ig__contador', `${slide + 1}/${fotos.length}`));
      if (slide > 0) area.append(setaPrevia('esquerda', -1));
      if (slide < fotos.length - 1) area.append(setaPrevia('direita', 1));
    }
    const acoes = no('div', 'ig__acoes');
    acoes.append(icone('coracao'), icone('comentario'), icone('enviar'));
    if (fotos.length > 1) {
      const pontos = no('span', 'ig__pontos');
      fotos.forEach((_, i) => pontos.append(no('i', i === slide ? 'ativo' : '')));
      acoes.append(pontos);
    } else acoes.append(no('span', 'ig__espaco'));
    acoes.append(icone('salvar'));
    card.append(topo, area, acoes, legendaIg('ig__legenda'), no('p', 'ig__data', quandoTexto()));
    return card;
  }
  function setaPrevia(nome, passo) {
    const b = no('button', `ig__seta ig__seta--${nome}`);
    b.type = 'button';
    b.setAttribute('aria-label', passo < 0 ? 'Foto anterior' : 'Próxima foto');
    b.append(icone(nome, 'ic ic--p'));
    b.addEventListener('click', () => { slide += passo; atualizarPrevia(); });
    return b;
  }

  function previaReels() {
    const card = no('div', 'ig ig--vertical ig--reels');
    const m = midias[0];
    const capaSrc = capaMidia ? fonteImagem(capaMidia) : m?.miniatura;
    if (m?.url) {
      const v = Object.assign(no('video', 'ig__fundo'), { src: m.url, muted: true, loop: true, playsInline: true, autoplay: true, preload: 'metadata' });
      if (capaSrc) v.poster = capaSrc;
      card.append(v);
    } else if (capaSrc) card.append(Object.assign(no('img', 'ig__fundo'), { src: capaSrc, alt: '' }));
    const lado = no('div', 'ig__lado');
    for (const n of ['coracao', 'comentario', 'enviar', 'reticencias']) lado.append(icone(n));
    const base = no('div', 'ig__base');
    const quem = no('div', 'ig__quem');
    quem.append(avatar(), no('strong', '', 'deliveryzim'), no('span', 'ig__seguir', 'Seguir'));
    const audio = no('p', 'ig__audio');
    audio.append(icone('musica', 'ic ic--p'), document.createTextNode(' deliveryzim · Áudio original'));
    base.append(quem, legendaIg('ig__legenda ig__legenda--clara', 60), audio);
    card.append(no('span', 'ig__titulo', 'Reels'), lado, base);
    return card;
  }

  // Stories: modo 1 e stories normais mostram a mídia; modo 2 mostra o card do post compartilhado.
  function previaStory(comoCard) {
    const card = no('div', 'ig ig--vertical ig--story');
    const m = midias[0];
    const barras = no('div', 'ig__barras'); barras.append(no('i'));
    const topo = no('div', 'ig__topo ig__topo--story');
    topo.append(avatar(), no('strong', '', 'deliveryzim'), no('span', 'ig__tempo', 'agora'));
    if (comoCard) {
      card.classList.add('ig--story-card');
      const cartao = no('div', 'ig__cartao');
      const ct = no('div', 'ig__topo'); ct.append(avatar(), no('strong', '', 'deliveryzim'));
      const src = fonteImagem(m);
      const f = src ? Object.assign(no('img', ''), { src, alt: '' }) : no('div', 'ig__foto--vazia');
      cartao.append(ct, f, legendaIg('ig__legenda ig__legenda--curta', 50));
      card.append(cartao);
    } else if (m?.tipo === 'video' && m.url) {
      const v = Object.assign(no('video', 'ig__fundo'), { src: m.url, muted: true, loop: true, playsInline: true, autoplay: true });
      if (m.miniatura) v.poster = m.miniatura;
      card.append(v);
    } else {
      const src = fonteImagem(m);
      const vertical = proporcao(m) > 0.5 && proporcao(m) < 0.62;
      if (src && vertical) card.append(Object.assign(no('img', 'ig__fundo'), { src, alt: '' }));
      else if (src) {
        card.classList.add('ig--story-marca');
        card.append(Object.assign(no('img', 'ig__emoldurada'), { src, alt: '' }));
      } else card.append(icone('story', 'ic ic--grande'));
    }
    const base = no('div', 'ig__resposta');
    base.append(no('span', 'ig__campo', 'Enviar mensagem'), icone('coracao'), icone('enviar'));
    card.append(barras, topo, base);
    return card;
  }

  function atualizarPrevia() {
    const tipo = tipoAtual();
    const compartilhar = el('compartilhar')?.checked && tipo && tipo !== 'story';
    const modo = form.querySelector('input[name="compartilhar_modo"]:checked')?.value || '2';
    el('previa-abas').hidden = !compartilhar;
    if (!compartilhar) abaPrevia = 'feed';
    el('previa-abas').querySelectorAll('[data-previa]').forEach((b) => b.classList.toggle('alternar__opcao--ativa', b.dataset.previa === abaPrevia));
    let conteudo;
    let nota = '';
    if (tipo === 'story') { conteudo = previaStory(false); nota = 'Stories ficam 24 horas no ar.'; }
    else if (abaPrevia === 'story' && compartilhar) {
      conteudo = previaStory(modo === '2');
      nota = modo === '2' ? 'Você compartilha pelo app com 2 toques; o link chega no seu WhatsApp quando o post sair.' : 'Story publicado sozinho logo depois do post.';
    } else if (tipo === 'reels') { conteudo = previaReels(); nota = 'No perfil, o reels aparece cortado no centro.'; }
    else conteudo = previaFeed();
    previa.replaceChildren(conteudo);
    el('previa-nota').textContent = nota;
  }
  el('previa-abas').querySelectorAll('[data-previa]').forEach((b) => b.addEventListener('click', () => { abaPrevia = b.dataset.previa; atualizarPrevia(); }));

  // Configurações que dependem do formato e do "quando publicar".
  function atualizarConfig() {
    const tipo = tipoAtual();
    const marcado = el('compartilhar')?.checked;
    el('compartilhar-modos').hidden = !marcado;
    el('sem-config').hidden = !(el('repetir-story').hidden && capa.hidden);
    const agora = form.querySelector('input[name="quando"][value="agora"]')?.checked;
    el('campo-data').hidden = Boolean(agora);
    const principal = el('botao-principal');
    principal.querySelector('span').textContent = agora ? principal.dataset.textoAgora : principal.dataset.textoAgendar;
    el('bloco-legenda').classList.toggle('bloco--story', tipo === 'story');
  }
  form.querySelectorAll('input[name="quando"], input[name="compartilhar_modo"], #compartilhar, input[name="agendado_para"]').forEach((i) => i.addEventListener('change', () => { atualizarConfig(); atualizarPrevia(); }));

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
    atualizarConfig();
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
      mostrarStatus(`Enviando ${arquivo.name} para o Drive (${feitos + 1} de ${arquivos.length})...`);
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
        const novos = lista.map((m) => ({ id: m.id, tipo: m.tipo, url: m.url, miniatura: m.url_miniatura, nome: m.nome, largura: m.largura, altura: m.altura }));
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
