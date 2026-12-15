// Conversa do dono pelo WhatsApp: o Gemini entende o que o Vitor escreveu (sem comandos), responde
// sobre TODAS as contas do Instagram ligadas ao painel e diz quais ações fazer. Quem executa é o painel,
// só com ids que existem na fila da conta certa; aprovar muitos de uma vez e cancelar pedem confirmação.
// Criar post novo só nas contas que têm fluxo de criação no n8n. Sem Gemini, cai nos comandos (conta principal).
import type { Banco } from './db.ts';
import type { Servico } from './servico.ts';
import { ErroRegra } from './servico.ts';
import type { ComandosWhatsapp } from './comandos.ts';
import { formatarDataLocal } from './util.ts';
import { resumoMetricas } from './analise.ts';

export type Acao = { tipo: 'aprovar' | 'ajuste' | 'cancelar' | 'ver' | 'confirmar' | 'desistir' | 'criar'; conta?: string; ids?: number[]; motivo?: string; formato?: string; tema?: string };

// Uma conta que a conversa enxerga. A principal vem do construtor; as outras, do main.ts.
export type ContaConversa = {
  slug: string; usuario: string; principal: boolean;
  banco: Banco; servico: Servico; comandos: ComandosWhatsapp;
  hermesLigado: boolean;
  // Endereço do webhook do fluxo de criação no n8n (null = a conta não cria posts pelo WhatsApp).
  fluxo: () => string | null;
};

const FORMATOS = ['carrossel', 'imagem', 'reels'];
type Turno = { quem: 'vitor' | 'painel'; texto: string };

const MAX_HISTORICO = 12;
const APROVAR_SEM_CONFIRMAR = 3;

const INSTRUCOES = `Você é o assistente do painel Social e conversa pelo WhatsApp só com o Vitor. O painel cuida de várias contas do Instagram; elas aparecem em CONTAS abaixo, cada uma com a sua fila, publicados e métricas.
Fale em português do Brasil, informal e curto (mensagem de WhatsApp, sem markdown, sem emojis).
Assuntos: os posts das filas (pautas, artes, legendas, horários), aprovações, ajustes, pedidos de post novo, métricas e ideias de conteúdo de qualquer conta da lista. Fora disso, diga numa frase que você só cuida do Instagram das contas do painel.
Quando o Vitor não disser a conta, use a conta principal. Se o pedido servir para mais de uma conta e não der para saber qual, pergunte. Ao responder sobre uma conta, diga o @ dela quando houver mais de uma.

Você pode pedir ao painel estas ações (campo "acoes"). Toda ação de post leva "conta" (o código da conta, ex.: o que aparece em "conta: ..."):
- aprovar: o Vitor deixou claro que quer aprovar (ex.: "pode aprovar", "manda ver o de sexta", "tá bom esse"). conta + ids dos posts.
- ajuste: ele pediu mudança num post. conta + ids + motivo = o pedido dele, claro e completo, como instrução para quem vai corrigir.
- cancelar: ele quer tirar um post da fila. conta + ids.
- ver: ele quer ver a arte/legenda de um post. conta + ids.
- criar: ele pediu um post NOVO (ex.: "faz um carrossel sobre CRM pra VORP"). conta + formato (carrossel, imagem ou reels; se ele não disser, carrossel) + tema (o assunto que ele pediu, completo). Só para contas marcadas "cria posts pelo n8n: sim". Para as outras, não coloque a ação: diga que essa conta ainda não tem fluxo de criação.
- confirmar: há uma confirmação pendente e ele concordou ("sim", "pode", "confirmo"). conta da confirmação.
- desistir: há uma confirmação pendente e ele recusou. conta da confirmação.
Regras:
- Os ids são de cada conta: o #12 de uma conta não é o #12 de outra. Use só ids que aparecem na FILA ou nos PUBLICADOS da conta que você colocar na ação.
- Para aprovar, ajustar ou cancelar use só ids da FILA. Para ver, pode usar também os PUBLICADOS.
- Se ele pedir para ver/mandar um post ("me manda o de hoje"), coloque a ação ver com a conta e o id. Nunca responda que vai buscar, mandar ou criar sem colocar a ação.
- Métricas: use só os números de MÉTRICAS da conta; se não houver, diga que ainda não tem dado.
- Descubra o post pelo dia, horário, tema ou pela conversa. Se não der para saber qual é, não faça ação: pergunte.
- Na dúvida entre aprovar e só comentar, não aprove: pergunte.
- Nunca diga que já aprovou, cancelou, ajustou ou criou: o painel faz e acrescenta o resultado à sua resposta. Escreva só uma frase curta de conversa.
- Não invente números de métricas nem funções do sistema.
- Não invente pessoas, equipe ou andamento ("o pessoal está fazendo", "já ficou pronto"). Quem corrige os ajustes da conta principal é o agente Hermes, e você não sabe se ele já terminou: só o painel sabe. Se o Vitor perguntar se o ajuste foi feito, olhe o status do post na FILA: "ajuste" = ainda não corrigido; "aguardando_aprovacao" depois do pedido = corrigido e esperando ele aprovar.`;

export class ConversaWhatsapp {
  banco: Banco;
  servico: Servico;
  comandos: ComandosWhatsapp;
  fuso: string;
  apiKey: string | null;
  modelos: string[];
  url: string;
  hermesLigado = false;
  // Todas as contas do painel (o main.ts troca esta função; nos testes fica só a principal).
  contas: () => ContaConversa[] = () => [this.principal()];
  slugPrincipal = 'deliveryzim';
  usuarioPrincipal = 'deliveryzim';

  constructor(banco: Banco, servico: Servico, comandos: ComandosWhatsapp, fuso: string, op: { apiKey: string | null; modelo: string; url?: string }) {
    this.banco = banco;
    this.servico = servico;
    this.comandos = comandos;
    this.fuso = fuso;
    this.apiKey = op.apiKey;
    this.modelos = [...new Set([op.modelo, 'gemini-flash-latest', 'gemini-2.5-flash'])];
    this.url = op.url ?? 'https://generativelanguage.googleapis.com/v1beta';
  }

  principal(): ContaConversa {
    return { slug: this.slugPrincipal, usuario: this.usuarioPrincipal, principal: true, banco: this.banco, servico: this.servico, comandos: this.comandos, hermesLigado: this.hermesLigado, fluxo: () => this.banco.getConfig('fluxo_n8n_url') };
  }

  private lista(): ContaConversa[] {
    const l = this.contas();
    return l.length ? l : [this.principal()];
  }

  private conta(slug: string | undefined): ContaConversa {
    const l = this.lista();
    const s = String(slug ?? '').replace(/^@/, '').toLowerCase();
    return l.find((c) => c.slug === s || c.usuario.toLowerCase() === s) ?? l.find((c) => c.principal) ?? l[0];
  }

  private historico(): Turno[] {
    try { return JSON.parse(this.banco.getConfig('wa_historico') ?? '[]'); } catch { return []; }
  }

  private guardar(t: Turno[]): void {
    this.banco.setConfig('wa_historico', JSON.stringify(t.slice(-MAX_HISTORICO)));
  }

  // A fila de cada conta que o Gemini enxerga (é dela que saem os ids que ele pode usar).
  contexto(): { texto: string; ids: Map<string, Set<number>>; idsVer: Map<string, Set<number>> } {
    const agora = Date.now();
    const ids = new Map<string, Set<number>>();
    const idsVer = new Map<string, Set<number>>();
    const blocos: string[] = [];
    for (const c of this.lista()) {
      const posts = c.banco.listarPosts({ status: ['aguardando_aprovacao', 'ajuste', 'aguardando_arte', 'aprovado', 'rascunho', 'erro'] })
        .filter((p) => !p.agendado_para || new Date(p.agendado_para).getTime() > agora - 86400_000)
        .slice(0, 40);
      const linhas = posts.map((p) => {
        const tema = String(p.legenda ?? '').split('\n')[0].trim().slice(0, 80) || String(p.briefing ?? '').slice(0, 80);
        return `#${p.id} | ${formatarDataLocal(p.agendado_para, this.fuso)} | ${p.tipo} | ${p.status}${p.motivo_ajuste && p.status === 'ajuste' ? ` (ajuste pedido: ${p.motivo_ajuste.slice(0, 80)})` : ''} | ${tema}`;
      });
      const pubs = c.banco.listarPosts({ status: ['publicado'] }).slice(-10);
      const publicados = pubs.map((p) => `#${p.id} publicado ${formatarDataLocal(p.publicado_em ?? p.agendado_para, this.fuso)} (${p.tipo}): ${String(p.legenda ?? '').split('\n')[0].slice(0, 60)}`);
      const pend = c.comandos.pendente();
      ids.set(c.slug, new Set(posts.map((p) => p.id)));
      idsVer.set(c.slug, new Set([...posts.map((p) => p.id), ...pubs.map((p) => p.id)]));
      blocos.push([
        `=== CONTA @${c.usuario} (conta: ${c.slug})${c.principal ? ' [principal]' : ''} | cria posts pelo n8n: ${c.fluxo() ? 'sim' : 'não'} ===`,
        'FILA (id | quando | formato | status | tema):',
        linhas.length ? linhas.join('\n') : '(vazia)',
        publicados.length ? `PUBLICADOS (mais recentes por último):\n${publicados.join('\n')}` : 'PUBLICADOS: nenhum ainda.',
        `MÉTRICAS:\n${this.metricas(c.banco)}`,
        pend ? `CONFIRMAÇÃO PENDENTE: ${pend.acao} ${pend.ids.map((i) => `#${i}`).join(', ')}.` : 'Nenhuma confirmação pendente.',
      ].join('\n'));
    }
    const hoje = formatarDataLocal(new Date().toISOString(), this.fuso);
    const texto = [`Agora: ${hoje} (fuso de Fortaleza).`, `CONTAS: ${this.lista().map((c) => `@${c.usuario} (conta: ${c.slug})`).join(', ')}`, ...blocos].join('\n\n');
    return { texto, ids, idsVer };
  }

  // Resumo curto dos últimos 7 dias (o que o painel já leu da Meta).
  metricas(banco: Banco = this.banco): string {
    try {
      const r = resumoMetricas(banco, this.fuso, 7, () => null);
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
              tipo: { type: 'STRING', enum: ['aprovar', 'ajuste', 'cancelar', 'ver', 'confirmar', 'desistir', 'criar'] },
              conta: { type: 'STRING' },
              ids: { type: 'ARRAY', items: { type: 'INTEGER' } },
              motivo: { type: 'STRING' },
              formato: { type: 'STRING', enum: FORMATOS },
              tema: { type: 'STRING' },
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
        .map((a: any) => {
          const conta = this.conta(a.conta).slug;
          const validos = (a.tipo === 'ver' ? ctx.idsVer : ctx.ids).get(conta) ?? new Set<number>();
          return {
            tipo: a.tipo, conta,
            ids: (Array.isArray(a.ids) ? a.ids : []).map(Number).filter((n: number) => validos.has(n)),
            motivo: a.motivo ? String(a.motivo) : undefined,
            formato: FORMATOS.includes(a.formato) ? a.formato : undefined,
            tema: a.tema ? String(a.tema).trim().slice(0, 500) : undefined,
          };
        })
        .filter((a: Acao) => ['confirmar', 'desistir'].includes(a.tipo) || (a.tipo === 'criar' ? Boolean(a.tema) : a.ids!.length > 0));
      return { resposta: String(dados.resposta ?? '').trim(), acoes };
    }
    throw new Error(ultimoErro || 'Gemini indisponível');
  }

  // Pede um post novo ao fluxo de criação da conta no n8n (o resultado chega depois pelo WhatsApp).
  async criar(c: ContaConversa, formato: string, tema: string): Promise<string> {
    const url = c.fluxo();
    if (!url) return `A conta @${c.usuario} ainda não tem fluxo de criação no n8n, então não consigo gerar post novo para ela por aqui.`;
    try {
      const r = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marca: c.slug, conta: c.slug, acao: 'criar', formato, tema, origem: 'whatsapp' }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) throw new Error(`o n8n respondeu ${r.status}`);
      c.banco.log('whatsapp', 'pedido_criacao_n8n', null, { formato, tema: tema.slice(0, 200) });
      return `Pedi ao fluxo da @${c.usuario}: ${formato} sobre "${tema.slice(0, 120)}". Quando ficar pronto, chega aqui para você revisar.`;
    } catch (e) {
      c.banco.log('sistema', 'falha_pedido_criacao_n8n', null, { msg: (e as Error).message });
      return `Não consegui falar com o fluxo da @${c.usuario} no n8n (${(e as Error).message}). Tente de novo daqui a pouco.`;
    }
  }

  // Executa as ações pedidas e devolve as linhas de resultado (texto do painel, não do Gemini).
  async executar(acoes: Acao[]): Promise<string[]> {
    const saida: string[] = [];
    const varias = this.lista().length > 1;
    for (const a of acoes) {
      const c = this.conta(a.conta);
      const ids = a.ids ?? [];
      const de = varias ? ` (@${c.usuario})` : '';
      if (a.tipo === 'aprovar') {
        if (ids.length > APROVAR_SEM_CONFIRMAR) {
          c.comandos.pedirConfirmacao('aprovar', ids);
          saida.push(`Vou aprovar ${ids.length} posts${de}: ${ids.map((i) => `#${i}`).join(', ')}. Confirma?`);
        } else saida.push(`${c.comandos.aprovar(ids)}${de}`);
      } else if (a.tipo === 'cancelar') {
        c.comandos.pedirConfirmacao('cancelar', ids);
        saida.push(`Tirar da fila${de} ${ids.map((i) => `#${i}`).join(', ')}? Isso não tem volta. Confirma?`);
      } else if (a.tipo === 'ajuste') {
        for (const id of ids) {
          try {
            c.servico.devolver(id, a.motivo?.trim() || 'Ajuste pedido pelo WhatsApp (sem detalhe).', 'whatsapp');
            saida.push(`Ajuste anotado no #${id}${de}: "${(a.motivo ?? '').slice(0, 160)}".`);
          } catch (e) { saida.push(`#${id}${de}: ${e instanceof ErroRegra ? e.message : 'não consegui pedir o ajuste'}`); }
        }
        if (ids.length) {
          saida.push(!c.principal
            ? 'Fica marcado como "Ajuste pedido" no painel dessa conta.'
            : c.hermesLigado ? 'Já mandei para o Hermes: ele corrige (no Canva, se a arte for de lá) e te manda de novo para aprovar.' : 'O agente corrige na próxima rodada (até 2 horas) e te manda de novo.');
        }
      } else if (a.tipo === 'ver') {
        for (const id of ids.slice(0, 3)) saida.push(await c.comandos.ver(id, false));
      } else if (a.tipo === 'criar') {
        saida.push(await this.criar(c, a.formato ?? 'carrossel', a.tema ?? ''));
      } else if (a.tipo === 'confirmar') {
        // Sem conta clara, vale a conta que tem confirmação esperando.
        const alvo = a.conta && c.comandos.pendente() ? c : this.lista().find((x) => x.comandos.pendente()) ?? c;
        const p = alvo.comandos.pendente();
        alvo.banco.setConfig('wa_confirmar', null);
        saida.push(!p ? 'Não tinha nada esperando confirmação.' : p.acao === 'aprovar' ? alvo.comandos.aprovar(p.ids) : alvo.comandos.cancelar(p.ids));
      } else if (a.tipo === 'desistir') {
        for (const x of this.lista()) if (x.comandos.pendente()) x.banco.setConfig('wa_confirmar', null);
      }
    }
    return saida.filter(Boolean);
  }

  async responder(mensagem: string): Promise<string | null> {
    const texto = String(mensagem ?? '').trim().slice(0, 2000);
    if (!texto) return null;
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
