// Publica no Instagram os posts aprovados cujo horário já chegou.
import type { Banco, Post, Midia } from './db.ts';
import type { Midias } from './midias.ts';
import { Graph, ErroGraph } from './graph.ts';
import { agoraIso, dormir } from './util.ts';

export type OpcoesPublicador = {
  igUserId: string;
  tentativasMax: number;
  esperaStatusMs?: number;      // intervalo entre consultas do status do contêiner
  limiteImagemMs?: number;
  limiteVideoMs?: number;
  avisar?: (texto: string) => void;
};

export class Publicador {
  banco: Banco;
  midias: Midias;
  graph: Graph;
  op: Required<OpcoesPublicador>;
  ocupado = false;
  proximaTentativa = new Map<number, number>();

  constructor(banco: Banco, midias: Midias, graph: Graph, op: OpcoesPublicador) {
    this.banco = banco;
    this.midias = midias;
    this.graph = graph;
    this.op = { esperaStatusMs: 3000, limiteImagemMs: 120_000, limiteVideoMs: 600_000, avisar: () => {}, ...op };
  }

  // Posts que ficaram em "publicando" porque o processo caiu no meio.
  async recuperar(): Promise<void> {
    const presos = this.banco.listarPosts({ status: ['publicando'] });
    for (const p of presos) {
      if (p.ig_container_id) {
        try {
          const st = await this.graph.get(p.ig_container_id, { fields: 'status_code' });
          if (st.status_code === 'PUBLISHED') {
            this.banco.atualizarPost(p.id, { status: 'erro', erro: 'O serviço reiniciou durante a publicação e o post pode já estar no Instagram. Confira antes de tentar de novo.' });
            this.banco.log('sistema', 'recuperar_possivel_publicado', p.id);
            continue;
          }
        } catch { /* segue para devolver à fila */ }
      }
      this.banco.atualizarPost(p.id, { status: 'aprovado', ig_container_id: null });
      this.banco.log('sistema', 'recuperar_volta_fila', p.id);
    }
  }

  // Uma rodada: publica, um por vez, tudo que está aprovado e vencido.
  async rodar(): Promise<number> {
    if (this.ocupado) return 0;
    this.ocupado = true;
    let publicados = 0;
    try {
      const agora = agoraIso();
      const vencidos = this.banco.listarPosts({ status: ['aprovado'] })
        .filter((p) => p.agendado_para && p.agendado_para <= agora)
        .filter((p) => (this.proximaTentativa.get(p.id) ?? 0) <= Date.now());
      for (const p of vencidos) {
        const ok = await this.publicarUm(p);
        if (ok) publicados++;
      }
    } finally {
      this.ocupado = false;
    }
    return publicados;
  }

  private reservar(id: number): boolean {
    const r = this.banco.db.prepare("UPDATE posts SET status = 'publicando', atualizado_em = ? WHERE id = ? AND status = 'aprovado'")
      .run(agoraIso(), id);
    return Number(r.changes) === 1;
  }

  async publicarUm(post: Post): Promise<boolean> {
    if (!this.reservar(post.id)) return false;
    const midias = this.banco.midiasDoPost(post.id);
    try {
      validar(post, midias);
      const containerId = await this.criarConteiner(post, midias);
      this.banco.atualizarPost(post.id, { ig_container_id: containerId });
      await this.esperarPronto(containerId, midias.some((m) => m.tipo === 'video'));
      const pub = await this.graph.post(`${this.op.igUserId}/media_publish`, { creation_id: containerId });
      let permalink: string | null = null;
      try {
        const info = await this.graph.get(pub.id, { fields: 'permalink' });
        permalink = info.permalink ?? null;
      } catch { /* o link é só informativo */ }
      this.banco.atualizarPost(post.id, {
        status: 'publicado', ig_media_id: pub.id, permalink, erro: null, publicado_em: agoraIso(),
      });
      this.banco.log('sistema', 'publicado', post.id, { ig_media_id: pub.id });
      this.proximaTentativa.delete(post.id);
      if (post.compartilhar_story === 1 && post.tipo !== 'story') await this.agendarStoryDoPost(post, midias);
      if (post.compartilhar_story === 2 && post.tipo !== 'story') {
        this.op.avisar(`Social @deliveryzim: o post #${post.id} acabou de sair.${permalink ? `\n${permalink}` : ''}\nPara compartilhar nos stories: abra o link no app do Instagram, toque no avião de papel e em "Adicionar ao story".`);
      }
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const tentativas = post.tentativas + 1;
      const definitivo = e instanceof ErroValidacao || (e instanceof ErroGraph && e.definitivo);
      if (definitivo || tentativas >= this.op.tentativasMax) {
        this.banco.atualizarPost(post.id, { status: 'erro', erro: msg, tentativas, ig_container_id: null });
        this.banco.log('sistema', 'erro_publicacao', post.id, { msg, tentativas });
        this.op.avisar(`Social @deliveryzim: o post #${post.id} não foi publicado.\nMotivo: ${msg.slice(0, 300)}\nVeja no painel: /posts/${post.id}`);
      } else {
        this.banco.atualizarPost(post.id, { status: 'aprovado', erro: msg, tentativas, ig_container_id: null });
        this.proximaTentativa.set(post.id, Date.now() + tentativas * 5 * 60_000);
        this.banco.log('sistema', 'falha_tentara_de_novo', post.id, { msg, tentativas });
      }
      return false;
    }
  }

  private async criarConteiner(post: Post, midias: Midia[]): Promise<string> {
    const ig = this.op.igUserId;
    const url = (m: Midia) => this.midias.urlPublica(m.arquivo);
    if (post.tipo === 'imagem') {
      const r = await this.graph.post(`${ig}/media`, { image_url: url(midias[0]), caption: post.legenda });
      return r.id;
    }
    if (post.tipo === 'story') {
      const m = midias[0];
      if (m.tipo === 'video') {
        const r = await this.graph.post(`${ig}/media`, { media_type: 'STORIES', video_url: url(m) });
        return r.id;
      }
      // Imagem fora do formato vertical vai montada sobre o fundo da marca.
      const proporcao = m.largura && m.altura ? m.largura / m.altura : 0.5625;
      const imagem = proporcao > 0.5 && proporcao < 0.62 ? m : this.banco.midia((await this.midias.montarStory(m)).id) as Midia;
      const r = await this.graph.post(`${ig}/media`, { media_type: 'STORIES', image_url: url(imagem) });
      return r.id;
    }
    if (post.tipo === 'reels') {
      const capa = post.capa_midia_id ? this.banco.midia(post.capa_midia_id) : undefined;
      const r = await this.graph.post(`${ig}/media`, {
        media_type: 'REELS', video_url: url(midias[0]), caption: post.legenda, share_to_feed: true,
        cover_url: capa ? url(capa) : undefined,
        thumb_offset: !capa && post.thumb_offset_ms ? Math.max(0, Math.round(post.thumb_offset_ms)) : undefined,
      });
      return r.id;
    }
    // Carrossel: um contêiner por item, depois o contêiner do carrossel.
    const filhos: string[] = [];
    for (const m of midias) {
      const params = m.tipo === 'video'
        ? { media_type: 'VIDEO', video_url: url(m), is_carousel_item: true }
        : { image_url: url(m), is_carousel_item: true };
      const r = await this.graph.post(`${ig}/media`, params);
      filhos.push(r.id);
    }
    for (const [i, f] of filhos.entries()) {
      if (midias[i].tipo === 'video') await this.esperarPronto(f, true);
    }
    const r = await this.graph.post(`${ig}/media`, { media_type: 'CAROUSEL', children: filhos.join(','), caption: post.legenda });
    return r.id;
  }

  // Depois de publicar no feed: cria um story aprovado com a mesma mídia, para sair logo em seguida.
  private async agendarStoryDoPost(post: Post, midias: Midia[]): Promise<void> {
    try {
      const imagem = midias.find((m) => m.tipo === 'imagem');
      let midiaId: number;
      if (post.tipo === 'reels' || !imagem) {
        const video = midias.find((m) => m.tipo === 'video') as Midia;
        midiaId = this.midias.duplicar(video, 'story');
      } else {
        midiaId = (await this.midias.montarStory(imagem)).id;
      }
      const storyId = this.banco.criarPost({
        tipo: 'story', legenda: '', agendado_para: agoraIso(), status: 'aprovado', criado_por: 'sistema',
        observacao: `Stories do post #${post.id}`,
      });
      this.banco.definirMidiasDoPost(storyId, [midiaId]);
      this.banco.atualizarPost(storyId, { origem_post_id: post.id });
      this.banco.atualizarPost(post.id, { story_post_id: storyId });
      this.banco.log('sistema', 'story_do_post', post.id, { story_post_id: storyId });
    } catch (e) {
      this.banco.log('sistema', 'falha_story_do_post', post.id, { msg: e instanceof Error ? e.message : String(e) });
    }
  }

  private async esperarPronto(containerId: string, video: boolean): Promise<void> {
    const limite = Date.now() + (video ? this.op.limiteVideoMs : this.op.limiteImagemMs);
    while (true) {
      const st = await this.graph.get(containerId, { fields: 'status_code,status' });
      if (st.status_code === 'FINISHED') return;
      if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
        throw new Error(`A Meta recusou a mídia (${st.status_code}${st.status ? `: ${st.status}` : ''}).`);
      }
      if (Date.now() > limite) throw new Error('A Meta demorou demais para processar a mídia.');
      await dormir(this.op.esperaStatusMs);
    }
  }
}

export class ErroValidacao extends Error {}

export function validar(post: Post, midias: Midia[]): void {
  if (post.legenda.length > 2200) throw new ErroValidacao('Legenda com mais de 2.200 caracteres.');
  const hashtags = (post.legenda.match(/#[\p{L}\p{N}_]+/gu) || []).length;
  if (hashtags > 30) throw new ErroValidacao('Legenda com mais de 30 hashtags.');
  if (post.tipo === 'story') {
    if (midias.length !== 1) throw new ErroValidacao('Stories leva exatamente 1 imagem ou 1 vídeo.');
    return;
  }
  for (const m of midias) {
    if (m.tipo !== 'imagem' || !m.largura || !m.altura) continue;
    const proporcao = m.largura / m.altura;
    if (proporcao < 0.8 - 0.01 || proporcao > 1.91 + 0.01) {
      throw new ErroValidacao(`A imagem ${m.largura}x${m.altura} não cabe no feed (aceita de 4:5 a 1,91:1). Recorte para 1080x1350 ou publique como stories.`);
    }
  }
  if (post.tipo === 'imagem') {
    if (midias.length !== 1 || midias[0].tipo !== 'imagem') throw new ErroValidacao('Post de imagem precisa de exatamente 1 imagem.');
  } else if (post.tipo === 'reels') {
    if (midias.length !== 1 || midias[0].tipo !== 'video') throw new ErroValidacao('Reels precisa de exatamente 1 vídeo.');
  } else if (midias.length < 2 || midias.length > 10) {
    throw new ErroValidacao('Carrossel precisa de 2 a 10 mídias.');
  }
}
