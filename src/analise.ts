// Junta as métricas guardadas num resumo do período: usado pela página de métricas e pelo MCP.
import type { Banco } from './db.ts';
import { partesNoFuso } from './util.ts';

export type Kpi = { valor: number | null; anterior: number | null };
export type DiaConta = {
  data: string;
  seguidores: number | null;
  alcance: number | null;
  visualizacoes: number | null;
  interacoes: number | null;
  contas_engajadas: number | null;
  cliques_link: number | null;
  novos_seguidores: number | null;
  deixaram_de_seguir: number | null;
};
export type PostMetrica = {
  id: number; tipo: string; legenda: string; publicado_em: string | null; permalink: string | null;
  origem_post_id: number | null; miniatura: string | null;
  alcance: number | null; visualizacoes: number | null; curtidas: number | null; comentarios: number | null;
  salvamentos: number | null; compartilhamentos: number | null; interacoes: number | null; reposts: number | null;
  seguiram: number | null; visitas_perfil: number | null; respostas: number | null;
  tempo_medio_ms: number | null; taxa_pulo: number | null; engajamento: number | null;
  navegacao: Record<string, number> | null; medido_em: string | null;
};
export type Resumo = {
  periodo: { dias: number; de: string; ate: string };
  perfil: Record<string, any> | null;
  kpis: Record<'seguidores' | 'alcance' | 'visualizacoes' | 'interacoes' | 'contas_engajadas' | 'cliques_link' | 'novos_seguidores', Kpi>;
  serie: DiaConta[];
  interacoesPorTipo: { nome: string; valor: number }[];
  alcancePublico: { seguidores: number; naoSeguidores: number } | null;
  viewsPorFormato: { nome: string; valor: number }[];
  porFormato: { tipo: string; posts: number; alcance: number | null; visualizacoes: number | null; interacoes: number | null; engajamento: number | null }[];
  posts: PostMetrica[];
  stories: PostMetrica[];
  horarios: { horas: number[]; dias: number; atualizado_em: string } | null;
  demografia: Record<string, any> | null;
  atualizadoEm: string | null;
};

const NOME_FORMATO: Record<string, string> = { POST: 'Posts', REEL: 'Reels', STORY: 'Stories', CAROUSEL_CONTAINER: 'Carrossel', AD: 'Anúncios', IGTV: 'Vídeos' };

function json<T>(v: unknown): T | null {
  if (typeof v !== 'string' || !v) return null;
  try { return JSON.parse(v) as T; } catch { return null; }
}

function soma(linhas: Record<string, unknown>[], campo: string): number | null {
  let total = 0;
  let tem = false;
  for (const l of linhas) {
    const v = l[campo];
    if (typeof v === 'number') { total += v; tem = true; }
  }
  return tem ? total : null;
}

function media(valores: (number | null)[]): number | null {
  const v = valores.filter((x): x is number => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

export function diaLocal(ms: number, fuso: string): string {
  const p = partesNoFuso(new Date(ms), fuso);
  return `${p.ano}-${p.mes}-${p.dia}`;
}

export function resumoMetricas(banco: Banco, fuso: string, dias: number, urlMiniatura: (postId: number) => string | null): Resumo {
  const agora = Date.now();
  const ate = diaLocal(agora - 86400_000, fuso);              // ontem (o dia de hoje ainda não fechou)
  const de = diaLocal(agora - dias * 86400_000, fuso);
  const deAnt = diaLocal(agora - 2 * dias * 86400_000, fuso);
  const ateAnt = diaLocal(agora - (dias + 1) * 86400_000, fuso);
  const hoje = diaLocal(agora, fuso);

  const linhas = banco.metricasContaEntre(de, ate);
  const anteriores = banco.metricasContaEntre(deAnt, ateAnt);
  const comHoje = banco.metricasContaEntre(de, hoje);

  // Seguidores: última leitura do período e a primeira (para a variação).
  const seguidoresLidos = comHoje.filter((l) => typeof l.seguidores === 'number');
  const segAtual = seguidoresLidos.length ? seguidoresLidos[seguidoresLidos.length - 1].seguidores as number : null;
  const segInicio = seguidoresLidos.length > 1 ? seguidoresLidos[0].seguidores as number : null;

  const kpi = (campo: string): Kpi => ({ valor: soma(linhas, campo), anterior: soma(anteriores, campo) });
  const kpis = {
    seguidores: { valor: segAtual, anterior: segInicio },
    alcance: kpi('alcance'),
    visualizacoes: kpi('visualizacoes'),
    interacoes: kpi('interacoes'),
    contas_engajadas: kpi('contas_engajadas'),
    cliques_link: kpi('cliques_link'),
    novos_seguidores: kpi('novos_seguidores'),
  };

  // Série diária completa (dias sem leitura ficam vazios, não zero).
  const porData = new Map(comHoje.map((l) => [l.data as string, l]));
  const serie: DiaConta[] = [];
  for (let d = dias; d >= 1; d--) {
    const data = diaLocal(agora - d * 86400_000, fuso);
    const l = porData.get(data) ?? {};
    const n = (k: string) => (typeof (l as any)[k] === 'number' ? (l as any)[k] as number : null);
    serie.push({
      data, seguidores: n('seguidores'), alcance: n('alcance'), visualizacoes: n('visualizacoes'), interacoes: n('interacoes'),
      contas_engajadas: n('contas_engajadas'), cliques_link: n('cliques_link'), novos_seguidores: n('novos_seguidores'), deixaram_de_seguir: n('deixaram_de_seguir'),
    });
  }

  const interacoesPorTipo = [
    ['Curtidas', 'curtidas'], ['Comentários', 'comentarios'], ['Compartilhamentos', 'compartilhamentos'],
    ['Salvamentos', 'salvamentos'], ['Respostas', 'respostas'], ['Repostagens', 'reposts'],
  ].map(([nome, campo]) => ({ nome, valor: soma(linhas, campo) ?? 0 })).filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);

  const alcSeg = soma(linhas, 'alcance_seguidores');
  const alcNao = soma(linhas, 'alcance_nao_seguidores');
  const alcancePublico = alcSeg !== null || alcNao !== null ? { seguidores: alcSeg ?? 0, naoSeguidores: alcNao ?? 0 } : null;

  const vf: Record<string, number> = {};
  for (const l of linhas) {
    const q = json<Record<string, number>>(l.views_por_formato);
    if (q) for (const [k, v] of Object.entries(q)) vf[k] = (vf[k] ?? 0) + v;
  }
  const viewsPorFormato = Object.entries(vf).map(([k, v]) => ({ nome: NOME_FORMATO[k] ?? k, valor: v })).filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor);

  // Posts publicados no período, com a última leitura de cada um.
  const desdeIso = new Date(agora - dias * 86400_000).toISOString();
  const todos: PostMetrica[] = banco.metricasPosts(desdeIso, 300).map((r: any) => {
    const alcance = r.alcance ?? null;
    const interacoes = r.interacoes ?? (r.curtidas !== null || r.comentarios !== null
      ? (r.curtidas ?? 0) + (r.comentarios ?? 0) + (r.salvamentos ?? 0) + (r.compartilhamentos ?? 0) : null);
    return {
      id: r.id, tipo: r.tipo, legenda: String(r.legenda ?? ''), publicado_em: r.publicado_em, permalink: r.permalink,
      origem_post_id: r.origem_post_id ?? null, miniatura: urlMiniatura(r.id),
      alcance, visualizacoes: r.visualizacoes ?? null, curtidas: r.curtidas ?? null, comentarios: r.comentarios ?? null,
      salvamentos: r.salvamentos ?? null, compartilhamentos: r.compartilhamentos ?? null, interacoes, reposts: r.reposts ?? null,
      seguiram: r.seguiram ?? null, visitas_perfil: r.visitas_perfil ?? null, respostas: r.respostas ?? null,
      tempo_medio_ms: r.tempo_medio_ms ?? null, taxa_pulo: r.taxa_pulo ?? null,
      engajamento: alcance && interacoes !== null ? interacoes / alcance : null,
      navegacao: json<Record<string, number>>(r.navegacao), medido_em: r.medido_em ?? null,
    };
  });
  const posts = todos.filter((p) => p.tipo !== 'story');
  const stories = todos.filter((p) => p.tipo === 'story');

  const porFormato = (['reels', 'carrossel', 'imagem', 'story'] as const).map((tipo) => {
    const grupo = todos.filter((p) => p.tipo === tipo);
    return {
      tipo, posts: grupo.length,
      alcance: media(grupo.map((p) => p.alcance)),
      visualizacoes: media(grupo.map((p) => p.visualizacoes)),
      interacoes: media(grupo.map((p) => p.interacoes)),
      engajamento: media(grupo.map((p) => p.engajamento)),
    };
  }).filter((g) => g.posts > 0);

  return {
    periodo: { dias, de, ate },
    perfil: json(banco.getConfig('perfil')),
    kpis, serie, interacoesPorTipo, alcancePublico, viewsPorFormato, porFormato, posts, stories,
    horarios: json(banco.getConfig('horarios_seguidores')),
    demografia: json(banco.getConfig('demografia')),
    atualizadoEm: banco.getConfig('ultimas_metricas'),
  };
}
