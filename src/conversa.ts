// Conversa do dono pelo WhatsApp: o Gemini entende o que o Vitor escreveu (sem comandos), responde
// sobre o Instagram do Deliveryzim e diz quais ações fazer. Quem executa é o painel, só com ids que
// existem na fila; aprovar muitos de uma vez e cancelar pedem confirmação. Sem Gemini, cai nos comandos.
import type { Banco } from './db.ts';
import type { Servico } from './servico.ts';
import { ErroRegra } from './servico.ts';
import type { ComandosWhatsapp } from './comandos.ts';
import { formatarDataLocal } from './util.ts';
import { resumoMetricas } from './analise.ts';

export type Acao = { tipo: 'aprovar' | 'ajuste' | 'cancelar' | 'ver' | 'confirmar' | 'desistir'; ids?: number[]; motivo?: string };
type Turno = { quem: 'vitor' | 'painel'; texto: string };

const MAX_HISTORICO = 12;
const APROVAR_SEM_CONFIRMAR = 3;

type MarcaMarketing = 'deliveryzim' | 'vorp';
type FormatoVorp = 'imagem' | 'carrossel' | 'reels';

// O roteador recebe somente mensagens que já passaram por Avisos.ehDono no webhook WAHA.
// Nunca recebe um número do usuário nem altera o destinatário de avisos.
export function interpretarMarketing(texto: string): { marca: MarcaMarketing | null; ambigua: boolean; criar: boolean; formato: FormatoVorp | null; tema: string; selecionar: boolean } {
  const t = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const vorp = /\bvorp\b/.test(t);
  const deliveryzim = /\bdeliveryzim\b/.test(t);
  const marca = vorp === deliveryzim ? null : vorp ? 'vorp' : 'deliveryzim';
  const formatos: FormatoVorp[] = [];
  if (/\bcarro(?:c|s|ss)e(?:l|is)\b|\bcarrossel\b/.test(t)) formatos.push('carrossel');
  if (/\b(?:reels?|videos?)\b/.test(t)) formatos.push('reels');
  if (/\b(?:imagem|estatico|post estatico|post unico)\b/.test(t)) formatos.push('imagem');
  const formato = formatos.length === 1 ? formatos[0] : formatos.length === 0 && /\bpost\b/.test(t) ? 'imagem' : null;
  const negado = /\b(?:nao|nunca|cancele|cancela|cancelar|desista)\b/.test(t);
  const pergunta = /^(?:como|qual|quais|quando|por que|quanto|quantos|voce consegue|consegue explicar)\b/.test(t.trim()) || /\b(?:exemplo|ideias|sugestoes|roteiro|como fazer)\b/.test(t);
  const criar = !negado && !pergunta && /\b(?:crie|cria|criar|gere|gera|gerar|faca|faz|fazer|produza|produzir|monte|monta|montar)\b/.test(t);
  const temaMatch = texto.match(/(?:\bsobre\s+|\btema\s*:\s*|\btema\s+(?:de|sobre)\s+)(.+)$/i);
  const tema = (temaMatch?.[1] ?? '').replace(/\s+(?:para|pra|da|do)\s+(?:a\s+|o\s+|grupo\s+)?(?:vorp|deliveryzim)\b\s*$/i, '').replace(/\s+(?:pf|por favor)\s*$/i, '').trim().slice(0, 500);
  const selecionar = Boolean(marca) && !criar && /^(?:(?:agora|entao|teria que ser|quero|vamos|mude|mudar|troque|trocar|selecione|usar)\s+)*(?:(?:para|pra|da|do|com|marca)\s+)*(?:a\s+|o\s+|grupo\s+)*(?:vorp|deliveryzim)[.!?\s]*$/.test(t.trim());
  return { marca, ambigua: vorp && deliveryzim, criar, formato, tema, selecionar };
}


const INSTRUCOES = `Você é o módulo Deliveryzim do assistente de marketing da Escotilha para o Instagram @deliveryzim e conversa pelo WhatsApp só com o Vitor, dono do Deliveryzim (sistema para restaurantes, pizzarias, hamburguerias e lanchonetes).
Fale em português do Brasil, informal e curto (mensagem de WhatsApp, sem markdown, sem emojis).
Assuntos: os posts da fila (pautas, artes, legendas, horários), aprovações, ajustes, métricas e ideias de conteúdo do Deliveryzim. Para assuntos de outra marca, não use ids nem métricas do Deliveryzim; peça para selecionar a marca correspondente.

Você pode pedir ao painel estas ações (campo "acoes"):
- aprovar: o Vitor deixou claro que quer aprovar (ex.: "pode aprovar", "manda ver o de sexta", "tá bom esse"). ids dos posts.
- ajuste: ele pediu mudança num post. ids + motivo = o pedido dele, claro e completo, como instrução para quem vai corrigir.
- cancelar: ele quer tirar um post da fila.
- ver: ele quer ver a arte/legenda de um post.
- confirmar: há uma confirmação pendente e ele concordou ("sim", "pode", "confirmo").
- desistir: há uma confirmação pendente e ele recusou.
Regras:
- Para aprovar, ajustar ou cancelar use só ids da FILA. Para ver, pode usar também os PUBLICADOS.
- Se ele pedir para ver/mandar um post ("me manda o de hoje"), coloque a ação ver com o id. Nunca responda que vai buscar ou mandar sem colocar a ação.
- Métricas: use só os números de MÉTRICAS abaixo; se não houver, diga que ainda não tem dado.
- Use só ids que aparecem na FILA ou nos PUBLICADOS abaixo. Descubra o post pelo dia, horário, tema ou pela conversa. Se não der para saber qual é, não faça ação: pergunte.
- Na dúvida entre aprovar e só comentar, não aprove: pergunte.
- Nunca diga que já aprovou, cancelou ou ajustou: o painel faz e acrescenta o resultado à sua resposta. Escreva só uma frase curta de conversa.
- Não invente números de métricas nem funções do sistema.
- Não invente pessoas, equipe ou andamento ("o pessoal está fazendo", "já ficou pronto"). Quem corrige os ajustes é o agente Hermes, e você não sabe se ele já terminou: só o painel sabe. Se o Vitor perguntar se o ajuste foi feito, olhe o status do post na FILA: "ajuste" = ainda não corrigido; "aguardando_aprovacao" depois do pedido = corrigido e esperando ele aprovar.`;

export class ConversaWhatsapp {
  banco: Banco;
  servico: Servico;
  comandos: ComandosWhatsapp;
  fuso: string;
  apiKey: string | null;
  modelos: string[];
  url: string;
  hermesLigado = false;

  constructor(banco: Banco, servico: Servico, comandos: ComandosWhatsapp, fuso: string, op: { apiKey: string | null; modelo: string; url?: string }) {
    this.banco = banco;
    this.servico = servico;
    this.comandos = comandos;
    this.fuso = fuso;
    this.apiKey = op.apiKey;
    this.modelos = [...new Set([op.modelo, 'gemini-flash-latest', 'gemini-2.5-flash'])];
    this.url = op.url ?? 'https://generativelanguage.googleapis.com/v1beta';
  }

  private historico(): Turno[] {
    try { return JSON.parse(this.banco.getConfig('wa_historico') ?? '[]'); } catch { return []; }
  }

  private guardar(t: Turno[]): void {
    this.banco.setConfig('wa_historico', JSON.stringify(t.slice(-MAX_HISTORICO)));
  }

  // A fila que o Gemini enxerga (é dela que saem os ids que ele pode usar).
  contexto(): { texto: string; ids: Set<number>; idsVer: Set<number> } {
    const agora = Date.now();
    const posts = this.banco.listarPosts({ status: ['aguardando_aprovacao', 'ajuste', 'aguardando_arte', 'aprovado', 'rascunho', 'erro'] })
      .filter((p) => !p.agendado_para || new Date(p.agendado_para).getTime() > agora - 86400_000)
      .slice(0, 40);
    const linhas = posts.map((p) => {
      const tema = String(p.legenda ?? '').split('\n')[0].trim().slice(0, 80) || String(p.briefing ?? '').slice(0, 80);
      return `#${p.id} | ${formatarDataLocal(p.agendado_para, this.fuso)} | ${p.tipo} | ${p.status}${p.motivo_ajuste && p.status === 'ajuste' ? ` (ajuste pedido: ${p.motivo_ajuste.slice(0, 80)})` : ''} | ${tema}`;
    });
    const pubs = this.banco.listarPosts({ status: ['publicado'] }).slice(-10);
    const publicados = pubs.map((p) => `#${p.id} publicado ${formatarDataLocal(p.publicado_em ?? p.agendado_para, this.fuso)} (${p.tipo}): ${String(p.legenda ?? '').split('\n')[0].slice(0, 60)}`);
    const metricas = this.metricas();
    const pend = this.comandos.pendente();
    const hoje = formatarDataLocal(new Date().toISOString(), this.fuso);
    const texto = [
      `Agora: ${hoje} (fuso de Fortaleza).`,
      'FILA (id | quando | formato | status | tema):',
      linhas.length ? linhas.join('\n') : '(vazia)',
      publicados.length ? `PUBLICADOS (mais recentes por último):\n${publicados.join('\n')}` : 'PUBLICADOS: nenhum ainda.',
      `MÉTRICAS:\n${metricas}`,
      pend ? `CONFIRMAÇÃO PENDENTE: ${pend.acao} ${pend.ids.map((i) => `#${i}`).join(', ')}.` : 'Nenhuma confirmação pendente.',
    ].filter(Boolean).join('\n');
    return { texto, ids: new Set(posts.map((p) => p.id)), idsVer: new Set([...posts.map((p) => p.id), ...pubs.map((p) => p.id)]) };
  }

  // Resumo curto dos últimos 7 dias (o que o painel já leu da Meta).
  metricas(): string {
    try {
      const r = resumoMetricas(this.banco, this.fuso, 7, () => null);
      const k = r.kpis;
      const v = (x: { valor: number | null; anterior: number | null }) => x.valor === null ? 'sem dado' : `${x.valor}${x.anterior !== null ? ` (semana anterior: ${x.anterior})` : ''}`;
      const linhas = [
        `Últimos 7 dias: seguidores ${v(k.seguidores)}, alcance ${v(k.alcance)}, visualizações ${v(k.visualizacoes)}, interações ${v(k.interacoes)}, novos seguidores ${v(k.novos_seguidores)}, cliques no link ${v(k.cliques_link)}.`,
        ...r.posts.slice(0, 8).map((p) => `Post #${p.id} (${p.tipo}): alcance ${p.alcance ?? '-'}, visualizações ${p.visualizacoes ?? '-'}, curtidas ${p.curtidas ?? '-'}, comentários ${p.comentarios ?? '-'}, salvamentos ${p.salvamentos ?? '-'}, compartilhamentos ${p.compartilhamentos ?? '-'}`),
      ];
      if (r.atualizadoEm) linhas.push(`Lido da Meta em ${formatarDataLocal(r.atualizadoEm, this.fuso)}.`);
      return linhas.join('\n');
    } catch { return 'sem dados de métricas.'; }
  }

  private async perguntar(mensagem: string): Promise<{ resposta: string; acoes: Acao[] }> {
    const ctx = this.contexto();
    const hist = this.historico();
    const contents = [
      ...hist.map((t) => ({ role: t.quem === 'vitor' ? 'user' : 'model', parts: [{ text: t.texto }] })),
      { role: 'user', parts: [{ text: `${ctx.texto}\n\nMENSAGEM DO VITOR: ${mensagem}` }] },
    ];
    const corpo = {
      systemInstruction: { parts: [{ text: INSTRUCOES }] },
      contents,
      generationConfig: {
        temperature: 0.3,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            resposta: { type: 'STRING' },
            acoes: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
              tipo: { type: 'STRING', enum: ['aprovar', 'ajuste', 'cancelar', 'ver', 'confirmar', 'desistir'] },
              ids: { type: 'ARRAY', items: { type: 'INTEGER' } },
              motivo: { type: 'STRING' },
            }, required: ['tipo'] } },
          },
          required: ['resposta', 'acoes'],
        },
      },
    };
    let ultimoErro = '';
    for (const modelo of this.modelos) {
      const r = await fetch(`${this.url}/models/${encodeURIComponent(modelo)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey as string },
        body: JSON.stringify(corpo), signal: AbortSignal.timeout(60_000),
      });
      const j: any = await r.json().catch(() => ({}));
      if (r.status === 404) { ultimoErro = `modelo ${modelo} não encontrado`; continue; }
      if (!r.ok) throw new Error(`Gemini recusou: ${j?.error?.message || r.status}`);
      const texto = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
      const dados = JSON.parse(texto);
      const acoes: Acao[] = (Array.isArray(dados.acoes) ? dados.acoes : [])
        .map((a: any) => ({ tipo: a.tipo, ids: (Array.isArray(a.ids) ? a.ids : []).map(Number).filter((n: number) => (a.tipo === 'ver' ? ctx.idsVer : ctx.ids).has(n)), motivo: a.motivo ? String(a.motivo) : undefined }))
        .filter((a: Acao) => ['confirmar', 'desistir'].includes(a.tipo) || a.ids!.length > 0);
      return { resposta: String(dados.resposta ?? '').trim(), acoes };
    }
    throw new Error(ultimoErro || 'Gemini indisponível');
  }

  // Executa as ações pedidas e devolve as linhas de resultado (texto do painel, não do Gemini).
  async executar(acoes: Acao[]): Promise<string[]> {
    const saida: string[] = [];
    for (const a of acoes) {
      const ids = a.ids ?? [];
      if (a.tipo === 'aprovar') {
        if (ids.length > APROVAR_SEM_CONFIRMAR) {
          this.comandos.pedirConfirmacao('aprovar', ids);
          saida.push(`Vou aprovar ${ids.length} posts: ${ids.map((i) => `#${i}`).join(', ')}. Confirma?`);
        } else saida.push(this.comandos.aprovar(ids));
      } else if (a.tipo === 'cancelar') {
        this.comandos.pedirConfirmacao('cancelar', ids);
        saida.push(`Tirar da fila ${ids.map((i) => `#${i}`).join(', ')}? Isso não tem volta. Confirma?`);
      } else if (a.tipo === 'ajuste') {
        for (const id of ids) {
          try {
            this.servico.devolver(id, a.motivo?.trim() || 'Ajuste pedido pelo WhatsApp (sem detalhe).', 'whatsapp');
            saida.push(`Ajuste anotado no #${id}: "${(a.motivo ?? '').slice(0, 160)}".`);
          } catch (e) { saida.push(`#${id}: ${e instanceof ErroRegra ? e.message : 'não consegui pedir o ajuste'}`); }
        }
        if (ids.length) saida.push(this.hermesLigado ? 'Já mandei para o Hermes: ele corrige (no Canva, se a arte for de lá) e te manda de novo para aprovar.' : 'O agente corrige na próxima rodada (até 2 horas) e te manda de novo.');
      } else if (a.tipo === 'ver') {
        for (const id of ids.slice(0, 3)) saida.push(await this.comandos.ver(id, false));
      } else if (a.tipo === 'confirmar') {
        const p = this.comandos.pendente();
        this.banco.setConfig('wa_confirmar', null);
        saida.push(!p ? 'Não tinha nada esperando confirmação.' : p.acao === 'aprovar' ? this.comandos.aprovar(p.ids) : this.comandos.cancelar(p.ids));
      } else if (a.tipo === 'desistir') {
        this.banco.setConfig('wa_confirmar', null);
      }
    }
    return saida.filter(Boolean);
  }

  private async criarVorp(formato: FormatoVorp, tema: string): Promise<string> {
    const url = process.env.VORP_N8N_WEBHOOK_URL;
    const token = process.env.VORP_N8N_WEBHOOK_TOKEN;
    if (!url || !token || token.length < 32) return 'A criação da VORP pelo WhatsApp ainda está aguardando a configuração segura do n8n.';
    try {
      const destino = new URL(url);
      if (destino.protocol !== 'https:' || destino.username || destino.password || destino.hash || destino.search) throw new Error('URL inválida');
      const resposta = await fetch(destino, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-VORP-Webhook-Token': token },
        body: JSON.stringify({ marca: 'vorp', acao: 'criar', formato, tema }),
        redirect: 'error', signal: AbortSignal.timeout(15_000),
      });
      if (resposta.status !== 202) {
        this.banco.log('sistema', 'falha_vorp_n8n', null, { status: resposta.status });
        return 'O n8n não aceitou o pedido VORP (HTTP ' + resposta.status + '). Nenhuma criação foi confirmada.';
      }
      this.banco.log('whatsapp', 'pedido_vorp_n8n', null, { formato });
      return 'Pedido VORP aceito pelo n8n: ' + formato + (tema ? ' sobre ' + tema : ' com tema novo') + '. A arte ou vídeo ainda não está pronto; o fluxo envia a notificação quando terminar. Não será publicado no Instagram por este comando.';
    } catch {
      this.banco.log('sistema', 'falha_vorp_n8n', null, { motivo: 'conexão' });
      return 'Não consegui confirmar o pedido no n8n. Confira as execuções antes de repetir para evitar duplicidade.';
    }
  }

  async responder(mensagem: string): Promise<string | null> {
    const texto = String(mensagem ?? '').trim().slice(0, 2000);
    if (!texto) return null;
    const pedido = interpretarMarketing(texto);
    if (pedido.ambigua) return 'Qual marca você quer atender agora: VORP ou Deliveryzim?';
    const salva = this.banco.getConfig('wa_marca_ativa');
    const ativa = salva === 'vorp' || salva === 'deliveryzim' ? salva : null;
    if (pedido.marca && (pedido.criar || pedido.selecionar)) this.banco.setConfig('wa_marca_ativa', pedido.marca);
    if (pedido.selecionar && !pedido.criar) return pedido.marca === 'vorp'
      ? 'VORP selecionada. Peça um post, carrossel ou Reels; pode indicar o tema ou deixar o planejamento escolher.'
      : 'Deliveryzim selecionado. Você pode consultar a fila, métricas, aprovar ou pedir ajustes.';
    const marca = pedido.marca ?? ativa;
    if (pedido.criar && pedido.formato && !marca) return 'Para qual marca: VORP ou Deliveryzim? Selecione a marca e envie o pedido.';
    if (marca === 'vorp') {
      // Não enviar comandos VORP ao Gemini do Deliveryzim nem executar aprovações da outra marca.
      if (pedido.criar && pedido.formato) return this.criarVorp(pedido.formato, pedido.tema);
      return 'Na VORP posso solicitar uma arte nova ao n8n: diga "crie um carrossel sobre gestão comercial", "crie um post" ou "crie um Reels". Aprovação e edição de artes VORP ainda não estão integradas. Para voltar à outra marca, diga Deliveryzim.';
    }
    if (!this.apiKey) return this.comandos.executar(texto);
    let r: { resposta: string; acoes: Acao[] };
    try {
      r = await this.perguntar(texto);
    } catch (e) {
      this.banco.log('sistema', 'falha_conversa_whatsapp', null, { msg: (e as Error).message });
      return this.comandos.executar(texto);
    }
    const resultados = await this.executar(r.acoes);
    const final = [r.resposta, ...resultados].filter(Boolean).join('\n\n') || 'Não entendi, pode falar de outro jeito?';
    this.guardar([...this.historico(), { quem: 'vitor', texto }, { quem: 'painel', texto: final.slice(0, 1500) }]);
    this.banco.log('whatsapp', 'conversa', null, { acoes: r.acoes.map((a) => a.tipo) });
    return final;
  }
}
