// Páginas do painel. HTML simples, CSS e JS em arquivos externos (public/).
import type { PostCompleto } from '../servico.ts';
import type { StatusPost } from '../db.ts';
import { escapar as e, formatarDataLocal, paraInputLocal } from '../util.ts';

export const ROTULO_STATUS: Record<StatusPost, string> = {
  rascunho: 'Rascunho',
  aguardando_aprovacao: 'Aguardando aprovação',
  aprovado: 'Aprovado',
  publicando: 'Publicando',
  publicado: 'Publicado',
  erro: 'Erro',
  cancelado: 'Cancelado',
};

const ROTULO_TIPO: Record<string, string> = { imagem: 'Imagem', carrossel: 'Carrossel', reels: 'Reels' };
const ROTULO_ORIGEM: Record<string, string> = { painel: 'Painel', claude: 'Claude', hermes: 'Hermes', mcp: 'IA', sistema: 'Sistema' };

function selo(status: StatusPost): string {
  return `<span class="selo selo--${status}">${ROTULO_STATUS[status]}</span>`;
}

export function layout(op: { titulo: string; conteudo: string; csrf?: string; logado?: boolean; aviso?: string | null; erro?: string | null; scripts?: string[] }): string {
  const nav = op.logado ? `
    <nav class="topo__nav" aria-label="Principal">
      <a href="/">Fila</a>
      <a href="/posts/novo">Novo post</a>
      <a href="/metricas">Métricas</a>
      <form method="post" action="/sair" class="inline"><input type="hidden" name="csrf" value="${e(op.csrf)}"><button class="link">Sair</button></form>
    </nav>` : '';
  const msgs = `${op.aviso ? `<p class="alerta alerta--ok" role="status">${e(op.aviso)}</p>` : ''}${op.erro ? `<p class="alerta alerta--erro" role="alert">${e(op.erro)}</p>` : ''}`;
  const scripts = (op.scripts ?? []).map((s) => `<script src="/static/js/${s}" defer></script>`).join('');
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${e(op.titulo)} · Social</title>
<link rel="stylesheet" href="/static/css/app.css">
${scripts}
</head>
<body>
<header class="topo"><a class="topo__marca" href="/">Social <span>@deliveryzim</span></a>${nav}</header>
<main class="conteudo">${msgs}${op.conteudo}</main>
</body>
</html>`;
}

export function paginaLogin(erro: string | null): string {
  return layout({
    titulo: 'Entrar', erro,
    conteudo: `
    <section class="cartao cartao--estreito">
      <h1>Entrar</h1>
      <form method="post" action="/login" class="form">
        <label>Senha<input type="password" name="senha" autocomplete="current-password" required autofocus></label>
        <button class="botao botao--principal">Entrar</button>
      </form>
    </section>`,
  });
}

function miniatura(p: PostCompleto): string {
  const m = p.midias[0];
  if (!m) return '<div class="mini mini--vazia">Sem mídia</div>';
  if (m.tipo === 'video') return '<div class="mini mini--video">Vídeo</div>';
  return `<img class="mini" src="${e(m.url)}" alt="" loading="lazy">`;
}

function cartaoPost(p: PostCompleto, fuso: string, csrf: string): string {
  const podeAprovar = ['rascunho', 'aguardando_aprovacao', 'erro'].includes(p.status);
  return `
  <article class="post">
    <a href="/posts/${p.id}" class="post__mini">${miniatura(p)}</a>
    <div class="post__info">
      <div class="post__linha">${selo(p.status)} <span class="discreto">${ROTULO_TIPO[p.tipo]}${p.midias.length > 1 ? ` · ${p.midias.length} mídias` : ''} · ${ROTULO_ORIGEM[p.criado_por] ?? e(p.criado_por)}</span></div>
      <a href="/posts/${p.id}" class="post__data">${e(formatarDataLocal(p.agendado_para, fuso) || 'Sem data')}</a>
      <p class="post__legenda">${e(p.legenda.slice(0, 160))}${p.legenda.length > 160 ? '…' : ''}</p>
      ${p.erro ? `<p class="post__erro">${e(p.erro)}</p>` : ''}
      ${p.permalink ? `<a href="${e(p.permalink)}" target="_blank" rel="noopener">Ver no Instagram</a>` : ''}
    </div>
    <div class="post__acoes">
      ${podeAprovar ? `<form method="post" action="/posts/${p.id}/aprovar"><input type="hidden" name="csrf" value="${e(csrf)}"><button class="botao botao--principal">Aprovar</button></form>` : ''}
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
  const aprovarSemana = op.aguardando.length
    ? `<form method="post" action="/aprovar-semana"><input type="hidden" name="csrf" value="${e(op.csrf)}"><button class="botao botao--principal">Aprovar todos</button></form>`
    : '';
  const token = op.tokenStatus === 'erro'
    ? `<p class="alerta alerta--erro" role="alert">O token da Meta não está funcionando: ${e(op.tokenErro)}. Nenhum post será publicado até ele ser trocado.</p>`
    : '';
  return layout({
    titulo: 'Fila', logado: true, csrf: op.csrf, aviso: op.aviso, erro: op.erro,
    conteudo: `
    ${token}
    <div class="cabecalho"><h1>Fila do Instagram</h1><a class="botao" href="/posts/novo">Novo post</a></div>
    ${op.erros.length ? bloco('Com erro', op.erros, '') : ''}
    ${bloco('Aguardando sua aprovação', op.aguardando, 'Nada esperando aprovação.', aprovarSemana)}
    ${bloco('Próximos aprovados', op.proximos, 'Nenhum post aprovado para os próximos dias.')}
    ${bloco('Publicados recentemente', op.recentes, 'Nenhum post publicado ainda.')}`,
  });
}

export function paginaEditor(op: { post: PostCompleto | null; fuso: string; csrf: string; erro?: string | null; aviso?: string | null }): string {
  const p = op.post;
  const editavel = !p || ['rascunho', 'aguardando_aprovacao', 'aprovado', 'erro'].includes(p.status);
  const midiasJson = JSON.stringify((p?.midias ?? []).map((m) => ({ id: m.id, url: m.url, tipo: m.tipo })));
  const tipo = p?.tipo ?? 'carrossel';
  const opcaoTipo = (v: string) => `<option value="${v}"${tipo === v ? ' selected' : ''}>${ROTULO_TIPO[v]}</option>`;
  const acoes = p ? `
    <div class="acoes-post">
      ${['rascunho', 'aguardando_aprovacao', 'erro'].includes(p.status) ? `<form method="post" action="/posts/${p.id}/aprovar"><input type="hidden" name="csrf" value="${e(op.csrf)}"><button class="botao botao--principal">Aprovar</button></form>` : ''}
      ${['aguardando_aprovacao', 'aprovado'].includes(p.status) ? `
        <form method="post" action="/posts/${p.id}/devolver" class="form-linha">
          <input type="hidden" name="csrf" value="${e(op.csrf)}">
          <input type="text" name="motivo" placeholder="O que ajustar (opcional)" aria-label="O que ajustar">
          <button class="botao">Pedir ajuste</button>
        </form>` : ''}
      ${editavel ? `<form method="post" action="/posts/${p.id}/cancelar" data-confirmar="Tirar este post da fila?"><input type="hidden" name="csrf" value="${e(op.csrf)}"><button class="botao botao--perigo">Cancelar post</button></form>` : ''}
    </div>` : '';
  const info = p ? `
    <p>${selo(p.status)} <span class="discreto">Criado por ${ROTULO_ORIGEM[p.criado_por] ?? e(p.criado_por)} · #${p.id}</span></p>
    ${p.erro ? `<p class="alerta alerta--erro">${e(p.erro)}</p>` : ''}
    ${p.observacao ? `<p class="nota"><strong>Observação:</strong> ${e(p.observacao)}</p>` : ''}
    ${p.permalink ? `<p><a href="${e(p.permalink)}" target="_blank" rel="noopener">Ver no Instagram</a></p>` : ''}` : '';
  return layout({
    titulo: p ? `Post #${p.id}` : 'Novo post', logado: true, csrf: op.csrf, erro: op.erro, aviso: op.aviso, scripts: ['editor.js', 'app.js'],
    conteudo: `
    <div class="cabecalho"><h1>${p ? `Post #${p.id}` : 'Novo post'}</h1><a class="link" href="/">Voltar para a fila</a></div>
    ${info}
    ${acoes}
    <form method="post" action="${p ? `/posts/${p.id}` : '/posts'}" class="form editor" id="editor" data-csrf="${e(op.csrf)}">
      <input type="hidden" name="csrf" value="${e(op.csrf)}">
      <input type="hidden" name="midia_ids" id="midia_ids" value="${e((p?.midias ?? []).map((m) => m.id).join(','))}">
      <fieldset ${editavel ? '' : 'disabled'}>
        <div class="grade">
          <label>Tipo<select name="tipo">${opcaoTipo('imagem')}${opcaoTipo('carrossel')}${opcaoTipo('reels')}</select></label>
          <label>Data e hora (Fortaleza)<input type="datetime-local" name="agendado_para" value="${e(paraInputLocal(p?.agendado_para ?? null, op.fuso))}"></label>
        </div>
        <div class="midias" id="midias" data-inicial="${e(midiasJson)}" aria-live="polite"></div>
        <label class="upload">
          <span>Adicionar imagens ou vídeo</span>
          <input type="file" id="arquivo" accept="image/jpeg,image/png,image/webp,video/mp4" multiple>
        </label>
        <p class="discreto">Imagens viram JPEG automaticamente. Formato ideal 1080 x 1350 (4:5). Carrossel aceita de 2 a 10 itens; use as setas para mudar a ordem.</p>
        <p class="status-upload" id="status-upload" role="status"></p>
        <label>Legenda
          <textarea name="legenda" rows="12" maxlength="2200" id="legenda">${e(p?.legenda ?? '')}</textarea>
        </label>
        <p class="discreto"><span id="contador">0</span> / 2.200 caracteres</p>
        <button class="botao botao--principal">${p ? 'Salvar alterações' : 'Criar rascunho'}</button>
      </fieldset>
    </form>`,
  });
}

export function paginaMetricas(op: { posts: Record<string, any>[]; conta: Record<string, any>[]; csrf: string; aviso?: string | null; erro?: string | null; fuso: string }): string {
  const n = (v: unknown) => (typeof v === 'number' ? v.toLocaleString('pt-BR') : '—');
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
    titulo: 'Métricas', logado: true, csrf: op.csrf, aviso: op.aviso, erro: op.erro,
    conteudo: `
    <div class="cabecalho"><h1>Métricas</h1>
      <form method="post" action="/acoes/metricas"><input type="hidden" name="csrf" value="${e(op.csrf)}"><button class="botao">Atualizar agora</button></form>
    </div>
    <p class="discreto">As métricas são lidas uma vez por dia, às 7h. Cada linha mostra a leitura mais recente.</p>
    <section class="bloco"><h2>Posts</h2>
      ${op.posts.length ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Publicado</th><th>Post</th><th>Tipo</th><th>Visualizações</th><th>Alcance</th><th>Curtidas</th><th>Comentários</th><th>Salvamentos</th><th>Compart.</th></tr></thead>
        <tbody>${linhasPosts}</tbody></table></div>` : '<p class="vazio">Ainda não há posts publicados pelo serviço.</p>'}
    </section>
    <section class="bloco"><h2>Conta</h2>
      ${op.conta.length ? `<div class="tabela-rolagem"><table>
        <thead><tr><th>Dia</th><th>Seguidores</th><th>Alcance</th><th>Visualizações</th><th>Cliques no link</th></tr></thead>
        <tbody>${linhasConta}</tbody></table></div>` : '<p class="vazio">Ainda não há leituras da conta.</p>'}
    </section>`,
  });
}
