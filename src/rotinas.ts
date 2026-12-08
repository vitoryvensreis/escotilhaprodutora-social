// Rotinas diárias: conferir o token, puxar métricas e fazer backup do banco.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Banco } from './db.ts';
import { Graph, ErroGraph } from './graph.ts';
import { agoraIso, partesNoFuso, deInputLocal } from './util.ts';

// Métricas pedidas por formato (a Meta recusa as que não se aplicam ao formato).
const METRICAS_FEED = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'reposts', 'follows', 'profile_visits'];
const METRICAS_REELS = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'reposts', 'ig_reels_avg_watch_time', 'ig_reels_video_view_total_time', 'reels_skip_rate'];
const METRICAS_STORY = ['views', 'reach', 'replies', 'shares', 'total_interactions', 'reposts', 'follows', 'profile_visits'];
const METRICAS_CONTA = ['reach', 'views', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'shares', 'saves', 'replies', 'reposts', 'profile_links_taps'];
const DEMOGRAFIA = { seguidores: 'follower_demographics', engajados: 'engaged_audience_demographics' } as const;
const QUEBRAS_DEMOGRAFIA = ['age', 'gender', 'city', 'country'];

type Quebra = Record<string, number>;

export class Rotinas {
  banco: Banco;
  graph: Graph;
  igUserId: string;
  dataDir: string;
  fuso: string;
  extras: { chave: string; hora: number; fn: () => Promise<unknown> | unknown }[] = [];

  constructor(banco: Banco, graph: Graph, igUserId: string, dataDir: string, fuso: string) {
    this.banco = banco;
    this.graph = graph;
    this.igUserId = igUserId;
    this.dataDir = dataDir;
    this.fuso = fuso;
  }

  avisar: (texto: string) => void = () => {};

  hojeLocal(): string {
    const p = partesNoFuso(new Date(), this.fuso);
    return `${p.ano}-${p.mes}-${p.dia}`;
  }

  async conferirToken(): Promise<{ ok: boolean; mensagem: string }> {
    try {
      const r = await this.graph.get(this.igUserId, { fields: 'username' });
      this.banco.setConfig('token_status', 'ok');
      this.banco.setConfig('token_conferido_em', agoraIso());
      this.banco.setConfig('token_erro', null);
      return { ok: true, mensagem: `Token válido para @${r.username}` };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (this.banco.getConfig('token_status') !== 'erro') {
        this.avisar(`Social @deliveryzim: o token da Meta parou de funcionar e os posts não vão sair até trocar.\nMotivo: ${msg.slice(0, 300)}\nTroque em Configurações no painel.`);
      }
      this.banco.setConfig('token_status', 'erro');
      this.banco.setConfig('token_conferido_em', agoraIso());
      this.banco.setConfig('token_erro', msg);
      this.banco.log('sistema', 'token_invalido', null, { msg });
      return { ok: false, mensagem: msg };
    }
  }

  // Métricas de cada post do feed publicado nos últimos 30 dias, uma leitura por dia.
  async metricasPosts(): Promise<number> {
    const desde = new Date(Date.now() - 30 * 86400_000).toISOString();
    const posts = this.banco.listarPosts({ status: ['publicado'], limite: 500 })
      .filter((p) => p.ig_media_id && p.tipo !== 'story' && (p.publicado_em ?? '') >= desde);
    let lidos = 0;
    for (const p of posts) {
      await this.lerMetricasMidia(p.ig_media_id as string, p.tipo);
      lidos++;
    }
    return lidos;
  }

  // Stories só têm métricas por 24 horas: lê cada story no ar (chamado de hora em hora).
  async metricasStories(): Promise<number> {
    const desde = new Date(Date.now() - 24 * 3600_000).toISOString();
    const stories = this.banco.listarPosts({ status: ['publicado'], limite: 500 })
      .filter((p) => p.ig_media_id && p.tipo === 'story' && (p.publicado_em ?? '') >= desde);
    for (const p of stories) await this.lerMetricasMidia(p.ig_media_id as string, 'story');
    return stories.length;
  }

  private async lerMetricasMidia(mediaId: string, tipo: string): Promise<void> {
    const lista = tipo === 'reels' ? METRICAS_REELS : tipo === 'story' ? METRICAS_STORY : METRICAS_FEED;
    const v = await this.lerInsights(mediaId, lista, {});
    const dados: Record<string, unknown> = {
      ig_media_id: mediaId,
      data: this.hojeLocal(),
      visualizacoes: v.views ?? null,
      alcance: v.reach ?? null,
      curtidas: v.likes ?? null,
      comentarios: v.comments ?? null,
      salvamentos: v.saved ?? null,
      compartilhamentos: v.shares ?? null,
      interacoes: v.total_interactions ?? null,
      reposts: v.reposts ?? null,
      seguiram: v.follows ?? null,
      visitas_perfil: v.profile_visits ?? null,
      respostas: v.replies ?? null,
      tempo_medio_ms: v.ig_reels_avg_watch_time ?? null,
      tempo_total_ms: v.ig_reels_video_view_total_time ?? null,
      taxa_pulo: v.reels_skip_rate ?? null,
    };
    if (tipo === 'story') {
      const nav = await this.lerQuebra(mediaId, 'navigation', 'story_navigation_action_type', {});
      if (Object.keys(nav).length) dados.navegacao = nav;
    }
    if (tipo !== 'reels') {
      const atividade = await this.lerQuebra(mediaId, 'profile_activity', 'action_type', {});
      if (Object.keys(atividade).length) dados.atividade_perfil = atividade;
    }
    this.banco.salvarMetricaPost(dados as { ig_media_id: string; data: string });
  }

  // Início (00:00 no fuso) de um dia AAAA-MM-DD, em segundos Unix.
  private inicioDia(dia: string): number {
    const iso = deInputLocal(`${dia}T00:00`, this.fuso) as string;
    return Math.floor(new Date(iso).getTime() / 1000);
  }

  private diaMenos(dias: number): string {
    const p = partesNoFuso(new Date(Date.now() - dias * 86400_000), this.fuso);
    return `${p.ano}-${p.mes}-${p.dia}`;
  }

  // Números da conta: perfil, dias anteriores (a Meta pode atrasar até 48h), horários e público.
  async metricasConta(): Promise<void> {
    await this.lerPerfil();
    const temHistorico = (this.banco.db.prepare('SELECT COUNT(*) AS n FROM metricas_conta WHERE alcance IS NOT NULL').get() as { n: number }).n > 5;
    const diasAtras = temHistorico ? 3 : 30;
    for (let d = diasAtras; d >= 1; d--) {
      await this.lerDiaConta(this.diaMenos(d), d <= 7);
    }
    await this.lerHorarios();
    await this.lerDemografia();
  }

  private async lerPerfil(): Promise<void> {
    try {
      const r = await this.graph.get(this.igUserId, { fields: 'username,name,biography,followers_count,follows_count,media_count,profile_picture_url,website' });
      this.banco.setConfig('perfil', JSON.stringify({ ...r, atualizado_em: agoraIso() }));
      if (typeof r.followers_count === 'number') this.banco.salvarMetricaConta({ data: this.hojeLocal(), seguidores: r.followers_count });
    } catch (e) {
      if (e instanceof ErroGraph && e.codigo === 190) throw e;
    }
  }

  private async lerDiaConta(dia: string, comQuebras: boolean): Promise<void> {
    const since = this.inicioDia(dia);
    const until = since + 86400;
    const extra = { period: 'day', metric_type: 'total_value', since, until };
    const v = await this.lerInsights(this.igUserId, METRICAS_CONTA, extra);
    const dados: Record<string, unknown> = {
      data: dia,
      alcance: v.reach ?? null,
      visualizacoes: v.views ?? null,
      contas_engajadas: v.accounts_engaged ?? null,
      interacoes: v.total_interactions ?? null,
      curtidas: v.likes ?? null,
      comentarios: v.comments ?? null,
      compartilhamentos: v.shares ?? null,
      salvamentos: v.saves ?? null,
      respostas: v.replies ?? null,
      reposts: v.reposts ?? null,
      cliques_link: v.profile_links_taps ?? null,
    };
    if (comQuebras) {
      const seg = await this.lerQuebra(this.igUserId, 'follows_and_unfollows', 'follow_type', extra);
      if (Object.keys(seg).length) {
        dados.novos_seguidores = seg.FOLLOWER ?? 0;
        dados.deixaram_de_seguir = seg.NON_FOLLOWER ?? 0;
        dados.saldo_seguidores = (seg.FOLLOWER ?? 0) - (seg.NON_FOLLOWER ?? 0);
      }
      const alc = await this.lerQuebra(this.igUserId, 'reach', 'follow_type', extra);
      if (Object.keys(alc).length) {
        dados.alcance_seguidores = alc.FOLLOWER ?? 0;
        dados.alcance_nao_seguidores = alc.NON_FOLLOWER ?? 0;
      }
      const vf = await this.lerQuebra(this.igUserId, 'views', 'media_product_type', extra);
      if (Object.keys(vf).length) dados.views_por_formato = vf;
      const ifm = await this.lerQuebra(this.igUserId, 'total_interactions', 'media_product_type', extra);
      if (Object.keys(ifm).length) dados.interacoes_por_formato = ifm;
      const cb = await this.lerQuebra(this.igUserId, 'profile_links_taps', 'contact_button_type', extra);
      if (Object.keys(cb).length) dados.cliques_por_botao = cb;
    }
    this.banco.salvarMetricaConta(dados as { data: string });
  }

  // Média de seguidores online por hora (últimos 30 dias). A Meta usa o fuso UTC-7; aqui vira Fortaleza (UTC-3).
  private async lerHorarios(): Promise<void> {
    try {
      const fim = Math.floor(Date.now() / 1000);
      const r = await this.graph.get(`${this.igUserId}/insights`, { metric: 'online_followers', period: 'lifetime', since: fim - 29 * 86400, until: fim });
      const valores: Record<string, number>[] = (r?.data?.[0]?.values ?? []).map((x: any) => x.value).filter((x: any) => x && typeof x === 'object');
      if (!valores.length) return;
      const soma = new Array(24).fill(0);
      for (const dia of valores) for (const [h, n] of Object.entries(dia)) soma[(Number(h) + 4) % 24] += Number(n) || 0;
      this.banco.setConfig('horarios_seguidores', JSON.stringify({ horas: soma.map((n) => Math.round(n / valores.length)), dias: valores.length, atualizado_em: agoraIso() }));
    } catch (e) {
      if (e instanceof ErroGraph && e.codigo === 190) throw e;
    }
  }

  // Idade, gênero, cidade e país de seguidores e de quem interagiu (só com 100+ seguidores).
  private async lerDemografia(): Promise<void> {
    const out: Record<string, Record<string, Quebra>> = {};
    for (const [nome, metrica] of Object.entries(DEMOGRAFIA)) {
      for (const q of QUEBRAS_DEMOGRAFIA) {
        const v = await this.lerQuebra(this.igUserId, metrica, q, { period: 'lifetime', metric_type: 'total_value', timeframe: 'this_month' });
        if (Object.keys(v).length) (out[nome] ??= {})[q] = v;
      }
    }
    if (Object.keys(out).length) this.banco.setConfig('demografia', JSON.stringify({ ...out, atualizado_em: agoraIso() }));
  }

  // Uma métrica com quebra (ex.: seguidores x não seguidores). Devolve {} se a Meta não tiver o dado.
  private async lerQuebra(objeto: string, metrica: string, quebra: string, extra: Record<string, string | number>): Promise<Quebra> {
    try {
      const r = await this.graph.get(`${objeto}/insights`, { metric: metrica, breakdown: quebra, ...extra });
      const out: Quebra = {};
      for (const item of r?.data ?? []) {
        for (const b of item.total_value?.breakdowns ?? []) {
          for (const res of b.results ?? []) {
            const chave = (res.dimension_values ?? []).join(' / ');
            if (typeof res.value === 'number') out[chave] = (out[chave] ?? 0) + res.value;
          }
        }
      }
      return out;
    } catch (e) {
      if (e instanceof ErroGraph && e.codigo === 190) throw e;
      return {};
    }
  }

  // Pede todas as métricas de uma vez; se a Meta recusar alguma, pede uma a uma.
  private async lerInsights(objeto: string, metricas: string[], extra: Record<string, string | number>): Promise<Record<string, number>> {
    const extrair = (corpo: any): Record<string, number> => {
      const out: Record<string, number> = {};
      for (const item of corpo?.data ?? []) {
        const valor = item.total_value?.value ?? item.values?.[item.values.length - 1]?.value;
        if (typeof valor === 'number') out[item.name] = valor;
      }
      return out;
    };
    try {
      return extrair(await this.graph.get(`${objeto}/insights`, { metric: metricas.join(','), ...extra }));
    } catch (e) {
      if (!(e instanceof ErroGraph) || e.codigo === 190) throw e;
      const out: Record<string, number> = {};
      for (const m of metricas) {
        try {
          Object.assign(out, extrair(await this.graph.get(`${objeto}/insights`, { metric: m, ...extra })));
        } catch { /* métrica indisponível para este tipo de post */ }
      }
      return out;
    }
  }

  // Cópia diária do banco, guardando as últimas 14.
  backup(): string {
    const dir = join(this.dataDir, 'backup');
    mkdirSync(dir, { recursive: true });
    const destino = join(dir, `social-${this.hojeLocal()}.sqlite`);
    rmSync(destino, { force: true });
    this.banco.db.prepare('VACUUM INTO ?').run(destino);
    const antigos = readdirSync(dir).filter((f) => /^social-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
    for (const f of antigos.slice(0, Math.max(0, antigos.length - 14))) rmSync(join(dir, f), { force: true });
    return destino;
  }

  // Rotina diária extra (ex.: arquivar no Drive).
  adicionar(chave: string, hora: number, fn: () => Promise<unknown> | unknown): void {
    this.extras.push({ chave, hora, fn });
  }

  // Mídias enviadas e nunca usadas em post, com mais de 7 dias: apaga da VPS.
  limparSoltas(apagar: (arquivo: string) => void): number {
    const limite = new Date(Date.now() - 7 * 86400_000).toISOString();
    const soltas = this.banco.db.prepare(`
      SELECT m.id, m.arquivo, m.miniatura FROM midias m
      WHERE m.post_id IS NULL AND m.local_removido = 0 AND m.criado_em < ?
        AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.capa_midia_id = m.id)`).all(limite) as { id: number; arquivo: string; miniatura: string | null }[];
    for (const m of soltas) {
      apagar(m.arquivo);
      if (m.miniatura) apagar(m.miniatura);
      this.banco.db.prepare('DELETE FROM midias WHERE id = ?').run(m.id);
    }
    return soltas.length;
  }

  // Chamado a cada 10 minutos: roda cada rotina uma vez por dia, a partir da hora indicada.
  async tick(): Promise<void> {
    const p = partesNoFuso(new Date(), this.fuso);
    const hora = Number(p.hora);
    const hoje = this.hojeLocal();
    const rodar = async (chave: string, aPartirDe: number, fn: () => Promise<unknown> | unknown) => {
      if (hora < aPartirDe || this.banco.getConfig(chave) === hoje) return;
      try {
        await fn();
        this.banco.setConfig(chave, hoje);
      } catch (e) {
        this.banco.log('sistema', `falha_${chave}`, null, { msg: e instanceof Error ? e.message : String(e) });
      }
    };
    await rodar('ultimo_backup', 3, () => this.backup());
    await rodar('ultima_conferencia_token', 6, () => this.conferirToken());
    await rodar('ultimas_metricas', 7, async () => { await this.metricasConta(); await this.metricasPosts(); });
    for (const e of this.extras) await rodar(e.chave, e.hora, e.fn);
    // Stories no ar: métricas de hora em hora (somem depois de 24h).
    const ultima = Number(this.banco.getConfig('ultima_leitura_stories') ?? 0);
    if (Date.now() - ultima > 55 * 60_000) {
      try {
        await this.metricasStories();
      } catch (e) {
        this.banco.log('sistema', 'falha_metricas_stories', null, { msg: e instanceof Error ? e.message : String(e) });
      }
      this.banco.setConfig('ultima_leitura_stories', String(Date.now()));
    }
  }
}
