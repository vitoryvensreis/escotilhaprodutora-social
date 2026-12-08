// Servidor HTTP: painel (com login), arquivos de mídia públicos e endpoint MCP.
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { createReadStream, statSync, existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import type { Config } from '../config.ts';
import type { Banco, Origem } from '../db.ts';
import type { Midias } from '../midias.ts';
import type { Servico } from '../servico.ts';
import type { ServidorMcp } from '../mcp.ts';
import type { Rotinas } from '../rotinas.ts';
import { ErroRegra } from '../servico.ts';
import { conferirSenha, assinar, iguaisSeguro, deInputLocal } from '../util.ts';
import { paginaLogin, paginaFila, paginaEditor, paginaMetricas } from './views.ts';

const PUBLIC_DIR = join(import.meta.dirname, '..', '..', 'public');
const TIPOS_MIME: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.png': 'image/png',
};
const SESSAO_DIAS = 30;

type Deps = { config: Config; banco: Banco; midias: Midias; servico: Servico; mcp: ServidorMcp; rotinas: Rotinas };

class ErroHttp extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}

function lerCorpo(req: IncomingMessage, limite: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const partes: Buffer[] = [];
    let total = 0;
    req.on('data', (c: Buffer) => {
      total += c.length;
      if (total > limite) { reject(new ErroHttp(413, 'Arquivo grande demais.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(partes)));
    req.on('error', reject);
  });
}

function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const par of (req.headers.cookie ?? '').split(';')) {
    const i = par.indexOf('=');
    if (i > 0) out[par.slice(0, i).trim()] = decodeURIComponent(par.slice(i + 1).trim());
  }
  return out;
}

function html(res: ServerResponse, status: number, corpo: string): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; script-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'",
  });
  res.end(corpo);
}

function json(res: ServerResponse, status: number, dados: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(dados));
}

function redirecionar(res: ServerResponse, para: string, extra: Record<string, string | string[]> = {}): void {
  res.writeHead(303, { Location: para, ...extra });
  res.end();
}

function comMensagem(caminho: string, tipo: 'aviso' | 'erro', texto: string): string {
  return `${caminho}${caminho.includes('?') ? '&' : '?'}${tipo}=${encodeURIComponent(texto)}`;
}

function servirArquivo(req: IncomingMessage, res: ServerResponse, caminho: string, cache: string): void {
  const st = statSync(caminho);
  const tipo = TIPOS_MIME[extname(caminho)] ?? 'application/octet-stream';
  const range = req.headers.range;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const inicio = m && m[1] ? Number(m[1]) : 0;
    const fim = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
    if (inicio > fim || inicio >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
    res.writeHead(206, { 'Content-Type': tipo, 'Content-Length': fim - inicio + 1, 'Content-Range': `bytes ${inicio}-${fim}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': cache });
    if (req.method === 'HEAD') { res.end(); return; }
    createReadStream(caminho, { start: inicio, end: fim }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': tipo, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(caminho).pipe(res);
}

export function criarServidor(d: Deps): Server {
  const { config, banco, servico, mcp, midias, rotinas } = d;
  const seguro = config.baseUrl.startsWith('https://');
  const tentativasLogin = new Map<string, { n: number; ate: number }>();

  const criarSessao = (): string => {
    const expira = Date.now() + SESSAO_DIAS * 86400_000;
    const valor = `${expira}`;
    return `${valor}.${assinar(valor, config.segredoSessao)}`;
  };
  const sessaoValida = (req: IncomingMessage): string | null => {
    const s = cookies(req).sessao;
    if (!s) return null;
    const [valor, assinatura] = s.split('.');
    if (!valor || !assinatura || !iguaisSeguro(assinatura, assinar(valor, config.segredoSessao))) return null;
    if (Number(valor) < Date.now()) return null;
    return s;
  };
  const csrfDe = (sessao: string) => assinar(`csrf:${sessao}`, config.segredoSessao);
  const cookieSessao = (valor: string, maxAge: number) =>
    `sessao=${encodeURIComponent(valor)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${seguro ? '; Secure' : ''}`;

  const conferirOrigem = (req: IncomingMessage) => {
    const origem = req.headers.origin;
    if (origem && origem !== config.baseUrl && origem !== `http://localhost:${config.porta}`) throw new ErroHttp(403, 'Origem não permitida.');
  };

  async function tratarMcp(req: IncomingMessage, res: ServerResponse, tokenNaUrl: string | null, url: URL): Promise<void> {
    const auth = req.headers.authorization ?? '';
    const token = tokenNaUrl ?? (auth.startsWith('Bearer ') ? auth.slice(7) : '');
    if (!token || !iguaisSeguro(token, config.mcpToken)) {
      json(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Não autorizado' } }, { 'WWW-Authenticate': 'Bearer' });
      return;
    }
    if (req.method === 'GET') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
    if (req.method === 'DELETE') { res.writeHead(200); res.end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return; }
    const o = url.searchParams.get('origem');
    const origem: Origem = o === 'hermes' || o === 'claude' ? o : 'mcp';
    let msg: unknown;
    try {
      msg = JSON.parse((await lerCorpo(req, 40 * 1024 * 1024)).toString('utf8'));
    } catch {
      json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } });
      return;
    }
    const resposta = await mcp.processar(msg, origem);
    if (resposta === null) { res.writeHead(202); res.end(); return; }
    json(res, 200, resposta);
  }

  async function tratar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const caminho = url.pathname;
    const metodo = req.method ?? 'GET';

    // ----- rotas públicas -----
    if (caminho === '/health') { json(res, 200, { ok: true }); return; }

    if (caminho.startsWith('/midia/') && (metodo === 'GET' || metodo === 'HEAD')) {
      const arquivo = caminho.slice('/midia/'.length);
      if (!midias.existe(arquivo)) { res.writeHead(404); res.end(); return; }
      servirArquivo(req, res, midias.caminho(arquivo), 'public, max-age=31536000, immutable');
      return;
    }

    if (caminho.startsWith('/static/') && (metodo === 'GET' || metodo === 'HEAD')) {
      const rel = normalize(caminho.slice('/static/'.length)).replace(/^(\.\.[/\\])+/, '');
      const alvo = join(PUBLIC_DIR, rel);
      if (!alvo.startsWith(PUBLIC_DIR) || !existsSync(alvo) || !statSync(alvo).isFile()) { res.writeHead(404); res.end(); return; }
      servirArquivo(req, res, alvo, 'public, max-age=3600');
      return;
    }

    if (caminho === '/mcp' || caminho.startsWith('/mcp/')) {
      const tokenNaUrl = caminho.startsWith('/mcp/') ? decodeURIComponent(caminho.slice(5)) : null;
      await tratarMcp(req, res, tokenNaUrl, url);
      return;
    }

    if (caminho === '/login') {
      if (metodo === 'GET') { html(res, 200, paginaLogin(null)); return; }
      if (metodo === 'POST') {
        conferirOrigem(req);
        const ip = String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
        const t = tentativasLogin.get(ip);
        if (t && t.n >= 5 && t.ate > Date.now()) { html(res, 429, paginaLogin('Muitas tentativas. Espere 15 minutos.')); return; }
        const form = new URLSearchParams((await lerCorpo(req, 10_000)).toString('utf8'));
        if (conferirSenha(form.get('senha') ?? '', config.senhaPainelHash)) {
          tentativasLogin.delete(ip);
          redirecionar(res, '/', { 'Set-Cookie': cookieSessao(criarSessao(), SESSAO_DIAS * 86400) });
          banco.log('painel', 'login', null);
        } else {
          tentativasLogin.set(ip, { n: (t && t.ate > Date.now() ? t.n : 0) + 1, ate: Date.now() + 15 * 60_000 });
          html(res, 401, paginaLogin('Senha incorreta.'));
        }
        return;
      }
    }

    // ----- daqui para baixo, só com login -----
    const sessao = sessaoValida(req);
    if (!sessao) {
      if (metodo === 'GET') redirecionar(res, '/login');
      else json(res, 401, { erro: 'Faça login de novo.' });
      return;
    }
    const csrf = csrfDe(sessao);
    const aviso = url.searchParams.get('aviso');
    const erroMsg = url.searchParams.get('erro');

    let form: URLSearchParams | null = null;
    if (metodo === 'POST' && caminho !== '/midias') {
      conferirOrigem(req);
      form = new URLSearchParams((await lerCorpo(req, 200_000)).toString('utf8'));
      if (!iguaisSeguro(form.get('csrf') ?? '', csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
    }

    const idDe = (re: RegExp) => {
      const m = re.exec(caminho);
      return m ? Number(m[1]) : null;
    };

    // Fila
    if (caminho === '/' && metodo === 'GET') {
      const agora = Date.now();
      const comp = (s: Parameters<typeof banco.listarPosts>[0]) => banco.listarPosts(s).map((p) => servico.completo(p));
      html(res, 200, paginaFila({
        aguardando: comp({ status: ['aguardando_aprovacao', 'rascunho'] }),
        proximos: comp({ status: ['aprovado', 'publicando'] }),
        erros: comp({ status: ['erro'] }),
        recentes: comp({ status: ['publicado'], de: new Date(agora - 14 * 86400_000).toISOString() }).reverse().slice(0, 12),
        fuso: config.fuso, csrf,
        tokenStatus: banco.getConfig('token_status'), tokenErro: banco.getConfig('token_erro'),
        aviso, erro: erroMsg,
      }));
      return;
    }

    if (caminho === '/aprovar-semana' && metodo === 'POST') {
      const limite = new Date(Date.now() + 8 * 86400_000).toISOString();
      const lista = banco.listarPosts({ status: ['aguardando_aprovacao'] }).filter((p) => p.agendado_para && p.agendado_para <= limite);
      const falhas: string[] = [];
      let ok = 0;
      for (const p of lista) {
        try { servico.aprovar(p.id); ok++; } catch (e) { falhas.push(`#${p.id}: ${(e as Error).message}`); }
      }
      const texto = `${ok} post(s) aprovado(s).`;
      redirecionar(res, falhas.length ? comMensagem(comMensagem('/', 'aviso', texto), 'erro', `Não aprovados: ${falhas.join(' | ')}`) : comMensagem('/', 'aviso', texto));
      return;
    }

    // Upload de mídia (corpo cru, enviado pelo editor.js)
    if (caminho === '/midias' && metodo === 'POST') {
      conferirOrigem(req);
      if (!iguaisSeguro(String(req.headers['x-csrf'] ?? ''), csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
      const buf = await lerCorpo(req, 300 * 1024 * 1024);
      try {
        const m = await midias.salvar(buf);
        banco.log('painel', 'upload_midia', null, { id: m.id });
        json(res, 200, { id: m.id, tipo: m.tipo, url: midias.urlPublica(m.arquivo), largura: m.largura, altura: m.altura });
      } catch (e) {
        json(res, 422, { erro: (e as Error).message });
      }
      return;
    }

    if (caminho === '/posts/novo' && metodo === 'GET') {
      html(res, 200, paginaEditor({ post: null, fuso: config.fuso, csrf, erro: erroMsg, aviso }));
      return;
    }

    const dadosForm = (f: URLSearchParams) => ({
      tipo: f.get('tipo') ?? 'carrossel',
      legenda: (f.get('legenda') ?? '').replace(/\r\n/g, '\n'),
      agendado_para: f.get('agendado_para') ? deInputLocal(f.get('agendado_para') as string, config.fuso) : null,
      midia_ids: (f.get('midia_ids') ?? '').split(',').map((s) => Number(s)).filter((n) => Number.isInteger(n) && n > 0),
    });

    if (caminho === '/posts' && metodo === 'POST' && form) {
      try {
        const p = servico.criar(dadosForm(form), 'painel');
        redirecionar(res, comMensagem(`/posts/${p.id}`, 'aviso', 'Rascunho criado. Revise e aprove quando estiver pronto.'));
      } catch (e) {
        if (!(e instanceof ErroRegra)) throw e;
        redirecionar(res, comMensagem('/posts/novo', 'erro', e.message));
      }
      return;
    }

    let id = idDe(/^\/posts\/(\d+)$/);
    if (id !== null) {
      if (metodo === 'GET') {
        try {
          html(res, 200, paginaEditor({ post: servico.obter(id), fuso: config.fuso, csrf, erro: erroMsg, aviso }));
        } catch (e) {
          if (!(e instanceof ErroRegra)) throw e;
          redirecionar(res, comMensagem('/', 'erro', e.message));
        }
        return;
      }
      if (metodo === 'POST' && form) {
        try {
          servico.editar(id, dadosForm(form), 'painel');
          redirecionar(res, comMensagem(`/posts/${id}`, 'aviso', 'Alterações salvas.'));
        } catch (e) {
          if (!(e instanceof ErroRegra)) throw e;
          redirecionar(res, comMensagem(`/posts/${id}`, 'erro', e.message));
        }
        return;
      }
    }

    for (const [acao, fn, msgOk] of [
      ['aprovar', (i: number) => servico.aprovar(i), 'Post aprovado. Ele será publicado no horário marcado.'],
      ['devolver', (i: number) => servico.devolver(i, form?.get('motivo') ?? ''), 'Post voltou para rascunho.'],
      ['cancelar', (i: number) => servico.cancelar(i, 'painel'), 'Post cancelado.'],
    ] as const) {
      id = idDe(new RegExp(`^/posts/(\\d+)/${acao}$`));
      if (id !== null && metodo === 'POST') {
        const voltar = String(req.headers.referer ?? '').includes(`/posts/${id}`) ? `/posts/${id}` : '/';
        try {
          fn(id);
          redirecionar(res, comMensagem(acao === 'cancelar' ? '/' : voltar, 'aviso', msgOk));
        } catch (e) {
          if (!(e instanceof ErroRegra)) throw e;
          redirecionar(res, comMensagem(voltar, 'erro', e.message));
        }
        return;
      }
    }

    if (caminho === '/metricas' && metodo === 'GET') {
      html(res, 200, paginaMetricas({
        posts: banco.metricasPosts(null, 100),
        conta: banco.metricasConta(new Date(Date.now() - 60 * 86400_000).toISOString().slice(0, 10)),
        csrf, aviso, erro: erroMsg, fuso: config.fuso,
      }));
      return;
    }

    if (caminho === '/acoes/metricas' && metodo === 'POST') {
      try {
        const t = await rotinas.conferirToken();
        if (!t.ok) throw new Error(t.mensagem);
        await rotinas.metricasConta();
        const n = await rotinas.metricasPosts();
        redirecionar(res, comMensagem('/metricas', 'aviso', `Métricas atualizadas (${n} post(s)).`));
      } catch (e) {
        redirecionar(res, comMensagem('/metricas', 'erro', `Não consegui atualizar: ${(e as Error).message}`));
      }
      return;
    }

    if (caminho === '/sair' && metodo === 'POST') {
      redirecionar(res, '/login', { 'Set-Cookie': cookieSessao('', 0) });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Página não encontrada');
  }

  return createServer((req, res) => {
    tratar(req, res).catch((e) => {
      const status = e instanceof ErroHttp ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(status === 500 ? 'Erro interno' : e.message);
      } else {
        res.end();
      }
    });
  });
}
