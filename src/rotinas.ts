// Rotinas diárias: conferir o token, puxar métricas e fazer backup do banco.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Banco } from './db.ts';
import { Graph, ErroGraph } from './graph.ts';
import { agoraIso, partesNoFuso } from './util.ts';

const METRICAS_POST = ['views', 'reach', 'likes', 'comments', 'saved', 'shares'] as const;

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
      this.banco.setConfig('token_status', 'erro');
      this.banco.setConfig('token_conferido_em', agoraIso());
      this.banco.setConfig('token_erro', msg);
      this.banco.log('sistema', 'token_invalido', null, { msg });
      return { ok: false, mensagem: msg };
    }
  }

  // Métricas de cada post publicado nos últimos 30 dias, uma leitura por dia.
  async metricasPosts(): Promise<number> {
    const desde = new Date(Date.now() - 30 * 86400_000).toISOString();
    const posts = this.banco.listarPosts({ status: ['publicado'] }).filter((p) => p.ig_media_id && (p.publicado_em ?? '') >= desde);
    const hoje = this.hojeLocal();
    let lidos = 0;
    for (const p of posts) {
      const valores = await this.lerInsights(p.ig_media_id as string, [...METRICAS_POST], {});
      this.banco.salvarMetricaPost({
        ig_media_id: p.ig_media_id as string,
        data: hoje,
        visualizacoes: valores.views ?? null,
        alcance: valores.reach ?? null,
        curtidas: valores.likes ?? null,
        comentarios: valores.comments ?? null,
        salvamentos: valores.saved ?? null,
        compartilhamentos: valores.shares ?? null,
      });
      lidos++;
    }
    return lidos;
  }

  // Seguidores e números do dia anterior da conta.
  async metricasConta(): Promise<void> {
    let seguidores: number | null = null;
    try {
      const r = await this.graph.get(this.igUserId, { fields: 'followers_count' });
      seguidores = r.followers_count ?? null;
    } catch { /* segue sem seguidores */ }
    const fimOntem = Math.floor(Date.now() / 1000);
    const inicioOntem = fimOntem - 86400;
    const v = await this.lerInsights(this.igUserId, ['reach', 'views', 'profile_links_taps'], {
      period: 'day', metric_type: 'total_value', since: inicioOntem, until: fimOntem,
    });
    this.banco.salvarMetricaConta({
      data: this.hojeLocal(),
      seguidores,
      alcance: v.reach ?? null,
      visualizacoes: v.views ?? null,
      cliques_link: v.profile_links_taps ?? null,
    });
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
  }
}
