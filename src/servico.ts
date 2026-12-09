// Regras da fila de posts, usadas pelo painel e pelo MCP.
import type { Banco, Post, Midia, TipoPost, Origem, StatusPost } from './db.ts';
import type { Midias } from './midias.ts';
import { horariosAtivos } from './horarios.ts';
import { validar, ErroValidacao } from './publicador.ts';
import { partesNoFuso, deInputLocal } from './util.ts';

export class ErroRegra extends Error {}

const EDITAVEIS: StatusPost[] = ['rascunho', 'aguardando_aprovacao', 'aprovado', 'erro'];
const TIPOS: TipoPost[] = ['imagem', 'carrossel', 'reels', 'story'];

export type MidiaVisivel = Midia & { url: string; url_miniatura: string | null };
export type PostCompleto = Post & { midias: MidiaVisivel[]; capa: MidiaVisivel | null };

export type DadosPost = {
  tipo?: string | null;
  legenda?: string;
  agendado_para?: string | null;
  midia_ids?: number[];
  observacao?: string | null;
  capa_midia_id?: number | null;
  thumb_offset_ms?: number | null;
  formato?: 'feed' | 'story' | null;     // 1 mídia: feed (post/reels) ou stories
  compartilhar_story?: boolean | number;  // 0 não; 1 story automático com a mídia; 2 lembrete para compartilhar o post
};

// true (MCP) = story automático (1); 2 = lembrete no WhatsApp para compartilhar o próprio post.
function modoStory(v: boolean | number | undefined | null): number {
  if (v === 2) return 2;
  return v ? 1 : 0;
}

// 1 vídeo = reels, 1 imagem = post, 2 ou mais = carrossel. Com formato "story", 1 mídia vira stories.
export function tipoAutomatico(midias: Pick<Midia, 'tipo'>[], formato?: 'feed' | 'story' | null): TipoPost | null {
  if (midias.length === 0) return formato === 'story' ? 'story' : null;
  if (formato === 'story') {
    if (midias.length > 1) throw new ErroRegra('Stories leva 1 imagem ou 1 vídeo. Com 2 ou mais mídias, vira carrossel.');
    return 'story';
  }
  if (midias.length === 1) return midias[0].tipo === 'video' ? 'reels' : 'imagem';
  return 'carrossel';
}

export class Servico {
  banco: Banco;
  midias: Midias;
  fuso: string;
  horariosPadrao: string[];

  constructor(banco: Banco, midias: Midias, fuso: string, horariosPadrao: string[]) {
    this.banco = banco;
    this.midias = midias;
    this.fuso = fuso;
    this.horariosPadrao = horariosPadrao;
  }

  visivel(m: Midia): MidiaVisivel {
    return { ...m, url: this.midias.urlPublica(m.arquivo), url_miniatura: this.midias.urlMiniatura(m) };
  }

  completo(p: Post): PostCompleto {
    const capa = p.capa_midia_id ? this.banco.midia(p.capa_midia_id) : undefined;
    return { ...p, midias: this.banco.midiasDoPost(p.id).map((m) => this.visivel(m)), capa: capa ? this.visivel(capa) : null };
  }

  obter(id: number): PostCompleto {
    const p = this.banco.post(id);
    if (!p) throw new ErroRegra(`Post ${id} não encontrado.`);
    return this.completo(p);
  }

  private conferirMidias(ids: number[], postId: number | null): Midia[] {
    if (new Set(ids).size !== ids.length) throw new ErroRegra('A mesma mídia aparece mais de uma vez.');
    if (ids.length > 10) throw new ErroRegra('No máximo 10 mídias por post.');
    return ids.map((id) => {
      const m = this.banco.midia(id);
      if (!m) throw new ErroRegra(`Mídia ${id} não encontrada.`);
      if (m.post_id !== null && m.post_id !== postId) throw new ErroRegra(`Mídia ${id} já pertence ao post ${m.post_id}.`);
      if (m.finalidade === 'capa') throw new ErroRegra(`Mídia ${id} foi enviada como capa; use-a em capa_midia_id.`);
      return m;
    });
  }

  private conferirCapa(id: number | null | undefined): void {
    if (id === null || id === undefined) return;
    const m = this.banco.midia(id);
    if (!m) throw new ErroRegra(`Capa ${id} não encontrada.`);
    if (m.tipo !== 'imagem') throw new ErroRegra('A capa precisa ser uma imagem.');
  }

  private conferirData(iso: string | null | undefined): void {
    if (iso && new Date(iso).getTime() < Date.now() - 60_000) throw new ErroRegra('A data e hora do post já passou.');
  }

  private resolverTipo(pedido: string | null | undefined, midias: Midia[], formato?: 'feed' | 'story' | null, atual?: TipoPost): TipoPost {
    if (pedido && pedido !== 'auto') {
      if (!TIPOS.includes(pedido as TipoPost)) throw new ErroRegra('Tipo deve ser imagem, carrossel, reels ou story.');
      if (pedido === 'story' && midias.length > 1) throw new ErroRegra('Stories leva 1 imagem ou 1 vídeo.');
      return pedido as TipoPost;
    }
    if (!formato && atual === 'story' && midias.length <= 1) formato = 'story';
    return tipoAutomatico(midias, formato) ?? atual ?? 'imagem';
  }

  criar(dados: DadosPost, origem: Origem): PostCompleto {
    const ids = dados.midia_ids ?? [];
    const midias = this.conferirMidias(ids, null);
    this.conferirData(dados.agendado_para);
    this.conferirCapa(dados.capa_midia_id);
    const tipo = this.resolverTipo(dados.tipo, midias, dados.formato);
    // Quem vem do painel cria rascunho; IA sempre manda para aprovação.
    const status: StatusPost = origem === 'painel' ? 'rascunho' : 'aguardando_aprovacao';
    const id = this.banco.transacao(() => {
      const novo = this.banco.criarPost({
        tipo, legenda: dados.legenda ?? '', agendado_para: dados.agendado_para ?? null,
        status, criado_por: origem, observacao: dados.observacao ?? null,
      });
      this.banco.definirMidiasDoPost(novo, ids);
      this.banco.atualizarPost(novo, {
        capa_midia_id: tipo === 'reels' ? dados.capa_midia_id ?? null : null,
        thumb_offset_ms: tipo === 'reels' ? dados.thumb_offset_ms ?? null : null,
        compartilhar_story: tipo !== 'story' ? modoStory(dados.compartilhar_story) : 0,
      });
      return novo;
    });
    this.banco.log(origem, 'criar', id);
    return this.obter(id);
  }

  editar(id: number, dados: DadosPost, origem: Origem): PostCompleto {
    const p = this.banco.post(id);
    if (!p) throw new ErroRegra(`Post ${id} não encontrado.`);
    if (!EDITAVEIS.includes(p.status)) throw new ErroRegra(`Post com status "${p.status}" não pode ser editado.`);
    const midias = dados.midia_ids ? this.conferirMidias(dados.midia_ids, id) : this.banco.midiasDoPost(id);
    if (dados.agendado_para !== undefined) this.conferirData(dados.agendado_para);
    if (dados.capa_midia_id !== undefined) this.conferirCapa(dados.capa_midia_id);
    const campos: Partial<Post> = {};
    if (dados.tipo !== undefined || dados.midia_ids || dados.formato) campos.tipo = this.resolverTipo(dados.tipo, midias, dados.formato, p.tipo);
    const tipoFinal = campos.tipo ?? p.tipo;
    if (dados.compartilhar_story !== undefined) campos.compartilhar_story = modoStory(dados.compartilhar_story);
    if (tipoFinal === 'story') campos.compartilhar_story = 0;
    if (dados.legenda !== undefined) campos.legenda = dados.legenda;
    if (dados.agendado_para !== undefined) campos.agendado_para = dados.agendado_para;
    if (dados.observacao !== undefined) campos.observacao = dados.observacao;
    if (dados.capa_midia_id !== undefined) campos.capa_midia_id = dados.capa_midia_id;
    if (dados.thumb_offset_ms !== undefined) campos.thumb_offset_ms = dados.thumb_offset_ms;
    // Alteração feita por IA em post aprovado volta para aprovação.
    if (origem !== 'painel' && (p.status === 'aprovado' || p.status === 'erro')) campos.status = 'aguardando_aprovacao';
    if (p.status === 'erro' && origem === 'painel') { campos.status = 'rascunho'; campos.erro = null; campos.tentativas = 0; }
    this.banco.transacao(() => {
      this.banco.atualizarPost(id, campos);
      if (dados.midia_ids) this.banco.definirMidiasDoPost(id, dados.midia_ids);
    });
    this.banco.log(origem, 'editar', id, Object.keys(dados));
    return this.obter(id);
  }

  // Só o painel aprova.
  aprovar(id: number): PostCompleto {
    const p = this.obter(id);
    if (!['rascunho', 'aguardando_aprovacao', 'erro'].includes(p.status)) throw new ErroRegra(`Post com status "${p.status}" não pode ser aprovado.`);
    if (!p.agendado_para) throw new ErroRegra('Defina a data e hora antes de aprovar.');
    try { validar(p, p.midias); } catch (e) {
      if (e instanceof ErroValidacao) throw new ErroRegra(e.message);
      throw e;
    }
    if (new Date(p.agendado_para).getTime() < Date.now() - 60_000) throw new ErroRegra('A data e hora do post já passou. Escolha outro horário.');
    this.banco.atualizarPost(id, { status: 'aprovado', erro: null, tentativas: 0 });
    this.banco.log('painel', 'aprovar', id);
    return this.obter(id);
  }

  devolver(id: number, motivo: string): PostCompleto {
    const p = this.obter(id);
    if (!['aguardando_aprovacao', 'aprovado'].includes(p.status)) throw new ErroRegra('Só posts aguardando ou aprovados podem voltar para ajuste.');
    this.banco.atualizarPost(id, { status: 'rascunho', observacao: motivo || p.observacao });
    this.banco.log('painel', 'devolver', id, { motivo });
    return this.obter(id);
  }

  cancelar(id: number, origem: Origem): PostCompleto {
    const p = this.obter(id);
    if (!EDITAVEIS.includes(p.status)) throw new ErroRegra(`Post com status "${p.status}" não pode ser cancelado.`);
    this.banco.atualizarPost(id, { status: 'cancelado' });
    this.banco.log(origem, 'cancelar', id);
    return this.obter(id);
  }

  // Horários em uso (definidos pelas métricas ou o padrão do .env) dos próximos N dias que ainda não têm post ativo.
  horariosLivres(dias = 7): string[] {
    const ocupados = new Set(
      this.banco.listarPosts({ status: ['rascunho', 'aguardando_aprovacao', 'aprovado', 'publicando'] })
        .map((p) => p.agendado_para ? this.chaveDia(p.agendado_para) : '').filter(Boolean),
    );
    const livres: string[] = [];
    const agora = Date.now();
    for (let d = 0; d <= dias; d++) {
      const dia = new Date(agora + d * 86400_000);
      const p = partesNoFuso(dia, this.fuso);
      for (const h of horariosAtivos(this.banco, this.horariosPadrao).horarios) {
        const [ds, hh, mm] = h.split(':');
        if (Number(ds) !== p.diaSemana) continue;
        const iso = deInputLocal(`${p.ano}-${p.mes}-${p.dia}T${hh.padStart(2, '0')}:${(mm ?? '00').padStart(2, '0')}`, this.fuso);
        if (!iso || new Date(iso).getTime() < agora + 30 * 60_000) continue;
        if (!ocupados.has(this.chaveDia(iso))) livres.push(iso);
      }
    }
    return livres;
  }

  chaveDia(iso: string): string {
    const p = partesNoFuso(new Date(iso), this.fuso);
    return `${p.ano}-${p.mes}-${p.dia}`;
  }
}
