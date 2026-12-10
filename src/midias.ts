// Imagens e vídeos dos posts. Com o Drive conectado, tudo vai direto para o Drive (o arquivo é
// tratado em memória e nada é gravado na VPS); o painel e a Meta usam um link público com nome
// longo e aleatório, e o servidor busca o conteúdo no Drive na hora. Sem Drive, fica em DATA_DIR/midia.
import { mkdirSync, writeFileSync, existsSync, rmSync, linkSync, copyFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import type { Banco } from './db.ts';
import { idAleatorio } from './util.ts';

const LIMITE_IMAGEM = 8 * 1024 * 1024;     // limite da Meta para imagens
const LIMITE_VIDEO = 300 * 1024 * 1024;

type SharpFn = (input: Buffer | { create: { width: number; height: number; channels: 3 | 4; background: string } }) => {
  composite(c: { input: Buffer; top: number; left: number }[]): ReturnType<SharpFn>;
  png(): ReturnType<SharpFn>;
  rotate(): ReturnType<SharpFn>;
  flatten(o: { background: string }): ReturnType<SharpFn>;
  jpeg(o: { quality: number; mozjpeg?: boolean }): ReturnType<SharpFn>;
  resize(o: { width?: number; height?: number; fit?: 'inside' | 'cover'; withoutEnlargement?: boolean }): ReturnType<SharpFn>;
  toBuffer(o: { resolveWithObject: true }): Promise<{ data: Buffer; info: { width: number; height: number } }>;
  toBuffer(): Promise<Buffer>;
  metadata(): Promise<{ width?: number; height?: number; orientation?: number }>;
};

let sharpCache: SharpFn | null | undefined;
async function carregarSharp(): Promise<SharpFn | null> {
  if (sharpCache !== undefined) return sharpCache;
  try {
    const mod = await import('sharp');
    sharpCache = (mod.default ?? mod) as unknown as SharpFn;
  } catch {
    sharpCache = null;
  }
  return sharpCache;
}

export function detectarTipo(buf: Buffer): 'jpeg' | 'png' | 'webp' | 'mp4' | 'mov' | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const marca = buf.toString('ascii', 8, 12);
    return marca.startsWith('qt') ? 'mov' : 'mp4';
  }
  return null;
}

// Lê largura e altura de um JPEG sem dependências (marcadores SOF).
export function dimensoesJpeg(buf: Buffer): { largura: number; altura: number } | null {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marcador = buf[i + 1];
    const tamanho = buf.readUInt16BE(i + 2);
    if (marcador >= 0xc0 && marcador <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marcador)) {
      return { altura: buf.readUInt16BE(i + 5), largura: buf.readUInt16BE(i + 7) };
    }
    i += 2 + tamanho;
  }
  return null;
}

type LinhaMidia = { id: number; arquivo: string; tipo: 'imagem' | 'video'; finalidade: string; nome_original: string | null; criado_em: string };
type MidiaLeitura = { arquivo: string; tipo: string; miniatura: string | null; drive_file_id?: string | null };

// Cache em memória (o mais antigo sai primeiro quando passa do limite).
class CacheMemoria {
  private mapa = new Map<string, Buffer>();
  private bytes = 0;
  private limite: number;
  constructor(limite: number) { this.limite = limite; }
  pegar(k: string): Buffer | undefined {
    const v = this.mapa.get(k);
    if (v) { this.mapa.delete(k); this.mapa.set(k, v); }
    return v;
  }
  guardar(k: string, v: Buffer): void {
    this.esquecer(k);
    this.mapa.set(k, v);
    this.bytes += v.length;
    while (this.bytes > this.limite && this.mapa.size > 1) {
      const [chave] = this.mapa.keys();
      this.esquecer(chave);
    }
  }
  esquecer(k: string): void {
    const v = this.mapa.get(k);
    if (v) { this.bytes -= v.length; this.mapa.delete(k); }
  }
}

export class Midias {
  // Chamado quando um arquivo teve de ficar na VPS (o main tenta mandar ao Drive depois).
  aoSalvar: () => void = () => {};
  // Busca um arquivo no Drive (o main liga ao Drive).
  buscarNoDrive: ((driveFileId: string) => Promise<Buffer>) | null = null;
  // Guarda um arquivo novo no Drive; devolve null se o Drive não estiver pronto.
  guardarNoDrive: ((buf: Buffer, m: LinhaMidia) => Promise<{ id: string; webViewLink: string | null } | null>) | null = null;
  // Miniatura que o próprio Drive gera (usada para vídeos).
  miniaturaDoDrive: ((driveFileId: string) => Promise<Buffer | null>) | null = null;
  private cacheImagens = new CacheMemoria(60 * 1024 * 1024);
  private cacheMiniaturas = new CacheMemoria(20 * 1024 * 1024);
  dir: string;
  banco: Banco;
  baseUrl: string;

  constructor(dataDir: string, banco: Banco, baseUrl: string) {
    this.dir = join(dataDir, 'midia');
    this.banco = banco;
    this.baseUrl = baseUrl;
    mkdirSync(this.dir, { recursive: true });
  }

  caminho(arquivo: string): string {
    return join(this.dir, arquivo);
  }

  urlPublica(arquivo: string): string {
    return `${this.baseUrl}/midia/${arquivo}`;
  }

  existe(arquivo: string): boolean {
    return /^[A-Za-z0-9_-]+\.(jpg|mp4)$/.test(arquivo) && existsSync(this.caminho(arquivo));
  }

  // Endereço da miniatura para o painel. Ela não é guardada: é gerada na hora (do Drive) e fica em cache.
  urlMiniatura(m: { arquivo: string; miniatura: string | null; tipo: string; drive_file_id?: string | null }): string | null {
    if (m.tipo === 'imagem' || m.miniatura || m.drive_file_id || this.existe(m.arquivo)) return `${this.baseUrl}/miniatura/${m.arquivo}`;
    return null;
  }

  removerLocal(arquivo: string): void {
    if (!/^[A-Za-z0-9_-]+\.(jpg|mp4)$/.test(arquivo)) return;
    rmSync(this.caminho(arquivo), { force: true });
  }

  private async reduzir(buf: Buffer): Promise<Buffer | null> {
    const sharp = await carregarSharp();
    if (!sharp) return detectarTipo(buf) === 'jpeg' ? buf : null;
    return sharp(buf).rotate().resize({ width: 480, withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 80 }).toBuffer();
  }

  // Quadro do vídeo escolhido pelo navegador como miniatura: vai para o Drive ("drive:<id>").
  // Sem Drive, fica na VPS. Devolve o valor da coluna "miniatura".
  async salvarMiniatura(buf: Buffer, m: LinhaMidia): Promise<string | null> {
    const mini = await this.reduzir(buf);
    if (!mini) return null;
    this.cacheMiniaturas.esquecer(m.arquivo);
    const nome = { ...m, arquivo: m.arquivo.replace(/\.\w+$/, '.jpg'), finalidade: 'miniatura', tipo: 'imagem' as const };
    const noDrive = await this.guardarNoDrive?.(mini, nome).catch(() => null);
    if (noDrive) return `drive:${noDrive.id}`;
    const arquivo = `${idAleatorio(24)}.jpg`;
    writeFileSync(this.caminho(arquivo), mini);
    return arquivo;
  }

  // Miniatura (480 px de largura) de uma mídia, gerada na hora e guardada só na memória.
  async miniatura(m: MidiaLeitura): Promise<Buffer | null> {
    const pronta = this.cacheMiniaturas.pegar(m.arquivo);
    if (pronta) return pronta;
    let mini: Buffer | null = null;
    if (m.miniatura?.startsWith('drive:') && this.buscarNoDrive) mini = await this.buscarNoDrive(m.miniatura.slice(6));
    else if (m.miniatura && this.existe(m.miniatura)) mini = readFileSync(this.caminho(m.miniatura));
    else if (m.tipo === 'imagem') mini = await this.reduzir(await this.lerImagem(m));
    else if (m.drive_file_id && this.miniaturaDoDrive) {
      const doDrive = await this.miniaturaDoDrive(m.drive_file_id);
      mini = doDrive ? await this.reduzir(doDrive) : null;
    }
    if (mini) this.cacheMiniaturas.guardar(m.arquivo, mini);
    return mini;
  }

  // Imagem em JPEG (o que a Meta e o painel recebem): da VPS ou do Drive, com cache em memória.
  async lerImagem(m: { arquivo: string; drive_file_id?: string | null }): Promise<Buffer> {
    if (this.existe(m.arquivo)) return readFileSync(this.caminho(m.arquivo));
    const chave = m.drive_file_id ?? m.arquivo;
    const guardada = this.cacheImagens.pegar(chave);
    if (guardada) return guardada;
    const jpeg = await this.paraJpeg(await this.ler(m));
    this.cacheImagens.guardar(chave, jpeg);
    return jpeg;
  }

  // Cria a entrada e guarda o conteúdo: no Drive quando possível, senão na VPS (o main tenta o Drive depois).
  private async guardar(buf: Buffer, dados: Parameters<Banco['criarMidia']>[0]): Promise<{ id: number; noDrive: boolean }> {
    const id = this.banco.criarMidia(dados);
    const linha = this.banco.midia(id)! as unknown as LinhaMidia;
    let noDrive: { id: string; webViewLink: string | null } | null = null;
    try { noDrive = (await this.guardarNoDrive?.(buf, linha)) ?? null; } catch (e) {
      this.banco.log('sistema', 'falha_envio_drive', null, { id, msg: (e as Error).message });
    }
    if (noDrive) {
      this.banco.atualizarMidia(id, { drive_file_id: noDrive.id, drive_link: noDrive.webViewLink, local_removido: 1 });
      if (dados.tipo === 'imagem') this.cacheImagens.guardar(noDrive.id, buf);
      return { id, noDrive: true };
    }
    writeFileSync(this.caminho(dados.arquivo), buf);
    this.aoSalvar();
    return { id, noDrive: false };
  }

  // Salva um arquivo enviado. Imagens viram JPEG (exigência da Meta); vídeos ficam em MP4/MOV.
  // O que veio do Drive e já está pronto (vídeo, ou JPEG até 8 MB sem rotação) não é copiado: a mídia aponta para o arquivo de lá.
  async salvar(buf: Buffer, op: { finalidade?: 'feed' | 'capa' | 'story'; nomeOriginal?: string | null; driveFileId?: string | null; driveLink?: string | null } = {}): Promise<{ id: number; arquivo: string; tipo: 'imagem' | 'video'; largura: number | null; altura: number | null }> {
    const finalidade = op.finalidade ?? 'feed';
    const tipo = detectarTipo(buf);
    if (!tipo) throw new Error('Formato não reconhecido. Envie JPEG, PNG, WEBP ou MP4.');
    const doDrive = (dados: { arquivo: string; tipo: 'imagem' | 'video'; largura: number | null; altura: number | null }) => {
      const id = this.banco.criarMidia({ ...dados, finalidade, nome_original: op.nomeOriginal ?? null, drive_file_id: op.driveFileId!, drive_link: op.driveLink ?? null });
      this.banco.atualizarMidia(id, { local_removido: 1 });
      if (dados.tipo === 'imagem') this.cacheImagens.guardar(op.driveFileId!, buf);
      return { id, ...dados };
    };
    const extras = { finalidade, nome_original: op.nomeOriginal ?? null };

    if (tipo === 'mp4' || tipo === 'mov') {
      if (buf.length > LIMITE_VIDEO) throw new Error('Vídeo maior que 300 MB.');
      if (finalidade === 'capa') throw new Error('A capa precisa ser uma imagem.');
      const arquivo = `${idAleatorio(24)}.mp4`;
      const dados = { arquivo, tipo: 'video' as const, largura: null, altura: null };
      if (op.driveFileId) return doDrive(dados);
      const g = await this.guardar(buf, { ...dados, ...extras });
      return { id: g.id, ...dados };
    }

    const sharp = await carregarSharp();
    if (op.driveFileId && tipo === 'jpeg' && buf.length <= LIMITE_IMAGEM) {
      const meta = sharp ? await sharp(buf).metadata() : null;
      if (!meta || !meta.orientation || meta.orientation === 1) {
        const d = meta?.width ? { largura: meta.width, altura: meta.height ?? null } : dimensoesJpeg(buf);
        return doDrive({ arquivo: `${idAleatorio(24)}.jpg`, tipo: 'imagem', largura: d?.largura ?? null, altura: d?.altura ?? null });
      }
    }

    let jpeg = buf;
    let largura: number | null = null;
    let altura: number | null = null;
    if (sharp) {
      const r = await sharp(buf).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 92, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      jpeg = r.data;
      largura = r.info.width;
      altura = r.info.height;
      // Arte 3:4 (padrão novo do Canva, 1080 x 1440) vira 4:5 no feed: corta o mesmo tanto em cima e embaixo.
      // Os modelos da marca deixam essa faixa livre. A API da Meta só aceita de 4:5 a 1,91:1.
      const proporcao = largura / altura;
      if (finalidade === 'feed' && proporcao >= 0.74 && proporcao < 0.8) {
        const novaAltura = Math.round(largura * 1.25);
        const topo = Math.floor((altura - novaAltura) / 2);
        const c = await (sharp(jpeg) as any).extract({ left: 0, top: topo, width: largura, height: novaAltura }).jpeg({ quality: 92, mozjpeg: true }).toBuffer({ resolveWithObject: true });
        jpeg = c.data;
        altura = c.info.height;
      }
    } else if (tipo !== 'jpeg') {
      throw new Error('Para aceitar PNG ou WEBP o servidor precisa da biblioteca sharp. Envie JPEG ou instale o sharp.');
    } else {
      const d = dimensoesJpeg(buf);
      largura = d?.largura ?? null;
      altura = d?.altura ?? null;
    }
    if (jpeg.length > LIMITE_IMAGEM) throw new Error('Imagem maior que 8 MB depois de convertida.');
    const arquivo = `${idAleatorio(24)}.jpg`;
    const g = await this.guardar(jpeg, { arquivo, tipo: 'imagem', largura, altura, ...extras });
    return { id: g.id, arquivo, tipo: 'imagem', largura, altura };
  }

  // Outra entrada para o mesmo arquivo (link físico: não ocupa espaço extra).
  duplicar(m: { arquivo: string; tipo: 'imagem' | 'video'; largura: number | null; altura: number | null; miniatura: string | null; drive_file_id?: string | null }, finalidade: 'feed' | 'story'): number {
    const ext = m.arquivo.split('.').pop();
    const arquivo = `${idAleatorio(24)}.${ext}`;
    if (!existsSync(this.caminho(m.arquivo)) && m.drive_file_id) {
      // Só está no Drive: a nova entrada aponta para o mesmo arquivo de lá.
      const id = this.banco.criarMidia({ arquivo, tipo: m.tipo, largura: m.largura, altura: m.altura, miniatura: m.miniatura, finalidade, drive_file_id: m.drive_file_id });
      this.banco.atualizarMidia(id, { local_removido: 1 });
      return id;
    }
    try { linkSync(this.caminho(m.arquivo), this.caminho(arquivo)); } catch { copyFileSync(this.caminho(m.arquivo), this.caminho(arquivo)); }
    return this.banco.criarMidia({ arquivo, tipo: m.tipo, largura: m.largura, altura: m.altura, miniatura: m.miniatura, finalidade });
  }

  // Monta uma imagem 1080x1920 para os stories: a imagem do post sobre o fundo laranja
  // da marca, com borda escura e sombra deslocada (mesma linguagem da home).
  // Conteúdo de uma mídia: da VPS, ou do Drive se já saiu daqui.
  async ler(m: { arquivo: string; drive_file_id?: string | null }): Promise<Buffer> {
    if (existsSync(this.caminho(m.arquivo))) return readFileSync(this.caminho(m.arquivo));
    if (m.drive_file_id && this.buscarNoDrive) return this.buscarNoDrive(m.drive_file_id);
    throw new Error('Arquivo da mídia não encontrado na VPS nem no Drive.');
  }

  // Converte qualquer imagem para JPEG (o Instagram só aceita JPEG). JPEG já pronto passa direto.
  async paraJpeg(buf: Buffer): Promise<Buffer> {
    if (buf[0] === 0xff && buf[1] === 0xd8) return buf;
    const sharp = await carregarSharp();
    if (!sharp) throw new Error('Converter imagem precisa da biblioteca sharp.');
    return sharp(buf).flatten({ background: '#ffffff' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
  }

  async montarStory(origem: { arquivo: string; largura: number | null; altura: number | null; drive_file_id?: string | null }): Promise<{ id: number; arquivo: string }> {
    const sharp = await carregarSharp();
    if (!sharp) throw new Error('Montar a imagem dos stories precisa da biblioteca sharp.');
    const W = 1080, H = 1920, borda = 8, sombraX = 18, sombraY = 24;
    const base = await this.lerImagem(origem);
    const ajustada = await sharp(base).resize({ width: 880, height: 1380, fit: 'inside' }).jpeg({ quality: 92 })
      .toBuffer({ resolveWithObject: true });
    const w = ajustada.info.width, h = ajustada.info.height;
    const left = Math.round((W - w) / 2), top = Math.round((H - h) / 2) - 20;
    const linhas = Array.from({ length: 40 }, (_, i) => `<line x1="${i * 90 - 900}" y1="0" x2="${i * 90 + 300}" y2="${H}" stroke="#ffffff" stroke-opacity="0.08" stroke-width="3"/>`).join('');
    const fundo = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
      <rect width="${W}" height="${H}" fill="#ff4a1c"/>${linhas}
      <rect x="${left - borda + sombraX}" y="${top - borda + sombraY}" width="${w + borda * 2}" height="${h + borda * 2}" rx="22" fill="#1b1210"/>
      <rect x="${left - borda}" y="${top - borda}" width="${w + borda * 2}" height="${h + borda * 2}" rx="22" fill="#1b1210"/>
    </svg>`;
    const r = await sharp(Buffer.from(fundo)).composite([{ input: ajustada.data, top, left }])
      .flatten({ background: '#ff4a1c' }).jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    const arquivo = `${idAleatorio(24)}.jpg`;
    const g = await this.guardar(r.data, { arquivo, tipo: 'imagem', largura: W, altura: H, finalidade: 'story' });
    return { id: g.id, arquivo };
  }

  // Baixa uma mídia de um link público (usado pelo MCP). Bloqueia endereços internos.
  async baixar(url: string): Promise<Buffer> {
    let u: URL;
    try { u = new URL(url); } catch { throw new Error('Link inválido.'); }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Use um link http ou https.');
    await bloquearEnderecoInterno(u.hostname);
    const resp = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
    if (!resp.ok) throw new Error(`Não consegui baixar o arquivo (HTTP ${resp.status}).`);
    const tamanho = Number(resp.headers.get('content-length') || 0);
    if (tamanho > LIMITE_VIDEO) throw new Error('Arquivo maior que 300 MB.');
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > LIMITE_VIDEO) throw new Error('Arquivo maior que 300 MB.');
    return buf;
  }
}

function ipInterno(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true;
    const m = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    return m ? ipInterno(m[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function bloquearEnderecoInterno(host: string): Promise<void> {
  if (process.env.PERMITIR_URL_INTERNA === '1') return; // só para testes locais
  const enderecos = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (enderecos.some((e) => ipInterno(e.address))) throw new Error('Link aponta para um endereço interno.');
}
