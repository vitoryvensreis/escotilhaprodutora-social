// Modo autônomo: com a aprovação automática ligada pelo Vitor (só no painel), os posts dos agentes
// que o revisor marcou como ok são aprovados algumas horas antes do horário. Nenhuma ferramenta MCP
// liga isso nem aprova: é uma rotina do próprio painel. Também avisa quando a agenda fica vazia.
import type { Banco, Post } from './db.ts';
import type { Servico } from './servico.ts';
import { agoraIso, formatarDataLocal } from './util.ts';

export type ConfigAuto = { ligado: boolean; horas: number };

export function lerConfigAuto(banco: Banco): ConfigAuto {
  const horas = Number(banco.getConfig('auto_aprovar_horas') ?? 12);
  return { ligado: banco.getConfig('auto_aprovar') === '1', horas: Number.isFinite(horas) && horas >= 1 && horas <= 72 ? horas : 12 };
}

export function salvarConfigAuto(banco: Banco, c: ConfigAuto): void {
  banco.setConfig('auto_aprovar', c.ligado ? '1' : '0');
  banco.setConfig('auto_aprovar_horas', String(Math.min(72, Math.max(1, Math.round(c.horas)))));
  banco.log('painel', c.ligado ? 'auto_aprovar_ligado' : 'auto_aprovar_desligado', null, c);
}

// O revisor deixa "Revisado: ok" ou "Revisado: corrigi ..." na observação. "Revisado: atenção" segura o post.
export function situacaoRevisao(p: Pick<Post, 'observacao'>): 'ok' | 'atencao' | 'sem_revisao' {
  const obs = String(p.observacao ?? '');
  const ultima = obs.lastIndexOf('Revisado:');
  if (ultima < 0) return 'sem_revisao';
  const texto = obs.slice(ultima + 9).trim().toLowerCase();
  if (texto.startsWith('aten')) return 'atencao';
  return 'ok';
}

export type ResultadoAuto = { aprovados: Post[]; segurados: { post: Post; motivo: string }[] };

export function aprovarAutomatico(banco: Banco, servico: Servico, agora = Date.now()): ResultadoAuto {
  const cfg = lerConfigAuto(banco);
  const r: ResultadoAuto = { aprovados: [], segurados: [] };
  if (!cfg.ligado) return r;
  const limite = new Date(agora + cfg.horas * 3600_000).toISOString();
  const candidatos = banco.listarPosts({ status: ['aguardando_aprovacao'] })
    .filter((p) => p.criado_por !== 'painel' && p.agendado_para && p.agendado_para <= limite && new Date(p.agendado_para).getTime() > agora);
  // Já avisados sobre posts segurados (para não repetir a cada 10 minutos).
  let avisados: number[] = [];
  try { avisados = JSON.parse(banco.getConfig('auto_segurados_avisados') ?? '[]'); } catch { avisados = []; }
  for (const p of candidatos) {
    const rev = situacaoRevisao(p);
    if (rev !== 'ok') {
      if (!avisados.includes(p.id)) {
        r.segurados.push({ post: p, motivo: rev === 'atencao' ? 'o revisor marcou um ponto de atenção' : 'ainda não foi revisado' });
        avisados.push(p.id);
      }
      continue;
    }
    try {
      servico.aprovar(p.id, 'automatico');
      r.aprovados.push(banco.post(p.id)!);
    } catch (e) {
      if (!avisados.includes(p.id)) {
        r.segurados.push({ post: p, motivo: (e as Error).message });
        avisados.push(p.id);
      }
    }
  }
  banco.setConfig('auto_segurados_avisados', JSON.stringify(avisados.slice(-200)));
  return r;
}

export function textoAviso(r: ResultadoAuto, fuso: string, baseUrl: string): string | null {
  if (!r.aprovados.length && !r.segurados.length) return null;
  const linhas: string[] = ['Social @deliveryzim (modo automático):'];
  for (const p of r.aprovados) linhas.push(`Aprovado sozinho: #${p.id} sai ${formatarDataLocal(p.agendado_para, fuso)} — ${resumo(p)}`);
  for (const s of r.segurados) linhas.push(`Segurado: #${s.post.id} (${formatarDataLocal(s.post.agendado_para, fuso)}) não vai sair sem você: ${s.motivo}.`);
  linhas.push(r.aprovados.length ? `Para barrar, cancele no painel antes da hora: ${baseUrl}/fila` : `Veja no painel: ${baseUrl}/fila`);
  return linhas.join('\n');
}

function resumo(p: Post): string {
  const primeira = String(p.legenda ?? '').split('\n')[0].trim();
  return (primeira || (p.tipo === 'story' ? 'stories' : p.tipo)).slice(0, 70);
}

// Uma vez por dia: avisa se algum dos próximos 3 dias não tem post pronto (aprovado, aguardando ou em produção).
export function conferirAgenda(banco: Banco, servico: Servico, fuso: string, baseUrl: string, agora = Date.now()): string | null {
  if (!lerConfigAuto(banco).ligado) return null;
  const hoje = agoraIso().slice(0, 10);
  if (banco.getConfig('ultima_conferencia_agenda') === hoje) return null;
  banco.setConfig('ultima_conferencia_agenda', hoje);
  const livres = servico.horariosLivres(3).filter((iso) => new Date(iso).getTime() - agora < 3 * 86400_000);
  if (!livres.length) return null;
  const dias = livres.map((iso) => formatarDataLocal(iso, fuso)).join(', ');
  return `Social @deliveryzim: ${livres.length} horário(s) dos próximos 3 dias sem post: ${dias}. A pauta pode ter falhado; peça ao Hermes "pauta da semana" ou veja ${baseUrl}/calendario`;
}
