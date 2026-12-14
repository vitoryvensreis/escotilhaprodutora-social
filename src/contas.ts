// Várias contas do Instagram no mesmo painel. A conta principal vem do .env (IG_USER_ID e IG_TOKEN)
// e usa a pasta de dados de sempre. As outras são adicionadas pelo painel: ficam na tabela "contas"
// do banco principal (token cifrado) e cada uma tem a própria pasta em data/contas/<slug>,
// com banco, mídias e backups separados.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Banco } from './db.ts';
import { Avisos } from './whatsapp.ts';
import { agoraIso } from './util.ts';

export type ContaSalva = { slug: string; usuario: string; ig_user_id: string; criado_em: string };
export type ContaVisivel = { slug: string; usuario: string; principal: boolean };

// Conta escolhida na requisição atual (o layout do painel lê daqui para montar o seletor).
export const contextoContas = new AsyncLocalStorage<{ atual: ContaVisivel; contas: ContaVisivel[] }>();

export function slugDe(usuario: string): string {
  return usuario.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}

export class RegistroContas {
  banco: Banco;
  segredo: string;

  constructor(banco: Banco, segredo: string) {
    this.banco = banco;
    this.segredo = segredo;
  }

  private chave(): Buffer {
    return createHash('sha256').update(`${this.segredo}:contas-instagram`).digest();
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

  listar(): ContaSalva[] {
    return this.banco.db.prepare('SELECT slug, usuario, ig_user_id, criado_em FROM contas ORDER BY criado_em, slug').all() as ContaSalva[];
  }

  conta(slug: string): ContaSalva | undefined {
    return this.banco.db.prepare('SELECT slug, usuario, ig_user_id, criado_em FROM contas WHERE slug = ?').get(slug) as ContaSalva | undefined;
  }

  token(slug: string): string | null {
    const l = this.banco.db.prepare('SELECT ig_token FROM contas WHERE slug = ?').get(slug) as { ig_token: string } | undefined;
    return l ? this.decifrar(l.ig_token) : null;
  }

  criar(dados: { slug: string; usuario: string; ig_user_id: string; ig_token: string }): void {
    this.banco.db.prepare('INSERT INTO contas (slug, usuario, ig_user_id, ig_token, criado_em) VALUES (?, ?, ?, ?, ?)')
      .run(dados.slug, dados.usuario, dados.ig_user_id, this.cifrar(dados.ig_token), agoraIso());
    this.banco.log('painel', 'conta_adicionada', null, { slug: dados.slug, usuario: dados.usuario });
  }

  trocarToken(slug: string, token: string, usuario?: string): void {
    this.banco.db.prepare('UPDATE contas SET ig_token = ?, usuario = COALESCE(?, usuario) WHERE slug = ?').run(this.cifrar(token), usuario ?? null, slug);
    this.banco.log('painel', 'conta_token_trocado', null, { slug });
  }
}

// Troca o @ da conta principal pelo da conta nos textos (avisos, descrições do MCP, artes).
export function rotularTexto(texto: string, usuarioPrincipal: string, usuario: string): string {
  if (usuario === usuarioPrincipal) return texto;
  return texto.split(`@${usuarioPrincipal}`).join(`@${usuario}`);
}

// Avisos de uma conta secundária: mesmo número e mesmo limite diário da principal; a mensagem diz de qual conta é.
export class AvisosConta extends Avisos {
  usuario: string;
  usuarioPrincipal: string;

  constructor(base: Avisos, usuario: string, usuarioPrincipal: string) {
    super(base.banco, base.cfg);
    this.usuario = usuario;
    this.usuarioPrincipal = usuarioPrincipal;
  }

  enviar(texto: string, origem: string, semLimite = false) {
    let t = rotularTexto(String(texto ?? ''), this.usuarioPrincipal, this.usuario);
    if (!t.includes(`@${this.usuario}`)) t = `[@${this.usuario}] ${t}`;
    return super.enviar(t, origem, semLimite);
  }
}
