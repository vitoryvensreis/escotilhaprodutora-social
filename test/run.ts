// Testes de ponta a ponta com um servidor falso da API da Meta. Rodar: npm test
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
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
import { criarServidor } from '../src/web/servidor.ts';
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
  if (req.method === 'GET' && /^m\d+\/insights$/.test(caminho)) {
    return enviar(200, { data: ['views', 'reach', 'likes', 'comments', 'saved', 'shares'].map((n, i) => ({ name: n, values: [{ value: (i + 1) * 10 }] })) });
  }
  if (req.method === 'GET' && caminho === `${IG}/insights`) {
    return enviar(200, { data: [{ name: 'reach', total_value: { value: 321 } }, { name: 'views', total_value: { value: 654 } }, { name: 'profile_links_taps', total_value: { value: 7 } }] });
  }
  if (req.method === 'GET' && caminho === IG) return enviar(200, { id: IG, username: 'deliveryzim', followers_count: 1234 });
  enviar(404, { error: { message: `rota falsa inexistente ${caminho}`, code: 100 } });
});
await new Promise<void>((r) => meta.listen(0, '127.0.0.1', r));
const metaUrl = `http://127.0.0.1:${(meta.address() as AddressInfo).port}/v25.0`;

// ---------- serviço ----------
const dir = mkdtempSync(join(tmpdir(), 'social-teste-'));
const senha = 'senha-de-teste-forte';
const config: Config = {
  porta: 0, baseUrl: 'http://127.0.0.1:0', dataDir: dir, fuso: 'America/Fortaleza', igUserId: IG, igToken: TOKEN,
  graphUrl: metaUrl, senhaPainelHash: gerarHashSenha(senha), segredoSessao: 'segredo-teste', mcpToken: 'mcp-teste',
  horariosPadrao: ['0:15:00', '1:15:00', '2:15:00', '3:15:00', '4:15:00', '5:15:00', '6:10:00'], publicadorIntervaloMs: 60_000, tentativasMax: 3,
};
const banco = new Banco(dir);
const midias = new Midias(dir, banco, config.baseUrl);
const graph = new Graph(config.graphUrl, TOKEN);
const publicador = new Publicador(banco, midias, graph, { igUserId: IG, tentativasMax: 3, esperaStatusMs: 10 });
const rotinas = new Rotinas(banco, graph, IG, dir, config.fuso);
const servico = new Servico(banco, midias, config.fuso, config.horariosPadrao);
const mcp = new ServidorMcp(servico, midias, banco, config.fuso);
const servidor = criarServidor({ config, banco, midias, servico, mcp, rotinas });
await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
config.baseUrl = base; // o painel confere a origem com a URL real
midias.baseUrl = base;

// Imagens de teste geradas na hora.
const sharp = (await import('sharp')).default;
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: '#ff5825' } }).png().toBuffer();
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
await caso('mídias: PNG vira JPEG 1080x1350 e proporção errada é recusada', async () => {
  const m = await midias.salvar(await png(1080, 1350));
  assert.equal(m.tipo, 'imagem');
  assert.equal(m.largura, 1080);
  assert.equal(m.altura, 1350);
  const salvo = await (await fetch(`${base}/midia/${m.arquivo}`)).arrayBuffer();
  assert.equal(detectarTipo(Buffer.from(salvo)), 'jpeg');
  assert.deepEqual(dimensoesJpeg(Buffer.from(salvo)), { largura: 1080, altura: 1350 });
  await assert.rejects(() => midias.salvar(Buffer.alloc(1)), /não reconhecido/);
  const alto = await png(1080, 1920);
  await assert.rejects(() => midias.salvar(alto), /Proporção/);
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
  assert.equal((await fetch(`${base}/`, { redirect: 'manual' })).headers.get('location'), '/login');
  const ruim = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ senha: 'errada' }), redirect: 'manual' });
  assert.equal(ruim.status, 401);
  const bom = await fetch(`${base}/login`, { method: 'POST', body: new URLSearchParams({ senha }), redirect: 'manual' });
  assert.equal(bom.status, 303);
  cookie = (bom.headers.get('set-cookie') ?? '').split(';')[0];
  const fila = await fetch(`${base}/`, { headers: { cookie } });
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
    body: new URLSearchParams({ csrf, tipo: 'imagem', legenda: 'Post manual', agendado_para: amanha15(), midia_ids: String(m.id) }) });
  assert.equal(criar.status, 303);
  const id = Number(/\/posts\/(\d+)/.exec(criar.headers.get('location')!)![1]);
  assert.equal(banco.post(id)!.status, 'rascunho');
  assert.equal(banco.post(id)!.criado_por, 'painel');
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
  const mc = banco.metricasConta(null)[0];
  assert.equal(mc.seguidores, 1234);
  assert.equal(mc.alcance, 321);
  const r = await rpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'metricas_posts', arguments: {} } });
  assert.equal(r.corpo.result.structuredContent.itens[0].alcance, 20);
  const met = await fetch(`${base}/metricas`, { headers: { cookie } });
  assert.equal(met.status, 200);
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

servidor.close();
meta.close();
banco.db.close();
rmSync(dir, { recursive: true, force: true });
if (falhas) { console.error(`\n${falhas} teste(s) falharam`); process.exit(1); }
console.log('\nTodos os testes passaram.');
