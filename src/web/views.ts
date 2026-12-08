// Páginas do painel. HTML renderizado no servidor; CSS e JS em public/.
import type { PostCompleto, MidiaVisivel } from '../servico.ts';
import type { StatusPost } from '../db.ts';
import { escapar as e, formatarDataLocal, paraInputLocal, partesNoFuso } from '../util.ts';

export const ROTULO_STATUS: Record<StatusPost, string> = {
  rascunho: 'Rascunho',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovado: 'Aprovado',
  publicando: 'Publicando',
  publicado: 'Publicado',
  erro: 'Erro',
  cancelado: 'Cancelado',
};
const ROTULO_TIPO: Record<string, string> = { imagem: 'Post', carrossel: 'Carrossel', reels: 'Reels' };
const ICONE_TIPO: Record<string, string> = { imagem: 'imagem', carrossel: 'carrossel', reels: 'reels' };
const ROTULO_ORIGEM: Record<string, string> = { painel: 'Você', claude: 'Claude', hermes: 'Hermes', mcp: 'IA', sistema: 'Sistema' };
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function icone(nome: string, classe = 'ic'): string {
  return `<svg class="${classe}" aria-hidden="true" focusable="false"><use href="/static/icones.svg#${nome}"></use></svg>`;
}

function selo(status: StatusPost): string {
  return `<span class="selo selo--${status}">${ROTULO_STATUS[status]}</span>`;
}

function hora(iso: string | null, fuso: string): string {
  if (!iso) return '';
  const p = partesNoFuso(new Date(iso), fuso);
  return `${p.hora}:${p.minuto}`;
}

function csrfInput(csrf: string): string {
  return `<input type="hidden" name="csrf" value="${e(csrf)}">`;
}

export type Pagina = 'calendario' | 'fila' | 'novo' | 'metricas' | 'config' | 'post';

export function layout(op: { titulo: string; conteudo: string; csrf?: string; logado?: boolean; ativo?: Pagina; aviso?: string | null; erro?: string | null; scripts?: string[]; pendentes?: number }): string {
  const item = (href: string, nome: Pagina, ic: string, texto: string, extra = '') =>
    `<a href="${href}" class="menu__item${op.ativo === nome ? ' menu__item--ativo' : ''}"${op.ativo === nome ? ' aria-current="page"' : ''}>${icone(ic)}<span>${texto}</span>${extra}</a>`;
  const contador = op.pendentes ? `<span class="menu__contador" aria-label="${op.pendentes} aguardando aprovação">${op.pendentes}</span>` : '';
  const menu = op.logado ? `
  <aside class="lateral">
    <a class="lateral__marca" href="/">${icone('instagram', 'ic ic--marca')}<span><strong>Social</strong><small>@deliveryzim</small></span></a>
    <nav class="menu" aria-label="Principal">
      ${item('/calendario', 'calendario', 'calendario', 'Calendário')}
      ${item('/fila', 'fila', 'fila', 'Fila', contador)}
      ${item('/posts/novo', 'novo', 'mais', 'Novo post')}
      ${item('/metricas', 'metricas', 'metricas', 'Métricas')}
      ${item('/configuracoes', 'config', 'config', 'Configurações')}
    </nav>
    <form method="post" action="/sair" class="lateral__sair">${csrfInput(op.csrf ?? '')}<button class="menu__item">${icone('sair')}<span>Sair</span></button></form>
  </aside>` : '';
  const msgs = `${op.aviso ? `<p class="alerta alerta--ok" role="status">${icone('check')}<span>${e(op.aviso)}</span></p>` : ''}${op.erro ? `<p class="alerta alerta--erro" role="alert">${icone('alerta')}<span>${e(op.erro)}</span></p>` : ''}`;
  const scripts = (op.scripts ?? []).map((s) => `<script src="/static/js/${s}" defer></script>`).join('');
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${e(op.titulo)} · Social</title>
<link rel="stylesheet" href="/static/css/app.css">
<script src="/static/js/app.js" defer></script>
${scripts}
</head>
<body class="${op.logado ? 'com-menu' : 'sem-menu'}">
${menu}
<main class="conteudo">${msgs}${op.conteudo}</main>
</body>
</html>`;
}

export function paginaLogin(erro: string | null): string {
  return layout({
    titulo: 'Entrar', erro,
    conteudo: `
    <section class="login">
      <div class="login__marca">${icone('instagram', 'ic ic--grande')}<div><strong>Social</strong><span>@deliveryzim</span></div></div>
      <form method="post" action="/login" class="form">
        <label>Senha<input type="password" name="senha" autocomplete="current-password" required autofocus></label>
        <button class="botao botao--principal botao--largo">Entrar</button>
      </form>
    </section>`,
  });
}

function capaDoPost(p: PostCompleto): string | null {
  if (p.tipo === 'reels' && p.capa?.url_miniatura) return p.capa.url_miniatura;
  return p.midias.find((m) => m.url_miniatura)?.url_miniatura ?? null;
}

function miniatura(p: PostCompleto, classe = 'mini'): string {
  const url = capaDoPost(p);
  if (url) return `<img class="${classe}" src="${e(url)}" alt="" loading="lazy">`;
  return `<span class="${classe} ${classe}--vazia">${icone(ICONE_TIPO[p.tipo] ?? 'imagem')}</span>`;
}

function tipoTexto(p: PostCompleto): string {
  return `${icone(ICONE_TIPO[p.tipo] ?? 'imagem', 'ic ic--p')} ${ROTULO_TIPO[p.tipo]}${p.tipo === 'carrossel' ? ` · ${p.midias.length}` : ''}`;
}

// ---------- calendário ----------
export type DiaCalendario = { data: string; dia: number; doMes: boolean; hoje: boolean; posts: PostCompleto[] };

export function paginaCalendario(op: {
  modo: 'mes' | 'semana'; titulo: string; anterior: string; proximo: string; hojeHref: string; outroModoHref: string;
  dias: DiaCalendario[]; pendentes: number; erros: number; fuso: string; csrf: string; aviso?: string | null; erro?: string | null;
}): string {
  const chip = (p: PostCompleto) => `
    <a class="chip chip--${p.status}" href="/posts/${p.id}" title="${e(ROTULO_STATUS[p.status])}: ${e(p.legenda.slice(0, 80))}">
      ${miniatura(p, 'chip__mini')}
      <span class="chip__texto"><span class="chip__hora">${hora(p.agendado_para, op.fuso)}</span><span class="chip__status">${ROTULO_STATUS[p.status]}</span></span>
    </a>`;
  const cartao = (p: PostCompleto) => `
    <a class="cartao-semana cartao-semana--${p.status}" href="/posts/${p.id}">
      ${miniatura(p, 'cartao-semana__mini')}
      <span class="cartao-semana__linha"><strong>${hora(p.agendado_para, op.fuso)}</strong><span class="discreto">${tipoTexto(p)}</span></span>
      ${selo(p.status)}
      <span class="cartao-semana__legenda">${e(p.legenda.slice(0, 90))}</span>
    </a>`;
  const avisoFila = op.pendentes || op.erros ? `
    <div class="faixa">
      ${op.erros ? `<p class="faixa__item faixa__item--erro">${icone('alerta')}<span>${op.erros} post(s) com erro</span></p>` : ''}
      ${op.pendentes ? `<p class="faixa__item">${icone('relogio')}<span>${op.pendentes} post(s) aguardando sua aprovação</span></p>` : ''}
      <div class="faixa__acoes">
        <a class="botao" href="/fila">Ver fila</a>
        ${op.pendentes ? `<form method="post" action="/aprovar-semana">${csrfInput(op.csrf)}<button class="botao botao--principal">${icone('check')}Aprovar os próximos 8 dias</button></form>` : ''}
      </div>
    </div>` : '';
  const cabecalhoDias = DIAS.map((d) => `<div class="cal__dia-semana">${d}</div>`).join('');
  const grade = op.modo === 'mes'
    ? `<div class="cal cal--mes" role="grid" aria-label="${e(op.titulo)}">${cabecalhoDias}${op.dias.map((d) => `
        <div class="cal__celula${d.doMes ? '' : ' cal__celula--fora'}${d.hoje ? ' cal__celula--hoje' : ''}" role="gridcell">
          <a class="cal__numero" href="/posts/novo?data=${d.data}" title="Novo post neste dia">${d.dia}</a>
          <div class="cal__posts">${d.posts.map(chip).join('')}</div>
        </div>`).join('')}</div>`
    : `<div class="cal cal--semana">${op.dias.map((d, i) => `
        <section class="cal__coluna${d.hoje ? ' cal__coluna--hoje' : ''}">
          <header class="cal__coluna-topo"><span>${DIAS[i]}</span><strong>${d.dia}</strong><a href="/posts/novo?data=${d.data}" class="botao-icone" aria-label="Novo post em ${d.dia}">${icone('mais')}</a></header>
          ${d.posts.length ? d.posts.map(cartao).join('') : '<p class="cal__vazio">Livre</p>'}
        </section>`).join('')}</div>`;
  const agenda = op.dias.filter((d) => d.posts.length && (op.modo === 'semana' || d.doMes));
  const listaAgenda = `<div class="agenda">${agenda.length ? agenda.map((d) => `
      <section class="agenda__dia${d.hoje ? ' agenda__dia--hoje' : ''}">
        <h3>${DIAS[new Date(`${d.data}T12:00:00Z`).getUTCDay()]}, ${d.dia}</h3>
        ${d.posts.map(cartao).join('')}
      </section>`).join('') : '<p class="vazio">Nenhum post neste período.</p>'}</div>`;
  return layout({
    titulo: 'Calendário', logado: true, ativo: 'calendario', csrf: op.csrf, aviso: op.aviso, erro: op.erro, pendentes: op.pendentes,
    conteudo: `
    <header class="topo-pagina">
      <h1>${e(op.titulo)}</h1>
      <div class="topo-pagina__acoes">
        <div class="grupo-botoes" role="group" aria-label="Navegar">
          <a class="botao-icone" href="${op.anterior}" aria-label="Anterior">${icone('esquerda')}</a>
          <a class="botao" href="${op.hojeHref}">Hoje</a>
          <a class="botao-icone" href="${op.proximo}" aria-label="Próximo">${icone('direita')}</a>
        </div>
        <div class="alternar" role="group" aria-label="Visualização">
          <a class="alternar__opcao${op.modo === 'mes' ? ' alternar__opcao--ativa' : ''}" href="${op.modo === 'mes' ? '#' : op.outroModoHref}">Mês</a>
          <a class="alternar__opcao${op.modo === 'semana' ? ' alternar__opcao--ativa' : ''}" href="${op.modo === 'semana' ? '#' : op.outroModoHref}">Semana</a>
        </div>
        <a class="botao botao--principal" href="/posts/novo">${icone('mais')}Novo post</a>
      </div>
    </header>
    ${avisoFila}
    <div class="legenda-status" aria-hidden="true">
      <span class="ponto ponto--rascunho"></span>Rascunho <span class="ponto ponto--aguardando_aprovacao"></span>Aguardando
      <span class="ponto ponto--aprovado"></span>Aprovado <span class="ponto ponto--publicado"></span>Publicado <span class="ponto ponto--erro"></span>Erro
    </div>
    <div class="so-grande">${grade}</div>
    <div class="so-pequeno">${listaAgenda}</div>`,
  });
}

// ---------- fila ----------
function cartaoPost(p: PostCompleto, fuso: string, csrf: string): string {
  const podeAprovar = ['rascunho', 'aguardando_aprovacao', 'erro'].includes(p.status);
  return `
  <article class="post">
    <a href="/posts/${p.id}" class="post__mini">${miniatura(p)}</a>
    <div class="post__info">
      <div class="post__linha">${selo(p.status)} <span class="discreto">${tipoTexto(p)} · ${icone(p.criado_por === 'painel' ? 'instagram' : 'robo', 'ic ic--p')} ${ROTULO_ORIGEM[p.criado_por] ?? e(p.criado_por)}</span></div>
      <a href="/posts/${p.id}" class="post__data">${e(formatarDataLocal(p.agendado_para, fuso) || 'Sem data')}</a>
      <p class="post__legenda">${e(p.legenda.slice(0, 180))}${p.legenda.length > 180 ? '…' : ''}</p>
      ${p.erro ? `<p class="post__erro">${icone('alerta', 'ic ic--p')} ${e(p.erro)}</p>` : ''}
      ${p.permalink ? `<a href="${e(p.permalink)}" target="_blank" rel="noopener" class="link-externo">Ver no Instagram ${icone('externo', 'ic ic--p')}</a>` : ''}
    </div>
    <div class="post__acoes">
      ${podeAprovar ? `<form method="post" action="/posts/${p.id}/aprovar">${csrfInput(csrf)}<button class="botao botao--principal">${icone('check')}Aprovar</button></form>` : ''}
      <a class="botao" href="/posts/${p.id}">Abrir</a>
    </div>
  </article>`;
}

export function paginaFila(op: { aguardando: PostCompleto[]; proximos: PostCompleto[]; erros: PostCompleto[]; recentes: PostCompleto[]; fuso: string; csrf: string; tokenStatus: string | null; tokenErro: string | null; aviso?: string | null; erro?: string | null }): string {
  const bloco = (titulo: string, lista: PostCompleto[], vazio: string, extra = '') => `
    <section class="bloco">
      <div class="bloco__topo"><h2>${titulo} <span class="contagem">${lista.length}</span></h2>${extra}</div>
      ${lista.length ? lista.map((p) => cartaoPost(p, op.fuso, op.csrf)).join('') : `<p class="vazio">${vazio}</p>`}
    </section>`;
  const aprovarSemana = op.aguardando.some((p) => p.status === 'aguardando_aprovacao')
    ? `<form method="post" action="/aprovar-semana">${csrfInput(op.csrf)}<button class="botao botao--principal">${icone('check')}Aprovar os próximos 8 dias</button></form>`
    : '';
  const token = op.tokenStatus === 'erro'
    ? `<p class="alerta alerta--erro" role="alert">${icone('alerta')}<span>O token da Meta não está funcionando: ${e(op.tokenErro)}. Nenhum post será publicado até ele ser trocado.</span></p>`
    : '';
  return layout({
    titulo: 'Fila', logado: true, ativo: 'fila', csrf: op.csrf, aviso: op.aviso, erro: op.erro,
    pendentes: op.aguardando.filter((p) => p.status === 'aguardando_aprovacao').length,
    conteudo: `
    ${token}
    <header class="topo-pagina"><h1>Fila</h1><div class="topo-pagina__acoes"><a class="botao botao--principal" href="/posts/novo">${icone('mais')}Novo post</a></div></header>
    ${op.erros.length ? bloco('Com erro', op.erros, '') : ''}
    ${bloco('Aguardando sua aprovação', op.aguardando, 'Nada esperando aprovação.', aprovarSemana)}
    ${bloco('Próximos aprovados', op.proximos, 'Nenhum post aprovado para os próximos dias.')}
    ${bloco('Publicados recentemente', op.recentes, 'Nenhum post publicado nos últimos 14 dias.')}`,
  });
}

// ---------- editor ----------
function midiaJson(m: MidiaVisivel) {
  return { id: m.id, tipo: m.tipo, url: m.local_removido ? null : m.url, miniatura: m.url_miniatura, nome: m.nome_original, drive: m.drive_link };
}

export function paginaEditor(op: { post: PostCompleto | null; fuso: string; csrf: string; dataInicial?: string | null; driveConectado: boolean; erro?: string | null; aviso?: string | null; pendentes: number }): string {
  const p = op.post;
  const editavel = !p || ['rascunho', 'aguardando_aprovacao', 'aprovado', 'erro'].includes(p.status);
  const dados = {
    midias: (p?.midias ?? []).map(midiaJson),
    capa: p?.capa ? midiaJson(p.capa) : null,
    quadroMs: p?.thumb_offset_ms ?? null,
    drive: op.driveConectado,
    editavel,
  };
  const valorData = p?.agendado_para ? paraInputLocal(p.agendado_para, op.fuso) : (op.dataInicial ? `${op.dataInicial}T15:00` : '');
  const acoes = p ? `
    <div class="acoes-post">
      ${['rascunho', 'aguardando_aprovacao', 'erro'].includes(p.status) ? `<form method="post" action="/posts/${p.id}/aprovar">${csrfInput(op.csrf)}<button class="botao botao--principal">${icone('check')}Aprovar</button></form>` : ''}
      ${['aguardando_aprovacao', 'aprovado'].includes(p.status) ? `
        <form method="post" action="/posts/${p.id}/devolver" class="form-linha">
          ${csrfInput(op.csrf)}
          <input type="text" name="motivo" placeholder="O que ajustar (opcional)" aria-label="O que ajustar">
          <button class="botao">Pedir ajuste</button>
        </form>` : ''}
      ${editavel ? `<form method="post" action="/posts/${p.id}/cancelar" data-confirmar="Tirar este post da fila?">${csrfInput(op.csrf)}<button class="botao botao--perigo">${icone('lixeira')}Cancelar post</button></form>` : ''}
    </div>` : '';
  const info = p ? `
    <div class="post-info">
      ${selo(p.status)}
      <span class="discreto">${icone(p.criado_por === 'painel' ? 'instagram' : 'robo', 'ic ic--p')} Criado por ${ROTULO_ORIGEM[p.criado_por] ?? e(p.criado_por)} · #${p.id}</span>
      ${p.permalink ? `<a href="${e(p.permalink)}" target="_blank" rel="noopener" class="link-externo">Ver no Instagram ${icone('externo', 'ic ic--p')}</a>` : ''}
    </div>
    ${p.erro ? `<p class="alerta alerta--erro">${icone('alerta')}<span>${e(p.erro)}</span></p>` : ''}
    ${p.observacao ? `<p class="nota"><strong>Observação:</strong> ${e(p.observacao)}</p>` : ''}` : '';
  const botaoDrive = op.driveConectado
    ? `<button type="button" class="botao" data-abrir-drive="feed">${icone('drive')}Escolher do Drive</button>`
    : `<a class="botao" href="/configuracoes">${icone('drive')}Conectar o Drive</a>`;
  return layout({
    titulo: p ? `Post #${p.id}` : 'Novo post', logado: true, ativo: p ? 'post' : 'novo', csrf: op.csrf, erro: op.erro, aviso: op.aviso, pendentes: op.pendentes,
    scripts: ['drive.js', 'editor.js'],
    conteudo: `
    <header class="topo-pagina"><h1>${p ? `Post #${p.id}` : 'Novo post'}</h1><div class="topo-pagina__acoes"><a class="botao" href="/calendario">${icone('calendario')}Calendário</a></div></header>
    ${info}
    ${acoes}
    <form method="post" action="${p ? `/posts/${p.id}` : '/posts'}" class="editor" id="editor" data-csrf="${e(op.csrf)}" data-estado="${e(JSON.stringify(dados))}">
      ${csrfInput(op.csrf)}
      <input type="hidden" name="midia_ids" id="midia_ids">
      <input type="hidden" name="capa_midia_id" id="capa_midia_id">
      <input type="hidden" name="thumb_offset_ms" id="thumb_offset_ms">
      <fieldset ${editavel ? '' : 'disabled'} class="editor__grade">
        <section class="painel-bloco editor__midias">
          <div class="painel-bloco__topo">
            <h2>Mídias</h2>
            <p class="tipo-detectado" id="tipo-detectado" aria-live="polite"></p>
          </div>
          <div class="soltar" id="soltar">
            ${icone('upload', 'ic ic--grande')}
            <p><strong>Arraste imagens ou um vídeo para cá</strong><br><span class="discreto">JPEG, PNG, WEBP ou MP4. 1 vídeo vira reels, 1 imagem vira post, 2 ou mais viram carrossel.</span></p>
            <div class="soltar__botoes">
              <label class="botao">${icone('upload')}Enviar do computador<input type="file" id="arquivo" accept="image/jpeg,image/png,image/webp,video/mp4" multiple hidden></label>
              ${botaoDrive}
            </div>
          </div>
          <p class="status-envio" id="status-envio" role="status"></p>
          <ol class="midias" id="midias" aria-label="Ordem das mídias"></ol>
          <section class="capa" id="capa" hidden>
            <h3>Capa do reels</h3>
            <div class="alternar alternar--pequeno" role="tablist">
              <button type="button" class="alternar__opcao" role="tab" data-aba-capa="quadro">Quadro do vídeo</button>
              <button type="button" class="alternar__opcao" role="tab" data-aba-capa="imagem">Imagem de capa</button>
            </div>
            <div class="capa__aba" data-painel-capa="quadro">
              <video id="video-capa" muted playsinline preload="metadata"></video>
              <label class="capa__barra">Arraste para escolher o quadro<input type="range" id="quadro" min="0" max="0" step="100" value="0"></label>
              <p class="discreto" id="quadro-texto"></p>
            </div>
            <div class="capa__aba" data-painel-capa="imagem" hidden>
              <div class="capa__imagem" id="capa-imagem"></div>
              <div class="soltar__botoes">
                <label class="botao">${icone('upload')}Enviar capa<input type="file" id="arquivo-capa" accept="image/jpeg,image/png,image/webp" hidden></label>
                ${op.driveConectado ? `<button type="button" class="botao" data-abrir-drive="capa">${icone('drive')}Capa do Drive</button>` : ''}
                <button type="button" class="botao botao--perigo" id="remover-capa" hidden>${icone('x')}Remover capa</button>
              </div>
              <p class="discreto">Formato ideal 1080 x 1920 (9:16).</p>
            </div>
          </section>
        </section>
        <section class="painel-bloco editor__texto">
          <label>Data e hora (horário de Fortaleza)<input type="datetime-local" name="agendado_para" value="${e(valorData)}"></label>
          <label>Legenda
            <textarea name="legenda" rows="14" maxlength="2200" id="legenda" placeholder="Escreva a legenda com as hashtags">${e(p?.legenda ?? '')}</textarea>
          </label>
          <p class="contadores discreto"><span id="contador">0</span> / 2.200 caracteres · <span id="hashtags">0</span> / 30 hashtags</p>
          <div class="previa" aria-hidden="true">
            <div class="previa__topo">${icone('instagram', 'ic ic--p')} deliveryzim</div>
            <div class="previa__midia" id="previa-midia"></div>
            <p class="previa__legenda" id="previa-legenda"></p>
          </div>
          <button class="botao botao--principal botao--largo">${icone('check')}${p ? 'Salvar alterações' : 'Criar rascunho'}</button>
        </section>
      </fieldset>
    </form>
    ${dialogoDrive()}`,
  });
}

function dialogoDrive(): string {
  return `
  <dialog class="dialogo" id="dialogo-drive" aria-labelledby="dialogo-drive-titulo">
    <header class="dialogo__topo">
      <h2 id="dialogo-drive-titulo">${icone('drive')} Google Drive</h2>
      <button type="button" class="botao-icone" data-fechar aria-label="Fechar">${icone('x')}</button>
    </header>
    <nav class="trilha" id="drive-trilha" aria-label="Pastas"></nav>
    <div class="drive-grade" id="drive-grade" aria-live="polite"></div>
    <footer class="dialogo__rodape">
      <span class="discreto" id="drive-selecao"></span>
      <button type="button" class="botao" data-fechar>Cancelar</button>
      <button type="button" class="botao botao--principal" id="drive-confirmar" disabled>Adicionar</button>
    </footer>
  </dialog>`;
}

// ---------- métricas ----------
export function paginaMetricas(op: { posts: Record<string, any>[]; conta: Record<string, any>[]; csrf: string; aviso?: string | null; erro?: string | null; fuso: string; pendentes: number }): string {
  const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('pt-BR') : '—');
  const ultima = op.conta[0];
  const anterior = op.conta[7];
  const variacao = ultima && anterior && typeof ultima.seguidores === 'number' && typeof anterior.seguidores === 'number'
    ? ultima.seguidores - anterior.seguidores : null;
  const somar = (k: string) => op.conta.slice(0, 7).reduce((t, r) => t + (typeof r[k] === 'number' ? r[k] : 0), 0);
  const destaques = `
    <div class="numeros">
      <div class="numero"><span class="numero__rotulo">Seguidores</span><strong>${n(ultima?.seguidores)}</strong><span class="discreto">${variacao === null ? 'sem comparação ainda' : `${variacao >= 0 ? '+' : ''}${variacao} em 7 dias`}</span></div>
      <div class="numero"><span class="numero__rotulo">Alcance (7 dias)</span><strong>${n(op.conta.length ? somar('alcance') : null)}</strong><span class="discreto">contas diferentes por dia, somadas</span></div>
      <div class="numero"><span class="numero__rotulo">Visualizações (7 dias)</span><strong>${n(op.conta.length ? somar('visualizacoes') : null)}</strong></div>
      <div class="numero"><span class="numero__rotulo">Cliques no link (7 dias)</span><strong>${n(op.conta.length ? somar('cliques_link') : null)}</strong></div>
    </div>`;
  const linhasPosts = op.posts.map((r) => `
    <tr>
      <td>${e(formatarDataLocal(r.publicado_em, op.fuso))}</td>
      <td class="col-legenda">${r.permalink ? `<a href="${e(r.permalink)}" target="_blank" rel="noopener">${e(String(r.legenda).slice(0, 70))}</a>` : e(String(r.legenda).slice(0, 70))}</td>
      <td>${ROTULO_TIPO[r.tipo] ?? e(r.tipo)}</td>
      <td class="num">${n(r.visualizacoes)}</td><td class="num">${n(r.alcance)}</td><td class="num">${n(r.curtidas)}</td>
      <td class="num">${n(r.comentarios)}</td><td class="num">${n(r.salvamentos)}</td><td class="num">${n(r.compartilhamentos)}</td>
    </tr>`).join('');
  const linhasConta = op.conta.map((r) => `
    <tr><td>${e(r.data)}</td><td class="num">${n(r.seguidores)}</td><td class="num">${n(r.alcance)}</td><td class="num">${n(r.visualizacoes)}</td><td class="num">${n(r.cliques_link)}</td></tr>`).join('');
  return layout({
    titulo: 'Métricas', logado: true, ativo: 'metricas', csrf: op.csrf, aviso: op.aviso, erro: op.erro, pendentes: op.pendentes,
    conteudo: `
    <header class="topo-pagina"><h1>Métricas</h1>
      <div class="topo-pagina__acoes"><form method="post" action="/acoes/metricas">${csrfInput(op.csrf)}<button class="botao">Atualizar agora</button></form></div>
    </header>
    <p class="discreto">Lidas todo dia às 7h. Cada linha mostra a leitura mais recente.</p>
    ${destaques}
    <section class="bloco"><h2>Posts</h2>
      ${op.posts.length ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Publicado</th><th>Post</th><th>Tipo</th><th>Visualizações</th><th>Alcance</th><th>Curtidas</th><th>Comentários</th><th>Salvamentos</th><th>Compart.</th></tr></thead>
        <tbody>${linhasPosts}</tbody></table></div>` : '<p class="vazio">Ainda não há posts publicados pelo serviço.</p>'}
    </section>
    <section class="bloco"><h2>Conta por dia</h2>
      ${op.conta.length ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Dia</th><th>Seguidores</th><th>Alcance</th><th>Visualizações</th><th>Cliques no link</th></tr></thead>
        <tbody>${linhasConta}</tbody></table></div>` : '<p class="vazio">Ainda não há leituras da conta.</p>'}
    </section>`,
  });
}

// ---------- configurações ----------
export function paginaConfiguracoes(op: {
  csrf: string; aviso?: string | null; erro?: string | null; pendentes: number;
  drive: { configurado: boolean; conectado: boolean; email: string | null; biblioteca: { id: string; nome: string } | null; redirectUri: string };
  token: { status: string | null; conferidoEm: string | null; erro: string | null };
  baseUrl: string; horarios: string[]; fuso: string;
}): string {
  const d = op.drive;
  const blocoDrive = !d.configurado ? `
      <p>Para conectar, crie as credenciais OAuth no Google Cloud e coloque <code>GOOGLE_CLIENT_ID</code> e <code>GOOGLE_CLIENT_SECRET</code> no <code>.env</code> do servidor.</p>
      <p class="discreto">URI de redirecionamento autorizado: <code>${e(d.redirectUri)}</code></p>`
    : !d.conectado ? `
      <p>Conecte a sua conta Google para escolher mídias do Drive e guardar lá o que já foi publicado.</p>
      <a class="botao botao--principal" href="/google/conectar">${icone('drive')}Conectar Google Drive</a>`
    : `
      <p class="estado estado--ok">${icone('check')}<span>Conectado como <strong>${e(d.email)}</strong></span></p>
      <div class="linha-config">
        <div><strong>Pasta da biblioteca</strong><p class="discreto">${d.biblioteca ? e(d.biblioteca.nome) : 'Nenhuma escolhida'}. Publicados vão para a subpasta "Publicados pelo Social".</p></div>
        <button type="button" class="botao" data-abrir-drive="pasta">${icone('pasta')}${d.biblioteca ? 'Trocar pasta' : 'Escolher pasta'}</button>
      </div>
      <form method="post" action="/google/desconectar" data-confirmar="Desconectar o Google Drive?">${csrfInput(op.csrf)}<button class="botao botao--perigo">Desconectar</button></form>`;
  const tokenOk = op.token.status === 'ok';
  const dias = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  return layout({
    titulo: 'Configurações', logado: true, ativo: 'config', csrf: op.csrf, aviso: op.aviso, erro: op.erro, pendentes: op.pendentes,
    scripts: ['drive.js', 'config.js'],
    conteudo: `
    <header class="topo-pagina"><h1>Configurações</h1></header>
    <div class="config-grade" data-csrf="${e(op.csrf)}" id="config">
      <section class="painel-bloco">
        <h2>${icone('drive')} Google Drive</h2>
        ${blocoDrive}
      </section>
      <section class="painel-bloco">
        <h2>${icone('instagram')} Instagram</h2>
        <p class="estado ${tokenOk ? 'estado--ok' : 'estado--erro'}">${icone(tokenOk ? 'check' : 'alerta')}<span>${tokenOk ? 'Token da Meta funcionando' : `Token com problema${op.token.erro ? `: ${e(op.token.erro)}` : ''}`}</span></p>
        <p class="discreto">Última conferência: ${e(formatarDataLocal(op.token.conferidoEm, op.fuso) || 'ainda não')}</p>
        <form method="post" action="/acoes/token">${csrfInput(op.csrf)}<button class="botao">Conferir agora</button></form>
      </section>
      <section class="painel-bloco">
        <h2>${icone('robo')} Conexão com IA (MCP)</h2>
        <p>Claude: <code>${e(op.baseUrl)}/mcp/SUA_CHAVE?origem=claude</code></p>
        <p>Hermes: <code>${e(op.baseUrl)}/mcp?origem=hermes</code> com o cabeçalho <code>Authorization: Bearer SUA_CHAVE</code></p>
        <p class="discreto">A chave fica no <code>.env</code> do servidor (MCP_TOKEN). Nenhuma ferramenta da IA aprova ou publica.</p>
      </section>
      <section class="painel-bloco">
        <h2>${icone('relogio')} Horários padrão</h2>
        <ul class="lista-simples">${op.horarios.map((h) => { const [ds, hh, mm] = h.split(':'); return `<li>${dias[Number(ds)] ?? ds}, ${hh.padStart(2, '0')}:${(mm ?? '00').padStart(2, '0')}</li>`; }).join('')}</ul>
        <p class="discreto">A IA usa esses horários para sugerir quando postar. Para mudar, ajuste HORARIOS_PADRAO no <code>.env</code>.</p>
      </section>
      <section class="painel-bloco so-celular">
        <h2>${icone('sair')} Sessão</h2>
        <form method="post" action="/sair">${csrfInput(op.csrf)}<button class="botao">${icone('sair')}Sair do painel</button></form>
      </section>
    </div>
    ${dialogoDrive()}`,
  });
}
