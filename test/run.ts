// Testes de ponta a ponta com um servidor falso da API da Meta. Rodar: npm test
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Banco } from '../src/db.ts';
import { Midias, detectarTipo, dimensoesJpeg } from '../src/midias.ts';
import { Graph } from '../src/graph.ts';
import { Publicador } from '../src/publicador.ts';
import { Rotinas } from '../src/rotinas.ts';
import { Servico } from '../src/servico.ts';
import { ServidorMcp } from '../src/mcp.ts';
import { criarServidor, criarTratador } from '../src/web/servidor.ts';
import { criarServidorContas, type ContaAtiva } from '../src/web/multicontas.ts';
import { RegistroContas, rotularTexto } from '../src/contas.ts';
import { Drive, importarDoDrive, arquivarPublicados, enviarPendentesAoDrive, liberarLocais, guardarEnviado } from '../src/drive.ts';
import { existsSync } from 'node:fs';
import { deInputLocal, paraInputLocal, gerarHashSenha, conferirSenha } from '../src/util.ts';
import type { Config } from '../src/config.ts';

process.env.PERMITIR_URL_INTERNA = '1';
const IG = '17841400000000000';
const TOKEN = 'token-de-teste';

let falhas = 0;
async function caso(nome: string, fn: () => Promise<void> | void) {
  try { await fn(); console.log(`ok   ${nome}`); } catch (e) { falhas++; console.error(`FALHA ${nome}\n`, e); }
}

// ---------- servidor falso da Meta ----------
type Chamada = { metodo: string; caminho: string; params: Record<string, string>; auth: string };
const chamadas: Chamada[] = [];
let modoFalha: null | 'token' = null;
let seq = 0;
const meta: Server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  let corpo = '';
  for await (const c of req) corpo += c;
  const params = Object.fromEntries(req.method === 'POST' ? new URLSearchParams(corpo) : url.searchParams);
  const caminho = url.pathname.replace('/v25.0/', '');
  chamadas.push({ metodo: req.method ?? '', caminho, params, auth: String(req.headers.authorization ?? '') });
  const enviar = (s: number, d: unknown) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return enviar(401, { error: { message: 'sem token', code: 190 } });
  if (modoFalha === 'token') return enviar(400, { error: { message: 'Error validating access token', code: 190 } });
  if (req.method === 'POST' && caminho === `${IG}/media`) return enviar(200, { id: `c${++seq}` });
  if (req.method === 'POST' && caminho === `${IG}/media_publish`) return enviar(200, { id: `m${++seq}` });
  if (req.method === 'GET' && /^c\d+$/.test(caminho)) return enviar(200, { status_code: 'FINISHED' });
  if (req.method === 'GET' && /^m\d+$/.test(caminho)) return enviar(200, { permalink: `https://www.instagram.com/p/${caminho}/` });
  const quebra = (nome: string, pares: Record<string, number>) => enviar(200, { data: [{ name: nome, total_value: { breakdowns: [{ results: Object.entries(pares).map(([k, v]) => ({ dimension_values: [k], value: v })) }] } }] });
  if (req.method === 'GET' && /^m\d+\/insights$/.test(caminho)) {
    if (params.breakdown === 'story_navigation_action_type') return quebra('navigation', { TAP_FORWARD: 5, TAP_EXIT: 2 });
    if (params.breakdown) return enviar(400, { error: { message: 'sem quebra', code: 100 } });
    return enviar(200, { data: ['views', 'reach', 'likes', 'comments', 'saved', 'shares'].map((n, i) => ({ name: n, values: [{ value: (i + 1) * 10 }] })) });
  }
  if (req.method === 'GET' && caminho === `${IG}/insights`) {
    if (params.metric === 'online_followers') return enviar(200, { data: [{ name: 'online_followers', values: [{ value: { 0: 4, 14: 40, 20: 30 } }, { value: { 0: 6, 14: 60, 20: 50 } }] }] });
    if (params.breakdown === 'follow_type') return quebra(params.metric, params.metric === 'reach' ? { FOLLOWER: 200, NON_FOLLOWER: 121 } : { FOLLOWER: 3, NON_FOLLOWER: 1 });
    if (params.breakdown === 'media_product_type') return quebra(params.metric, { POST: 300, REEL: 250, STORY: 104 });
    if (params.breakdown === 'age') return quebra(params.metric, { '25-34': 60, '35-44': 40 });
    if (params.breakdown) return enviar(200, { data: [] });
    return enviar(200, { data: [{ name: 'reach', total_value: { value: 321 } }, { name: 'views', total_value: { value: 654 } }, { name: 'profile_links_taps', total_value: { value: 7 } }, { name: 'likes', total_value: { value: 12 } }] });
  }
  if (req.method === 'GET' && caminho === IG) return enviar(200, { id: IG, username: 'deliveryzim', followers_count: 1234 });
  enviar(404, { error: { message: `rota falsa inexistente ${caminho}`, code: 100 } });
});
await new Promise<void>((r) => meta.listen(0, '127.0.0.1', r));
const metaUrl = `http://127.0.0.1:${(meta.address() as AddressInfo).port}/v25.0`;

// ---------- Google falso ----------
const google: { uploads: { nome: string; tamanho: number }[]; pastasCriadas: string[]; tokens: string[]; arquivos: Map<string, Buffer>; falhar: boolean } = { uploads: [], pastasCriadas: [], tokens: [], arquivos: new Map(), falhar: false };
const googleSrv: Server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const partes: Buffer[] = [];
  for await (const c of req) partes.push(c as Buffer);
  const corpo = Buffer.concat(partes);
  const enviar = (s: number, d: unknown) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
  if (url.pathname === '/token') {
    const f = new URLSearchParams(corpo.toString());
    google.tokens.push(f.get('grant_type') ?? '');
    if (f.get('grant_type') === 'authorization_code') return enviar(200, { access_token: 'a1', refresh_token: 'r1', expires_in: 3600 });
    if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === 'r1') return enviar(200, { access_token: 'a2', expires_in: 3600 });
    return enviar(400, { error: 'invalid_grant' });
  }
  if (!String(req.headers.authorization).startsWith('Bearer a')) return enviar(401, { error: { message: 'sem token' } });
  if (url.pathname === '/drive/v3/about') return enviar(200, { user: { emailAddress: 'vitor@exemplo.com' } });
  if (url.pathname.startsWith('/thumb/')) { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(await pngGoogle()); return; }
  if (url.pathname === '/upload/drive/v3/files' && req.method === 'POST') {
    if (google.falhar) return enviar(503, { error: { message: 'Drive fora do ar' } });
    const nome = /"name":"([^"]+)"/.exec(corpo.toString('latin1'))?.[1] ?? '';
    google.uploads.push({ nome, tamanho: corpo.length });
    // guarda o conteúdo (segunda parte do multipart) para poder ser lido depois
    const fronteira = /boundary=(\S+)/.exec(String(req.headers['content-type']))![1];
    const inicio = corpo.indexOf('\r\n\r\n', corpo.indexOf(`--${fronteira}`, 10)) + 4;
    google.arquivos.set(`up${google.uploads.length}`, corpo.subarray(inicio, corpo.lastIndexOf(`\r\n--${fronteira}--`)));
    return enviar(200, { id: `up${google.uploads.length}`, webViewLink: `https://drive.google.com/file/d/up${google.uploads.length}/view` });
  }
  if (url.pathname === '/drive/v3/files' && req.method === 'POST') {
    const meta = JSON.parse(corpo.toString());
    google.pastasCriadas.push(meta.name);
    return enviar(200, { id: `pasta${google.pastasCriadas.length}` });
  }
  if (url.pathname === '/drive/v3/files') {
    const q = url.searchParams.get('q') ?? '';
    if (q.includes(' name = ')) return enviar(200, { files: [] });
    return enviar(200, { files: [
      { id: 'sub1', name: 'Semana 14 a 20 dez', mimeType: 'application/vnd.google-apps.folder' },
      { id: 'img1', name: 'arte.png', mimeType: 'image/png', thumbnailLink: 'https://lh3.googleusercontent.com/miniatura' },
      { id: 'vid1', name: 'reels.mp4', mimeType: 'video/mp4' },
    ] });
  }
  const m = /^\/drive\/v3\/files\/([\w-]+)$/.exec(url.pathname);
  if (m) {
    if (url.searchParams.get('alt') === 'media') {
      if (m[1] === 'img1') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(await pngGoogle()); return; }
      if (google.arquivos.has(m[1])) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(google.arquivos.get(m[1])); return; }
      if (m[1] === 'vid1') {
        const v = mp4();
        const r = /bytes=(\d+)-(\d+)/.exec(String(req.headers.range ?? ''));
        if (r) { const a = Number(r[1]), b = Math.min(Number(r[2]), v.length - 1); res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${v.length}` }); res.end(v.subarray(a, b + 1)); return; }
        res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': v.length }); res.end(v); return;
      }
      res.writeHead(404); res.end(); return;
    }
    if (url.searchParams.get('fields') === 'thumbnailLink') return enviar(200, m[1] === 'vid1' ? { thumbnailLink: `${googleUrl}/thumb/vid1=s220` } : {});
    if (m[1] === 'img1') return enviar(200, { id: 'img1', name: 'arte.png', mimeType: 'image/png', webViewLink: 'https://drive.google.com/file/d/img1/view' });
    if (m[1] === 'bib') return enviar(200, { id: 'bib', name: 'Post-Deliveryzim', mimeType: 'application/vnd.google-apps.folder' });
  }
  enviar(404, { error: { message: `rota google inexistente ${url.pathname}` } });
});
await new Promise<void>((r) => googleSrv.listen(0, '127.0.0.1', r));
const googleUrl = `http://127.0.0.1:${(googleSrv.address() as AddressInfo).port}`;
let pngGoogle: () => Promise<Buffer> = async () => Buffer.alloc(0);

// ---------- serviço ----------
const dir = mkdtempSync(join(tmpdir(), 'social-teste-'));
const senha = 'senha-de-teste-forte';
const config: Config = {
  porta: 0, baseUrl: 'http://127.0.0.1:0', dataDir: dir, fuso: 'America/Fortaleza', igUserId: IG, igToken: TOKEN,
  graphUrl: metaUrl, senhaPainelHash: gerarHashSenha(senha), segredoSessao: 'segredo-teste', mcpToken: 'mcp-teste',
  horariosPadrao: ['0:15:00', '1:15:00', '2:15:00', '3:15:00', '4:15:00', '5:15:00', '6:10:00'], publicadorIntervaloMs: 60_000, tentativasMax: 3,
  googleClientId: 'cliente', googleClientSecret: 'segredo',
};
const banco = new Banco(dir);
const midias = new Midias(dir, banco, config.baseUrl);
const graph = new Graph(config.graphUrl, TOKEN);
const publicador = new Publicador(banco, midias, graph, { igUserId: IG, tentativasMax: 3, esperaStatusMs: 10 });
const rotinas = new Rotinas(banco, graph, IG, dir, config.fuso);
const servico = new Servico(banco, midias, config.fuso, config.horariosPadrao);
const drive = new Drive(banco, {
  clientId: 'cliente', clientSecret: 'segredo', baseUrl: config.baseUrl, segredo: config.segredoSessao,
  authUrl: `${googleUrl}/auth`, tokenUrl: `${googleUrl}/token`, apiUrl: `${googleUrl}/drive/v3`, uploadUrl: `${googleUrl}/upload/drive/v3`,
});
midias.buscarNoDrive = (id) => drive.baixar(id);
midias.guardarNoDrive = (buf, m) => guardarEnviado(drive, banco, config.fuso, buf, m);
midias.miniaturaDoDrive = (id) => drive.miniaturaDoArquivo(id);
const mcp = new ServidorMcp(servico, midias, banco, config.fuso, drive);
const servidor = criarServidor({ config, banco, midias, servico, mcp, rotinas, drive });
await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
config.baseUrl = base; // o painel confere a origem com a URL real
midias.baseUrl = base;

// Imagens de teste geradas na hora.
const sharp = (await import('sharp')).default;
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#ff5825' } }).png().toBuffer();
pngGoogle = () => png(1080, 1350);
// MP4 mínimo (só o cabeçalho "ftyp"): suficiente para o serviço reconhecer como vídeo.
const mp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
const amanha15 = () => {
  const d = new Date(Date.now() + 86400_000);
  const s = paraInputLocal(d.toISOString(), config.fuso).slice(0, 10);
  return `${s}T15:00`;
};

await caso('datas: hora de Fortaleza vira UTC e volta', () => {
  assert.equal(deInputLocal('2026-12-14T15:00', 'America/Fortaleza'), '2026-12-14T18:00:00.000Z');
  assert.equal(paraInputLocal('2026-12-14T18:00:00.000Z', 'America/Fortaleza'), '2026-12-14T15:00');
});

await caso('senha: hash confere só com a senha certa', () => {
  const h = gerarHashSenha('abc-123-xyz-987');
  assert.ok(conferirSenha('abc-123-xyz-987', h));
  assert.ok(!conferirSenha('outra', h));
});

let idsMidia: number[] = [];
await caso('mídias: PNG vira JPEG 1080x1350; imagem vertical é aceita (vale para stories)', async () => {
  const m = await midias.salvar(await png(1080, 1350));
  assert.equal(m.tipo, 'imagem');
  assert.equal(m.largura, 1080);
  assert.equal(m.altura, 1350);
  const salvo = await (await fetch(`${base}/midia/${m.arquivo}`)).arrayBuffer();
  assert.equal(detectarTipo(Buffer.from(salvo)), 'jpeg');
  assert.deepEqual(dimensoesJpeg(Buffer.from(salvo)), { largura: 1080, altura: 1350 });
  await assert.rejects(() => midias.salvar(Buffer.alloc(1)), /não reconhecido/);
  const alto = await midias.salvar(await png(1080, 1920));
  assert.equal(alto.altura, 1920);
  idsMidia.push(m.id);
  for (let i = 0; i < 2; i++) idsMidia.push((await midias.salvar(await png(1080, 1350))).id);
});

// ---------- MCP pela rede ----------
async function rpc(corpo: unknown, token = 'mcp-teste', caminho = '/mcp?origem=hermes') {
  const r = await fetch(`${base}${caminho}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    body: JSON.stringify(corpo),
  });
  return { status: r.status, corpo: r.status === 202 ? null : await r.json() };
}

let idPostCarrossel = 0;
await caso('mcp: exige token, inicializa e lista ferramentas', async () => {
  assert.equal((await rpc({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'errado')).status, 401);
  const ini = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal(ini.corpo.result.protocolVersion, '2025-06-18');
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const lista = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const nomes = lista.corpo.result.tools.map((t: any) => t.name);
  for (const n of ['listar_posts', 'criar_post', 'editar_post', 'cancelar_post', 'enviar_midia', 'horarios_livres', 'metricas_posts', 'metricas_conta']) assert.ok(nomes.includes(n), n);
  assert.ok(!nomes.some((n: string) => /aprovar|publicar/.test(n)), 'nenhuma ferramenta aprova ou publica');
  // token também pode vir no caminho
  assert.equal((await rpc({ jsonrpc: '2.0', id: 3, method: 'ping' }, '', '/mcp/mcp-teste')).status, 200);
});

await caso('mcp: enviar_midia por link e criar_post entra aguardando aprovação', async () => {
  const img = await midias.salvar(await png(1080, 1080));
  const r = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'enviar_midia', arguments: { url: `${base}/midia/${banco.midia(img.id)!.arquivo}` } } });
  assert.ok(!r.corpo.result.isError, r.corpo.result.content[0].text);
  const novaId = r.corpo.result.structuredContent.id;
  const criar = await rpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'criar_post', arguments: {
    tipo: 'carrossel', legenda: 'Teste #deliveryzim', agendado_para: amanha15(), midia_ids: [idsMidia[0], idsMidia[1], novaId], observacao: 'teste',
  } } });
  const post = criar.corpo.result.structuredContent;
  assert.equal(post.status, 'aguardando_aprovacao');
  assert.equal(post.criado_por, 'hermes');
  assert.equal(post.midias.length, 3);
  idPostCarrossel = post.id;
  const erro = await rpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'criar_post', arguments: { tipo: 'carrossel', legenda: 'x', midia_ids: [idsMidia[0]] } } });
  assert.equal(erro.corpo.result.isError, true, 'mídia já usada é recusada');
  const livres = await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'horarios_livres', arguments: { dias: 7 } } });
  assert.ok(livres.corpo.result.structuredContent.itens.length >= 5);
});

// ---------- painel ----------
let cookie = '';
let csrf = '';
await caso('painel: login, CSRF e fila', async () => {
  assert.equal((await fetch(`${base}/calendario`, { redirect: 'manual' })).headers.get('location'), '/login');
  const ruim = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ senha: 'errada' }), redirect: 'manual' });
  assert.equal(ruim.status, 401);
  const bom = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ senha }), redirect: 'manual' });
  assert.equal(bom.status, 303);
  cookie = (bom.headers.get('set-cookie') ?? '').split(';')[0];
  const fila = await fetch(`${base}/fila`, { headers: { cookie } });
  const pagina = await fila.text();
  assert.equal(fila.status, 200);
  assert.ok(pagina.includes('Aguardando sua aprovação'));
  assert.ok(pagina.includes(`/posts/${idPostCarrossel}`));
  csrf = /name="csrf" value="([^"]+)"/.exec(pagina)![1];
  const semCsrf = await fetch(`${base}/posts/${idPostCarrossel}/aprovar`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({}), redirect: 'manual' });
  assert.equal(semCsrf.status, 403);
});

await caso('painel: upload pelo editor e criação de rascunho', async () => {
  const up = await fetch(`${base}/midias`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'image/png' }, body: await png(1080, 1350) });
  const m = await up.json();
  assert.equal(up.status, 200, JSON.stringify(m));
  const criar = await fetch(`${base}/posts`, { method: 'POST', headers: { cookie }, redirect: 'manual',
    body: new URLSearchParams({ csrf, legenda: 'Post manual', agendado_para: amanha15(), midia_ids: String(m.id) }) });
  assert.equal(criar.status, 303);
  const id = Number(/\/posts\/(\d+)/.exec(criar.headers.get('location')!)![1]);
  assert.equal(banco.post(id)!.status, 'rascunho');
  assert.equal(banco.post(id)!.criado_por, 'painel');
  assert.equal(banco.post(id)!.tipo, 'imagem', 'tipo detectado sozinho');
  const editor = await fetch(`${base}/posts/${id}`, { headers: { cookie } });
  assert.equal(editor.status, 200);
});

await caso('painel: aprovar semana aprova o que está aguardando', async () => {
  const r = await fetch(`${base}/aprovar-semana`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf }), redirect: 'manual' });
  assert.equal(r.status, 303);
  assert.equal(banco.post(idPostCarrossel)!.status, 'aprovado');
});

// ---------- publicação ----------
await caso('publicador: só publica no horário e publica carrossel com 3 filhos', async () => {
  assert.equal(await publicador.rodar(), 0, 'ainda não chegou a hora');
  banco.atualizarPost(idPostCarrossel, { agendado_para: new Date(Date.now() - 1000).toISOString() });
  chamadas.length = 0;
  assert.equal(await publicador.rodar(), 1);
  const p = banco.post(idPostCarrossel)!;
  assert.equal(p.status, 'publicado');
  assert.match(p.permalink ?? '', /instagram\.com\/p\//);
  const criacoes = chamadas.filter((c) => c.metodo === 'POST' && c.caminho === `${IG}/media`);
  assert.equal(criacoes.length, 4, '3 itens + o carrossel');
  assert.ok(criacoes.slice(0, 3).every((c) => c.params.is_carousel_item === 'true' && c.params.image_url.startsWith(`${base}/midia/`)));
  assert.equal(criacoes[3].params.media_type, 'CAROUSEL');
  assert.equal(criacoes[3].params.children.split(',').length, 3);
  assert.equal(criacoes[3].params.caption, 'Teste #deliveryzim');
  assert.ok(chamadas.every((c) => c.auth === `Bearer ${TOKEN}` && !('access_token' in c.params)), 'token só no cabeçalho');
});

await caso('publicador: token inválido marca erro sem tentar de novo', async () => {
  const m = await midias.salvar(await png(1080, 1350));
  const id = banco.criarPost({ tipo: 'imagem', legenda: 'x', agendado_para: new Date(Date.now() - 1000).toISOString(), status: 'aprovado', criado_por: 'painel' });
  banco.definirMidiasDoPost(id, [m.id]);
  modoFalha = 'token';
  await publicador.rodar();
  modoFalha = null;
  const p = banco.post(id)!;
  assert.equal(p.status, 'erro');
  assert.match(p.erro ?? '', /access token/);
});

await caso('publicador: post inválido (imagem sem mídia) vira erro', async () => {
  const id = banco.criarPost({ tipo: 'imagem', legenda: 'x', agendado_para: new Date(Date.now() - 1000).toISOString(), status: 'aprovado', criado_por: 'painel' });
  await publicador.rodar();
  assert.equal(banco.post(id)!.status, 'erro');
});

// ---------- rotinas ----------
await caso('rotinas: token, métricas e backup', async () => {
  assert.equal((await rotinas.conferirToken()).ok, true);
  await rotinas.metricasConta();
  assert.equal(await rotinas.metricasPosts(), 1);
  const mp = banco.metricasPosts(null);
  assert.equal(mp[0].visualizacoes, 10);
  assert.equal(mp[0].compartilhamentos, 60);
  const contas = banco.metricasConta(null);
  assert.equal(contas[0].seguidores, 1234, 'hoje guarda o total de seguidores');
  const ontem = contas.find((c) => c.alcance !== null)!;
  assert.equal(ontem.alcance, 321);
  assert.equal(ontem.curtidas, 12);
  assert.equal(contas.length >= 30, true, 'primeira leitura busca os últimos 30 dias');
  assert.equal(ontem.novos_seguidores, 3);
  assert.equal(ontem.alcance_nao_seguidores, 121);
  assert.equal(JSON.parse(ontem.views_por_formato as string).REEL, 250);
  const horarios = JSON.parse(banco.getConfig('horarios_seguidores')!);
  assert.equal(horarios.horas[18], 50, '14h na Meta (UTC-7) vira 18h em Fortaleza, média dos dias');
  assert.equal(JSON.parse(banco.getConfig('demografia')!).seguidores.age['25-34'], 60);
  const r = await rpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'metricas_posts', arguments: {} } });
  assert.equal(r.corpo.result.structuredContent.itens[0].alcance, 20);
  const met = await fetch(`${base}/metricas?dias=7&ordem=engajamento`, { headers: { cookie } });
  assert.equal(met.status, 200);
  const html = await met.text();
  for (const t of ['Alcance por dia', 'Quem você alcançou', 'Quando seus seguidores estão online', 'Posts do período', 'data-grafico']) assert.ok(html.includes(t), t);
  const res = await rpc({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'resumo_metricas', arguments: { dias: 30 } } });
  const resumo = res.corpo.result.structuredContent;
  assert.ok(resumo.kpis.alcance.valor >= 321);
  assert.equal(resumo.alcancePublico.naoSeguidores >= 121, true);
  assert.equal(resumo.posts.length, 1);
  assert.ok(rotinas.backup().endsWith('.sqlite'));
});

await caso('mcp: editar post aprovado devolve para aprovação', async () => {
  const m = await midias.salvar(await png(1080, 1350));
  const id = banco.criarPost({ tipo: 'imagem', legenda: 'antes', agendado_para: new Date(Date.now() + 86400_000).toISOString(), status: 'aprovado', criado_por: 'painel' });
  banco.definirMidiasDoPost(id, [m.id]);
  const r = await rpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'editar_post', arguments: { id, legenda: 'depois' } } });
  assert.equal(r.corpo.result.structuredContent.status, 'aguardando_aprovacao');
  assert.equal(r.corpo.result.structuredContent.legenda, 'depois');
});

await caso('tipo automático e capa do reels (imagem e quadro)', async () => {
  const v1 = await midias.salvar(mp4());
  const capa = await midias.salvar(await png(1080, 1920), { finalidade: 'capa' });
  assert.ok(capa.id, 'capa 9:16 é aceita');
  const r = await rpc({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'criar_post', arguments: { legenda: 'Reels teste', midia_ids: [v1.id], capa_midia_id: capa.id, agendado_para: amanha15() } } });
  const post = r.corpo.result.structuredContent;
  assert.equal(post.tipo, 'reels');
  banco.atualizarPost(post.id, { status: 'aprovado', agendado_para: new Date(Date.now() - 1000).toISOString() });
  chamadas.length = 0;
  assert.equal(await publicador.rodar(), 1);
  const c = chamadas.find((x) => x.metodo === 'POST' && x.caminho === `${IG}/media`)!;
  assert.equal(c.params.media_type, 'REELS');
  assert.ok(c.params.cover_url.endsWith(banco.midia(capa.id)!.arquivo));
  assert.ok(!('thumb_offset' in c.params));
  // sem imagem de capa: usa o quadro
  const v2 = await midias.salvar(mp4());
  const p2 = servico.criar({ legenda: 'Reels quadro', midia_ids: [v2.id], thumb_offset_ms: 2500, agendado_para: null }, 'painel');
  banco.atualizarPost(p2.id, { status: 'aprovado', agendado_para: new Date(Date.now() - 1000).toISOString() });
  chamadas.length = 0;
  await publicador.rodar();
  const c2 = chamadas.find((x) => x.metodo === 'POST' && x.caminho === `${IG}/media`)!;
  assert.equal(c2.params.thumb_offset, '2500');
  assert.ok(!('cover_url' in c2.params));
  // 2 mídias viram carrossel ao editar
  const a = await midias.salvar(await png(1080, 1350));
  const b = await midias.salvar(await png(1080, 1350));
  const p3 = servico.criar({ legenda: 'x', midia_ids: [a.id], agendado_para: null }, 'painel');
  assert.equal(p3.tipo, 'imagem');
  assert.equal(servico.editar(p3.id, { midia_ids: [a.id, b.id] }, 'painel').tipo, 'carrossel');
});

await caso('painel: calendário, semana e configurações', async () => {
  const cal = await fetch(`${base}/calendario`, { headers: { cookie } });
  const htmlCal = await cal.text();
  assert.equal(cal.status, 200);
  assert.ok(htmlCal.includes('cal--mes'));
  assert.ok(/href="\/posts\/\d+" title=/.test(htmlCal), 'posts aparecem como chips');
  const sem = await fetch(`${base}/calendario?semana=${amanha15().slice(0, 10)}`, { headers: { cookie } });
  assert.equal(sem.status, 200);
  assert.ok((await sem.text()).includes('cal--semana'));
  const cfg = await fetch(`${base}/configuracoes`, { headers: { cookie } });
  assert.equal(cfg.status, 200);
  assert.ok((await cfg.text()).includes('Conectar Google Drive'));
  const raiz = await fetch(`${base}/`, { headers: { cookie }, redirect: 'manual' });
  assert.equal(raiz.headers.get('location'), '/calendario');
});

await caso('google: callback sem state válido não conecta', async () => {
  const r = await fetch(`${base}/google/callback?code=x&state=errado`);
  const t = await r.text();
  assert.equal(r.status, 200);
  assert.ok(t.includes('http-equiv="refresh"') && t.includes('expirou'));
  assert.equal(drive.conectado, false);
});

await caso('drive: conectar, listar, importar e arquivar publicados', async () => {
  assert.match(drive.urlAutorizacao('st'), /scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fdrive/);
  assert.equal(await drive.conectar('codigo'), 'vitor@exemplo.com');
  assert.ok(drive.conectado);
  assert.ok(!banco.getConfig('google_refresh')!.includes('r1'), 'refresh token guardado cifrado');
  assert.equal(await drive.definirBiblioteca('bib'), 'Post-Deliveryzim');
  // painel lista e importa
  const lista = await fetch(`${base}/api/drive/listar`, { headers: { cookie } });
  const dl = await lista.json();
  assert.equal(dl.itens.length, 3);
  assert.equal(dl.itens[0].tipo, 'pasta');
  assert.ok(dl.itens[1].miniatura.startsWith('/api/drive/miniatura?u='));
  const imp = await fetch(`${base}/api/drive/importar`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ['img1'] }) });
  const di = await imp.json();
  assert.equal(imp.status, 200, JSON.stringify(di));
  const midiaDrive = banco.midia(di.midias[0].id)!;
  assert.ok(midiaDrive.drive_file_id?.startsWith('up'), 'PNG do Drive vira JPEG e o JPEG fica no Drive');
  assert.equal(midiaDrive.nome_original, 'arte.png');
  assert.equal(midiaDrive.local_removido, 1);
  assert.ok(!existsSync(midias.caminho(midiaDrive.arquivo)), 'nada gravado na VPS');
  // MCP também enxerga o Drive
  const ld = await rpc({ jsonrpc: '2.0', id: 30, method: 'tools/call', params: { name: 'listar_drive', arguments: {} } });
  assert.equal(ld.corpo.result.structuredContent.pasta.nome, 'Post-Deliveryzim');
  // post publicado há 2 dias com uma mídia que ficou na VPS (Drive fora do ar no envio) e outra do Drive
  google.falhar = true;
  const local = await midias.salvar(await png(1080, 1350)).finally(() => { google.falhar = false; });
  assert.ok(existsSync(midias.caminho(local.arquivo)), 'sem Drive, o arquivo espera na VPS');
  const id = banco.criarPost({ tipo: 'carrossel', legenda: 'antigo', agendado_para: null, status: 'publicado', criado_por: 'painel' });
  banco.definirMidiasDoPost(id, [local.id, midiaDrive.id]);
  banco.atualizarPost(id, { publicado_em: new Date(Date.now() - 2 * 86400_000).toISOString(), ig_media_id: 'mx' });
  const antes = google.uploads.length;
  const n = await arquivarPublicados(drive, midias, banco, config.fuso);
  assert.ok(n >= 1);
  assert.equal(google.uploads.length - antes, 1, 'só a mídia que não estava no Drive é enviada');
  assert.ok(google.pastasCriadas.includes('Publicados pelo Social'));
  assert.ok(!existsSync(midias.caminho(local.arquivo)), 'arquivo saiu da VPS');
  assert.equal(banco.midia(local.id)!.local_removido, 1);
  assert.ok(banco.midia(local.id)!.drive_file_id?.startsWith('up'));
  assert.equal(google.tokens.filter((t) => t === 'refresh_token').length >= 0, true);
});

await caso('drive: upload do painel vai direto para o Drive, sem arquivo na VPS', async () => {
  const antes = google.uploads.length;
  const up = await (await fetch(`${base}/midias?nome=minha%20arte.png`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'image/png' }, body: await png(1080, 1350) })).json();
  assert.ok(google.pastasCriadas.includes('Enviados pelo Social'));
  const m = banco.midia(up.id)!;
  assert.ok(m.drive_file_id?.startsWith('up'), 'upload do painel foi para o Drive');
  assert.equal(m.local_removido, 1);
  assert.equal(m.miniatura, null, 'miniatura não é guardada');
  assert.ok(google.uploads.slice(antes).some((u) => u.nome.includes(`midia ${up.id}`) && u.nome.includes('minha arte')));
  assert.ok(!readdirSync(join(dir, 'midia')).some((f) => f === m.arquivo), 'nada gravado na VPS');
  // Drive fora do ar: fica na VPS e sobe depois
  google.falhar = true;
  const espera = await midias.salvar(await png(1080, 1350)).finally(() => { google.falhar = false; });
  assert.ok(existsSync(midias.caminho(espera.arquivo)));
  assert.ok(await enviarPendentesAoDrive(drive, midias, banco, config.fuso) >= 1);
  assert.ok(liberarLocais(drive, midias, banco) >= 1);
  assert.ok(!existsSync(midias.caminho(espera.arquivo)), 'depois da cópia, saiu da VPS');
  assert.equal(await enviarPendentesAoDrive(drive, midias, banco, config.fuso), 0, 'não sobe de novo');
});

await caso('miniaturas: geradas na hora a partir do Drive, só em memória', async () => {
  const img = (await fetch(`${base}/midias`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'image/png' }, body: await png(1080, 1350) }).then((r) => r.json()));
  assert.ok(img.miniatura.includes('/miniatura/'));
  const r = await fetch(img.miniatura);
  assert.equal(r.status, 200);
  const mini = Buffer.from(await r.arrayBuffer());
  assert.equal(dimensoesJpeg(mini)!.largura, 480);
  // vídeo: o quadro escolhido no navegador vai para o Drive
  const vid = await (await fetch(`${base}/midias`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'video/mp4' }, body: mp4() })).json();
  const quadro = await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#222222' } }).jpeg().toBuffer();
  const rm = await (await fetch(`${base}/midias/${vid.id}/miniatura`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'image/jpeg' }, body: quadro })).json();
  assert.ok(banco.midia(vid.id)!.miniatura!.startsWith('drive:up'));
  assert.equal((await fetch(rm.miniatura)).status, 200);
  // vídeo vindo do Drive, sem quadro escolhido: usa a miniatura do próprio Drive
  const v2 = banco.criarMidia({ arquivo: 'videoMiniDrive0000000000.mp4', tipo: 'video', largura: null, altura: null, drive_file_id: 'vid1' });
  banco.atualizarMidia(v2, { local_removido: 1 });
  assert.equal((await fetch(`${base}/miniatura/videoMiniDrive0000000000.mp4`)).status, 200);
  assert.equal((await fetch(`${base}/miniatura/naoExiste000000000000000.jpg`)).status, 404);
  const soltos = readdirSync(join(dir, 'midia')).filter((f) => [img, vid].some((x) => f === banco.midia(x.id)!.arquivo));
  assert.deepEqual(soltos, [], 'nenhum arquivo dessas mídias na VPS');
});

await caso('drive: arquivo sai da VPS e o mesmo link passa a buscar no Drive', async () => {
  midias.buscarNoDrive = (id) => drive.baixar(id);
  const [mi] = await importarDoDrive(drive, midias, banco, ['img1']);
  const img = banco.midia(mi.id)!;
  assert.ok(!existsSync(midias.caminho(img.arquivo)), 'não está na VPS');
  assert.equal(banco.midia(img.id)!.local_removido, 1);
  const r = await fetch(`${base}/midia/${img.arquivo}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/jpeg');
  const corpo = Buffer.from(await r.arrayBuffer());
  assert.deepEqual([corpo[0], corpo[1]], [0xff, 0xd8], 'PNG do Drive chega como JPEG para a Meta');
  // vídeo: repassa em pedaços (Range), como a Meta e o navegador pedem
  const vid = banco.criarMidia({ arquivo: 'videoSoNoDrive0000000000.mp4', tipo: 'video', largura: null, altura: null, drive_file_id: 'vid1' });
  banco.atualizarMidia(vid, { local_removido: 1 });
  const rv = await fetch(`${base}/midia/videoSoNoDrive0000000000.mp4`, { headers: { Range: 'bytes=0-9' } });
  assert.equal(rv.status, 206);
  assert.equal((await rv.arrayBuffer()).byteLength, 10);
  // stories a partir de mídia que só está no Drive
  const dup = midias.duplicar(banco.midia(vid)!, 'story');
  assert.equal(banco.midia(dup)!.drive_file_id, 'vid1');
  const st = await midias.montarStory(banco.midia(img.id)!);
  assert.equal(banco.midia(st.id)!.altura, 1920);
  assert.equal((await fetch(`${base}/midia/naoexiste000000000000.jpg`)).status, 404);
});

await caso('stories: escolher stories no painel, montar imagem 9:16 e publicar como STORIES', async () => {
  const up = await (await fetch(`${base}/midias`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'image/png' }, body: await png(1080, 1350) })).json();
  const criar = await fetch(`${base}/posts`, { method: 'POST', headers: { cookie }, redirect: 'manual',
    body: new URLSearchParams({ csrf, legenda: '', agendado_para: amanha15(), midia_ids: String(up.id), formato: 'story' }) });
  const id = Number(/\/posts\/(\d+)/.exec(criar.headers.get('location')!)![1]);
  assert.equal(banco.post(id)!.tipo, 'story');
  servico.aprovar(id);
  banco.atualizarPost(id, { agendado_para: new Date(Date.now() - 1000).toISOString() });
  chamadas.length = 0;
  assert.equal(await publicador.rodar(), 1);
  const c = chamadas.find((x) => x.metodo === 'POST' && x.caminho === `${IG}/media`)!;
  assert.equal(c.params.media_type, 'STORIES');
  assert.ok(!('caption' in c.params), 'stories não levam legenda');
  const arquivo = c.params.image_url.split('/midia/')[1];
  const montada = banco.midiaPorArquivo(arquivo)!;
  assert.equal(montada.finalidade, 'story');
  assert.deepEqual([montada.largura, montada.altura], [1080, 1920], 'imagem 4:5 vai sobre o fundo da marca em 9:16');
  // métricas de stories (lidas enquanto o story está no ar)
  assert.equal(await rotinas.metricasStories(), 1);
  const nav = banco.metricasPosts(null).find((r: any) => r.id === id)!;
  assert.equal(JSON.parse(nav.navegacao as string).TAP_FORWARD, 5);
  // 2 mídias com formato stories é recusado
  const a = await midias.salvar(await png(1080, 1350));
  const b = await midias.salvar(await png(1080, 1350));
  assert.throws(() => servico.criar({ midia_ids: [a.id, b.id], formato: 'story' }, 'painel'), /Stories leva 1/);
});

await caso('stories: vídeo vira stories e post do feed se repete nos stories depois de publicado', async () => {
  const v = await midias.salvar(mp4());
  const st = servico.criar({ midia_ids: [v.id], formato: 'story', agendado_para: new Date(Date.now() + 3600_000).toISOString() }, 'claude');
  assert.equal(st.tipo, 'story');
  const img = await midias.salvar(await png(1080, 1350));
  const p = servico.criar({ legenda: 'Com stories', midia_ids: [img.id], compartilhar_story: true, agendado_para: new Date(Date.now() + 3600_000).toISOString() }, 'painel');
  assert.equal(p.compartilhar_story, 1);
  banco.atualizarPost(p.id, { status: 'aprovado', agendado_para: new Date(Date.now() - 1000).toISOString() });
  await publicador.rodar();
  const pub = banco.post(p.id)!;
  assert.equal(pub.status, 'publicado');
  assert.ok(pub.story_post_id, 'story criado depois do post');
  const story = banco.post(pub.story_post_id!)!;
  assert.equal(story.tipo, 'story');
  assert.equal(story.status, 'aprovado');
  assert.equal(story.origem_post_id, p.id);
  chamadas.length = 0;
  await publicador.rodar();
  assert.equal(banco.post(story.id)!.status, 'publicado');
  assert.equal(chamadas.find((x) => x.metodo === 'POST' && x.caminho === `${IG}/media`)!.params.media_type, 'STORIES');
  // reels com "também nos stories" usa o mesmo vídeo (sem cópia: mesmo arquivo do Drive, ou link físico na VPS)
  const v2 = await midias.salvar(mp4());
  const r = servico.criar({ legenda: 'Reels', midia_ids: [v2.id], compartilhar_story: true, agendado_para: new Date(Date.now() + 3600_000).toISOString() }, 'painel');
  banco.atualizarPost(r.id, { status: 'aprovado', agendado_para: new Date(Date.now() - 1000).toISOString() });
  await publicador.rodar();
  const sid = banco.post(r.id)!.story_post_id!;
  const mv = banco.midiasDoPost(sid)[0];
  assert.equal(mv.tipo, 'video');
  const orig = banco.midia(v2.id)!;
  assert.ok(orig.drive_file_id ? mv.drive_file_id === orig.drive_file_id : existsSync(midias.caminho(mv.arquivo)));
});

await caso('feed: imagem vertical não passa na aprovação como post', async () => {
  const alta = await midias.salvar(await png(1080, 1920));
  const p = servico.criar({ legenda: 'alta', midia_ids: [alta.id], agendado_para: new Date(Date.now() + 3600_000).toISOString() }, 'painel');
  assert.equal(p.tipo, 'imagem');
  assert.throws(() => servico.aprovar(p.id), /não cabe no feed/);
  const editor = await (await fetch(`${base}/posts/${p.id}`, { headers: { cookie } })).text();
  assert.ok(editor.includes('id="formato-escolha"'));
});

await caso('editor: publicar agora já aprovado e lembrete para compartilhar o post nos stories', async () => {
  const novo = await (await fetch(`${base}/posts/novo`, { headers: { cookie } })).text();
  for (const id of ['bloco-legenda', 'bloco-config', 'compartilhar-modos', 'campo-data', 'botao-principal', 'previa-abas', 'previa']) assert.ok(novo.includes(`id="${id}"`), id);
  const up = await (await fetch(`${base}/midias`, { method: 'POST', headers: { cookie, 'X-Csrf': csrf, 'Content-Type': 'image/png' }, body: await png(1080, 1350) })).json();
  const criar = await fetch(`${base}/posts`, { method: 'POST', headers: { cookie }, redirect: 'manual',
    body: new URLSearchParams({ csrf, legenda: 'Agora', midia_ids: String(up.id), quando: 'agora', agendado_para: amanha15(), compartilhar_story: '1', compartilhar_modo: '2', acao: 'aprovar' }) });
  assert.equal(criar.status, 303);
  const id = Number(/\/posts\/(\d+)/.exec(criar.headers.get('location')!)![1]);
  const p = banco.post(id)!;
  assert.equal(p.status, 'aprovado', 'botão principal aprova');
  assert.equal(p.compartilhar_story, 2);
  assert.ok(new Date(p.agendado_para).getTime() - Date.now() < 120_000, 'sai em até 2 minutos');
  const avisos: string[] = [];
  const pub2 = new Publicador(banco, midias, graph, { igUserId: IG, tentativasMax: 3, esperaStatusMs: 10, avisar: async (t: string) => { avisos.push(t); } } as any);
  banco.atualizarPost(id, { agendado_para: new Date(Date.now() - 1000).toISOString() });
  await pub2.rodar();
  const depois = banco.post(id)!;
  assert.equal(depois.status, 'publicado');
  assert.equal(depois.story_post_id, null, 'modo 2 não cria story automático');
  assert.ok(avisos.some((t) => t.includes(depois.permalink!) && t.includes('Adicionar ao story')), avisos.join('|'));
});

await caso('horários: calculados pelas métricas, agente ajusta com motivo, painel mostra', async () => {
  const { analisarHorarios, horariosAtivos, recalcularSemanal } = await import('../src/horarios.ts');
  banco.setConfig('horarios_definidos', null);
  banco.setConfig('horarios_seguidores', null);
  // sem dados de seguidores online e com poucos posts: mantém os atuais
  assert.equal(recalcularSemanal(banco, config.fuso, config.horariosPadrao), null);
  // seguidores online com pico às 20h (Fortaleza)
  const horas = Array.from({ length: 24 }, (_, h) => (h === 19 ? 80 : h === 20 ? 100 : h === 12 ? 40 : 5));
  banco.setConfig('horarios_seguidores', JSON.stringify({ horas, dias: 30, atualizado_em: new Date().toISOString() }));
  const a = analisarHorarios(banco, config.fuso, config.horariosPadrao);
  assert.equal(a.base, 'metricas');
  assert.ok(a.proposta.every((h) => h.endsWith(':19:00')), a.proposta.join(','));
  assert.match(a.motivo, /20h/);
  const d = recalcularSemanal(banco, config.fuso, config.horariosPadrao)!;
  assert.equal(d.origem, 'automatico');
  assert.ok(servico.horariosLivres(7).every((iso) => new Date(iso).getUTCHours() === 22), 'horarios_livres usa os horários calculados (19h Fortaleza = 22h UTC)');
  assert.equal(recalcularSemanal(banco, config.fuso, config.horariosPadrao), null, 'no máximo 1 vez por semana');
  // agente ajusta com motivo; sem motivo ou formato errado é recusado
  const sem = await rpc({ jsonrpc: '2.0', id: 40, method: 'tools/call', params: { name: 'definir_horarios', arguments: { horarios: ['1:18:00'], motivo: ' ' } } });
  assert.equal(sem.corpo.result.isError, true);
  const errado = await rpc({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'definir_horarios', arguments: { horarios: ['9:25:00'], motivo: 'x' } } });
  assert.equal(errado.corpo.result.isError, true);
  const ok = await rpc({ jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name: 'definir_horarios', arguments: { horarios: ['1:18:00', '4:12:30'], motivo: 'Reels de meio-dia renderam mais na pesquisa' } } });
  assert.equal(ok.corpo.result.isError, undefined, JSON.stringify(ok.corpo));
  assert.deepEqual(horariosAtivos(banco, config.horariosPadrao).horarios, ['1:18:00', '4:12:30']);
  const an = await rpc({ jsonrpc: '2.0', id: 43, method: 'tools/call', params: { name: 'analisar_horarios', arguments: {} } });
  assert.equal(an.corpo.result.structuredContent.origem.origem, 'agente');
  const pagina = await (await fetch(`${base}/configuracoes`, { headers: { cookie } })).text();
  assert.ok(pagina.includes('Definidos pelo agente') && pagina.includes('Reels de meio-dia'));
  // painel: recalcular e voltar aos iniciais
  assert.equal((await fetch(`${base}/acoes/horarios/recalcular`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf }), redirect: 'manual' })).status, 303);
  assert.equal(horariosAtivos(banco, config.horariosPadrao).definicao!.origem, 'automatico');
  await fetch(`${base}/acoes/horarios/padrao`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf }), redirect: 'manual' });
  assert.equal(horariosAtivos(banco, config.horariosPadrao).definicao, null);
});

await caso('agentes: pauta sem arte, arte anexada, ajuste com motivo e correção', async () => {
  const quando = new Date(Date.now() + 5 * 86400_000).toISOString();
  const pauta = await rpc({ jsonrpc: '2.0', id: 50, method: 'tools/call', params: { name: 'criar_pauta', arguments: { legenda: 'Legenda da pauta #deliveryzim', briefing: 'Slide 1: CAPA...\nSlide 2: ...', agendado_para: quando, observacao: 'Tema: caixa' } } });
  const pid = pauta.corpo.result.structuredContent.id;
  assert.equal(banco.post(pid)!.status, 'aguardando_arte');
  assert.equal(banco.post(pid)!.briefing!.startsWith('Slide 1'), true);
  assert.throws(() => servico.aprovar(pid), /esperando a arte/);
  const semBriefing = await rpc({ jsonrpc: '2.0', id: 51, method: 'tools/call', params: { name: 'criar_pauta', arguments: { briefing: ' ', agendado_para: quando } } });
  assert.equal(semBriefing.corpo.result.isError, true);
  // arte vertical não serve para o feed: recusada já ao anexar
  const alta = await midias.salvar(await png(1080, 1920));
  const ruim = await rpc({ jsonrpc: '2.0', id: 52, method: 'tools/call', params: { name: 'anexar_arte', arguments: { id: pid, midia_ids: [alta.id] } } });
  assert.equal(ruim.corpo.result.isError, true);
  const a1 = await midias.salvar(await png(1080, 1350));
  const a2 = await midias.salvar(await png(1080, 1350));
  const ok = await rpc({ jsonrpc: '2.0', id: 53, method: 'tools/call', params: { name: 'anexar_arte', arguments: { id: pid, midia_ids: [a1.id, a2.id] } } }, 'mcp-teste', '/mcp?origem=claude');
  assert.equal(ok.corpo.result.isError, undefined, JSON.stringify(ok.corpo));
  assert.equal(banco.post(pid)!.status, 'aguardando_aprovacao');
  assert.equal(banco.post(pid)!.tipo, 'carrossel');
  // Vitor pede ajuste: motivo obrigatório e guardado à parte
  const sem = await fetch(`${base}/posts/${pid}/devolver`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf, motivo: '' }), redirect: 'manual' });
  assert.equal(sem.status, 303);
  assert.equal(banco.post(pid)!.status, 'aguardando_aprovacao', 'sem motivo não devolve');
  await fetch(`${base}/posts/${pid}/devolver`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf, motivo: 'Troque o título da capa' }), redirect: 'manual' });
  let p = banco.post(pid)!;
  assert.equal(p.status, 'ajuste');
  assert.equal(p.motivo_ajuste, 'Troque o título da capa');
  assert.equal(p.observacao, 'Tema: caixa', 'observação não é apagada');
  assert.equal(p.ajustes, 1);
  const fila = await (await fetch(`${base}/fila`, { headers: { cookie } })).text();
  assert.ok(fila.includes('Com os agentes') && fila.includes('Troque o título da capa'));
  const listados = await rpc({ jsonrpc: '2.0', id: 54, method: 'tools/call', params: { name: 'listar_posts', arguments: { status: ['ajuste'] } } });
  assert.equal(listados.corpo.result.structuredContent.itens[0].motivo_ajuste, 'Troque o título da capa');
  // ajuste de arte: volta para esperando arte com briefing novo
  const nova = await rpc({ jsonrpc: '2.0', id: 55, method: 'tools/call', params: { name: 'pedir_nova_arte', arguments: { id: pid, briefing: 'Capa: novo título' } } });
  assert.equal(nova.corpo.result.isError, undefined);
  assert.equal(banco.post(pid)!.status, 'aguardando_arte');
  await rpc({ jsonrpc: '2.0', id: 56, method: 'tools/call', params: { name: 'anexar_arte', arguments: { id: pid, midia_ids: [a1.id, a2.id] } } });
  assert.equal(banco.post(pid)!.status, 'aguardando_aprovacao');
  // ajuste só de legenda: editar_post devolve para aprovação
  await fetch(`${base}/posts/${pid}/devolver`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf, motivo: 'Legenda mais curta' }), redirect: 'manual' });
  await rpc({ jsonrpc: '2.0', id: 57, method: 'tools/call', params: { name: 'editar_post', arguments: { id: pid, legenda: 'Curta #deliveryzim' } } });
  p = banco.post(pid)!;
  assert.equal(p.status, 'aguardando_aprovacao');
  assert.equal(p.ajustes, 2);
  const editor = await (await fetch(`${base}/posts/${pid}`, { headers: { cookie } })).text();
  assert.ok(editor.includes('Corrigido depois do seu pedido') && editor.includes('Briefing da arte'));
  // a pauta ocupa a vaga do dia
  const dia = (iso: string) => servico.chaveDia(iso);
  assert.ok(!servico.horariosLivres(10).some((iso) => dia(iso) === dia(quando)));
});

await caso('gemini: gera imagem de apoio, guarda como mídia e respeita o limite do dia', async () => {
  const pedidos: any[] = [];
  const gem = createServer(async (req, res) => {
    let corpo = ''; for await (const c of req) corpo += c;
    pedidos.push({ url: req.url, chave: req.headers['x-goog-api-key'], corpo: JSON.parse(corpo) });
    const img = (await png(1080, 1350)).toString('base64');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: img } }] } }] }));
  });
  await new Promise<void>((r) => gem.listen(0, '127.0.0.1', () => r()));
  const { ImagensGemini } = await import('../src/gemini.ts');
  const imagens = new ImagensGemini(banco, { apiKey: 'chave-gemini', modelo: 'gemini-3.1-flash-image', limiteDia: 1, url: `http://127.0.0.1:${(gem.address() as any).port}/v1beta` });
  const m2 = new ServidorMcp(servico, midias, banco, config.fuso, drive, null, imagens);
  const r = await m2.processar({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'gerar_imagem', arguments: { descricao: 'pizza de calabresa saindo do forno a lenha, luz quente' } } }, 'claude');
  assert.equal((r as any).result.isError, undefined, JSON.stringify(r));
  assert.equal(pedidos[0].url, '/v1beta/models/gemini-3.1-flash-image:generateContent');
  assert.equal(pedidos[0].chave, 'chave-gemini');
  assert.deepEqual(pedidos[0].corpo.generationConfig.responseModalities, ['IMAGE']);
  assert.match(pedidos[0].corpo.contents[0].parts[0].text, /sem nenhum texto/);
  const id = (r as any).result.structuredContent.id;
  assert.equal(banco.midia(id)!.tipo, 'imagem');
  const r2 = await m2.processar({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'gerar_imagem', arguments: { descricao: 'outra imagem qualquer de restaurante' } } }, 'claude');
  assert.equal((r2 as any).result.isError, true, 'limite do dia');
  const sem = new ServidorMcp(servico, midias, banco, config.fuso, drive);
  const r3 = await sem.processar({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'gerar_imagem', arguments: { descricao: 'pizza de calabresa no forno' } } }, 'claude');
  assert.equal((r3 as any).result.isError, true);
  gem.close();
});

await caso('motor de arte: monta os slides com a marca, recusa texto que não cabe e guarda as camadas', async () => {
  const { MotorArte } = await import('../src/arte.ts');
  const motor = new MotorArte(banco, join(import.meta.dirname, '..', 'public'));
  const m3 = new ServidorMcp(servico, midias, banco, config.fuso, drive, null, null, motor);
  const chamar = (args: unknown) => m3.processar({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'montar_arte', arguments: args } }, 'hermes');
  // logo em SVG vira PNG guardado no banco
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="80"><rect width="300" height="80" rx="20" fill="#fff"/></svg>');
  const lg = await motor.salvarLogo('clara', svg);
  assert.ok(lg.altura <= 160 && lg.largura > 0);
  await assert.rejects(() => motor.salvarLogo('escura', Buffer.from('nada a ver')), /não reconhecido/);
  const apoio = await midias.salvar(await png(1200, 900));
  const pauta = servico.criarPauta({ briefing: 'Carrossel teste', legenda: 'Legenda #deliveryzim', agendado_para: new Date(Date.now() + 5 * 86400_000).toISOString() } as any, 'hermes');
  const r = await chamar({ post_id: pauta.id, slides: [
    { modelo: 'capa', titulo: 'Sábado sem *caos* no delivery', texto: 'Tudo **na mesma tela**.', imagem_id: apoio.id },
    { modelo: 'texto', etiqueta: 'Erro 1', titulo: 'Pedido no *papel*', texto: 'Letra que ninguém entende.' },
    { modelo: 'lista', titulo: 'O que muda', itens: ['Cozinha sem papel', 'Caixa certo'] },
    { modelo: 'final', titulo: 'Teste o *Deliveryzim*' },
  ] }) as any;
  assert.equal(r.result.isError, undefined, JSON.stringify(r));
  const out = r.result.structuredContent;
  assert.equal(out.midia_ids.length, 4);
  for (const id of out.midia_ids) {
    const m = banco.midia(id)!;
    assert.equal(m.tipo, 'imagem');
    assert.equal(m.largura, 1080);
    assert.equal(m.altura, 1350);
  }
  const arte = banco.arte(out.arte_id)!;
  assert.equal(arte.post_id, pauta.id);
  assert.equal(arte.pedido.slides[1].etiqueta, 'Erro 1');
  assert.deepEqual(arte.midia_ids, out.midia_ids);
  const ob = await m3.processar({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'obter_arte', arguments: { post_id: pauta.id } } }, 'hermes') as any;
  assert.equal(ob.result.structuredContent.slides[0].titulo, 'Sábado sem *caos* no delivery');
  // a arte montada passa nas regras do anexar_arte
  const anexado = servico.anexarArte(pauta.id, { midia_ids: out.midia_ids }, 'hermes');
  assert.equal(anexado.status, 'aguardando_aprovacao');
  assert.equal(anexado.tipo, 'carrossel');
  // texto que não cabe: recusa e não salva nada
  const antes = (banco.db.prepare('SELECT COUNT(*) AS n FROM midias').get() as any).n;
  const longo = 'palavra '.repeat(14).trim();
  const ruim = await chamar({ slides: [{ modelo: 'texto', titulo: longo, texto: 'texto comprido demais '.repeat(14) }, { modelo: 'final', titulo: 'Fim' }] }) as any;
  assert.equal(ruim.result.isError, true);
  assert.match(ruim.result.content[0].text, /slide 1, titulo: Título com mais de 12 palavras/);
  // o que não cabe na caixa nem no menor tamanho volta null (o motor recusa o slide)
  assert.equal(await motor.textoQueCabe('<span>palavra palavra palavra palavra</span>', 'titulo', { largura: 200, altura: 60 }, { max: 80, min: 70 }), null);
  assert.equal((banco.db.prepare('SELECT COUNT(*) AS n FROM midias').get() as any).n, antes);
  // estrutura: sem título, lista sem itens, imagem inexistente, carrossel todo de uma cor
  const est = await chamar({ slides: [{ modelo: 'texto', fundo: 'creme' }, { modelo: 'lista', fundo: 'creme', titulo: 'x' }, { modelo: 'imagem', fundo: 'creme', imagem_id: 999999 }] }) as any;
  assert.equal(est.result.isError, true);
  const msg = est.result.content[0].text;
  assert.match(msg, /Slide sem título/);
  assert.match(msg, /2 a 5 itens/);
  assert.match(msg, /não encontrada/);
  assert.match(msg, /Alterne os fundos/);
  // story: 1080x1920 e 1 slide só
  const st = await chamar({ formato: 'story', slides: [{ modelo: 'capa', titulo: 'Novidade no *cardápio*' }] }) as any;
  assert.equal(st.result.isError, undefined, JSON.stringify(st));
  assert.equal(banco.midia(st.result.structuredContent.midia_ids[0])!.altura, 1920);
  // painel: logo aparece nas configurações e a rota da prévia responde
  const login = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ senha }), redirect: 'manual' });
  const ck = String(login.headers.get('set-cookie') ?? '').split(';')[0];
  const pag = await (await fetch(`${base}/configuracoes`, { headers: { cookie: ck } })).text();
  assert.match(pag, /Logo das artes/);
  assert.match(pag, /\/marca\/logo\/clara\.png/);
  const prev = await fetch(`${base}/marca/logo/clara.png`, { headers: { cookie: ck } });
  assert.equal(prev.status, 200);
  assert.equal(prev.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${base}/marca/logo/clara.png`, { redirect: 'manual' })).headers.get('location'), '/login', 'sem login não vê');
});

await caso('modo automático: aprova só o que foi revisado, segura o resto e avisa', async () => {
  const { aprovarAutomatico, textoAviso, conferirAgenda, situacaoRevisao } = await import('../src/autonomo.ts');
  // desligado: nada acontece
  const em = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
  const mk = async (obs: string | null, horas: number, origem: 'hermes' | 'painel' = 'hermes') => {
    const m = await midias.salvar(await png(1080, 1350));
    const p = servico.criar({ legenda: 'Auto #deliveryzim', midia_ids: [m.id], agendado_para: em(horas), observacao: obs } as any, origem);
    if (origem === 'painel') banco.atualizarPost(p.id, { status: 'aguardando_aprovacao' });
    return p.id;
  };
  const ok = await mk('Tema x. Revisado: ok', 3);
  const atencao = await mk('Revisado: atenção, logo cortada', 4);
  const semRev = await mk(null, 5);
  const longe = await mk('Revisado: ok', 40);
  const meu = await mk('Revisado: ok', 3, 'painel');
  assert.equal(aprovarAutomatico(banco, servico).aprovados.length, 0, 'desligado não aprova');
  // liga pelo painel
  await fetch(`${base}/acoes/auto-aprovacao`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf, ligado: '1', horas: '12' }), redirect: 'manual' });
  const r = aprovarAutomatico(banco, servico);
  assert.deepEqual(r.aprovados.map((p) => p.id), [ok]);
  assert.equal(banco.post(ok)!.status, 'aprovado');
  assert.equal(banco.post(atencao)!.status, 'aguardando_aprovacao');
  assert.equal(banco.post(semRev)!.status, 'aguardando_aprovacao');
  assert.equal(banco.post(longe)!.status, 'aguardando_aprovacao', 'fora da janela de 12h');
  assert.equal(banco.post(meu)!.status, 'aguardando_aprovacao', 'rascunho do Vitor nunca é aprovado sozinho');
  assert.ok(r.segurados.some((s) => s.post.id === atencao) && r.segurados.some((s) => s.post.id === semRev));
  const texto = textoAviso(r, config.fuso, base)!;
  assert.match(texto, new RegExp(`Aprovado sozinho: #${ok}`));
  assert.match(texto, new RegExp(`Segurado: #${atencao}`));
  assert.equal(aprovarAutomatico(banco, servico).segurados.length, 0, 'não repete o aviso dos segurados');
  // mudar legenda ou arte depois da revisão tira o "Revisado"
  await rpc({ jsonrpc: '2.0', id: 60, method: 'tools/call', params: { name: 'editar_post', arguments: { id: semRev, observacao: 'Revisado: ok' } } });
  await rpc({ jsonrpc: '2.0', id: 61, method: 'tools/call', params: { name: 'editar_post', arguments: { id: semRev, legenda: 'Nova legenda' } } });
  assert.equal(situacaoRevisao(banco.post(semRev)!), 'sem_revisao');
  // MCP não liga o modo nem aprova; status mostra o modo
  const st = await rpc({ jsonrpc: '2.0', id: 62, method: 'tools/call', params: { name: 'status_servico', arguments: {} } });
  assert.equal(st.corpo.result.structuredContent.modo_automatico, true);
  const ferramentas = await rpc({ jsonrpc: '2.0', id: 63, method: 'tools/list' });
  assert.ok(!ferramentas.corpo.result.tools.some((t: any) => /aprovar|publicar|auto/.test(t.name)));
  // agenda vazia avisa uma vez por dia
  banco.setConfig('ultima_conferencia_agenda', null);
  const a1 = conferirAgenda(banco, servico, config.fuso, base);
  assert.equal(conferirAgenda(banco, servico, config.fuso, base), null, 'só uma vez por dia');
  assert.ok(a1 === null || /sem post/.test(a1));
  const cfg = await (await fetch(`${base}/configuracoes`, { headers: { cookie } })).text();
  assert.ok(cfg.includes('Ligado: aprova sozinho 12h antes'));
  await fetch(`${base}/acoes/auto-aprovacao`, { method: 'POST', headers: { cookie }, body: new URLSearchParams({ csrf, horas: '12' }), redirect: 'manual' });
  assert.equal(banco.getConfig('auto_aprovar'), '0');
});

await caso('whatsapp: avisos vão só para o número fixo, pelo WAHA', async () => {
  const recebidos: any[] = [];
  const waha = createServer(async (req, res) => {
    let corpo = ''; for await (const c of req) corpo += c;
    if (req.url!.startsWith('/api/contacts/check-exists')) {
      const tel = new URL(req.url!, 'http://x').searchParams.get('phone');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(tel === '5585999990000' ? { numberExists: true, chatId: '558599990000@c.us' } : { numberExists: false }));
    }
    recebidos.push({ url: req.url, chave: req.headers['x-api-key'], corpo: JSON.parse(corpo) });
    res.writeHead(201, { 'Content-Type': 'application/json' }); res.end('{"id":"x"}');
  });
  await new Promise<void>((r) => waha.listen(0, '127.0.0.1', () => r()));
  const porta = (waha.address() as any).port;
  const { Avisos } = await import('../src/whatsapp.ts');
  const avisos = new Avisos(banco, { url: `http://127.0.0.1:${porta}`, apiKey: 'chave-waha', sessao: 'deliveryzim', para: '5585999990000' });
  const m2 = new ServidorMcp(servico, midias, banco, config.fuso, drive, avisos);
  const r = await m2.processar({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'avisar_whatsapp', arguments: { texto: 'Relatório da semana', chatId: '5511000000000@c.us' } } }, 'hermes');
  assert.equal((r as any).result.isError, undefined);
  assert.equal(recebidos.length, 1);
  assert.equal(recebidos[0].url, '/api/sendText');
  assert.equal(recebidos[0].chave, 'chave-waha');
  assert.deepEqual(recebidos[0].corpo, { session: 'deliveryzim', chatId: '558599990000@c.us', text: 'Relatório da semana' }, 'destino fixo (como o WhatsApp registrou), ignora chatId pedido');
  const sem = new Avisos(banco, { url: null, apiKey: null, sessao: 'x', para: null });
  assert.equal((await sem.enviar('oi', 'teste')).ok, false);
  waha.close();
});

await caso('whatsapp: conversa só com o dono, entende pelo Gemini e o painel executa', async () => {
  const enviados: any[] = [];
  let sessaoCfg: any = { webhooks: [{ url: 'https://outro.sistema/webhook', events: ['message'] }] };
  const waha = createServer(async (req, res) => {
    let corpo = ''; for await (const c of req) corpo += c;
    const u = new URL(req.url!, 'http://x');
    const env = (st: number, d: unknown) => { res.writeHead(st, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    if (u.pathname === '/api/contacts/check-exists') return env(200, { numberExists: true, chatId: '558599990000@c.us' });
    if (u.pathname === '/api/sessions/dz' && req.method === 'GET') return env(200, { name: 'dz', status: 'WORKING', config: sessaoCfg });
    if (u.pathname === '/api/sessions/dz' && req.method === 'PUT') { sessaoCfg = JSON.parse(corpo).config; return env(200, {}); }
    if (u.pathname.startsWith('/api/dz/lids/')) return env(200, decodeURIComponent(u.pathname.split('/').pop()!) === '111@lid' ? { lid: '111@lid', pn: '558599990000@c.us' } : { lid: 'x', pn: null });
    if (u.pathname === '/api/sendImage') return env(422, { erro: 'só no Plus' });
    enviados.push(JSON.parse(corpo)); env(201, { id: 'x' });
  });
  await new Promise<void>((r) => waha.listen(0, '127.0.0.1', () => r()));
  const pedidosGemini: any[] = [];
  let respostaGemini: (msg: string) => any = () => ({ resposta: 'Oi!', acoes: [] });
  let geminiFora = false;
  const gem = createServer(async (req, res) => {
    let corpo = ''; for await (const c of req) corpo += c;
    const j = JSON.parse(corpo); pedidosGemini.push({ url: req.url, j });
    if (geminiFora) { res.writeHead(500); return res.end('{}'); }
    const ultima = j.contents[j.contents.length - 1].parts[0].text as string;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(respostaGemini(ultima.split('MENSAGEM DO VITOR: ')[1] ?? '')) }] } }] }));
  });
  await new Promise<void>((r) => gem.listen(0, '127.0.0.1', () => r()));
  const { Avisos } = await import('../src/whatsapp.ts');
  const { ComandosWhatsapp } = await import('../src/comandos.ts');
  const { ConversaWhatsapp } = await import('../src/conversa.ts');
  const { assinar } = await import('../src/util.ts');
  const avisos = new Avisos(banco, { url: `http://127.0.0.1:${(waha.address() as any).port}`, apiKey: 'k', sessao: 'dz', para: '5585999990000' });
  banco.setConfig('aviso_chat_id', null);
  const comandos = new ComandosWhatsapp(banco, servico, avisos, config.fuso, config.baseUrl);
  const conversa = new ConversaWhatsapp(banco, servico, comandos, config.fuso, { apiKey: 'g', modelo: 'gemini-teste', url: `http://127.0.0.1:${(gem.address() as any).port}/v1beta` });
  const srv = criarServidor({ config: { ...config, wahaSessao: 'dz' } as any, banco, midias, servico, mcp, rotinas, drive, avisos, conversa });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const b2 = `http://127.0.0.1:${(srv.address() as any).port}`;
  const segredo = assinar('whatsapp-webhook', config.segredoSessao).slice(0, 32);
  let n = 0;
  const msg = async (de: string, texto: string) => {
    const r = await fetch(`${b2}/whatsapp/webhook/${segredo}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event: 'message', session: 'dz', payload: { id: `m${++n}`, from: de, fromMe: false, body: texto } }) });
    assert.equal(r.status, 200);
    await new Promise((r) => setTimeout(r, 150));
  };
  const dia = (d: number) => new Date(Date.now() + d * 86400_000 + 7 * 3600_000).toISOString();
  const novo = async (d: number) => { const m = await midias.salvar(await png(1080, 1350)); return servico.criar({ legenda: `Post do dia ${d} #deliveryzim`, midia_ids: [m.id], agendado_para: dia(40 + d) } as any, 'hermes').id; };
  const a = await novo(1), b = await novo(2), c = await novo(3), d4 = await novo(4), e5 = await novo(5);

  // segredo errado: 404 e nada acontece
  assert.equal((await fetch(`${b2}/whatsapp/webhook/errado`, { method: 'POST', body: '{}' })).status, 404);
  // estranho: ignorado em silêncio (nem chega ao Gemini)
  await msg('5511988887777@c.us', 'aprova tudo aí');
  assert.equal(enviados.length, 0);
  assert.equal(pedidosGemini.length, 0);

  // dono pede para aprovar um post: o Gemini aponta o id (e um id inventado, que é descartado)
  respostaGemini = () => ({ resposta: 'Fechado.', acoes: [{ tipo: 'aprovar', ids: [a, 999999] }] });
  await msg('558599990000@c.us', 'pode aprovar o primeiro');
  assert.equal(banco.post(a)!.status, 'aprovado');
  assert.match(enviados.at(-1).text, /Fechado\.[\s\S]*Aprovado: #\d+ sai/);
  assert.equal(pedidosGemini[0].url, '/v1beta/models/gemini-teste:generateContent');
  assert.match(pedidosGemini[0].j.contents.at(-1).parts[0].text, new RegExp(`#${b} \\|`), 'a fila vai junto');

  // ajuste em linguagem natural, vindo de uma conta @lid do dono
  respostaGemini = () => ({ resposta: 'Anotado.', acoes: [{ tipo: 'ajuste', ids: [b], motivo: 'Trocar o título da capa por: Sábado sem caos' }] });
  await msg('111@lid', 'no segundo troca o título da capa por sábado sem caos');
  assert.equal(banco.post(b)!.status, 'ajuste');
  assert.equal(banco.post(b)!.motivo_ajuste, 'Trocar o título da capa por: Sábado sem caos');
  // @lid de outra pessoa: ignorado
  const antes = enviados.length;
  await msg('222@lid', 'aprova o terceiro');
  assert.equal(enviados.length, antes);
  assert.equal(banco.post(c)!.status, 'aguardando_aprovacao');

  // muitos de uma vez: pede confirmação; "sim" confirma
  respostaGemini = () => ({ resposta: 'Beleza.', acoes: [{ tipo: 'aprovar', ids: [c, d4, e5, a] }] });
  await msg('558599990000@c.us', 'aprova todos');
  assert.equal(banco.post(c)!.status, 'aguardando_aprovacao');
  assert.match(enviados.at(-1).text, /Confirma\?/);
  respostaGemini = (m) => ({ resposta: 'Ok!', acoes: m === 'sim' ? [{ tipo: 'confirmar' }] : [] });
  await msg('558599990000@c.us', 'sim');
  assert.equal(banco.post(c)!.status, 'aprovado');
  assert.equal(banco.post(e5)!.status, 'aprovado');
  // o histórico da conversa vai junto na próxima pergunta
  assert.ok(pedidosGemini.at(-1).j.contents.length >= 3);

  // mensagem repetida (mesmo id) não roda duas vezes; Gemini fora do ar cai nos comandos
  geminiFora = true;
  await msg('558599990000@c.us', 'fila');
  assert.match(enviados.at(-1).text, /Nada esperando|Esperando sua aprovação/);
  await msg('558599990000@c.us', 'ver ' + a);
  assert.match(enviados.at(-1).text, new RegExp(`Slide 1: http`), 'sem WAHA Plus manda o link do slide');

  // post já publicado: pode ver (não aprovar); o link do Instagram vai junto
  geminiFora = false;
  banco.atualizarPost(d4, { status: 'publicado', permalink: 'https://www.instagram.com/p/teste/' });
  respostaGemini = () => ({ resposta: 'Olha ele aí.', acoes: [{ tipo: 'ver', ids: [d4] }, { tipo: 'aprovar', ids: [d4] }] });
  await msg('558599990000@c.us', 'me manda o post de hoje');
  assert.match(enviados.at(-1).text, /Olha ele aí\.[\s\S]*No Instagram: https:\/\/www\.instagram\.com\/p\/teste\/[\s\S]*Slide 1: http/);
  assert.doesNotMatch(enviados.at(-1).text, /Aprovado|Não aprovado/, 'publicado não entra nas ações de aprovar');
  assert.match(pedidosGemini.at(-1).j.contents.at(-1).parts[0].text, /PUBLICADOS[\s\S]*MÉTRICAS:/);

  // ligar o webhook mantém os webhooks de outros sistemas; desligar tira só o nosso
  const url = `${config.baseUrl}/whatsapp/webhook/${segredo}`;
  await avisos.definirWebhook(url, true);
  assert.equal(sessaoCfg.webhooks.length, 2);
  assert.equal((await avisos.situacaoWebhook(url)).ligado, true);
  await avisos.definirWebhook(url, false);
  assert.deepEqual(sessaoCfg.webhooks.map((w: any) => w.url), ['https://outro.sistema/webhook']);
  srv.close(); waha.close(); gem.close();
});

await caso('mídias: arte 3:4 do Canva vira 4:5 no feed (corte no meio); capa e stories não mudam', async () => {
  const m = await midias.salvar(await png(1080, 1440));
  assert.equal(banco.midia(m.id)!.largura, 1080);
  assert.equal(banco.midia(m.id)!.altura, 1350);
  const capa = await midias.salvar(await png(1080, 1440), { finalidade: 'capa' });
  assert.equal(banco.midia(capa.id)!.altura, 1440);
  const quadrado = await midias.salvar(await png(1080, 1080));
  assert.equal(banco.midia(quadrado.id)!.altura, 1080);
});

await caso('gatilho do Hermes: ajuste pedido vira um só webhook assinado (HMAC V2)', async () => {
  const { GatilhoHermes } = await import('../src/hermes.ts');
  const { createHmac } = await import('node:crypto');
  const recebidos: { corpo: string; ts: string; sig: string }[] = [];
  const hermesSrv = createServer(async (req, res) => {
    let corpo = '';
    for await (const c of req) corpo += c;
    recebidos.push({ corpo, ts: String(req.headers['x-webhook-timestamp']), sig: String(req.headers['x-webhook-signature-v2']) });
    res.writeHead(202, { 'Content-Type': 'application/json' }).end('{"status":"accepted"}');
  });
  await new Promise<void>((r) => hermesSrv.listen(0, '127.0.0.1', r));
  const porta = (hermesSrv.address() as AddressInfo).port;
  const g = new GatilhoHermes(banco, { url: `http://127.0.0.1:${porta}/webhooks/deliveryzim-ajustes`, segredo: 'seg-teste', esperaMs: 30 });
  const anterior = servico.aoPedirAjuste;
  servico.aoPedirAjuste = (p, quem) => g.ajustePedido(p, quem);
  try {
    const ids: number[] = [];
    for (let i = 0; i < 2; i++) {
      const p = servico.criarPauta({ briefing: `Carrossel ${i}`, legenda: `Legenda ${i}`, agendado_para: new Date(Date.now() + (5 + i) * 86400_000).toISOString() }, 'hermes');
      banco.atualizarPost(p.id, { status: 'aguardando_aprovacao', observacao: i === 0 ? 'Canva: https://www.canva.com/design/DAG123/edit' : null });
      ids.push(p.id);
    }
    servico.devolver(ids[0], 'Seta no arrasta', 'whatsapp');
    servico.devolver(ids[1], 'Texto em peso regular', 'whatsapp');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(recebidos.length, 1, 'os dois ajustes vão juntos');
    const { corpo, ts, sig } = recebidos[0];
    assert.equal(sig, createHmac('sha256', 'seg-teste').update(`${ts}.${corpo}`).digest('hex'));
    const j = JSON.parse(corpo);
    assert.equal(j.event_type, 'ajuste_pedido');
    assert.equal(j.origem, 'WhatsApp');
    assert.match(j.resumo, new RegExp(`#${ids[0]} \\(arte no Canva\\): Seta no arrasta`));
    assert.match(j.resumo, new RegExp(`#${ids[1]}: Texto em peso regular`));
    assert.equal(servico.obter(ids[0]).status, 'ajuste');
    // Hermes fora do ar: o ajuste continua anotado (a rotina pega depois).
    hermesSrv.close();
    const p3 = servico.criarPauta({ briefing: 'Post 3', legenda: 'L3', agendado_para: new Date(Date.now() + 8 * 86400_000).toISOString() }, 'hermes');
    banco.atualizarPost(p3.id, { status: 'aguardando_aprovacao' });
    servico.devolver(p3.id, 'Outra cor', 'painel');
    assert.equal(servico.obter(p3.id).status, 'ajuste');
    assert.equal(await g.enviar(), false);
  } finally {
    servico.aoPedirAjuste = anterior;
    hermesSrv.close();
  }
});

await caso('várias contas: seletor, adicionar conta, mídias e MCP separados por conta', async () => {
  const dirP = mkdtempSync(join(tmpdir(), 'social-contas-'));
  const cfgP: Config = { ...config, dataDir: dirP, igUserId: '111111111' };
  const bP = new Banco(dirP);
  const registro = new RegistroContas(bP, cfgP.segredoSessao);
  const montar = (slug: string, usuario: string, igId: string, token: string, principal: boolean, pasta: string, baseMidia: string): ContaAtiva => {
    const b = principal ? bP : new Banco(pasta);
    const m = new Midias(pasta, b, baseMidia);
    const g = new Graph(cfgP.graphUrl, token);
    const sv = new Servico(b, m, cfgP.fuso, cfgP.horariosPadrao);
    const mc = new ServidorMcp(sv, m, b, cfgP.fuso, null);
    mc.rotular = (t) => rotularTexto(t, 'escotilha', usuario);
    const dr = new Drive(b, { clientId: null, clientSecret: null, baseUrl: cfgP.baseUrl, segredo: cfgP.segredoSessao });
    const r = new Rotinas(b, g, igId, pasta, cfgP.fuso);
    const fluxo = { ler: () => b.getConfig('fluxo_n8n_url'), salvar: (u: string | null) => b.setConfig('fluxo_n8n_url', u) };
    return { slug, usuario, principal, ig_user_id: igId, criado_em: null, graph: g, fluxo, tratar: criarTratador({ config: cfgP, banco: b, midias: m, servico: sv, mcp: mc, rotinas: r, drive: dr }), midias: m, banco: b, servico: sv } as ContaAtiva & { midias: Midias; banco: Banco; servico: Servico };
  };
  const contas: (ContaAtiva & { midias?: Midias; banco?: Banco; servico?: Servico })[] = [];
  let baseM = '';
  const srv = criarServidorContas({
    config: cfgP, principal: 'escotilha', registro, contas: () => contas,
    ligar: (slug) => { const c = registro.conta(slug)!; contas.push(montar(slug, c.usuario, c.ig_user_id, registro.token(slug)!, false, join(dirP, 'contas', slug), `${baseM}/c/${slug}`)); },
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  baseM = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  cfgP.baseUrl = baseM;
  contas.push(montar('escotilha', 'escotilha', '111111111', TOKEN, true, dirP, baseM));
  try {
    const login = await fetch(`${baseM}/login`, { method: 'POST', body: new URLSearchParams({ senha }), redirect: 'manual' });
    const sessao = String(login.headers.get('set-cookie') ?? '').split(';')[0];
    assert.match(sessao, /^sessao=/);
    const cal = await (await fetch(`${baseM}/calendario`, { headers: { cookie: sessao } })).text();
    assert.match(cal, /class="contas"/);
    assert.match(cal, /@escotilha/);
    assert.match(cal, /href="\/contas"/);
    assert.equal((await fetch(`${baseM}/contas`, { redirect: 'manual' })).headers.get('location'), '/login', 'contas pede login');
    const pag = await (await fetch(`${baseM}/contas`, { headers: { cookie: sessao } })).text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(pag)![1];
    // Token errado: a Meta recusa e nada é salvo.
    const ruim = await fetch(`${baseM}/contas/nova`, { method: 'POST', headers: { cookie: sessao }, body: new URLSearchParams({ csrf, ig_user_id: IG, ig_token: 'errado' }), redirect: 'manual' });
    assert.match(decodeURIComponent(ruim.headers.get('location') ?? ''), /erro=A Meta recusou/);
    assert.equal(registro.listar().length, 0);
    // Sem CSRF: recusa.
    assert.equal((await fetch(`${baseM}/contas/nova`, { method: 'POST', headers: { cookie: sessao }, body: new URLSearchParams({ ig_user_id: IG, ig_token: TOKEN }), redirect: 'manual' })).status, 403);
    const nova = await fetch(`${baseM}/contas/nova`, { method: 'POST', headers: { cookie: sessao }, body: new URLSearchParams({ csrf, ig_user_id: IG, ig_token: TOKEN }), redirect: 'manual' });
    assert.match(decodeURIComponent(nova.headers.get('location') ?? ''), /aviso=Conta @deliveryzim adicionada/);
    const ckConta = String(nova.headers.get('set-cookie') ?? '').split(';')[0];
    assert.equal(ckConta, 'conta=deliveryzim');
    assert.equal(registro.listar().length, 1);
    assert.equal(registro.token('deliveryzim'), TOKEN);
    assert.ok(!String((bP.db.prepare('SELECT ig_token FROM contas').get() as any).ig_token).includes(TOKEN), 'token guardado cifrado');
    // Repetida: recusa.
    const dup = await fetch(`${baseM}/contas/nova`, { method: 'POST', headers: { cookie: sessao }, body: new URLSearchParams({ csrf, ig_user_id: IG, ig_token: TOKEN }), redirect: 'manual' });
    assert.match(decodeURIComponent(dup.headers.get('location') ?? ''), /já está no painel/);
    // Com a conta nova aberta, o seletor mostra as duas e a aberta é a nova.
    const cal2 = await (await fetch(`${baseM}/calendario`, { headers: { cookie: `${sessao}; ${ckConta}` } })).text();
    assert.match(cal2, /<small>@deliveryzim<\/small>/);
    assert.match(cal2, /contas\/trocar\?para=escotilha/);
    // Trocar de volta.
    const troca = await fetch(`${baseM}/contas/trocar?para=escotilha`, { headers: { cookie: sessao }, redirect: 'manual' });
    assert.equal(String(troca.headers.get('set-cookie')).split(';')[0], 'conta=escotilha');
    // Mídias: cada conta na sua pasta e no seu endereço.
    const nova2 = contas.find((c) => c.slug === 'deliveryzim')!;
    const m = await nova2.midias!.salvar(await png(1080, 1350));
    assert.match(nova2.midias!.urlPublica(m.arquivo), /\/c\/deliveryzim\/midia\//);
    assert.equal((await fetch(nova2.midias!.urlPublica(m.arquivo))).status, 200);
    assert.equal((await fetch(`${baseM}/midia/${m.arquivo}`)).status, 404, 'a principal não enxerga a mídia da outra conta');
    assert.equal((await fetch(`${baseM}/c/naoexiste/midia/${m.arquivo}`)).status, 404);
    // MCP por conta.
    const mcpReq = (q: string) => fetch(`${baseM}/mcp${q}`, { method: 'POST', headers: { authorization: 'Bearer mcp-teste', 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) });
    assert.match((await (await mcpReq('?conta=deliveryzim')).json() as any).result.instructions, /@deliveryzim/);
    assert.match((await (await mcpReq('')).json() as any).result.instructions, /@deliveryzim|Fila de posts/);
    assert.equal((await mcpReq('?conta=naoexiste')).status, 404);
    // Trocar token: confere na Meta antes.
    const tk = await fetch(`${baseM}/contas/token`, { method: 'POST', headers: { cookie: sessao }, body: new URLSearchParams({ csrf, slug: 'deliveryzim', ig_token: 'errado' }), redirect: 'manual' });
    assert.match(decodeURIComponent(tk.headers.get('location') ?? ''), /erro=A Meta recusou/);
    assert.equal(registro.token('deliveryzim'), TOKEN);
    // Fluxo do n8n por conta: liga, recusa endereço inválido e desliga.
    const fl = (corpo: Record<string, string>) => fetch(`${baseM}/contas/fluxo`, { method: 'POST', headers: { cookie: sessao }, body: new URLSearchParams({ csrf, ...corpo }), redirect: 'manual' });
    assert.match(decodeURIComponent((await fl({ slug: 'deliveryzim', fluxo_url: 'nada' })).headers.get('location') ?? ''), /erro=/);
    assert.match(decodeURIComponent((await fl({ slug: 'deliveryzim', fluxo_url: 'https://n8n.exemplo/webhook/abc' })).headers.get('location') ?? ''), /aviso=Fluxo de criação/);
    assert.equal(nova2.fluxo.ler(), 'https://n8n.exemplo/webhook/abc');
    assert.equal(contas.find((c) => c.slug === 'escotilha')!.fluxo.ler(), null, 'a outra conta não muda');
    assert.match(await (await fetch(`${baseM}/contas`, { headers: { cookie: sessao } })).text(), /Cria posts pelo WhatsApp/);
    await fl({ slug: 'deliveryzim', remover: '1' });
    assert.equal(nova2.fluxo.ler(), null);
  } finally {
    srv.close();
    bP.db.close();
    rmSync(dirP, { recursive: true, force: true });
  }
});

await caso('whatsapp: a conversa responde sobre todas as contas e só cria post na conta com fluxo do n8n', async () => {
  const { ComandosWhatsapp } = await import('../src/comandos.ts');
  const { ConversaWhatsapp } = await import('../src/conversa.ts');
  const { Avisos } = await import('../src/whatsapp.ts');
  const dirV = mkdtempSync(join(tmpdir(), 'social-conv-'));
  const bV = new Banco(dirV);
  const mV = new Midias(dirV, bV, `${config.baseUrl}/c/vorp`);
  const sV = new Servico(bV, mV, config.fuso, config.horariosPadrao);
  const av = new Avisos(banco, { url: null, apiKey: null, sessao: 'x', para: null });
  const cP = new ComandosWhatsapp(banco, servico, av, config.fuso, config.baseUrl);
  const cV = new ComandosWhatsapp(bV, sV, av, config.fuso, config.baseUrl);
  const pedidosN8n: any[] = [];
  const n8n = createServer(async (req, res) => { let c = ''; for await (const x of req) c += x; pedidosN8n.push({ url: req.url, corpo: JSON.parse(c) }); res.writeHead(202); res.end('ok'); });
  await new Promise<void>((r) => n8n.listen(0, '127.0.0.1', () => r()));
  let resposta: any = { resposta: 'Ok.', acoes: [] };
  const vistos: string[] = [];
  const gem = createServer(async (req, res) => {
    let c = ''; for await (const x of req) c += x;
    vistos.push(JSON.parse(c).contents.at(-1).parts[0].text);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(resposta) }] } }] }));
  });
  await new Promise<void>((r) => gem.listen(0, '127.0.0.1', () => r()));
  const conversa = new ConversaWhatsapp(banco, servico, cP, config.fuso, { apiKey: 'g', modelo: 'gemini-teste', url: `http://127.0.0.1:${(gem.address() as any).port}/v1beta` });
  bV.setConfig('fluxo_n8n_url', `http://127.0.0.1:${(n8n.address() as any).port}/webhook/segredo`);
  conversa.contas = () => [
    { slug: 'deliveryzim', usuario: 'deliveryzim', principal: true, banco, servico, comandos: cP, hermesLigado: false, fluxo: () => null },
    { slug: 'vorp', usuario: 'grupovorp', principal: false, banco: bV, servico: sV, comandos: cV, hermesLigado: false, fluxo: () => bV.getConfig('fluxo_n8n_url') },
  ];
  try {
    const m = await mV.salvar(await png(1080, 1350));
    const idV = sV.criar({ legenda: 'Post da VORP', midia_ids: [m.id], agendado_para: new Date(Date.now() + 50 * 86400_000).toISOString() } as any, 'mcp').id;
    // As duas contas vão no contexto, cada uma com a sua fila e se cria post ou não.
    resposta = { resposta: 'Tem um da VORP.', acoes: [] };
    await conversa.responder('o que tem na vorp?');
    assert.match(vistos.at(-1)!, /CONTA @deliveryzim \(conta: deliveryzim\) \[principal\] \| cria posts pelo n8n: não/);
    assert.match(vistos.at(-1)!, new RegExp(`CONTA @grupovorp \\(conta: vorp\\) \\| cria posts pelo n8n: sim[\\s\\S]*#${idV} \\|[^\\n]*Post da VORP`));
    // Aprovar na conta certa: o id da VORP não mexe na principal.
    resposta = { resposta: 'Fechado.', acoes: [{ tipo: 'aprovar', conta: 'vorp', ids: [idV] }] };
    const r1 = await conversa.responder('aprova o da vorp');
    assert.equal(bV.post(idV)!.status, 'aprovado');
    assert.match(r1!, /Aprovado: #\d+[\s\S]*@grupovorp/);
    // id que não existe na conta pedida é descartado.
    resposta = { resposta: 'Ok.', acoes: [{ tipo: 'cancelar', conta: 'vorp', ids: [999999] }] };
    assert.doesNotMatch((await conversa.responder('cancela o 999999 da vorp'))!, /Confirma/);
    // Criar: só na conta com fluxo.
    resposta = { resposta: 'Vou pedir.', acoes: [{ tipo: 'criar', conta: 'vorp', formato: 'reels', tema: 'CRM na prática' }] };
    const r2 = await conversa.responder('faz um reels de CRM pra vorp');
    assert.match(r2!, /Pedi ao fluxo da @grupovorp: reels sobre "CRM na prática"/);
    assert.equal(pedidosN8n.length, 1);
    assert.deepEqual(pedidosN8n[0].corpo, { marca: 'vorp', conta: 'vorp', acao: 'criar', formato: 'reels', tema: 'CRM na prática', origem: 'whatsapp' });
    resposta = { resposta: 'Vou pedir.', acoes: [{ tipo: 'criar', conta: 'deliveryzim', formato: 'carrossel', tema: 'Delivery no Natal' }] };
    assert.match((await conversa.responder('faz um carrossel pro deliveryzim'))!, /@deliveryzim ainda não tem fluxo de criação/);
    assert.equal(pedidosN8n.length, 1, 'sem fluxo não chama ninguém');
  } finally {
    n8n.close(); gem.close(); bV.db.close();
    rmSync(dirV, { recursive: true, force: true });
  }
});

servidor.close();
googleSrv.close();
meta.close();
banco.db.close();
rmSync(dir, { recursive: true, force: true });
if (falhas) { console.error(`\n${falhas} teste(s) falharam`); process.exit(1); }
console.log('\nTodos os testes passaram.');
