// Páginas do painel. HTML renderizado no servidor; CSS e JS em public/.
import { formatarHorario, type Analise, type Definicao } from '../horarios.ts';
import { situacaoRevisao, type ConfigAuto } from '../autonomo.ts';
import type { PostCompleto, MidiaVisivel } from '../servico.ts';
import type { StatusPost } from '../db.ts';
import type { Resumo, Kpi, DiaConta, PostMetrica } from '../analise.ts';
import { escapar as e, formatarDataLocal, paraInputLocal, partesNoFuso } from '../util.ts';
import { contextoContas, type ContaVisivel } from '../contas.ts';

export const ROTULO_STATUS: Record<StatusPost, string> = {
  aguardando_arte: 'Esperando arte',
  ajuste: 'Ajuste pedido',
  rascunho: 'Rascunho',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovado: 'Aprovado',
  publicando: 'Publicando',
  publicado: 'Publicado',
  erro: 'Erro',
  cancelado: 'Cancelado',
};
const ROTULO_TIPO: Record<string, string> = { imagem: 'Post', carrossel: 'Carrossel', reels: 'Reels', story: 'Stories' };
const ICONE_TIPO: Record<string, string> = { imagem: 'imagem', carrossel: 'carrossel', reels: 'reels', story: 'story' };
const ROTULO_ORIGEM: Record<string, string> = { painel: 'Você', claude: 'Claude', hermes: 'Hermes', mcp: 'IA', sistema: 'Sistema', whatsapp: 'Você (WhatsApp)' };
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

export type Pagina = 'calendario' | 'fila' | 'novo' | 'metricas' | 'config' | 'post' | 'contas';

// Topo do menu: a conta aberta. Clicando, troca de conta ou adiciona outra.
function seletorContas(): string {
  const ctx = contextoContas.getStore();
  const atual = ctx?.atual ?? { slug: 'deliveryzim', usuario: 'deliveryzim', principal: true };
  const contas = ctx?.contas ?? [atual];
  const item = (c: ContaVisivel) => c.slug === atual.slug
    ? `<span class="contas__item contas__item--atual" aria-current="true">${icone('instagram')}<span>@${e(c.usuario)}<small>Conta aberta</small></span>${icone('check')}</span>`
    : `<a class="contas__item" href="/contas/trocar?para=${encodeURIComponent(c.slug)}">${icone('instagram')}<span>@${e(c.usuario)}<small>Trocar para esta conta</small></span></a>`;
  return `<details class="contas">
      <summary class="lateral__marca contas__botao" aria-label="Conta aberta: @${e(atual.usuario)}. Toque para trocar de conta">${icone('instagram', 'ic ic--marca')}<span><strong>Social</strong><small>@${e(atual.usuario)}</small></span>${icone('seta-baixo', 'ic contas__seta')}</summary>
      <div class="contas__menu">
        <p class="contas__titulo">Contas do Instagram</p>
        ${contas.map(item).join('')}
        <a class="contas__item contas__item--nova" href="/contas">${icone('mais')}<span>Adicionar conta<small>ou trocar o token de uma conta</small></span></a>
      </div>
    </details>`;
}

export function layout(op: { titulo: string; conteudo: string; csrf?: string; logado?: boolean; ativo?: Pagina; aviso?: string | null; erro?: string | null; scripts?: string[]; pendentes?: number }): string {
  const item = (href: string, nome: Pagina, ic: string, texto: string, extra = '') =>
    `<a href="${href}" class="menu__item${op.ativo === nome ? ' menu__item--ativo' : ''}"${op.ativo === nome ? ' aria-current="page"' : ''}>${icone(ic)}<span>${texto}</span>${extra}</a>`;
  const contador = op.pendentes ? `<span class="menu__contador" aria-label="${op.pendentes} aguardando aprovação">${op.pendentes}</span>` : '';
  const menu = op.logado ? `
  <aside class="lateral">
    ${seletorContas()}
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
      <div class="login__marca"><strong>Social</strong><span>@deliveryzim</span></div>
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
  const extra = p.tipo === 'carrossel' && p.midias.length ? ` · ${p.midias.length}` : p.compartilhar_story ? ' + stories' : '';
  return `${icone(ICONE_TIPO[p.tipo] ?? 'imagem', 'ic ic--p')} ${ROTULO_TIPO[p.tipo]}${extra}`;
}

// ---------- calendário ----------
export type DiaCalendario = { data: string; dia: number; doMes: boolean; hoje: boolean; posts: PostCompleto[] };

export function paginaCalendario(op: {
  modo: 'mes' | 'semana'; titulo: string; anterior: string; proximo: string; hojeHref: string; outroModoHref: string;
  dias: DiaCalendario[]; pendentes: number; erros: number; fuso: string; csrf: string; aviso?: string | null; erro?: string | null;
}): string {
  const chip = (p: PostCompleto) => `
    <a class="chip chip--${p.status}${p.tipo === 'story' ? ' chip--story' : ''}" href="/posts/${p.id}" title="${e(ROTULO_STATUS[p.status])}: ${e(p.legenda.slice(0, 80))}">
      ${miniatura(p, 'chip__mini')}
      <span class="chip__texto"><span class="chip__hora">${hora(p.agendado_para, op.fuso)}${p.tipo === 'story' ? ' · Stories' : ''}</span><span class="chip__status">${ROTULO_STATUS[p.status]}</span></span>
    </a>`;
  const cartao = (p: PostCompleto) => `
    <a class="cartao-semana cartao-semana--${p.status}${p.tipo === 'story' ? ' cartao-semana--story' : ''}" href="/posts/${p.id}">
      ${miniatura(p, 'cartao-semana__mini')}
      <span class="cartao-semana__linha"><strong>${hora(p.agendado_para, op.fuso)}</strong><span class="discreto">${tipoTexto(p)}</span></span>
      ${selo(p.status)}
      <span class="cartao-semana__legenda">${p.tipo === 'story' ? (p.origem_post_id ? `Repete o post #${p.origem_post_id}` : 'Stories') : e(p.legenda.slice(0, 90))}</span>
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
      <span><i class="ponto ponto--aguardando_arte"></i>Esperando arte</span><span><i class="ponto ponto--ajuste"></i>Ajuste pedido</span>
      <span><i class="ponto ponto--rascunho"></i>Rascunho</span><span><i class="ponto ponto--aguardando_aprovacao"></i>Aguardando</span>
      <span><i class="ponto ponto--aprovado"></i>Aprovado</span><span><i class="ponto ponto--publicado"></i>Publicado</span><span><i class="ponto ponto--erro"></i>Erro</span>
    </div>
    <div class="so-grande">${grade}</div>
    <div class="so-pequeno">${listaAgenda}</div>`,
  });
}

// ---------- fila ----------
function cartaoPost(p: PostCompleto, fuso: string, csrf: string): string {
  const podeAprovar = ['rascunho', 'aguardando_aprovacao', 'erro'].includes(p.status) && p.midias.length > 0;
  return `
  <article class="post">
    <a href="/posts/${p.id}" class="post__mini">${miniatura(p)}</a>
    <div class="post__info">
      <div class="post__linha">${selo(p.status)} <span class="discreto">${tipoTexto(p)} · ${icone(p.criado_por === 'painel' ? 'instagram' : 'robo', 'ic ic--p')} ${ROTULO_ORIGEM[p.criado_por] ?? e(p.criado_por)}</span></div>
      <a href="/posts/${p.id}" class="post__data">${e(formatarDataLocal(p.agendado_para, fuso) || 'Sem data')}</a>
      <p class="post__legenda">${p.tipo === 'story' ? (p.origem_post_id ? `Stories que repete o post #${p.origem_post_id}` : 'Stories (sem legenda)') : `${e(p.legenda.slice(0, 180))}${p.legenda.length > 180 ? '…' : ''}`}</p>
      ${p.erro ? `<p class="post__erro">${icone('alerta', 'ic ic--p')} ${e(p.erro)}</p>` : ''}
      ${p.status === 'ajuste' && p.motivo_ajuste ? `<p class="post__ajuste">${icone('comentario', 'ic ic--p')} <span>Você pediu: ${e(p.motivo_ajuste)}. O agente vai corrigir e mandar de novo.</span></p>` : ''}
      ${p.status === 'aguardando_aprovacao' && p.criado_por !== 'painel' ? (() => { const r = situacaoRevisao(p); return `<p class="post__ajuste">${icone(r === 'ok' ? 'check' : 'alerta', 'ic ic--p')} <span>${r === 'ok' ? 'Revisado pelo agente revisor' : r === 'atencao' ? 'O revisor pediu sua atenção (veja a observação)' : 'Ainda não revisado'}</span></p>`; })() : ''}
      ${p.status === 'aguardando_arte' ? `<p class="post__ajuste">${icone('relogio', 'ic ic--p')} <span>A legenda está pronta; a arte está sendo produzida.</span></p>` : ''}
      ${p.permalink ? `<a href="${e(p.permalink)}" target="_blank" rel="noopener" class="link-externo">Ver no Instagram ${icone('externo', 'ic ic--p')}</a>` : ''}
    </div>
    <div class="post__acoes">
      ${podeAprovar ? `<form method="post" action="/posts/${p.id}/aprovar">${csrfInput(csrf)}<button class="botao botao--principal">${icone('check')}Aprovar</button></form>` : ''}
      <a class="botao" href="/posts/${p.id}">Abrir</a>
    </div>
  </article>`;
}

export function paginaFila(op: { auto: ConfigAuto; comAgentes: PostCompleto[]; aguardando: PostCompleto[]; proximos: PostCompleto[]; erros: PostCompleto[]; recentes: PostCompleto[]; fuso: string; csrf: string; tokenStatus: string | null; tokenErro: string | null; aviso?: string | null; erro?: string | null }): string {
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
    ${op.auto.ligado ? `<p class="alerta alerta--auto">${icone('robo')}<span><strong>Modo automático ligado.</strong> Posts dos agentes revisados sem ponto de atenção são aprovados sozinhos ${op.auto.horas}h antes do horário. Você recebe aviso no WhatsApp e pode cancelar até a hora. <a href="/configuracoes#automatico">Mudar</a></span></p>` : ''}
    <header class="topo-pagina"><h1>Fila</h1><div class="topo-pagina__acoes"><a class="botao botao--principal" href="/posts/novo">${icone('mais')}Novo post</a></div></header>
    ${op.erros.length ? bloco('Com erro', op.erros, '') : ''}
    ${bloco('Aguardando sua aprovação', op.aguardando, 'Nada esperando aprovação.', aprovarSemana)}
    ${op.comAgentes.length ? bloco('Com os agentes', op.comAgentes, '', '<p class="discreto">Pautas esperando arte e ajustes que você pediu. Voltam para aprovação sozinhos.</p>') : ''}
    ${bloco('Próximos aprovados', op.proximos, 'Nenhum post aprovado para os próximos dias.')}
    ${bloco('Publicados recentemente', op.recentes, 'Nenhum post publicado nos últimos 14 dias.')}`,
  });
}

// ---------- editor ----------
function midiaJson(m: MidiaVisivel) {
  return { id: m.id, tipo: m.tipo, url: m.url, miniatura: m.url_miniatura, nome: m.nome_original, drive: m.drive_link, largura: m.largura, altura: m.altura };
}

export function paginaEditor(op: { post: PostCompleto | null; fuso: string; csrf: string; dataInicial?: string | null; driveConectado: boolean; erro?: string | null; aviso?: string | null; pendentes: number }): string {
  const p = op.post;
  const editavel = !p || ['aguardando_arte', 'ajuste', 'rascunho', 'aguardando_aprovacao', 'aprovado', 'erro'].includes(p.status);
  const dados = {
    midias: (p?.midias ?? []).map(midiaJson),
    capa: p?.capa ? midiaJson(p.capa) : null,
    quadroMs: p?.thumb_offset_ms ?? null,
    formato: p?.tipo === 'story' ? 'story' : 'feed',
    compartilhar: Boolean(p?.compartilhar_story),
    drive: op.driveConectado,
    editavel,
  };
  const valorData = p?.agendado_para ? paraInputLocal(p.agendado_para, op.fuso) : (op.dataInicial ? `${op.dataInicial}T15:00` : '');
  const acoes = p ? `
    <div class="acoes-post">
      ${['aguardando_aprovacao', 'aprovado'].includes(p.status) ? `
        <form method="post" action="/posts/${p.id}/devolver" class="form-linha">
          ${csrfInput(op.csrf)}
          <input type="text" name="motivo" required maxlength="1000" placeholder="O que ajustar (o agente corrige e manda de novo)" aria-label="O que ajustar">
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
    ${p.status === 'ajuste' ? `<p class="alerta alerta--ajuste">${icone('comentario')}<span><strong>Ajuste pedido:</strong> ${e(p.motivo_ajuste ?? '')} O agente vai corrigir e mandar de novo para aprovação.</span></p>` : ''}
    ${p.status === 'aguardando_arte' ? `<p class="alerta alerta--ajuste">${icone('relogio')}<span><strong>Esperando arte.</strong> A arte é produzida a partir do briefing abaixo e o post volta para sua aprovação.</span></p>` : ''}
    ${p.ajustes && p.status !== 'ajuste' && p.motivo_ajuste ? `<p class="nota"><strong>Corrigido depois do seu pedido</strong> (${p.ajustes}x): ${e(p.motivo_ajuste)}</p>` : ''}
    ${p.observacao ? `<p class="nota"><strong>Observação:</strong> ${e(p.observacao)}</p>` : ''}
    ${p.briefing ? `<details class="briefing"${p.status === 'aguardando_arte' ? ' open' : ''}><summary>Briefing da arte</summary><div class="briefing__texto">${e(p.briefing)}</div></details>` : ''}` : '';
  const botaoDrive = op.driveConectado
    ? `<button type="button" class="botao" data-abrir-drive="feed">${icone('drive')}Escolher do Drive</button>`
    : `<a class="botao" href="/configuracoes">${icone('drive')}Conectar o Drive</a>`;
  const modoStory = p?.compartilhar_story === 1 ? 1 : 2;
  const jaAprovado = p?.status === 'aprovado';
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
      <input type="hidden" name="formato" id="formato" value="${p?.tipo === 'story' ? 'story' : 'feed'}">
      <fieldset ${editavel ? '' : 'disabled'} class="editor__grade">
        <div class="editor__coluna">
          <section class="painel-bloco">
            <div class="painel-bloco__topo">
              <h2><span class="passo">1</span>Arquivos</h2>
              <p class="tipo-detectado" id="tipo-detectado" aria-live="polite"></p>
            </div>
            <div class="soltar" id="soltar">
              ${icone('upload', 'ic ic--grande')}
              <p><strong>Arraste imagens ou um vídeo para cá</strong><br><span class="discreto">JPEG, PNG, WEBP ou MP4. Com 1 arquivo você escolhe feed ou stories; 2 ou mais viram carrossel.</span></p>
              <div class="soltar__botoes">
                <label class="botao">${icone('upload')}Enviar do computador<input type="file" id="arquivo" accept="image/jpeg,image/png,image/webp,video/mp4" multiple hidden></label>
                ${botaoDrive}
              </div>
            </div>
            <p class="status-envio" id="status-envio" role="status"></p>
            <ol class="midias" id="midias" aria-label="Ordem das mídias"></ol>
            <div class="formato" id="formato-escolha" hidden>
              <p class="formato__pergunta" id="formato-pergunta">Onde publicar?</p>
              <div class="formato__opcoes" role="group" aria-labelledby="formato-pergunta">
                <button type="button" class="formato__opcao" data-formato="feed" aria-pressed="false">${icone('reels')}<span><span data-rotulo-feed>Reels</span><small data-detalhe-feed>Fica no perfil, com legenda</small></span></button>
                <button type="button" class="formato__opcao" data-formato="story" aria-pressed="false">${icone('story')}<span>Stories<small>Some em 24 horas, sem legenda</small></span></button>
              </div>
            </div>
          </section>

          <section class="painel-bloco" id="bloco-legenda">
            <h2><span class="passo">2</span>Legenda</h2>
            <p class="aviso-story" id="aviso-story" hidden>${icone('story')}<span>Stories não têm legenda. Se a imagem não for vertical (9:16), o painel coloca ela sobre o fundo laranja da marca. Vídeos de até 60 segundos.</span></p>
            <label id="campo-legenda"><span class="visualmente-oculto">Legenda</span>
              <textarea name="legenda" rows="10" maxlength="2200" id="legenda" placeholder="Escreva a legenda com as hashtags">${e(p?.legenda ?? '')}</textarea>
            </label>
            <p class="contadores discreto" id="contadores"><span id="contador">0</span> / 2.200 caracteres · <span id="hashtags">0</span> / 30 hashtags</p>
          </section>

          <section class="painel-bloco" id="bloco-config">
            <h2><span class="passo">3</span>Configurações</h2>
            <div class="compartilhar" id="repetir-story" hidden>
              <label class="repetir-story">
                <input type="checkbox" name="compartilhar_story" value="1" id="compartilhar" ${p?.compartilhar_story ? 'checked' : ''}>
                <span>Compartilhar nos stories depois de publicar<small>Para quem vê seus stories chegar até o post.</small></span>
              </label>
              <div class="compartilhar__modos" id="compartilhar-modos" role="radiogroup" aria-label="Como compartilhar nos stories">
                <label class="opcao-radio"><input type="radio" name="compartilhar_modo" value="2" ${modoStory === 2 ? 'checked' : ''}>
                  <span><strong>Compartilhar o próprio post</strong><small>Quando ele sair, chega no seu WhatsApp o link. No app, toque em Enviar e em "Adicionar ao story": vai o card clicável do post. A Meta não deixa sistemas fazerem isso sozinhos.</small></span></label>
                <label class="opcao-radio"><input type="radio" name="compartilhar_modo" value="1" ${modoStory === 1 ? 'checked' : ''}>
                  <span><strong>Story automático com a arte</strong><small>O painel publica sozinho um story com a mesma imagem ou vídeo, sem o card clicável.</small></span></label>
              </div>
            </div>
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
            <p class="discreto" id="sem-config">Sem configurações extras para este formato.</p>
          </section>

          <section class="painel-bloco">
            <h2><span class="passo">4</span>Quando publicar</h2>
            <div class="quando" role="radiogroup" aria-label="Quando publicar">
              <label class="opcao-radio"><input type="radio" name="quando" value="agendar" checked><span><strong>Agendar</strong><small>Sai no dia e hora escolhidos, depois de aprovado.</small></span></label>
              <label class="opcao-radio"><input type="radio" name="quando" value="agora"><span><strong>Publicar agora</strong><small>Sai em até 1 minuto.</small></span></label>
            </div>
            <label id="campo-data">Data e hora (horário de Fortaleza)<input type="datetime-local" name="agendado_para" value="${e(valorData)}"></label>
            <div class="editor__botoes">
              <button class="botao" name="acao" value="salvar">${icone('check')}${p ? 'Salvar alterações' : 'Salvar rascunho'}</button>
              <button class="botao botao--principal" name="acao" value="aprovar" id="botao-principal" data-texto-agendar="${jaAprovado ? 'Salvar e manter agendado' : 'Aprovar e agendar'}" data-texto-agora="Aprovar e publicar agora">${icone('relogio')}<span>${jaAprovado ? 'Salvar e manter agendado' : 'Aprovar e agendar'}</span></button>
            </div>
          </section>
        </div>

        <aside class="editor__previa" aria-label="Prévia">
          <div class="previa-topo">
            <h2>Prévia</h2>
            <div class="alternar alternar--pequeno" id="previa-abas" role="tablist" hidden>
              <button type="button" class="alternar__opcao alternar__opcao--ativa" role="tab" data-previa="feed">Feed</button>
              <button type="button" class="alternar__opcao" role="tab" data-previa="story">Stories</button>
            </div>
          </div>
          <div class="celular" id="previa" aria-live="polite"></div>
          <p class="discreto previa-nota" id="previa-nota"></p>
        </aside>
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
const NOMES_FORMATO: Record<string, string> = { reels: 'Reels', carrossel: 'Carrossel', imagem: 'Post', story: 'Stories' };
const NAVEGACAO: Record<string, string> = { TAP_FORWARD: 'Avançou', TAP_BACK: 'Voltou', TAP_EXIT: 'Saiu', SWIPE_FORWARD: 'Próximo perfil' };
const GENERO: Record<string, string> = { F: 'Mulheres', M: 'Homens', U: 'Não informado' };

function grafico(dados: unknown): string {
  return `<div class="grafico-area" data-grafico="${e(JSON.stringify(dados))}"></div>`;
}

function diaCurto(data: string): string {
  const [, m, d] = data.split('-');
  return `${Number(d)}/${Number(m)}`;
}

function diaLongo(data: string): string {
  const dt = new Date(`${data}T12:00:00Z`);
  return `${DIAS[dt.getUTCDay()]}, ${diaCurto(data)}`;
}

export function paginaMetricas(op: { r: Resumo; csrf: string; aviso?: string | null; erro?: string | null; fuso: string; pendentes: number; ordem: string }): string {
  const r = op.r;
  const n = (v: unknown) => (typeof v === 'number' ? Math.round(v).toLocaleString('pt-BR') : '—');
  const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(1).replace('.', ',')}%`);
  const seg = (ms: number | null) => (ms === null ? '—' : `${(ms / 1000).toFixed(1).replace('.', ',')} s`);
  const periodoTxt = r.periodo.dias === 7 ? 'nos últimos 7 dias' : `nos últimos ${r.periodo.dias} dias`;

  const delta = (atual: number | null, anterior: number | null, absoluto = false) => {
    if (atual === null || anterior === null) return `<span class="kpi__delta kpi__delta--igual">sem comparação ainda</span>`;
    const dif = atual - anterior;
    if (dif === 0) return `<span class="kpi__delta kpi__delta--igual">igual ao período anterior</span>`;
    const sobe = dif > 0;
    const txt = absoluto || !anterior ? `${sobe ? '+' : ''}${n(dif)}` : `${sobe ? '+' : ''}${((dif / anterior) * 100).toFixed(0)}%`;
    return `<span class="kpi__delta kpi__delta--${sobe ? 'sobe' : 'desce'}">${icone(sobe ? 'seta-cima' : 'seta-baixo', 'ic ic--p')}${txt} ${absoluto ? 'no período' : 'vs. anterior'}</span>`;
  };
  const kpi = (rotulo: string, k: Kpi, campoSerie: keyof DiaConta | null, absoluto = false) => `
    <div class="kpi">
      <span class="kpi__rotulo">${rotulo}</span>
      <span class="kpi__valor">${n(k.valor)}</span>
      ${delta(k.valor, k.anterior, absoluto)}
      ${campoSerie ? grafico({ tipo: 'spark', dados: r.serie.map((d) => d[campoSerie]) }) : ''}
    </div>`;

  const perfil = r.perfil ? `
    <section class="perfil" aria-label="Perfil">
      <span class="perfil__foto" aria-hidden="true">${icone('instagram')}</span>
      <div>
        <div class="perfil__nome">@${e(r.perfil.username ?? 'deliveryzim')}</div>
        ${r.perfil.biography ? `<p class="perfil__bio">${e(String(r.perfil.biography).slice(0, 160))}</p>` : ''}
      </div>
      <div class="perfil__numeros">
        <div class="perfil__numero"><strong>${n(r.perfil.followers_count)}</strong><span>seguidores</span></div>
        <div class="perfil__numero"><strong>${n(r.perfil.follows_count)}</strong><span>seguindo</span></div>
        <div class="perfil__numero"><strong>${n(r.perfil.media_count)}</strong><span>publicações</span></div>
      </div>
    </section>` : '';

  const k = r.kpis;
  const kpis = `
    <div class="kpis">
      ${kpi('Seguidores', k.seguidores, 'seguidores', true)}
      ${kpi('Alcance', k.alcance, 'alcance')}
      ${kpi('Visualizações', k.visualizacoes, 'visualizacoes')}
      ${kpi('Interações', k.interacoes, 'interacoes')}
      ${kpi('Contas engajadas', k.contas_engajadas, 'contas_engajadas')}
      ${kpi('Cliques no link da bio', k.cliques_link, 'cliques_link')}
    </div>`;

  const serieDe = (campo: keyof DiaConta, unidade: string) => r.serie.map((d) => ({ rotulo: diaCurto(d.data), titulo: diaLongo(d.data), valor: d[campo] as number | null }));
  const total = (campo: keyof DiaConta) => n(r.serie.reduce((t, d) => t + ((d[campo] as number | null) ?? 0), 0));
  const cartao = (classe: string, titulo: string, extra: string, corpo: string, nota = '') => `
    <section class="painel-bloco grafico ${classe}">
      <div class="grafico__topo"><h2>${titulo}</h2>${extra}</div>
      ${corpo}
      ${nota ? `<p class="grafico__nota">${nota}</p>` : ''}
    </section>`;

  const alcanceDia = cartao('g-8', 'Alcance por dia', `<span class="grafico__total">${total('alcance')}</span>`,
    grafico({ tipo: 'colunas', titulo: 'Alcance por dia', unidade: 'contas', dados: serieDe('alcance', 'contas') }),
    'Contas diferentes que viram algum conteúdo seu no dia.');
  const seguidores = cartao('g-4', 'Seguidores', '',
    grafico({ tipo: 'linha', titulo: 'Seguidores', unidade: 'seguidores', dados: serieDe('seguidores', 'seguidores') }),
    'Total de seguidores lido a cada dia.');
  const viewsDia = cartao('g-8', 'Visualizações por dia', `<span class="grafico__total">${total('visualizacoes')}</span>`,
    grafico({ tipo: 'colunas', titulo: 'Visualizações por dia', unidade: 'visualizações', dados: serieDe('visualizacoes', '') }),
    'Quantas vezes seus posts, reels e stories foram vistos.');
  const publico = r.alcancePublico;
  const quem = cartao('g-4', 'Quem você alcançou', '',
    `<div class="segmentado">
      ${grafico({ tipo: 'segmentado', titulo: 'Seguidores e não seguidores', vazio: 'Sem leitura ainda.', dados: publico ? [{ nome: 'Seguidores', valor: publico.seguidores }, { nome: 'Não seguidores', valor: publico.naoSeguidores }] : [] })}
      <p class="legenda-grafico"><span><i class="chave chave--1"></i>Seguidores ${publico ? n(publico.seguidores) : ''}</span><span><i class="chave chave--2"></i>Não seguidores ${publico ? n(publico.naoSeguidores) : ''}</span></p>
    </div>
    <h3>Visualizações por formato</h3>
    ${grafico({ tipo: 'barras', titulo: 'Visualizações por formato', vazio: 'Sem leitura ainda.', dados: r.viewsPorFormato })}`,
    'Não seguidores altos mostram que o conteúdo está chegando em gente nova.');
  const ganhos = cartao('g-6', 'Seguidores ganhos e perdidos', `<p class="legenda-grafico"><span><i class="chave chave--1"></i>Começaram a seguir</span><span><i class="chave chave--2"></i>Deixaram de seguir</span></p>`,
    grafico({ tipo: 'divergente', titulo: 'Seguidores ganhos e perdidos', vazio: 'A Meta só mostra este dado para contas com 100 seguidores ou mais.',
      dados: r.serie.map((d) => ({ rotulo: diaCurto(d.data), titulo: diaLongo(d.data), cima: d.novos_seguidores, baixo: d.deixaram_de_seguir })) }));
  const interacoes = cartao('g-6', 'Interações por tipo', `<span class="grafico__total">${n(k.interacoes.valor)}</span>`,
    grafico({ tipo: 'barras', titulo: 'Interações por tipo', vazio: 'Nenhuma interação no período.', dados: r.interacoesPorTipo }));
  const formatos = cartao('g-6', 'Alcance médio por formato', '',
    grafico({ tipo: 'barras', titulo: 'Alcance médio por formato', vazio: 'Publique pelo painel para comparar formatos.',
      dados: r.porFormato.filter((f) => f.alcance !== null).sort((a, b) => (b.alcance ?? 0) - (a.alcance ?? 0))
        .map((f) => ({ nome: NOMES_FORMATO[f.tipo] ?? f.tipo, valor: Math.round(f.alcance ?? 0), dica: `${f.posts} publicação(ões) · engajamento ${pct(f.engajamento)}` })) }),
    'Média por publicação no período. Passe o mouse para ver o engajamento de cada formato.');
  const horas = r.horarios?.horas ?? null;
  const top = horas ? horas.map((v, h) => ({ v, h })).sort((a, b) => b.v - a.v).slice(0, 3).map((x) => x.h) : [];
  const horarios = cartao('g-6', 'Quando seus seguidores estão online', top.length ? `<span class="grafico__total">Melhores: ${top.sort((a, b) => a - b).map((h) => `${h}h`).join(', ')}</span>` : '',
    grafico({ tipo: 'colunas', titulo: 'Seguidores online por hora', unidade: 'seguidores online (média)', vazio: 'A Meta só mostra este dado para contas com 100 seguidores ou mais.',
      dados: horas ? horas.map((v, h) => ({ rotulo: `${h}h`, titulo: `${h}h às ${h + 1}h`, valor: v, destaque: top.includes(h) })) : [] }),
    'Média dos últimos 30 dias, no horário de Fortaleza. As colunas escuras são os 3 melhores horários.');

  const dem = r.demografia;
  const listaDem = (q: Record<string, number> | undefined, rotulo: (k: string) => string, limite: number) => {
    if (!q) return [];
    const totalQ = Object.values(q).reduce((a, b) => a + b, 0) || 1;
    return Object.entries(q).sort((a, b) => b[1] - a[1]).slice(0, limite).map(([kk, v]) => ({ nome: rotulo(kk), valor: v / totalQ, dica: `${n(v)} pessoas` }));
  };
  const fonteDem = dem?.seguidores ?? dem?.engajados;
  const publicoDem = fonteDem ? `
    <div class="graficos">
      ${cartao('g-4', 'Idade', '', grafico({ tipo: 'barras', porcento: true, titulo: 'Idade', dados: listaDem(fonteDem.age, (x) => `${x} anos`, 7).sort((a, b) => a.nome.localeCompare(b.nome)) }))}
      ${cartao('g-4', 'Gênero', '', grafico({ tipo: 'barras', porcento: true, titulo: 'Gênero', dados: listaDem(fonteDem.gender, (x) => GENERO[x] ?? x, 3) }))}
      ${cartao('g-4', 'Cidades', '', grafico({ tipo: 'barras', porcento: true, titulo: 'Cidades', dados: listaDem(fonteDem.city, (x) => x.split(',')[0], 6) }))}
    </div>
    <p class="grafico__nota">${dem?.seguidores ? 'Seus seguidores' : 'Quem interagiu com você'}, neste mês.</p>`
    : `<p class="vazio">Idade, gênero e cidades aparecem quando a conta passar de 100 seguidores (regra da Meta).</p>`;

  // Ranking de posts
  const ordens: Record<string, (p: PostMetrica) => number> = {
    alcance: (p) => p.alcance ?? -1, visualizacoes: (p) => p.visualizacoes ?? -1, interacoes: (p) => p.interacoes ?? -1,
    engajamento: (p) => p.engajamento ?? -1, salvamentos: (p) => p.salvamentos ?? -1, compartilhamentos: (p) => p.compartilhamentos ?? -1,
    recentes: (p) => new Date(p.publicado_em ?? 0).getTime(),
  };
  const ordem = ordens[op.ordem] ? op.ordem : 'alcance';
  const posts = [...r.posts].sort((a, b) => ordens[ordem](b) - ordens[ordem](a));
  const th = (chave: string, texto: string) => `<th class="num" ${ordem === chave ? 'aria-sort="descending"' : ''}><a href="?dias=${r.periodo.dias}&ordem=${chave}#posts">${texto}${ordem === chave ? ' ↓' : ''}</a></th>`;
  const celulaPost = (p: PostMetrica) => `<div class="tabela-post">${p.miniatura ? `<img src="${e(p.miniatura)}" alt="" loading="lazy">` : '<span class="sem-mini"></span>'}<span>${p.permalink ? `<a href="${e(p.permalink)}" target="_blank" rel="noopener">${e(p.legenda.slice(0, 60) || 'Sem legenda')}</a>` : e(p.legenda.slice(0, 60) || 'Sem legenda')}</span></div>`;
  const tabelaPosts = posts.length ? `<div class="tabela-rolagem"><table>
    <thead><tr><th>Post</th><th><a href="?dias=${r.periodo.dias}&ordem=recentes#posts">Publicado${ordem === 'recentes' ? ' ↓' : ''}</a></th><th>Formato</th>${th('alcance', 'Alcance')}${th('visualizacoes', 'Visualizações')}<th class="num">Curtidas</th><th class="num">Comentários</th>${th('salvamentos', 'Salvos')}${th('compartilhamentos', 'Compart.')}${th('interacoes', 'Interações')}${th('engajamento', 'Engajamento')}<th class="num">Seguiram</th><th class="num">Tempo médio</th></tr></thead>
    <tbody>${posts.map((p, i) => `<tr${i === 0 && posts.length > 1 ? ' class="melhor"' : ''}>
      <td>${celulaPost(p)}</td><td>${e(formatarDataLocal(p.publicado_em, op.fuso))}</td><td>${NOMES_FORMATO[p.tipo] ?? e(p.tipo)}${i === 0 && posts.length > 1 ? ' <span class="selo selo--publicado">Melhor</span>' : ''}</td>
      <td class="num">${n(p.alcance)}</td><td class="num">${n(p.visualizacoes)}</td><td class="num">${n(p.curtidas)}</td><td class="num">${n(p.comentarios)}</td>
      <td class="num">${n(p.salvamentos)}</td><td class="num">${n(p.compartilhamentos)}</td><td class="num">${n(p.interacoes)}</td><td class="num">${pct(p.engajamento)}</td>
      <td class="num">${n(p.seguiram)}</td><td class="num">${p.tipo === 'reels' ? seg(p.tempo_medio_ms) : '—'}</td></tr>`).join('')}</tbody></table></div>`
    : '<p class="vazio">Nenhum post publicado pelo painel neste período.</p>';

  const tabelaStories = r.stories.length ? `<div class="tabela-rolagem"><table>
    <thead><tr><th>Stories</th><th>Publicado</th><th class="num">Alcance</th><th class="num">Visualizações</th><th class="num">Respostas</th><th class="num">Compart.</th>${Object.values(NAVEGACAO).map((x) => `<th class="num">${x}</th>`).join('')}</tr></thead>
    <tbody>${r.stories.map((p) => `<tr><td>${celulaPost({ ...p, legenda: p.origem_post_id ? `Do post #${p.origem_post_id}` : `Stories #${p.id}` })}</td><td>${e(formatarDataLocal(p.publicado_em, op.fuso))}</td>
      <td class="num">${n(p.alcance)}</td><td class="num">${n(p.visualizacoes)}</td><td class="num">${n(p.respostas)}</td><td class="num">${n(p.compartilhamentos)}</td>
      ${Object.keys(NAVEGACAO).map((kk) => `<td class="num">${n(p.navegacao?.[kk] ?? null)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="grafico__nota">A Meta só guarda números de stories por 24 horas; o painel lê de hora em hora enquanto ele está no ar. Com menos de 5 visualizações a Meta não mostra os números.</p>`
    : '<p class="vazio">Nenhum story publicado pelo painel neste período.</p>';

  const tabelaDias = `<details class="painel-bloco"><summary><strong>Ver os números de cada dia</strong></summary>
    <div class="tabela-rolagem"><table><thead><tr><th>Dia</th><th class="num">Seguidores</th><th class="num">Alcance</th><th class="num">Visualizações</th><th class="num">Interações</th><th class="num">Contas engajadas</th><th class="num">Cliques no link</th><th class="num">Novos</th><th class="num">Saíram</th></tr></thead>
    <tbody>${[...r.serie].reverse().map((d) => `<tr><td>${diaLongo(d.data)}</td><td class="num">${n(d.seguidores)}</td><td class="num">${n(d.alcance)}</td><td class="num">${n(d.visualizacoes)}</td><td class="num">${n(d.interacoes)}</td><td class="num">${n(d.contas_engajadas)}</td><td class="num">${n(d.cliques_link)}</td><td class="num">${n(d.novos_seguidores)}</td><td class="num">${n(d.deixaram_de_seguir)}</td></tr>`).join('')}</tbody></table></div></details>`;

  const opcaoDias = (d: number) => `<a class="alternar__opcao${r.periodo.dias === d ? ' alternar__opcao--ativa' : ''}" href="?dias=${d}"${r.periodo.dias === d ? ' aria-current="true"' : ''}>${d} dias</a>`;
  return layout({
    titulo: 'Métricas', logado: true, ativo: 'metricas', csrf: op.csrf, aviso: op.aviso, erro: op.erro, pendentes: op.pendentes,
    scripts: ['graficos.js'],
    conteudo: `
    <header class="topo-pagina">
      <div><h1>Métricas</h1><p class="topo-pagina__sub">Resultados ${periodoTxt} · leitura automática todo dia às 7h${r.atualizadoEm ? ` (última: ${diaCurto(r.atualizadoEm)})` : ''}</p></div>
      <div class="topo-pagina__acoes"><form method="post" action="/acoes/metricas">${csrfInput(op.csrf)}<button class="botao">${icone('atualizar')}Atualizar agora</button></form></div>
    </header>
    <div class="filtros"><div class="alternar" role="group" aria-label="Período">${opcaoDias(7)}${opcaoDias(30)}${opcaoDias(90)}</div></div>
    ${perfil}
    ${kpis}
    <div class="graficos">${alcanceDia}${seguidores}${viewsDia}${quem}${ganhos}${interacoes}${formatos}${horarios}</div>
    <section class="bloco"><div class="bloco__topo"><h2>Público</h2></div>${publicoDem}</section>
    <section class="bloco" id="posts"><div class="bloco__topo"><h2>Posts do período <span class="contagem">${posts.length}</span></h2><span class="discreto">Clique no nome de uma coluna para ordenar</span></div>${tabelaPosts}</section>
    <section class="bloco"><div class="bloco__topo"><h2>Stories do período <span class="contagem">${r.stories.length}</span></h2></div>${tabelaStories}</section>
    ${tabelaDias}`,
  });
}

// ---------- configurações ----------
export function paginaConfiguracoes(op: {
  csrf: string; aviso?: string | null; erro?: string | null; pendentes: number;
  drive: { configurado: boolean; conectado: boolean; email: string | null; biblioteca: { id: string; nome: string } | null; redirectUri: string };
  token: { status: string | null; conferidoEm: string | null; erro: string | null };
  baseUrl: string; fuso: string;
  horarios: { horarios: string[]; definicao: Definicao | null }; analise: Analise; auto: ConfigAuto;
  logos?: { clara: boolean; escura: boolean };
  whatsapp?: { ligado: boolean; erro?: string } | null;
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
        <p class="discreto">A chave fica no <code>.env</code> do servidor (MCP_TOKEN). Nenhuma ferramenta da IA aprova ou publica: aprovação só sua, aqui ou pela conversa no WhatsApp.</p>
      </section>
      <section class="painel-bloco" id="automatico">
        <h2>${icone('robo')} Modo automático</h2>
        <p class="estado ${op.auto.ligado ? 'estado--ok' : ''}">${icone(op.auto.ligado ? 'check' : 'relogio')}<span>${op.auto.ligado ? `Ligado: aprova sozinho ${op.auto.horas}h antes do horário` : 'Desligado: tudo espera a sua aprovação'}</span></p>
        <p class="discreto">Com o modo ligado, os posts criados pelos agentes que o revisor marcou como ok são aprovados sozinhos antes do horário. O que tiver ponto de atenção, ou não tiver sido revisado, fica segurado e você é avisado. Você recebe no WhatsApp o que vai sair e pode cancelar no painel até a hora. Também avisa quando faltar post nos próximos 3 dias. Seus próprios rascunhos nunca são aprovados sozinhos.</p>
        <form method="post" action="/acoes/auto-aprovacao" class="form-auto">
          ${csrfInput(op.csrf)}
          <label class="repetir-story"><input type="checkbox" name="ligado" value="1" ${op.auto.ligado ? 'checked' : ''}><span>Aprovar sozinho os posts revisados dos agentes</span></label>
          <label>Quanto tempo antes do horário
            <select name="horas">${[2, 6, 12, 24].map((h) => `<option value="${h}" ${op.auto.horas === h ? 'selected' : ''}>${h} horas antes</option>`).join('')}</select>
          </label>
          <button class="botao botao--principal">${icone('check')}Salvar</button>
        </form>
      </section>
      <section class="painel-bloco" id="whatsapp">
        <h2>${icone('comentario')} Conversa pelo WhatsApp</h2>
        ${!op.whatsapp
          ? '<p>Para conversar com o painel pelo WhatsApp, preencha <code>WAHA_URL</code>, <code>WAHA_API_KEY</code>, <code>WAHA_SESSAO</code> e <code>AVISO_WHATSAPP</code> no <code>.env</code>.</p>'
          : `<p class="estado ${op.whatsapp.ligado ? 'estado--ok' : op.whatsapp.erro ? 'estado--erro' : ''}">${icone(op.whatsapp.ligado ? 'check' : op.whatsapp.erro ? 'alerta' : 'relogio')}<span>${op.whatsapp.ligado ? 'Ligada: o painel entende o que você escreve no WhatsApp' : op.whatsapp.erro ? `Não consegui falar com o WAHA: ${e(op.whatsapp.erro)}` : 'Desligada'}</span></p>
        <p>Escreva do seu jeito, sem comandos: "o que tem pra aprovar?", "me mostra o de sexta", "pode aprovar esse", "no de segunda troca o título da capa por ...". O painel responde só ao seu número e só sobre o Instagram do Deliveryzim. Aprovar mais de 3 posts de uma vez e cancelar pedem confirmação.</p>
        <p class="discreto">Ligar ou desligar reinicia a sessão do WhatsApp no WAHA por alguns segundos.</p>
        <form method="post" action="/acoes/whatsapp-comandos">${csrfInput(op.csrf)}<input type="hidden" name="ligar" value="${op.whatsapp.ligado ? '0' : '1'}"><button class="botao ${op.whatsapp.ligado ? '' : 'botao--principal'}">${icone(op.whatsapp.ligado ? 'x' : 'check')}${op.whatsapp.ligado ? 'Desligar conversa' : 'Ligar conversa'}</button></form>`}
      </section>
      <section class="painel-bloco" id="logo-artes">
        <h2>${icone('upload')} Logo das artes</h2>
        <p>A logo oficial que o painel coloca no topo de cada arte montada pelos agentes. Envie em SVG ou PNG com fundo transparente.</p>
        ${(['clara', 'escura'] as const).map((v) => `
        <div class="linha-config logo-artes" data-logo="${v}">
          <div class="logo-artes__previa logo-artes__previa--${v}">${op.logos?.[v] ? `<img src="/marca/logo/${v}.png" alt="Logo ${v === 'clara' ? 'clara' : 'escura'} atual">` : '<span>Nenhuma enviada</span>'}</div>
          <div><strong>${v === 'clara' ? 'Versão clara' : 'Versão escura'}</strong><p class="discreto">${v === 'clara' ? 'Usada nos fundos escuro e laranja (ex.: logo-branca.svg).' : 'Usada no fundo creme (ex.: logo-colorida.svg).'}</p></div>
          <label class="botao">${icone('upload')}${op.logos?.[v] ? 'Trocar' : 'Enviar'}<input type="file" accept=".svg,.png,image/svg+xml,image/png" hidden data-enviar-logo="${v}"></label>
          <p class="discreto logo-artes__status" role="status" aria-live="polite"></p>
        </div>`).join('')}
      </section>
      <section class="painel-bloco">
        <h2>${icone('relogio')} Horários de postagem</h2>
        <ul class="lista-simples">${op.horarios.horarios.map((h) => `<li>${e(formatarHorario(h))}</li>`).join('')}</ul>
        ${op.horarios.definicao
          ? `<p class="estado estado--ok">${icone('check')}<span>${op.horarios.definicao.origem === 'agente' ? 'Definidos pelo agente' : op.horarios.definicao.origem === 'painel' ? 'Definidos no painel' : 'Calculados pelas métricas'} em ${e(formatarDataLocal(op.horarios.definicao.definido_em, op.fuso))}</span></p>
             <p class="discreto">${e(op.horarios.definicao.motivo)}</p>`
          : `<p class="estado">${icone('relogio')}<span>Horários iniciais do <code>.env</code></span></p>
             <p class="discreto">${e(op.analise.base === 'sem_dados' ? op.analise.motivo : 'Já há dados para calcular: use o botão abaixo ou espere o cálculo semanal automático.')}</p>`}
        <p class="discreto">Toda semana o painel confere as métricas e ajusta sozinho. O agente também pode ajustar, sempre com o motivo. Posts já agendados não mudam.</p>
        <div class="form-linha">
          <form method="post" action="/acoes/horarios/recalcular">${csrfInput(op.csrf)}<button class="botao" ${op.analise.base === 'sem_dados' ? 'disabled' : ''}>${icone('atualizar')}Recalcular agora</button></form>
          ${op.horarios.definicao ? `<form method="post" action="/acoes/horarios/padrao" data-confirmar="Voltar aos horários iniciais do .env?">${csrfInput(op.csrf)}<button class="botao">Voltar aos iniciais</button></form>` : ''}
        </div>
      </section>
      <section class="painel-bloco so-celular">
        <h2>${icone('sair')} Sessão</h2>
        <form method="post" action="/sair">${csrfInput(op.csrf)}<button class="botao">${icone('sair')}Sair do painel</button></form>
      </section>
    </div>
    ${dialogoDrive()}`,
  });
}

export function paginaContas(op: {
  csrf: string; aviso?: string | null; erro?: string | null;
  contas: (ContaVisivel & { ig_user_id: string; criado_em: string | null; fluxo: string | null })[];
}): string {
  const linha = (c: (typeof op.contas)[number]) => `
      <li class="conta-linha">
        <div class="conta-linha__nome">${icone('instagram')}<div><strong>@${e(c.usuario)}</strong><p class="discreto">${c.principal ? 'Conta principal (token no .env do servidor)' : `ID ${e(c.ig_user_id)}`}</p></div></div>
        ${c.principal ? '' : `
        <details class="conta-linha__token">
          <summary class="botao">${icone('atualizar')}Trocar token</summary>
          <form method="post" action="/contas/token" class="form-pilha">
            ${csrfInput(op.csrf)}<input type="hidden" name="slug" value="${e(c.slug)}">
            <label>Token novo da Meta<input type="password" name="ig_token" required autocomplete="off" spellcheck="false"></label>
            <button class="botao botao--principal">${icone('check')}Salvar token</button>
          </form>
        </details>`}
        <a class="botao" href="/contas/trocar?para=${encodeURIComponent(c.slug)}">Abrir</a>
        <div class="conta-linha__fluxo">
          <p class="estado ${c.fluxo ? 'estado--ok' : ''}">${icone(c.fluxo ? 'check' : 'relogio')}<span>${c.fluxo ? 'Cria posts pelo WhatsApp (fluxo do n8n ligado)' : 'Sem fluxo de criação: pelo WhatsApp dá para ver, aprovar e pedir ajuste, mas não pedir post novo'}</span></p>
          <details class="conta-linha__token">
            <summary class="botao">${icone('robo')}${c.fluxo ? 'Trocar fluxo do n8n' : 'Ligar fluxo do n8n'}</summary>
            <form method="post" action="/contas/fluxo" class="form-pilha">
              ${csrfInput(op.csrf)}<input type="hidden" name="slug" value="${e(c.slug)}">
              <label>Endereço do webhook do fluxo (Production URL do nó de entrada no n8n)<input type="url" name="fluxo_url" required autocomplete="off" spellcheck="false" placeholder="https://n8n.../webhook/..."></label>
              <button class="botao botao--principal">${icone('check')}Salvar fluxo</button>
            </form>
            ${c.fluxo ? `<form method="post" action="/contas/fluxo">${csrfInput(op.csrf)}<input type="hidden" name="slug" value="${e(c.slug)}"><input type="hidden" name="remover" value="1"><button class="botao botao--perigo">Desligar fluxo</button></form>` : ''}
          </details>
        </div>
      </li>`;
  return layout({
    titulo: 'Contas', logado: true, ativo: 'contas', csrf: op.csrf, aviso: op.aviso, erro: op.erro,
    conteudo: `
    <header class="topo-pagina"><div><h1>Contas do Instagram</h1><p class="topo-pagina__sub">Cada conta tem a própria fila, calendário, horários e métricas. O WhatsApp é o mesmo para todas: a conversa responde sobre qualquer conta, e só cria post novo nas que têm fluxo no n8n.</p></div></header>
    <div class="config-grade">
      <section class="painel-bloco">
        <h2>${icone('instagram')} Contas no painel</h2>
        <ul class="lista-contas">${op.contas.map(linha).join('')}</ul>
      </section>
      <section class="painel-bloco">
        <h2>${icone('mais')} Adicionar conta</h2>
        <p>A conta precisa estar no app da Meta (como testador ou dona do app). Cole o ID da conta do Instagram e o token. O painel confere o token antes de salvar e guarda ele cifrado.</p>
        <form method="post" action="/contas/nova" class="form-pilha">
          ${csrfInput(op.csrf)}
          <label>ID da conta do Instagram<input name="ig_user_id" required inputmode="numeric" pattern="[0-9]{5,30}" autocomplete="off" placeholder="Ex.: 17841400000000000"></label>
          <label>Token da Meta<input type="password" name="ig_token" required autocomplete="off" spellcheck="false"></label>
          <button class="botao botao--principal">${icone('mais')}Adicionar conta</button>
        </form>
        <p class="discreto">As ferramentas da IA (MCP) usam a conta pelo endereço: <code>/mcp?conta=nome-da-conta</code>. Sem isso, usam a conta principal.</p>
      </section>
    </div>`,
  });
}
