// Horários de postagem definidos pelas métricas: quando os seguidores ficam online e em que hora
// os posts publicados renderam mais. O .env (HORARIOS_PADRAO) só vale enquanto não há dados.
import type { Banco } from './db.ts';
import { agoraIso, partesNoFuso } from './util.ts';

export type Definicao = { horarios: string[]; motivo: string; origem: 'automatico' | 'agente' | 'painel'; definido_em: string };

export type Analise = {
  proposta: string[];          // formato "dia:HH:MM" (0 = domingo), como HORARIOS_PADRAO
  motivo: string;
  seguidores_por_hora: number[] | null;  // média de seguidores online por hora (Fortaleza)
  desempenho_por_hora: { hora: number; posts: number; alcance_medio: number | null; engajamento_medio: number | null }[];
  dias_com_post: number[];
  base: 'metricas' | 'sem_dados';
};

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const PRIMEIRA = 8;   // não sugerir antes das 8h
const ULTIMA = 22;    // nem depois das 22h

export function formatarHorario(h: string): string {
  const [d, hh, mm] = h.split(':');
  return `${DIAS[Number(d)] ?? d}, ${hh.padStart(2, '0')}:${(mm ?? '00').padStart(2, '0')}`;
}

export function validarHorarios(lista: unknown): string[] {
  if (!Array.isArray(lista) || !lista.length || lista.length > 21) throw new Error('Informe de 1 a 21 horários.');
  const saida = lista.map((h) => {
    const m = /^([0-6]):(\d{1,2}):(\d{2})$/.exec(String(h).trim());
    if (!m || Number(m[2]) > 23 || Number(m[3]) > 59) throw new Error(`Horário inválido: ${String(h)}. Use "dia:HH:MM", com dia de 0 (domingo) a 6 (sábado).`);
    return `${m[1]}:${m[2].padStart(2, '0')}:${m[3]}`;
  });
  return [...new Set(saida)].sort();
}

// Horários em uso: os definidos pela análise (ou pelo agente/painel); senão os do .env.
export function horariosAtivos(banco: Banco, padrao: string[]): { horarios: string[]; definicao: Definicao | null } {
  try {
    const d = JSON.parse(banco.getConfig('horarios_definidos') ?? 'null') as Definicao | null;
    if (d?.horarios?.length) return { horarios: d.horarios, definicao: d };
  } catch { /* valor antigo ou corrompido: usa o padrão */ }
  return { horarios: padrao, definicao: null };
}

export function definirHorarios(banco: Banco, horarios: string[], motivo: string, origem: Definicao['origem']): Definicao {
  const d: Definicao = { horarios: validarHorarios(horarios), motivo: motivo.trim().slice(0, 500) || 'Sem motivo informado.', origem, definido_em: agoraIso() };
  banco.setConfig('horarios_definidos', JSON.stringify(d));
  banco.log(origem === 'painel' ? 'painel' : origem === 'agente' ? 'ia' : 'sistema', 'definir_horarios', null, d);
  return d;
}

export function voltarAoPadrao(banco: Banco): void {
  banco.setConfig('horarios_definidos', null);
  banco.log('painel', 'horarios_padrao', null, {});
}

// Analisa as métricas e propõe um horário por dia de postagem.
// Pontuação de cada hora: seguidores online nela e na hora seguinte (o post precisa de tempo para circular),
// somado ao alcance médio dos posts publicados naquela hora, quando há posts suficientes.
export function analisarHorarios(banco: Banco, fuso: string, padrao: string[]): Analise {
  const dias = [...new Set(horariosAtivos(banco, padrao).horarios.map((h) => Number(h.split(':')[0])))].sort();
  let online: number[] | null = null;
  try {
    const h = JSON.parse(banco.getConfig('horarios_seguidores') ?? 'null');
    if (Array.isArray(h?.horas) && h.horas.length === 24 && h.horas.some((n: number) => n > 0)) online = h.horas.map(Number);
  } catch { /* sem dados */ }

  // Desempenho dos posts do feed dos últimos 90 dias pela hora de publicação.
  const desde = new Date(Date.now() - 90 * 86400_000).toISOString();
  const posts = banco.metricasPosts(desde, 300).filter((p) => p.tipo !== 'story' && p.publicado_em && typeof p.alcance === 'number');
  const grupos = new Map<number, { alcances: number[]; eng: number[] }>();
  for (const p of posts) {
    const hora = Number(partesNoFuso(new Date(String(p.publicado_em)), fuso).hora);
    const g = grupos.get(hora) ?? { alcances: [], eng: [] };
    const alcance = Number(p.alcance);
    g.alcances.push(alcance);
    const inter = typeof p.interacoes === 'number' ? p.interacoes : null;
    if (inter !== null && alcance > 0) g.eng.push(inter / alcance);
    grupos.set(hora, g);
  }
  const media = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
  const desempenho = [...grupos.entries()].sort((a, b) => a[0] - b[0])
    .map(([hora, g]) => ({ hora, posts: g.alcances.length, alcance_medio: media(g.alcances), engajamento_medio: media(g.eng) }));

  const confiaveis = desempenho.filter((d) => d.posts >= 2 && d.alcance_medio !== null);
  if (!online && confiaveis.length < 2) {
    return { proposta: horariosAtivos(banco, padrao).horarios, motivo: 'Ainda não há dados suficientes (a Meta só mostra horários online a partir de 100 seguidores, e há poucos posts publicados). Mantidos os horários atuais.', seguidores_por_hora: null, desempenho_por_hora: desempenho, dias_com_post: dias, base: 'sem_dados' };
  }

  const maxOnline = online ? Math.max(...online) || 1 : 1;
  const maxAlcance = Math.max(1, ...confiaveis.map((d) => d.alcance_medio ?? 0));
  const pontos: { hora: number; nota: number }[] = [];
  for (let h = PRIMEIRA; h <= ULTIMA; h++) {
    let nota = 0;
    if (online) nota += (online[h] + 0.8 * online[(h + 1) % 24]) / (1.8 * maxOnline);
    const d = confiaveis.find((x) => x.hora === h);
    if (d) nota += 0.6 * ((d.alcance_medio ?? 0) / maxAlcance);
    pontos.push({ hora: h, nota });
  }
  pontos.sort((a, b) => b.nota - a.nota);
  const melhor = pontos[0].hora;
  // Sábado e domingo: o público costuma acordar mais tarde; se a melhor hora for cedo, usa a segunda melhor depois das 10h.
  const fimDeSemana = pontos.find((p) => p.hora >= 10)?.hora ?? melhor;
  const proposta = dias.map((d) => `${d}:${String(d === 0 || d === 6 ? fimDeSemana : melhor).padStart(2, '0')}:00`);

  const partes: string[] = [];
  if (online) {
    const pico = online.indexOf(Math.max(...online));
    partes.push(`seguidores mais online por volta das ${pico}h`);
  }
  if (confiaveis.length) {
    const top = [...confiaveis].sort((a, b) => (b.alcance_medio ?? 0) - (a.alcance_medio ?? 0))[0];
    partes.push(`posts das ${top.hora}h com maior alcance médio (${Math.round(top.alcance_medio ?? 0)}, ${top.posts} posts)`);
  }
  return {
    proposta: validarHorarios(proposta),
    motivo: `Calculado pelas métricas: ${partes.join('; ')}. Melhor hora: ${melhor}h${fimDeSemana !== melhor ? ` (fim de semana ${fimDeSemana}h)` : ''}.`,
    seguidores_por_hora: online, desempenho_por_hora: desempenho, dias_com_post: dias, base: 'metricas',
  };
}

// Rotina semanal: aplica a análise, a não ser que o Vitor tenha fixado os horários no painel
// ou o agente tenha definido há menos de 7 dias.
export function recalcularSemanal(banco: Banco, fuso: string, padrao: string[]): Definicao | null {
  const { definicao } = horariosAtivos(banco, padrao);
  if (definicao?.origem === 'painel') return null;
  if (definicao && Date.now() - new Date(definicao.definido_em).getTime() < 7 * 86400_000) return null;
  const a = analisarHorarios(banco, fuso, padrao);
  if (a.base === 'sem_dados') return null;
  return definirHorarios(banco, a.proposta, a.motivo, 'automatico');
}
