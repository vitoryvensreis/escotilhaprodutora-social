// Regras da fila de posts, usadas pelo painel e pelo MCP.
import type { Banco, Post, Midia, TipoPost, Origem, StatusPost } from './db.ts';
import type { Midias } from './midias.ts';
import { validar, ErroValidacao } from './publicador.ts';
import { partesNoFuso, deInputLocal } from './util.ts';

export class ErroRegra extends Error {}

const EDITAVEIS: StatusPost[] = ['rascunho', 'aguardando_aprovacao', 'aprovado', 'erro'];
const TIPOS: TipoPost[] = ['imagem', 'carrossel', 'reels'];

export type PostCompleto = Post & { midias: (Midia & { url: string })[] };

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

  completo(p: Post): PostCompleto {
    return { ...p, midias: this.banco.midiasDoPost(p.id).map((m) => ({ ...m, url: this.midias.urlPublica(m.arquivo) })) };
  }

  obter(id: number): PostCompleto {
    const p = this.banco.post(id);
    if (!p) throw new ErroRegra(`Post ${id} não encontrado.`);
    return this.completo(p);
  }

  private conferirMidias(ids: number[], postId: number | null): void {
    for (const id of ids) {
      const m = this.banco.midia(id);
      if (!m) throw new ErroRegra(`Mídia ${id} não encontrada.`);
      if (m.post_id !== null && m.post_id !== postId) throw new ErroRegra(`Mídia ${id} já pertence ao post ${m.post_id}.`);
    }
    if (new Set(ids).size !== ids.length) throw new ErroRegra('A mesma mídia aparece mais de uma vez.');
  }

  private conferirData(iso: string | null): void {
    if (iso && new Date(iso).getTime() < Date.now() - 60_000) throw new ErroRegra('A data e hora do post já passou.');
  }

  criar(dados: { tipo: string; legenda: string; agendado_para: string | null; midia_ids: number[]; observacao?: string | null }, origem: Origem): PostCompleto {
    if (!TIPOS.includes(dados.tipo as TipoPost)) throw new ErroRegra('Tipo deve ser imagem, carrossel ou reels.');
    this.conferirData(dados.agendado_para);
    this.conferirMidias(dados.midia_ids, null);
    // Quem vem do painel cria rascunho; IA sempre manda para aprovação.
    const status: StatusPost = origem === 'painel' ? 'rascunho' : 'aguardando_aprovacao';
    const id = this.banco.transacao(() => {
      const novo = this.banco.criarPost({
        tipo: dados.tipo as TipoPost, legenda: dados.legenda ?? '', agendado_para: dados.agendado_para,
        status, criado_por: origem, observacao: dados.observacao ?? null,
      });
      this.banco.definirMidiasDoPost(novo, dados.midia_ids);
      return novo;
    });
    this.banco.log(origem, 'criar', id);
    return this.obter(id);
  }

  editar(id: number, dados: { tipo?: string; legenda?: string; agendado_para?: string | null; midia_ids?: number[]; observacao?: string | null }, origem: Origem): PostCompleto {
    const p = this.banco.post(id);
    if (!p) throw new ErroRegra(`Post ${id} não encontrado.`);
    if (!EDITAVEIS.includes(p.status)) throw new ErroRegra(`Post com status "${p.status}" não pode ser editado.`);
    if (dados.tipo !== undefined && !TIPOS.includes(dados.tipo as TipoPost)) throw new ErroRegra('Tipo deve ser imagem, carrossel ou reels.');
    if (dados.agendado_para !== undefined) this.conferirData(dados.agendado_para);
    if (dados.midia_ids) this.conferirMidias(dados.midia_ids, id);
    const campos: Partial<Post> = {};
    if (dados.tipo !== undefined) campos.tipo = dados.tipo as TipoPost;
    if (dados.legenda !== undefined) campos.legenda = dados.legenda;
    if (dados.agendado_para !== undefined) campos.agendado_para = dados.agendado_para;
    if (dados.observacao !== undefined) campos.observacao = dados.observacao;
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

  // Horários padrão dos próximos N dias que ainda não têm post ativo.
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
      for (const h of this.horariosPadrao) {
        const [ds, hh, mm] = h.split(':');
        if (Number(ds) !== p.diaSemana) continue;
        const iso = deInputLocal(`${p.ano}-${p.mes}-${p.dia}T${hh.padStart(2, '0')}:${(mm ?? '00').padStart(2, '0')}`, this.fuso);
        if (!iso || new Date(iso).getTime() < agora + 30 * 60_000) continue;
        if (!ocupados.has(this.chaveDia(iso))) livres.push(iso);
      }
    }
    return livres;
  }

  private chaveDia(iso: string): string {
    const p = partesNoFuso(new Date(iso), this.fuso);
    return `${p.ano}-${p.mes}-${p.dia}`;
  }
}
