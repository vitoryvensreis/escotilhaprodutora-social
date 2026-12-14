// Servidor HTTP: painel (com login), arquivos de mídia públicos, Google Drive e endpoint MCP.
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { createReadStream, statSync, existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { join, extname, normalize } from 'node:path';
import type { Config } from '../config.ts';
import type { Banco, Origem } from '../db.ts';
import type { Midias } from '../midias.ts';
import { analisarHorarios, definirHorarios, horariosAtivos, voltarAoPadrao } from '../horarios.ts';
import { lerConfigAuto, salvarConfigAuto } from '../autonomo.ts';
import type { Servico, PostCompleto } from '../servico.ts';
import type { ServidorMcp } from '../mcp.ts';
import type { MotorArte } from '../arte.ts';
import type { Avisos } from '../whatsapp.ts';
import type { ConversaWhatsapp } from '../conversa.ts';
import type { Rotinas } from '../rotinas.ts';
import { ErroRegra } from '../servico.ts';
import { ErroDrive, importarDoDrive, type Drive } from '../drive.ts';
import { conferirSenha, assinar, iguaisSeguro, deInputLocal, partesNoFuso, idAleatorio } from '../util.ts';
import { resumoMetricas } from '../analise.ts';
import { paginaLogin, paginaFila, paginaEditor, paginaMetricas, paginaCalendario, paginaConfiguracoes, type DiaCalendario } from './views.ts';

const PUBLIC_DIR = join(import.meta.dirname, '..', '..', 'public');
const TIPOS_MIME: Record<string, string> = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
};
const SESSAO_DIAS = 30;
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

type Deps = { config: Config; banco: Banco; midias: Midias; servico: Servico; mcp: ServidorMcp; rotinas: Rotinas; drive: Drive; motor?: MotorArte | null; avisos?: Avisos | null; conversa?: ConversaWhatsapp | null };

export class ErroHttp extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}

export function lerCorpo(req: IncomingMessage, limite: number): Promise<Buffer> {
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

export function cookies(req: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const par of (req.headers.cookie ?? '').split(';')) {
    const i = par.indexOf('=');
    if (i > 0) out[par.slice(0, i).trim()] = decodeURIComponent(par.slice(i + 1).trim());
  }
  return out;
}

export function html(res: ServerResponse, status: number, corpo: string): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'",
  });
  res.end(corpo);
}

export function json(res: ServerResponse, status: number, dados: unknown, extra: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(dados));
}

export function redirecionar(res: ServerResponse, para: string, extra: Record<string, string | string[]> = {}): void {
  res.writeHead(303, { Location: para, ...extra });
  res.end();
}

// Redireciona por uma página nossa, para o navegador mandar o cookie da sessão (SameSite=Strict).
function irPara(res: ServerResponse, para: string, extra: Record<string, string | string[]> = {}): void {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  const alvo = para.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  res.end(`<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${alvo}"><title>Voltando…</title><a href="${alvo}">Continuar</a>`);
}

export function comMensagem(caminho: string, tipo: 'aviso' | 'erro', texto: string): string {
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

// Datas do calendário (dia do calendário, sem fuso).
function dataUtc(s: string): Date { return new Date(`${s}T12:00:00Z`); }
function fmtData(d: Date): string { return d.toISOString().slice(0, 10); }
function somarDias(s: string, n: number): string { const d = dataUtc(s); d.setUTCDate(d.getUTCDate() + n); return fmtData(d); }

export type Tratador = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function criarServidor(d: Deps): Server {
  const t = criarTratador(d);
  return createServer((req, res) => { void t(req, res); });
}

// Tudo o que o painel faz para UMA conta (o servidor de várias contas escolhe qual tratador chamar).
export function criarTratador(d: Deps): Tratador {
  const { config, banco, servico, mcp, midias, rotinas, drive } = d;
  const tentativasLogin = new Map<string, { n: number; ate: number }>();
  // Mensagens do dono pelo WhatsApp: o WAHA chama este endereço (o segredo no caminho funciona como senha).
  const segredoWebhook = assinar('whatsapp-webhook', config.segredoSessao).slice(0, 32);
  const urlWebhook = `${config.baseUrl}/whatsapp/webhook/${segredoWebhook}`;
  let filaWhatsapp: Promise<unknown> = Promise.resolve();
  const seguro = () => config.baseUrl.startsWith('https://');

  const criarSessao = (): string => {
    const valor = `${Date.now() + SESSAO_DIAS * 86400_000}`;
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
  const cookie = (nome: string, valor: string, maxAge: number, sameSite = 'Strict') =>
    `${nome}=${encodeURIComponent(valor)}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${seguro() ? '; Secure' : ''}`;
  const conferirOrigem = (req: IncomingMessage) => {
    const origem = req.headers.origin;
    if (origem && origem !== config.baseUrl && origem !== `http://localhost:${config.porta}`) throw new ErroHttp(403, 'Origem não permitida.');
  };
  const pendentes = () => banco.listarPosts({ status: ['aguardando_aprovacao'] }).length;
  const comp = (s: Parameters<typeof banco.listarPosts>[0]) => banco.listarPosts(s).map((p) => servico.completo(p));

  async function tratarMcp(req: IncomingMessage, res: ServerResponse, tokenNaUrl: string | null, url: URL): Promise<void> {
    const auth = req.headers.authorization ?? '';
    const token = tokenNaUrl ?? (auth.startsWith('Bearer ') ? auth.slice(7) : '');
    if (!token || !iguaisSeguro(token, config.mcpToken)) {
      json(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Não autorizado' } }, { 'WWW-Authenticate': 'Bearer' });
      return;
    }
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

  function montarCalendario(url: URL) {
    const hojeP = partesNoFuso(new Date(), config.fuso);
    const hoje = `${hojeP.ano}-${hojeP.mes}-${hojeP.dia}`;
    const semanaParam = url.searchParams.get('semana');
    const modo: 'mes' | 'semana' = semanaParam ? 'semana' : 'mes';
    let inicio: string, fim: string, titulo: string, anterior: string, proximo: string, outroModoHref: string, hojeHref: string;
    let mesRef = '';
    if (modo === 'semana') {
      const base = /^\d{4}-\d{2}-\d{2}$/.test(semanaParam ?? '') ? (semanaParam as string) : hoje;
      inicio = somarDias(base, -dataUtc(base).getUTCDay());
      fim = somarDias(inicio, 7);
      const fimVis = somarDias(inicio, 6);
      titulo = `Semana de ${Number(inicio.slice(8))}/${inicio.slice(5, 7)} a ${Number(fimVis.slice(8))}/${fimVis.slice(5, 7)}`;
      anterior = `/calendario?semana=${somarDias(inicio, -7)}`;
      proximo = `/calendario?semana=${somarDias(inicio, 7)}`;
      outroModoHref = `/calendario?mes=${inicio.slice(0, 7)}`;
      hojeHref = `/calendario?semana=${hoje}`;
    } else {
      const m = url.searchParams.get('mes');
      mesRef = /^\d{4}-\d{2}$/.test(m ?? '') ? (m as string) : hoje.slice(0, 7);
      const primeiro = `${mesRef}-01`;
      const [ano, mes] = mesRef.split('-').map(Number);
      const ultimo = fmtData(new Date(Date.UTC(ano, mes, 0, 12)));
      inicio = somarDias(primeiro, -dataUtc(primeiro).getUTCDay());
      fim = somarDias(ultimo, 7 - dataUtc(ultimo).getUTCDay());
      titulo = `${MESES[mes - 1]} de ${ano}`;
      const mesAnt = fmtData(new Date(Date.UTC(ano, mes - 2, 1, 12))).slice(0, 7);
      const mesProx = fmtData(new Date(Date.UTC(ano, mes, 1, 12))).slice(0, 7);
      anterior = `/calendario?mes=${mesAnt}`;
      proximo = `/calendario?mes=${mesProx}`;
      outroModoHref = `/calendario?semana=${mesRef === hoje.slice(0, 7) ? hoje : primeiro}`;
      hojeHref = '/calendario';
    }
    const de = deInputLocal(`${inicio}T00:00`, config.fuso) as string;
    const ate = deInputLocal(`${fim}T00:00`, config.fuso) as string;
    const porDia = new Map<string, PostCompleto[]>();
    for (const p of comp({ status: ['aguardando_arte', 'ajuste', 'rascunho', 'aguardando_aprovacao', 'aprovado', 'publicando', 'publicado', 'erro'], de, ate, limite: 500 })) {
      if (!p.agendado_para) continue;
      const chave = servico.chaveDia(p.agendado_para);
      porDia.set(chave, [...(porDia.get(chave) ?? []), p]);
    }
    const dias: DiaCalendario[] = [];
    for (let dia = inicio; dia < fim; dia = somarDias(dia, 1)) {
      dias.push({ data: dia, dia: Number(dia.slice(8)), doMes: modo === 'semana' || dia.slice(0, 7) === mesRef, hoje: dia === hoje, posts: porDia.get(dia) ?? [] });
    }
    return { modo, titulo, anterior, proximo, outroModoHref, hojeHref, dias };
  }

  async function tratar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const caminho = url.pathname;
    const metodo = req.method ?? 'GET';

    // ----- rotas públicas -----
    if (caminho === '/health') { json(res, 200, { ok: true }); return; }

    if (caminho.startsWith('/whatsapp/webhook/') && metodo === 'POST') {
      const ok = iguaisSeguro(caminho.slice('/whatsapp/webhook/'.length), segredoWebhook);
      let evento: any = null;
      try { evento = JSON.parse((await lerCorpo(req, 2 * 1024 * 1024)).toString('utf8')); } catch { /* ignora */ }
      // Responde logo (o WAHA não espera); quem não é o dono não recebe nada.
      json(res, ok ? 200 : 404, ok ? { ok: true } : { erro: 'não encontrado' });
      if (!ok || !d.conversa || !d.avisos || evento?.event !== 'message') return;
      const pl = evento.payload ?? {};
      if (pl.fromMe || !pl.from || typeof pl.body !== 'string' || (evento.session && evento.session !== config.wahaSessao)) return;
      // Um comando por vez, na ordem em que chegaram; o mesmo id não é tratado duas vezes.
      filaWhatsapp = filaWhatsapp.then(async () => {
        let vistos: string[] = [];
        try { vistos = JSON.parse(banco.getConfig('wa_vistos') ?? '[]'); } catch { vistos = []; }
        if (pl.id && vistos.includes(String(pl.id))) return;
        if (!(await d.avisos!.ehDono(String(pl.from)))) return;
        if (pl.id) banco.setConfig('wa_vistos', JSON.stringify([...vistos, String(pl.id)].slice(-200)));
        const resposta = await d.conversa!.responder(pl.body);
        if (resposta) await d.avisos!.responder(resposta);
      }).catch((e) => banco.log('sistema', 'falha_comando_whatsapp', null, { msg: (e as Error).message }));
      return;
    }

    if (caminho.startsWith('/midia/') && (metodo === 'GET' || metodo === 'HEAD')) {
      const arquivo = caminho.slice('/midia/'.length);
      if (midias.existe(arquivo)) {
        servirArquivo(req, res, midias.caminho(arquivo), 'public, max-age=31536000, immutable');
        return;
      }
      // O arquivo mora no Drive: busca lá na hora (a Meta e o painel usam o mesmo link).
      const m = /^[A-Za-z0-9_-]+\.(jpg|mp4)$/.test(arquivo) ? banco.midiaPorArquivo(arquivo) : undefined;
      if (!m?.drive_file_id || !drive?.conectado) { res.writeHead(404); res.end(); return; }
      try {
        if (m.tipo === 'imagem') {
          const jpeg = await midias.lerImagem(m);
          res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': jpeg.length, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
          res.end(metodo === 'HEAD' ? undefined : jpeg);
          return;
        }
        const r = await drive.abrir(m.drive_file_id, req.headers.range);
        const cab: Record<string, string> = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' };
        for (const h of ['content-length', 'content-range']) { const v = r.headers.get(h); if (v) cab[h] = v; }
        res.writeHead(r.status === 206 ? 206 : 200, cab);
        if (metodo === 'HEAD' || !r.body) { r.body?.cancel().catch(() => {}); res.end(); return; }
        Readable.fromWeb(r.body as any).on('error', () => res.destroy()).pipe(res);
      } catch (e) {
        banco.log('sistema', 'falha_midia_drive', null, { arquivo, msg: (e as Error).message });
        res.writeHead(502); res.end();
      }
      return;
    }

    // Miniatura gerada na hora (do Drive ou do arquivo) e guardada só na memória.
    if (caminho.startsWith('/miniatura/') && (metodo === 'GET' || metodo === 'HEAD')) {
      const arquivo = caminho.slice('/miniatura/'.length);
      const m = /^[A-Za-z0-9_-]+\.(jpg|mp4)$/.test(arquivo) ? banco.midiaPorArquivo(arquivo) : undefined;
      if (!m) { res.writeHead(404); res.end(); return; }
      try {
        const mini = await midias.miniatura(m);
        if (!mini) { res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': mini.length, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        res.end(metodo === 'HEAD' ? undefined : mini);
      } catch (e) {
        banco.log('sistema', 'falha_miniatura', null, { arquivo, msg: (e as Error).message });
        res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end();
      }
      return;
    }

    if (caminho.startsWith('/static/') && (metodo === 'GET' || metodo === 'HEAD')) {
      const rel = normalize(caminho.slice('/static/'.length)).replace(/^(\.\.[/\\])+/, '');
      const alvo = join(PUBLIC_DIR, rel);
      if (!alvo.startsWith(PUBLIC_DIR) || !existsSync(alvo) || !statSync(alvo).isFile()) { res.writeHead(404); res.end(); return; }
      servirArquivo(req, res, alvo, 'public, max-age=300');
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
          redirecionar(res, '/calendario', { 'Set-Cookie': cookie('sessao', criarSessao(), SESSAO_DIAS * 86400) });
          banco.log('painel', 'login', null);
        } else {
          tentativasLogin.set(ip, { n: (t && t.ate > Date.now() ? t.n : 0) + 1, ate: Date.now() + 15 * 60_000 });
          html(res, 401, paginaLogin('Senha incorreta.'));
        }
        return;
      }
    }

    // Volta do Google: sem sessão (o cookie Strict não vem de outro site); protegido pelo state.
    if (caminho === '/google/callback' && metodo === 'GET') {
      const state = url.searchParams.get('state') ?? '';
      const esperado = cookies(req).google_state ?? '';
      const limpar = cookie('google_state', '', 0, 'Lax');
      if (!state || !esperado || !iguaisSeguro(state, esperado)) {
        irPara(res, comMensagem('/configuracoes', 'erro', 'Conexão com o Google expirou. Tente de novo.'), { 'Set-Cookie': limpar });
        return;
      }
      if (url.searchParams.get('error')) {
        irPara(res, comMensagem('/configuracoes', 'erro', 'Conexão com o Google cancelada.'), { 'Set-Cookie': limpar });
        return;
      }
      try {
        const email = await drive.conectar(url.searchParams.get('code') ?? '');
        banco.log('painel', 'drive_conectado', null, { email });
        irPara(res, comMensagem('/configuracoes', 'aviso', `Google Drive conectado (${email}). Agora escolha a pasta da biblioteca.`), { 'Set-Cookie': limpar });
      } catch (e) {
        irPara(res, comMensagem('/configuracoes', 'erro', (e as Error).message), { 'Set-Cookie': limpar });
      }
      return;
    }

    // ----- daqui para baixo, só com login -----
    const sessao = sessaoValida(req);
    if (!sessao) {
      if (metodo === 'GET' && !caminho.startsWith('/api/')) redirecionar(res, '/login');
      else json(res, 401, { erro: 'Faça login de novo.' });
      return;
    }
    const csrf = csrfDe(sessao);
    const aviso = url.searchParams.get('aviso');
    const erroMsg = url.searchParams.get('erro');
    const exigirCsrfCabecalho = () => {
      conferirOrigem(req);
      if (!iguaisSeguro(String(req.headers['x-csrf'] ?? ''), csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
    };

    // ----- APIs do painel (JSON) -----
    if (caminho === '/midias' && metodo === 'POST') {
      exigirCsrfCabecalho();
      const buf = await lerCorpo(req, 300 * 1024 * 1024);
      try {
        const m = await midias.salvar(buf, { finalidade: url.searchParams.get('finalidade') === 'capa' ? 'capa' : 'feed', nomeOriginal: url.searchParams.get('nome') });
        banco.log('painel', 'upload_midia', null, { id: m.id });
        json(res, 200, { id: m.id, tipo: m.tipo, url: midias.urlPublica(m.arquivo), miniatura: m.tipo === 'imagem' ? midias.urlMiniatura(banco.midia(m.id)!) : null, largura: m.largura, altura: m.altura });
      } catch (e) {
        json(res, 422, { erro: (e as Error).message });
      }
      return;
    }

    // ----- aprovação pelo WhatsApp: liga ou desliga o webhook na sessão do WAHA -----
    if (caminho === '/acoes/whatsapp-comandos' && metodo === 'POST') {
      conferirOrigem(req);
      const f = new URLSearchParams((await lerCorpo(req, 10_000)).toString('utf8'));
      if (!iguaisSeguro(f.get('csrf') ?? '', csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
      const ligar = f.get('ligar') === '1';
      try {
        if (!d.avisos) throw new Error('WhatsApp não configurado.');
        await d.avisos.definirWebhook(urlWebhook, ligar);
        if (ligar) await d.avisos.responder('Pronto: agora você aprova pelo WhatsApp. Mande "ajuda" para ver os comandos.');
        redirecionar(res, comMensagem('/configuracoes#whatsapp', 'aviso', ligar ? 'Aprovação pelo WhatsApp ligada. Mandei uma mensagem de teste para o seu número.' : 'Aprovação pelo WhatsApp desligada.'));
      } catch (e) {
        redirecionar(res, comMensagem('/configuracoes#whatsapp', 'erro', `Não consegui ${ligar ? 'ligar' : 'desligar'}: ${(e as Error).message}`));
      }
      return;
    }

    // ----- logo das artes (motor de arte) -----
    const mLogo = /^\/marca\/logo\/(clara|escura)$/.exec(caminho);
    if (mLogo && metodo === 'POST') {
      exigirCsrfCabecalho();
      if (!d.motor) { json(res, 503, { erro: 'Motor de arte indisponível.' }); return; }
      try {
        const r = await d.motor.salvarLogo(mLogo[1] as 'clara' | 'escura', await lerCorpo(req, 3 * 1024 * 1024));
        banco.log('painel', 'logo_artes', null, { variante: mLogo[1], ...r });
        json(res, 200, { ok: true, url: `/marca/logo/${mLogo[1]}.png?v=${Date.now()}` });
      } catch (e) {
        json(res, 422, { erro: (e as Error).message });
      }
      return;
    }
    const mLogoVer = /^\/marca\/logo\/(clara|escura)\.png$/.exec(caminho);
    if (mLogoVer && metodo === 'GET') {
      const v = banco.getConfig(`marca_logo_${mLogoVer[1]}`);
      if (!v) { res.writeHead(404); res.end(); return; }
      const buf = Buffer.from(v, 'base64');
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': buf.length, 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' });
      res.end(buf);
      return;
    }

    const mMini = /^\/midias\/(\d+)\/miniatura$/.exec(caminho);
    if (mMini && metodo === 'POST') {
      exigirCsrfCabecalho();
      const m = banco.midia(Number(mMini[1]));
      if (!m) { json(res, 404, { erro: 'Mídia não encontrada.' }); return; }
      const valor = await midias.salvarMiniatura(await lerCorpo(req, 5 * 1024 * 1024), m);
      if (valor) {
        if (m.miniatura) midias.removerLocal(m.miniatura);
        banco.atualizarMidia(m.id, { miniatura: valor });
      }
      json(res, 200, { miniatura: valor ? `${midias.urlMiniatura(banco.midia(m.id)!)}?v=${Date.now()}` : null });
      return;
    }

    if (caminho === '/api/drive/listar' && metodo === 'GET') {
      try {
        const pasta = url.searchParams.get('pasta') || drive.pastaBiblioteca()?.id || 'root';
        const r = await drive.listar(pasta);
        json(res, 200, {
          pasta: { id: r.pasta.id, nome: r.pasta.name },
          biblioteca: drive.pastaBiblioteca(),
          itens: r.itens.map((i) => ({
            id: i.id, nome: i.name,
            tipo: i.mimeType === 'application/vnd.google-apps.folder' ? 'pasta' : i.mimeType.startsWith('video/') ? 'video' : 'imagem',
            miniatura: i.thumbnailLink ? `/api/drive/miniatura?u=${encodeURIComponent(i.thumbnailLink)}` : null,
          })),
        });
      } catch (e) {
        json(res, e instanceof ErroDrive ? 400 : 500, { erro: (e as Error).message });
      }
      return;
    }

    if (caminho === '/api/drive/miniatura' && metodo === 'GET') {
      const alvo = url.searchParams.get('u') ?? '';
      let u: URL;
      try { u = new URL(alvo); } catch { res.writeHead(400); res.end(); return; }
      if (u.protocol !== 'https:' || !(u.hostname.endsWith('.googleusercontent.com') || u.hostname.endsWith('.google.com'))) { res.writeHead(400); res.end(); return; }
      try {
        const r = await drive.buscarMiniatura(u.toString());
        res.writeHead(200, { 'Content-Type': r.tipo, 'Cache-Control': 'private, max-age=3600' });
        res.end(r.dados);
      } catch {
        res.writeHead(404); res.end();
      }
      return;
    }

    if (caminho === '/api/drive/importar' && metodo === 'POST') {
      exigirCsrfCabecalho();
      try {
        const corpo = JSON.parse((await lerCorpo(req, 100_000)).toString('utf8'));
        const ids = Array.isArray(corpo.ids) ? corpo.ids.map(String).slice(0, 10) : [];
        const r = await importarDoDrive(drive, midias, banco, ids, corpo.finalidade === 'capa' ? 'capa' : 'feed');
        json(res, 200, { midias: r });
      } catch (e) {
        json(res, 422, { erro: (e as Error).message });
      }
      return;
    }

    if (caminho === '/api/drive/biblioteca' && metodo === 'POST') {
      exigirCsrfCabecalho();
      try {
        const corpo = JSON.parse((await lerCorpo(req, 10_000)).toString('utf8'));
        const nome = await drive.definirBiblioteca(String(corpo.id ?? ''));
        banco.log('painel', 'drive_biblioteca', null, { nome });
        json(res, 200, { nome });
      } catch (e) {
        json(res, 422, { erro: (e as Error).message });
      }
      return;
    }

    // ----- Google OAuth -----
    if (caminho === '/google/conectar' && metodo === 'GET') {
      try {
        const state = idAleatorio(24);
        res.writeHead(303, { Location: drive.urlAutorizacao(state), 'Set-Cookie': cookie('google_state', state, 600, 'Lax') });
        res.end();
      } catch (e) {
        redirecionar(res, comMensagem('/configuracoes', 'erro', (e as Error).message));
      }
      return;
    }

    // ----- formulários (CSRF no corpo) -----
    let form: URLSearchParams | null = null;
    if (metodo === 'POST') {
      conferirOrigem(req);
      form = new URLSearchParams((await lerCorpo(req, 200_000)).toString('utf8'));
      if (!iguaisSeguro(form.get('csrf') ?? '', csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
    }

    const idDe = (re: RegExp) => {
      const m = re.exec(caminho);
      return m ? Number(m[1]) : null;
    };

    if (caminho === '/' && metodo === 'GET') { redirecionar(res, '/calendario'); return; }

    if (caminho === '/calendario' && metodo === 'GET') {
      const cal = montarCalendario(url);
      html(res, 200, paginaCalendario({
        ...cal, pendentes: pendentes(), erros: banco.listarPosts({ status: ['erro'] }).length,
        fuso: config.fuso, csrf, aviso, erro: erroMsg,
      }));
      return;
    }

    if (caminho === '/fila' && metodo === 'GET') {
      html(res, 200, paginaFila({
        auto: lerConfigAuto(banco),
        comAgentes: comp({ status: ['aguardando_arte', 'ajuste'] }),
        aguardando: comp({ status: ['aguardando_aprovacao', 'rascunho'] }),
        proximos: comp({ status: ['aprovado', 'publicando'] }),
        erros: comp({ status: ['erro'] }),
        recentes: comp({ status: ['publicado'], de: new Date(Date.now() - 14 * 86400_000).toISOString() }).reverse().slice(0, 12),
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
      const voltar = String(req.headers.referer ?? '').includes('/fila') ? '/fila' : '/calendario';
      const texto = `${ok} post(s) aprovado(s).`;
      redirecionar(res, falhas.length ? comMensagem(comMensagem(voltar, 'aviso', texto), 'erro', `Não aprovados: ${falhas.join(' | ')}`) : comMensagem(voltar, 'aviso', texto));
      return;
    }

    if (caminho === '/posts/novo' && metodo === 'GET') {
      const data = url.searchParams.get('data');
      html(res, 200, paginaEditor({
        post: null, fuso: config.fuso, csrf, dataInicial: /^\d{4}-\d{2}-\d{2}$/.test(data ?? '') ? data : null,
        driveConectado: drive.conectado, erro: erroMsg, aviso, pendentes: pendentes(),
      }));
      return;
    }

    const dadosForm = (f: URLSearchParams) => {
      const capa = Number(f.get('capa_midia_id') || 0);
      const quadro = f.get('thumb_offset_ms');
      return {
        tipo: 'auto',
        legenda: (f.get('legenda') ?? '').replace(/\r\n/g, '\n'),
        agendado_para: f.get('quando') === 'agora'
          ? new Date(Date.now() + 30_000).toISOString()
          : f.get('agendado_para') ? deInputLocal(f.get('agendado_para') as string, config.fuso) : null,
        midia_ids: (f.get('midia_ids') ?? '').split(',').map((s) => Number(s)).filter((n) => Number.isInteger(n) && n > 0),
        capa_midia_id: Number.isInteger(capa) && capa > 0 ? capa : null,
        thumb_offset_ms: quadro !== null && quadro !== '' && Number.isFinite(Number(quadro)) ? Math.max(0, Math.round(Number(quadro))) : null,
        formato: f.get('formato') === 'story' ? 'story' as const : 'feed' as const,
        compartilhar_story: f.get('compartilhar_story') === '1' ? (f.get('compartilhar_modo') === '1' ? 1 : 2) : 0,
      };
    };

    // Depois de salvar: "Aprovar e agendar" / "Aprovar e publicar agora" aprova na mesma hora.
    const depoisDeSalvar = (id: number, f: URLSearchParams, msgSalvo: string): string => {
      if (f.get('acao') !== 'aprovar') return comMensagem(`/posts/${id}`, 'aviso', msgSalvo);
      try {
        if (servico.obter(id).status !== 'aprovado') servico.aprovar(id);
        const agora = f.get('quando') === 'agora';
        return comMensagem(`/posts/${id}`, 'aviso', agora ? 'Aprovado. O post sai em até 1 minuto.' : 'Aprovado. Ele será publicado no horário marcado.');
      } catch (e) {
        if (!(e instanceof ErroRegra)) throw e;
        return comMensagem(comMensagem(`/posts/${id}`, 'aviso', msgSalvo), 'erro', `Não aprovado: ${e.message}`);
      }
    };

    if (caminho === '/posts' && metodo === 'POST' && form) {
      try {
        const p = servico.criar(dadosForm(form), 'painel');
        redirecionar(res, depoisDeSalvar(p.id, form, 'Rascunho salvo.'));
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
          html(res, 200, paginaEditor({ post: servico.obter(id), fuso: config.fuso, csrf, driveConectado: drive.conectado, erro: erroMsg, aviso, pendentes: pendentes() }));
        } catch (e) {
          if (!(e instanceof ErroRegra)) throw e;
          redirecionar(res, comMensagem('/calendario', 'erro', e.message));
        }
        return;
      }
      if (metodo === 'POST' && form) {
        try {
          servico.editar(id, dadosForm(form), 'painel');
          redirecionar(res, depoisDeSalvar(id, form, 'Alterações salvas.'));
        } catch (e) {
          if (!(e instanceof ErroRegra)) throw e;
          redirecionar(res, comMensagem(`/posts/${id}`, 'erro', e.message));
        }
        return;
      }
    }

    for (const [acao, fn, msgOk] of [
      ['aprovar', (i: number) => servico.aprovar(i), 'Post aprovado. Ele será publicado no horário marcado.'],
      ['devolver', (i: number) => servico.devolver(i, form?.get('motivo') ?? ''), 'Ajuste pedido. O agente vai corrigir e mandar de novo para sua aprovação.'],
      ['cancelar', (i: number) => servico.cancelar(i, 'painel'), 'Post cancelado.'],
    ] as const) {
      id = idDe(new RegExp(`^/posts/(\\d+)/${acao}$`));
      if (id !== null && metodo === 'POST') {
        const ref = String(req.headers.referer ?? '');
        const voltar = ref.includes(`/posts/${id}`) ? `/posts/${id}` : ref.includes('/fila') ? '/fila' : '/calendario';
        try {
          fn(id);
          redirecionar(res, comMensagem(acao === 'cancelar' ? '/calendario' : voltar, 'aviso', msgOk));
        } catch (e) {
          if (!(e instanceof ErroRegra)) throw e;
          redirecionar(res, comMensagem(voltar, 'erro', e.message));
        }
        return;
      }
    }

    if (caminho === '/metricas' && metodo === 'GET') {
      const dias = [7, 30, 90].includes(Number(url.searchParams.get('dias'))) ? Number(url.searchParams.get('dias')) : 30;
      const miniDoPost = (id: number) => {
        const p = banco.post(id);
        if (!p) return null;
        const capa = p.capa_midia_id ? banco.midia(p.capa_midia_id) : undefined;
        const m = capa ?? banco.midiasDoPost(id)[0];
        return m ? midias.urlMiniatura(m) : null;
      };
      html(res, 200, paginaMetricas({
        r: resumoMetricas(banco, config.fuso, dias, miniDoPost),
        csrf, aviso, erro: erroMsg, fuso: config.fuso, pendentes: pendentes(), ordem: url.searchParams.get('ordem') ?? 'alcance',
      }));
      return;
    }

    if (caminho === '/acoes/metricas' && metodo === 'POST') {
      try {
        const t = await rotinas.conferirToken();
        if (!t.ok) throw new Error(t.mensagem);
        await rotinas.metricasConta();
        const n = await rotinas.metricasPosts();
        await rotinas.metricasStories();
        banco.setConfig('ultimas_metricas', rotinas.hojeLocal());
        redirecionar(res, comMensagem('/metricas', 'aviso', `Métricas atualizadas (${n} post(s)).`));
      } catch (e) {
        redirecionar(res, comMensagem('/metricas', 'erro', `Não consegui atualizar: ${(e as Error).message}`));
      }
      return;
    }

    if (caminho === '/configuracoes' && metodo === 'GET') {
      html(res, 200, paginaConfiguracoes({
        csrf, aviso, erro: erroMsg, pendentes: pendentes(),
        drive: { configurado: drive.configurado, conectado: drive.conectado, email: banco.getConfig('google_email'), biblioteca: drive.pastaBiblioteca(), redirectUri: drive.redirectUri },
        token: { status: banco.getConfig('token_status'), conferidoEm: banco.getConfig('token_conferido_em'), erro: banco.getConfig('token_erro') },
        baseUrl: config.baseUrl, fuso: config.fuso,
        horarios: horariosAtivos(banco, config.horariosPadrao), analise: analisarHorarios(banco, config.fuso, config.horariosPadrao), auto: lerConfigAuto(banco),
        logos: { clara: Boolean(banco.getConfig('marca_logo_clara')), escura: Boolean(banco.getConfig('marca_logo_escura')) },
        whatsapp: d.avisos?.configurado ? await d.avisos.situacaoWebhook(urlWebhook) : null,
      }));
      return;
    }

    if (caminho === '/acoes/horarios/recalcular' && metodo === 'POST') {
      const a = analisarHorarios(banco, config.fuso, config.horariosPadrao);
      if (a.base === 'sem_dados') { redirecionar(res, comMensagem('/configuracoes', 'erro', a.motivo)); return; }
      definirHorarios(banco, a.proposta, a.motivo, 'automatico');
      redirecionar(res, comMensagem('/configuracoes', 'aviso', 'Horários atualizados pelas métricas.'));
      return;
    }

    if (caminho === '/acoes/auto-aprovacao' && metodo === 'POST') {
      const ligado = form!.get('ligado') === '1';
      salvarConfigAuto(banco, { ligado, horas: Number(form!.get('horas') || 12) });
      redirecionar(res, comMensagem('/configuracoes', 'aviso', ligado ? 'Modo automático ligado.' : 'Modo automático desligado: tudo volta a esperar sua aprovação.'));
      return;
    }

    if (caminho === '/acoes/horarios/padrao' && metodo === 'POST') {
      voltarAoPadrao(banco);
      redirecionar(res, comMensagem('/configuracoes', 'aviso', 'Voltou aos horários do .env.'));
      return;
    }

    if (caminho === '/acoes/token' && metodo === 'POST') {
      const t = await rotinas.conferirToken();
      redirecionar(res, comMensagem('/configuracoes', t.ok ? 'aviso' : 'erro', t.mensagem));
      return;
    }

    if (caminho === '/google/desconectar' && metodo === 'POST') {
      drive.desconectar();
      banco.log('painel', 'drive_desconectado', null);
      redirecionar(res, comMensagem('/configuracoes', 'aviso', 'Google Drive desconectado.'));
      return;
    }

    if (caminho === '/sair' && metodo === 'POST') {
      redirecionar(res, '/login', { 'Set-Cookie': cookie('sessao', '', 0) });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Página não encontrada');
  }

  return (req, res) => tratar(req, res).catch((e) => {
    const status = e instanceof ErroHttp ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) {
      res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(status === 500 ? 'Erro interno' : e.message);
    } else {
      res.end();
    }
  });
}
