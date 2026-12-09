// Google Drive: biblioteca de mídias (escolher arquivos no painel) e arquivo dos publicados.
// Login OAuth da sua conta Google; o refresh token fica cifrado no banco.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import type { Banco } from './db.ts';
import type { Midias } from './midias.ts';
import { agoraIso, partesNoFuso } from './util.ts';

const PASTA = 'application/vnd.google-apps.folder';

export type ConfigDrive = {
  clientId: string | null;
  clientSecret: string | null;
  baseUrl: string;
  segredo: string;
  authUrl?: string;
  tokenUrl?: string;
  apiUrl?: string;
  uploadUrl?: string;
};

export type ItemDrive = {
  id: string;
  name: string;
  mimeType: string;
  thumbnailLink?: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
};

export class ErroDrive extends Error {}

export class Drive {
  banco: Banco;
  cfg: Required<ConfigDrive>;
  private acesso: { token: string; expira: number } | null = null;

  constructor(banco: Banco, cfg: ConfigDrive) {
    this.banco = banco;
    this.cfg = {
      authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      apiUrl: 'https://www.googleapis.com/drive/v3',
      uploadUrl: 'https://www.googleapis.com/upload/drive/v3',
      ...cfg,
    } as Required<ConfigDrive>;
  }

  get configurado(): boolean {
    return Boolean(this.cfg.clientId && this.cfg.clientSecret);
  }

  get conectado(): boolean {
    return Boolean(this.banco.getConfig('google_refresh'));
  }

  get redirectUri(): string {
    return `${this.cfg.baseUrl}/google/callback`;
  }

  // ---------- cifra do refresh token ----------
  private chave(): Buffer {
    return createHash('sha256').update(`${this.cfg.segredo}:google-drive`).digest();
  }

  private cifrar(texto: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.chave(), iv);
    const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
    return [iv, c.getAuthTag(), dados].map((b) => b.toString('base64url')).join('.');
  }

  private decifrar(valor: string): string {
    const [iv, tag, dados] = valor.split('.').map((s) => Buffer.from(s, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', this.chave(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(dados), d.final()]).toString('utf8');
  }

  // ---------- login ----------
  urlAutorizacao(state: string): string {
    if (!this.configurado) throw new ErroDrive('Defina GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env.');
    const q = new URLSearchParams({
      client_id: this.cfg.clientId as string,
      redirect_uri: this.redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });
    return `${this.cfg.authUrl}?${q}`;
  }

  async conectar(codigo: string): Promise<string> {
    const r = await this.tokenRequest({ grant_type: 'authorization_code', code: codigo, redirect_uri: this.redirectUri });
    if (!r.refresh_token) throw new ErroDrive('O Google não devolveu a permissão permanente. Remova o acesso do app na sua conta Google e conecte de novo.');
    this.banco.setConfig('google_refresh', this.cifrar(r.refresh_token));
    this.acesso = { token: r.access_token, expira: Date.now() + (r.expires_in - 60) * 1000 };
    const sobre = await this.api('GET', '/about', { fields: 'user(emailAddress)' });
    const email = sobre?.user?.emailAddress ?? '';
    this.banco.setConfig('google_email', email);
    this.banco.setConfig('google_conectado_em', agoraIso());
    return email;
  }

  desconectar(): void {
    for (const k of ['google_refresh', 'google_email', 'google_conectado_em', 'drive_pasta_biblioteca', 'drive_pasta_biblioteca_nome', 'drive_pasta_arquivo']) {
      this.banco.setConfig(k, null);
    }
    this.acesso = null;
  }

  private async tokenRequest(params: Record<string, string>): Promise<any> {
    const resp = await fetch(this.cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.cfg.clientId ?? '', client_secret: this.cfg.clientSecret ?? '', ...params }),
      signal: AbortSignal.timeout(30_000),
    });
    const corpo: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new ErroDrive(`Google recusou o login: ${corpo.error_description || corpo.error || resp.status}`);
    return corpo;
  }

  private async token(): Promise<string> {
    if (this.acesso && this.acesso.expira > Date.now()) return this.acesso.token;
    const guardado = this.banco.getConfig('google_refresh');
    if (!guardado) throw new ErroDrive('Google Drive não conectado. Conecte em Configurações.');
    let refresh: string;
    try { refresh = this.decifrar(guardado); } catch { throw new ErroDrive('Não consegui ler a conexão do Drive. Conecte de novo em Configurações.'); }
    const r = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh });
    this.acesso = { token: r.access_token, expira: Date.now() + ((r.expires_in ?? 3600) - 60) * 1000 };
    return this.acesso.token;
  }

  private async api(metodo: string, caminho: string, params: Record<string, string> = {}, corpo?: unknown): Promise<any> {
    const url = `${this.cfg.apiUrl}${caminho}?${new URLSearchParams(params)}`;
    const resp = await fetch(url, {
      method: metodo,
      headers: { Authorization: `Bearer ${await this.token()}`, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    const texto = await resp.text();
    let dados: any = {};
    try { dados = texto ? JSON.parse(texto) : {}; } catch { dados = { raw: texto }; }
    if (!resp.ok) throw new ErroDrive(`Drive: ${dados?.error?.message || resp.status}`);
    return dados;
  }

  // ---------- leitura ----------
  async listar(pastaId: string): Promise<{ pasta: ItemDrive; itens: ItemDrive[] }> {
    const id = pastaId || 'root';
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ErroDrive('Pasta inválida.');
    const pasta = id === 'root'
      ? { id: 'root', name: 'Meu Drive', mimeType: PASTA }
      : await this.api('GET', `/files/${id}`, { fields: 'id,name,mimeType,parents', supportsAllDrives: 'true' });
    const itens: ItemDrive[] = [];
    let pageToken: string | undefined;
    do {
      const r = await this.api('GET', '/files', {
        q: `'${id}' in parents and trashed = false and (mimeType = '${PASTA}' or mimeType contains 'image/' or mimeType contains 'video/')`,
        fields: 'nextPageToken,files(id,name,mimeType,thumbnailLink,size,modifiedTime,webViewLink)',
        orderBy: 'folder,modifiedTime desc',
        pageSize: '200',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
        ...(pageToken ? { pageToken } : {}),
      });
      itens.push(...(r.files ?? []));
      pageToken = r.nextPageToken;
    } while (pageToken && itens.length < 1000);
    return { pasta, itens };
  }

  async buscarMiniatura(url: string): Promise<{ dados: Buffer; tipo: string }> {
    const resp = await fetch(url, { headers: { Authorization: `Bearer ${await this.token()}` }, signal: AbortSignal.timeout(20_000) });
    if (!resp.ok) throw new ErroDrive(`Miniatura indisponível (${resp.status}).`);
    return { dados: Buffer.from(await resp.arrayBuffer()), tipo: resp.headers.get('content-type') ?? 'image/jpeg' };
  }

  // Miniatura que o Drive gera (imagens e vídeos). null enquanto o Drive ainda não gerou.
  async miniaturaDoArquivo(id: string): Promise<Buffer | null> {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ErroDrive('Arquivo inválido.');
    const info = await this.api('GET', `/files/${id}`, { fields: 'thumbnailLink', supportsAllDrives: 'true' });
    if (!info.thumbnailLink) return null;
    const link = String(info.thumbnailLink).replace(/=s\d+$/, '=s640');
    try { return (await this.buscarMiniatura(link)).dados; } catch { return null; }
  }

  async info(id: string): Promise<ItemDrive & { parents?: string[] }> {
    return this.api('GET', `/files/${id}`, { fields: 'id,name,mimeType,size,webViewLink,parents', supportsAllDrives: 'true' });
  }

  async baixar(id: string): Promise<Buffer> {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ErroDrive('Arquivo inválido.');
    const resp = await fetch(`${this.cfg.apiUrl}/files/${id}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${await this.token()}` },
      signal: AbortSignal.timeout(300_000),
    });
    if (!resp.ok) throw new ErroDrive(`Não consegui baixar o arquivo do Drive (${resp.status}).`);
    return Buffer.from(await resp.arrayBuffer());
  }

  // Abre o arquivo para repassar (aceita Range, usado por vídeo). Quem chama lê o corpo da resposta.
  async abrir(id: string, range?: string): Promise<Response> {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ErroDrive('Arquivo inválido.');
    const headers: Record<string, string> = { Authorization: `Bearer ${await this.token()}` };
    if (range) headers.Range = range;
    const resp = await fetch(`${this.cfg.apiUrl}/files/${id}?alt=media&supportsAllDrives=true`, { headers, signal: AbortSignal.timeout(300_000) });
    if (!resp.ok && resp.status !== 206) throw new ErroDrive(`Não consegui abrir o arquivo do Drive (${resp.status}).`);
    return resp;
  }

  // ---------- escrita ----------
  async garantirPasta(nome: string, paiId: string): Promise<string> {
    const seguro = nome.replace(/'/g, "\\'");
    const r = await this.api('GET', '/files', {
      q: `'${paiId}' in parents and trashed = false and mimeType = '${PASTA}' and name = '${seguro}'`,
      fields: 'files(id)', pageSize: '1', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (r.files?.[0]?.id) return r.files[0].id;
    const nova = await this.api('POST', '/files', { fields: 'id', supportsAllDrives: 'true' }, { name: nome, mimeType: PASTA, parents: [paiId] });
    return nova.id;
  }

  async enviar(buf: Buffer, nome: string, mime: string, pastaId: string): Promise<{ id: string; webViewLink: string | null }> {
    const fronteira = `----social${randomBytes(8).toString('hex')}`;
    const meta = JSON.stringify({ name: nome, parents: [pastaId] });
    const corpo = Buffer.concat([
      Buffer.from(`--${fronteira}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${fronteira}\r\nContent-Type: ${mime}\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${fronteira}--`),
    ]);
    const resp = await fetch(`${this.cfg.uploadUrl}/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await this.token()}`, 'Content-Type': `multipart/related; boundary=${fronteira}` },
      body: corpo,
      signal: AbortSignal.timeout(600_000),
    });
    const dados: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new ErroDrive(`Não consegui enviar para o Drive: ${dados?.error?.message || resp.status}`);
    return { id: dados.id, webViewLink: dados.webViewLink ?? null };
  }

  // ---------- pastas configuradas ----------
  pastaBiblioteca(): { id: string; nome: string } | null {
    const id = this.banco.getConfig('drive_pasta_biblioteca');
    return id ? { id, nome: this.banco.getConfig('drive_pasta_biblioteca_nome') ?? id } : null;
  }

  async definirBiblioteca(id: string): Promise<string> {
    const info = id === 'root' ? { id: 'root', name: 'Meu Drive', mimeType: PASTA } : await this.info(id);
    if (info.mimeType !== PASTA) throw new ErroDrive('Escolha uma pasta.');
    this.banco.setConfig('drive_pasta_biblioteca', info.id);
    this.banco.setConfig('drive_pasta_biblioteca_nome', info.name);
    this.banco.setConfig('drive_pasta_arquivo', null);
    this.banco.setConfig('drive_pasta_enviados', null);
    return info.name;
  }
}

// Importa arquivos do Drive para a fila (vira mídia local, pronta para a Meta baixar).
export async function importarDoDrive(drive: Drive, midias: Midias, banco: Banco, ids: string[], finalidade: 'feed' | 'capa' = 'feed') {
  const resultado: { id: number; tipo: string; url: string; url_miniatura: string | null; nome: string }[] = [];
  for (const fileId of ids) {
    const existente = banco.db.prepare('SELECT * FROM midias WHERE drive_file_id = ? AND post_id IS NULL AND finalidade = ? ORDER BY id DESC LIMIT 1')
      .get(fileId, finalidade) as any;
    if (existente) {
      resultado.push({ id: existente.id, tipo: existente.tipo, url: midias.urlPublica(existente.arquivo), url_miniatura: midias.urlMiniatura(existente), nome: existente.nome_original ?? '' });
      continue;
    }
    const info = await drive.info(fileId);
    const buf = await drive.baixar(fileId);
    const m = await midias.salvar(buf, { finalidade, nomeOriginal: info.name, driveFileId: info.id, driveLink: info.webViewLink ?? null });
    const salvo = banco.midia(m.id)!;
    resultado.push({ id: m.id, tipo: m.tipo, url: midias.urlPublica(m.arquivo), url_miniatura: midias.urlMiniatura(salvo), nome: info.name });
  }
  return resultado;
}

// Pastas "Enviados pelo Social/AAAA-MM" já encontradas (promessa: dois envios juntos não criam a pasta duas vezes).
const pastasMes = new Map<string, Promise<string>>();

function nomeNoDrive(m: { id: number; tipo: string; finalidade: string; nome_original: string | null; criado_em: string | null }, fuso: string): string {
  const p = partesNoFuso(new Date(m.criado_em ?? Date.now()), fuso);
  const ext = m.tipo === 'video' ? 'mp4' : 'jpg';
  const base = String(m.nome_original ?? '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 60);
  return `${p.ano}-${p.mes}-${p.dia} midia ${m.id}${m.finalidade !== 'feed' ? ` ${m.finalidade}` : ''}${base ? ` ${base}` : ''}.${ext}`;
}

// Guarda um arquivo novo em "Enviados pelo Social/AAAA-MM" dentro da pasta da biblioteca.
// null quando o Drive não está conectado ou a biblioteca não foi escolhida (aí o arquivo fica na VPS por enquanto).
export async function guardarEnviado(drive: Drive, banco: Banco, fuso: string, buf: Buffer,
  m: { id: number; tipo: string; finalidade: string; nome_original: string | null; criado_em: string | null }): Promise<{ id: string; webViewLink: string | null } | null> {
  const biblioteca = drive.pastaBiblioteca();
  if (!drive.conectado || !biblioteca) return null;
  let raiz = banco.getConfig('drive_pasta_enviados');
  if (!raiz) {
    raiz = await drive.garantirPasta('Enviados pelo Social', biblioteca.id);
    banco.setConfig('drive_pasta_enviados', raiz);
  }
  const p = partesNoFuso(new Date(m.criado_em ?? Date.now()), fuso);
  const chave = `${raiz}/${p.ano}-${p.mes}`;
  let pasta = pastasMes.get(chave);
  if (!pasta) {
    pasta = drive.garantirPasta(`${p.ano}-${p.mes}`, raiz);
    pastasMes.set(chave, pasta);
    pasta.catch(() => pastasMes.delete(chave));
  }
  return drive.enviar(buf, nomeNoDrive(m, fuso), m.tipo === 'video' ? 'video/mp4' : 'image/jpeg', await pasta);
}

// O que precisou ficar na VPS (Drive fora do ar ou desconectado na hora do envio) sobe para o Drive aqui.
export async function enviarPendentesAoDrive(drive: Drive, midias: Midias, banco: Banco, fuso: string): Promise<number> {
  if (!drive.conectado || !drive.pastaBiblioteca()) return 0;
  const linhas = banco.db.prepare(`
    SELECT * FROM midias
    WHERE drive_file_id IS NULL AND local_removido = 0 AND NOT (finalidade = 'story' AND tipo = 'video')
    ORDER BY id LIMIT 50`).all() as any[];
  let enviados = 0;
  for (const m of linhas) {
    if (!existsSync(midias.caminho(m.arquivo))) continue;
    const env = await guardarEnviado(drive, banco, fuso, readFileSync(midias.caminho(m.arquivo)), m);
    if (!env) break;
    banco.atualizarMidia(m.id, { drive_file_id: env.id, drive_link: env.webViewLink });
    enviados++;
  }
  // Miniaturas antigas guardadas na VPS: a de vídeo vai para o Drive; a de imagem é apagada (o painel gera da própria imagem).
  const minis = banco.db.prepare(`SELECT * FROM midias WHERE miniatura IS NOT NULL AND miniatura NOT LIKE 'drive:%' AND drive_file_id IS NOT NULL LIMIT 200`).all() as any[];
  for (const m of minis) {
    let novo: string | null = null;
    if (m.tipo === 'video' && midias.existe(m.miniatura)) {
      const env = await guardarEnviado(drive, banco, fuso, readFileSync(midias.caminho(m.miniatura)), { ...m, tipo: 'imagem', finalidade: 'miniatura' });
      if (!env) break;
      novo = `drive:${env.id}`;
    }
    midias.removerLocal(m.miniatura);
    banco.atualizarMidia(m.id, { miniatura: novo });
  }
  if (enviados || minis.length) banco.log('sistema', 'enviar_drive', null, { enviados, miniaturas: minis.length });
  return enviados;
}

// Com a cópia confirmada no Drive, o arquivo sai da VPS: o painel passa a buscar no Drive quando precisar.
export function liberarLocais(drive: Drive, midias: Midias, banco: Banco): number {
  if (!drive.conectado || !drive.pastaBiblioteca()) return 0;
  const linhas = banco.db.prepare(`SELECT id, arquivo FROM midias WHERE drive_file_id IS NOT NULL AND local_removido = 0`).all() as { id: number; arquivo: string }[];
  for (const m of linhas) {
    midias.removerLocal(m.arquivo);
    banco.atualizarMidia(m.id, { local_removido: 1 });
  }
  if (linhas.length) banco.log('sistema', 'liberar_locais', null, { arquivos: linhas.length });
  return linhas.length;
}

// Roda o envio ao Drive um de cada vez; pedidos que chegam durante um envio viram uma nova rodada no fim.
export function filaDrive(fn: () => Promise<unknown>): () => void {
  let rodando = false;
  let denovo = false;
  const rodar = async (): Promise<void> => {
    if (rodando) { denovo = true; return; }
    rodando = true;
    try { await fn(); } catch (e) { console.error('[drive]', e); }
    rodando = false;
    if (denovo) { denovo = false; await rodar(); }
  };
  return () => { rodar(); };
}

// Depois de publicado: guarda no Drive o que ainda não está lá e apaga o arquivo da VPS.
export async function arquivarPublicados(drive: Drive, midias: Midias, banco: Banco, fuso: string, horasDepois = 24): Promise<number> {
  const biblioteca = drive.pastaBiblioteca();
  if (!drive.conectado || !biblioteca) return 0;
  const limite = new Date(Date.now() - horasDepois * 3600_000).toISOString();
  const linhas = banco.db.prepare(`
    SELECT m.*, p.id AS pid, p.publicado_em AS publicado_em FROM midias m
    JOIN posts p ON (m.post_id = p.id OR p.capa_midia_id = m.id)
    WHERE p.status = 'publicado' AND p.publicado_em <= ? AND m.local_removido = 0
    ORDER BY p.id, m.ordem`).all(limite) as any[];
  if (!linhas.length) return 0;
  let raiz = banco.getConfig('drive_pasta_arquivo');
  if (!raiz) {
    raiz = await drive.garantirPasta('Publicados pelo Social', biblioteca.id);
    banco.setConfig('drive_pasta_arquivo', raiz);
  }
  let arquivados = 0;
  for (const m of linhas) {
    // Vídeo repetido nos stories é o mesmo arquivo do reels: não sobe duas vezes.
    if (!m.drive_file_id && !(m.finalidade === 'story' && m.tipo === 'video')) {
      const p = partesNoFuso(new Date(m.publicado_em), fuso);
      const pastaMes = await drive.garantirPasta(`${p.ano}-${p.mes}`, raiz);
      const ext = m.tipo === 'video' ? 'mp4' : 'jpg';
      const nome = `${p.ano}-${p.mes}-${p.dia} post ${m.pid} ${m.finalidade === 'capa' ? 'capa' : m.finalidade === 'story' ? 'stories' : `item ${m.ordem + 1}`}.${ext}`;
      const env = await drive.enviar(readFileSync(midias.caminho(m.arquivo)), nome, m.tipo === 'video' ? 'video/mp4' : 'image/jpeg', pastaMes);
      banco.atualizarMidia(m.id, { drive_file_id: env.id, drive_link: env.webViewLink });
    }
    midias.removerLocal(m.arquivo);
    banco.atualizarMidia(m.id, { local_removido: 1 });
    arquivados++;
  }
  banco.log('sistema', 'arquivar_drive', null, { arquivados });
  return arquivados;
}
