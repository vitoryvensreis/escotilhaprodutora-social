// Banco SQLite (nativo do Node). Um arquivo só, no volume de dados.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { agoraIso } from './util.ts';

export type StatusPost = 'aguardando_arte' | 'ajuste' | 'rascunho' | 'aguardando_aprovacao' | 'aprovado' | 'publicando' | 'publicado' | 'erro' | 'cancelado';
export type TipoPost = 'imagem' | 'carrossel' | 'reels' | 'story';
export type Origem = 'painel' | 'claude' | 'hermes' | 'mcp' | 'sistema' | 'whatsapp';

export type Post = {
  id: number;
  tipo: TipoPost;
  legenda: string;
  agendado_para: string | null;
  status: StatusPost;
  criado_por: Origem;
  ig_container_id: string | null;
  ig_media_id: string | null;
  permalink: string | null;
  erro: string | null;
  tentativas: number;
  observacao: string | null;
  criado_em: string;
  atualizado_em: string;
  publicado_em: string | null;
  capa_midia_id: number | null;
  thumb_offset_ms: number | null;
  compartilhar_story: number;
  origem_post_id: number | null;
  story_post_id: number | null;
  briefing: string | null;
  motivo_ajuste: string | null;
  ajustes: number;
};

export type Midia = {
  id: number;
  post_id: number | null;
  ordem: number;
  arquivo: string;
  tipo: 'imagem' | 'video';
  largura: number | null;
  altura: number | null;
  criado_em: string;
  finalidade: 'feed' | 'capa' | 'story';
  miniatura: string | null;
  drive_file_id: string | null;
  drive_link: string | null;
  nome_original: string | null;
  local_removido: number;
};

const MIGRACOES: string[] = [
  `CREATE TABLE posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT NOT NULL CHECK (tipo IN ('imagem','carrossel','reels')),
    legenda TEXT NOT NULL DEFAULT '',
    agendado_para TEXT,
    status TEXT NOT NULL DEFAULT 'aguardando_aprovacao',
    criado_por TEXT NOT NULL DEFAULT 'painel',
    ig_container_id TEXT,
    ig_media_id TEXT,
    permalink TEXT,
    erro TEXT,
    tentativas INTEGER NOT NULL DEFAULT 0,
    observacao TEXT,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL,
    publicado_em TEXT
  );
  CREATE INDEX idx_posts_status_agenda ON posts(status, agendado_para);

  CREATE TABLE midias (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    ordem INTEGER NOT NULL DEFAULT 0,
    arquivo TEXT NOT NULL UNIQUE,
    tipo TEXT NOT NULL CHECK (tipo IN ('imagem','video')),
    largura INTEGER,
    altura INTEGER,
    criado_em TEXT NOT NULL
  );
  CREATE INDEX idx_midias_post ON midias(post_id, ordem);

  CREATE TABLE metricas_post (
    ig_media_id TEXT NOT NULL,
    data TEXT NOT NULL,
    visualizacoes INTEGER, alcance INTEGER, curtidas INTEGER, comentarios INTEGER,
    salvamentos INTEGER, compartilhamentos INTEGER,
    PRIMARY KEY (ig_media_id, data)
  );

  CREATE TABLE metricas_conta (
    data TEXT PRIMARY KEY,
    seguidores INTEGER, alcance INTEGER, visualizacoes INTEGER, cliques_link INTEGER
  );

  CREATE TABLE config (
    chave TEXT PRIMARY KEY,
    valor TEXT
  );

  CREATE TABLE log_acoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    quando TEXT NOT NULL,
    quem TEXT NOT NULL,
    acao TEXT NOT NULL,
    post_id INTEGER,
    detalhes TEXT
  );`,
  `ALTER TABLE posts ADD COLUMN capa_midia_id INTEGER;
  ALTER TABLE posts ADD COLUMN thumb_offset_ms INTEGER;
  ALTER TABLE midias ADD COLUMN finalidade TEXT NOT NULL DEFAULT 'feed';
  ALTER TABLE midias ADD COLUMN miniatura TEXT;
  ALTER TABLE midias ADD COLUMN drive_file_id TEXT;
  ALTER TABLE midias ADD COLUMN drive_link TEXT;
  ALTER TABLE midias ADD COLUMN nome_original TEXT;
  ALTER TABLE midias ADD COLUMN local_removido INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX idx_midias_drive ON midias(drive_file_id);`,
  // v0.3: stories (refaz a tabela de posts para aceitar o tipo novo) e métricas completas.
  `CREATE TABLE posts_novo (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT NOT NULL CHECK (tipo IN ('imagem','carrossel','reels','story')),
    legenda TEXT NOT NULL DEFAULT '',
    agendado_para TEXT,
    status TEXT NOT NULL DEFAULT 'aguardando_aprovacao',
    criado_por TEXT NOT NULL DEFAULT 'painel',
    ig_container_id TEXT,
    ig_media_id TEXT,
    permalink TEXT,
    erro TEXT,
    tentativas INTEGER NOT NULL DEFAULT 0,
    observacao TEXT,
    criado_em TEXT NOT NULL,
    atualizado_em TEXT NOT NULL,
    publicado_em TEXT,
    capa_midia_id INTEGER,
    thumb_offset_ms INTEGER,
    compartilhar_story INTEGER NOT NULL DEFAULT 0,
    origem_post_id INTEGER,
    story_post_id INTEGER
  );
  INSERT INTO posts_novo (id, tipo, legenda, agendado_para, status, criado_por, ig_container_id, ig_media_id, permalink, erro,
    tentativas, observacao, criado_em, atualizado_em, publicado_em, capa_midia_id, thumb_offset_ms)
    SELECT id, tipo, legenda, agendado_para, status, criado_por, ig_container_id, ig_media_id, permalink, erro,
    tentativas, observacao, criado_em, atualizado_em, publicado_em, capa_midia_id, thumb_offset_ms FROM posts;
  DROP TABLE posts;
  ALTER TABLE posts_novo RENAME TO posts;
  CREATE INDEX idx_posts_status_agenda ON posts(status, agendado_para);

  ALTER TABLE metricas_post ADD COLUMN interacoes INTEGER;
  ALTER TABLE metricas_post ADD COLUMN reposts INTEGER;
  ALTER TABLE metricas_post ADD COLUMN seguiram INTEGER;
  ALTER TABLE metricas_post ADD COLUMN visitas_perfil INTEGER;
  ALTER TABLE metricas_post ADD COLUMN respostas INTEGER;
  ALTER TABLE metricas_post ADD COLUMN tempo_medio_ms INTEGER;
  ALTER TABLE metricas_post ADD COLUMN tempo_total_ms INTEGER;
  ALTER TABLE metricas_post ADD COLUMN taxa_pulo REAL;
  ALTER TABLE metricas_post ADD COLUMN navegacao TEXT;
  ALTER TABLE metricas_post ADD COLUMN atividade_perfil TEXT;

  ALTER TABLE metricas_conta ADD COLUMN contas_engajadas INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN interacoes INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN curtidas INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN comentarios INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN compartilhamentos INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN salvamentos INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN respostas INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN reposts INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN novos_seguidores INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN deixaram_de_seguir INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN saldo_seguidores INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN alcance_seguidores INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN alcance_nao_seguidores INTEGER;
  ALTER TABLE metricas_conta ADD COLUMN views_por_formato TEXT;
  ALTER TABLE metricas_conta ADD COLUMN interacoes_por_formato TEXT;
  ALTER TABLE metricas_conta ADD COLUMN cliques_por_botao TEXT;`,
  // v0.4: fluxo dos agentes (pauta esperando arte, pedido de ajuste com motivo).
  `ALTER TABLE posts ADD COLUMN briefing TEXT;
  ALTER TABLE posts ADD COLUMN motivo_ajuste TEXT;
  ALTER TABLE posts ADD COLUMN ajustes INTEGER NOT NULL DEFAULT 0;`,
  // v0.5: artes em camadas montadas pelo painel (motor de arte), para editar e desenhar de novo.
  `CREATE TABLE artes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER REFERENCES posts(id) ON DELETE SET NULL,
    formato TEXT NOT NULL,
    pedido TEXT NOT NULL,
    midia_ids TEXT NOT NULL,
    criado_por TEXT NOT NULL,
    criado_em TEXT NOT NULL
  );
  CREATE INDEX artes_post ON artes(post_id);`,
  // v0.7: várias contas do Instagram no mesmo painel (só o banco da conta principal usa esta tabela).
  `CREATE TABLE contas (
    slug TEXT PRIMARY KEY,
    usuario TEXT NOT NULL,
    ig_user_id TEXT NOT NULL,
    ig_token TEXT NOT NULL,
    criado_em TEXT NOT NULL
  );`,
];

export class Banco {
  db: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'social.sqlite'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    this.migrar();
  }

  private migrar(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS _migracoes (versao INTEGER PRIMARY KEY, aplicada_em TEXT NOT NULL)');
    const linha = this.db.prepare('SELECT MAX(versao) AS v FROM _migracoes').get() as { v: number | null };
    const atual = linha.v ?? 0;
    if (atual >= MIGRACOES.length) return;
    // Refazer tabelas exige as chaves estrangeiras desligadas (fora da transação).
    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.aplicar(atual);
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
  }

  private aplicar(atual: number): void {
    for (let i = atual; i < MIGRACOES.length; i++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRACOES[i]);
        this.db.prepare('INSERT INTO _migracoes (versao, aplicada_em) VALUES (?, ?)').run(i + 1, agoraIso());
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  transacao<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  log(quem: string, acao: string, postId: number | null, detalhes?: unknown): void {
    this.db.prepare('INSERT INTO log_acoes (quando, quem, acao, post_id, detalhes) VALUES (?, ?, ?, ?, ?)')
      .run(agoraIso(), quem, acao, postId, detalhes === undefined ? null : JSON.stringify(detalhes));
  }

  getConfig(chave: string): string | null {
    const r = this.db.prepare('SELECT valor FROM config WHERE chave = ?').get(chave) as { valor: string } | undefined;
    return r?.valor ?? null;
  }

  setConfig(chave: string, valor: string | null): void {
    this.db.prepare('INSERT INTO config (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor')
      .run(chave, valor);
  }

  // ---------- posts ----------
  post(id: number): Post | undefined {
    return this.db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as Post | undefined;
  }

  listarPosts(filtro: { status?: StatusPost[]; de?: string; ate?: string; limite?: number } = {}): Post[] {
    const cond: string[] = [];
    const args: (string | number)[] = [];
    if (filtro.status?.length) {
      cond.push(`status IN (${filtro.status.map(() => '?').join(',')})`);
      args.push(...filtro.status);
    }
    if (filtro.de) { cond.push('COALESCE(agendado_para, criado_em) >= ?'); args.push(filtro.de); }
    if (filtro.ate) { cond.push('COALESCE(agendado_para, criado_em) < ?'); args.push(filtro.ate); }
    const where = cond.length ? `WHERE ${cond.join(' AND ')}` : '';
    args.push(filtro.limite ?? 200);
    return this.db.prepare(`SELECT * FROM posts ${where} ORDER BY agendado_para IS NULL, agendado_para, id LIMIT ?`)
      .all(...args) as Post[];
  }

  criarPost(dados: { tipo: TipoPost; legenda: string; agendado_para: string | null; status: StatusPost; criado_por: Origem; observacao?: string | null }): number {
    const agora = agoraIso();
    const r = this.db.prepare(`INSERT INTO posts (tipo, legenda, agendado_para, status, criado_por, observacao, criado_em, atualizado_em)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(dados.tipo, dados.legenda, dados.agendado_para, dados.status, dados.criado_por, dados.observacao ?? null, agora, agora);
    return Number(r.lastInsertRowid);
  }

  atualizarPost(id: number, campos: Partial<Omit<Post, 'id' | 'criado_em'>>): void {
    const chaves = Object.keys(campos) as (keyof typeof campos)[];
    if (!chaves.length) return;
    const sets = chaves.map((k) => `${k} = ?`).join(', ');
    const valores = chaves.map((k) => (campos[k] ?? null) as string | number | null);
    this.db.prepare(`UPDATE posts SET ${sets}, atualizado_em = ? WHERE id = ?`).run(...valores, agoraIso(), id);
  }

  // ---------- artes (motor de arte) ----------
  criarArte(dados: { post_id: number | null; formato: string; pedido: unknown; midia_ids: number[]; criado_por: string }): number {
    const r = this.db.prepare('INSERT INTO artes (post_id, formato, pedido, midia_ids, criado_por, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
      .run(dados.post_id, dados.formato, JSON.stringify(dados.pedido), JSON.stringify(dados.midia_ids), dados.criado_por, agoraIso());
    return Number(r.lastInsertRowid);
  }

  arte(id: number): { id: number; post_id: number | null; formato: string; pedido: any; midia_ids: number[]; criado_por: string; criado_em: string } | undefined {
    const l = this.db.prepare('SELECT * FROM artes WHERE id = ?').get(id) as any;
    return l ? { ...l, pedido: JSON.parse(l.pedido), midia_ids: JSON.parse(l.midia_ids) } : undefined;
  }

  arteDoPost(postId: number): ReturnType<Banco['arte']> {
    const l = this.db.prepare('SELECT id FROM artes WHERE post_id = ? ORDER BY id DESC LIMIT 1').get(postId) as { id: number } | undefined;
    return l ? this.arte(l.id) : undefined;
  }

  // ---------- mídias ----------
  midia(id: number): Midia | undefined {
    return this.db.prepare('SELECT * FROM midias WHERE id = ?').get(id) as Midia | undefined;
  }

  midiaPorArquivo(arquivo: string): Midia | undefined {
    return this.db.prepare('SELECT * FROM midias WHERE arquivo = ?').get(arquivo) as Midia | undefined;
  }

  midiasDoPost(postId: number): Midia[] {
    return this.db.prepare('SELECT * FROM midias WHERE post_id = ? ORDER BY ordem, id').all(postId) as Midia[];
  }

  criarMidia(dados: { arquivo: string; tipo: 'imagem' | 'video'; largura: number | null; altura: number | null; finalidade?: 'feed' | 'capa' | 'story'; miniatura?: string | null; drive_file_id?: string | null; drive_link?: string | null; nome_original?: string | null }): number {
    const r = this.db.prepare(`INSERT INTO midias (arquivo, tipo, largura, altura, criado_em, finalidade, miniatura, drive_file_id, drive_link, nome_original)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(dados.arquivo, dados.tipo, dados.largura, dados.altura, agoraIso(), dados.finalidade ?? 'feed', dados.miniatura ?? null,
        dados.drive_file_id ?? null, dados.drive_link ?? null, dados.nome_original ?? null);
    return Number(r.lastInsertRowid);
  }

  atualizarMidia(id: number, campos: Partial<Omit<Midia, 'id' | 'criado_em'>>): void {
    const chaves = Object.keys(campos) as (keyof typeof campos)[];
    if (!chaves.length) return;
    const valores = chaves.map((k) => (campos[k] ?? null) as string | number | null);
    this.db.prepare(`UPDATE midias SET ${chaves.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...valores, id);
  }

  // Define as mídias de um post na ordem dada (as que saírem ficam soltas).
  definirMidiasDoPost(postId: number, ids: number[]): void {
    this.db.prepare('UPDATE midias SET post_id = NULL WHERE post_id = ?').run(postId);
    const st = this.db.prepare('UPDATE midias SET post_id = ?, ordem = ? WHERE id = ?');
    ids.forEach((id, i) => st.run(postId, i, id));
  }

  // ---------- métricas ----------
  private upsert(tabela: string, chaves: string[], dados: Record<string, unknown>): void {
    const cols = Object.keys(dados).filter((k) => dados[k] !== undefined);
    const valores = cols.map((k) => {
      const v = dados[k];
      if (v === null || typeof v === 'number' || typeof v === 'string') return v;
      return JSON.stringify(v);
    }) as (string | number | null)[];
    const atualizar = cols.filter((c) => !chaves.includes(c)).map((c) => `${c} = excluded.${c}`).join(', ');
    this.db.prepare(`INSERT INTO ${tabela} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})
      ON CONFLICT(${chaves.join(', ')}) DO ${atualizar ? `UPDATE SET ${atualizar}` : 'NOTHING'}`).run(...valores);
  }

  salvarMetricaPost(m: { ig_media_id: string; data: string } & Record<string, unknown>): void {
    this.upsert('metricas_post', ['ig_media_id', 'data'], m);
  }

  salvarMetricaConta(m: { data: string } & Record<string, unknown>): void {
    this.upsert('metricas_conta', ['data'], m);
  }

  // Última leitura de métricas de cada post publicado, com os dados do post.
  metricasPosts(desdeIso: string | null, limite = 60) {
    return this.db.prepare(`
      SELECT p.id, p.tipo, p.legenda, p.publicado_em, p.permalink, p.ig_media_id, p.origem_post_id,
             m.data AS medido_em, m.visualizacoes, m.alcance, m.curtidas, m.comentarios, m.salvamentos, m.compartilhamentos,
             m.interacoes, m.reposts, m.seguiram, m.visitas_perfil, m.respostas, m.tempo_medio_ms, m.tempo_total_ms,
             m.taxa_pulo, m.navegacao, m.atividade_perfil
      FROM posts p
      LEFT JOIN metricas_post m ON m.ig_media_id = p.ig_media_id
        AND m.data = (SELECT MAX(data) FROM metricas_post WHERE ig_media_id = p.ig_media_id)
      WHERE p.status = 'publicado' AND (? IS NULL OR p.publicado_em >= ?)
      ORDER BY p.publicado_em DESC LIMIT ?`).all(desdeIso, desdeIso, limite) as Record<string, unknown>[];
  }

  metricasConta(desdeData: string | null) {
    return this.db.prepare('SELECT * FROM metricas_conta WHERE (? IS NULL OR data >= ?) ORDER BY data DESC')
      .all(desdeData, desdeData) as Record<string, unknown>[];
  }

  metricasContaEntre(de: string, ate: string) {
    return this.db.prepare('SELECT * FROM metricas_conta WHERE data >= ? AND data <= ? ORDER BY data')
      .all(de, ate) as Record<string, unknown>[];
  }
}
