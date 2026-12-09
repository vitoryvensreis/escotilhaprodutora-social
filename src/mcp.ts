// Servidor MCP (Streamable HTTP, respostas em JSON) para o Claude e o Hermes.
// Nenhuma ferramenta aprova ou publica: tudo que a IA cria espera a aprovação no painel.
import { resumoMetricas } from './analise.ts';
import type { Avisos } from './whatsapp.ts';
import type { Origem } from './db.ts';
import type { Servico } from './servico.ts';
import type { Midias } from './midias.ts';
import { analisarHorarios, definirHorarios, formatarHorario, horariosAtivos } from './horarios.ts';
import type { Banco } from './db.ts';
import { ErroRegra } from './servico.ts';
import { importarDoDrive, type Drive } from './drive.ts';
import { deInputLocal, formatarDataLocal } from './util.ts';

const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

type Ferramenta = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  executar: (args: any, origem: Origem) => Promise<unknown>;
};

export class ServidorMcp {
  servico: Servico;
  midias: Midias;
  banco: Banco;
  fuso: string;
  drive: Drive | null;
  avisos: Avisos | null;
  ferramentas: Ferramenta[];

  constructor(servico: Servico, midias: Midias, banco: Banco, fuso: string, drive: Drive | null = null, avisos: Avisos | null = null) {
    this.avisos = avisos;
    this.servico = servico;
    this.midias = midias;
    this.banco = banco;
    this.fuso = fuso;
    this.drive = drive;
    this.ferramentas = this.definirFerramentas();
  }

  // Aceita "2026-12-14T15:00" (hora local do fuso) ou ISO com fuso/Z.
  private data(valor: unknown): string | null {
    if (valor === null || valor === undefined || valor === '') return null;
    const s = String(valor);
    if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
      const d = new Date(s);
      if (Number.isNaN(d.getTime())) throw new ErroRegra(`Data inválida: ${s}`);
      return d.toISOString();
    }
    const iso = deInputLocal(s, this.fuso);
    if (!iso) throw new ErroRegra(`Data inválida: ${s}. Use AAAA-MM-DDTHH:MM.`);
    return iso;
  }

  private resumo(p: any) {
    return {
      id: p.id, tipo: p.tipo, status: p.status, criado_por: p.criado_por,
      agendado_para: p.agendado_para, agendado_local: formatarDataLocal(p.agendado_para, this.fuso),
      legenda: p.legenda, observacao: p.observacao, erro: p.erro, permalink: p.permalink,
      midias: (p.midias ?? []).map((m: any) => ({ id: m.id, tipo: m.tipo, url: m.url, largura: m.largura, altura: m.altura })),
      capa: p.capa ? { id: p.capa.id, url: p.capa.url } : null,
      capa_quadro_ms: p.thumb_offset_ms,
      compartilhar_story: Boolean(p.compartilhar_story),
      story_post_id: p.story_post_id ?? null,
      origem_post_id: p.origem_post_id ?? null,
    };
  }

  private definirFerramentas(): Ferramenta[] {
    const idSchema = { type: 'integer', description: 'ID do post' };
    const dataSchema = { type: 'string', description: 'Data e hora no fuso de Fortaleza, formato AAAA-MM-DDTHH:MM (ou ISO com fuso).' };
    return [
      {
        name: 'listar_posts',
        description: 'Lista os posts da fila do Instagram @deliveryzim, com status, data, legenda e links das mídias.',
        inputSchema: {
          type: 'object',
          properties: {
            status: { type: 'array', items: { type: 'string', enum: ['rascunho', 'aguardando_aprovacao', 'aprovado', 'publicando', 'publicado', 'erro', 'cancelado'] }, description: 'Filtra por status. Padrão: todos menos cancelado.' },
            dias: { type: 'integer', description: 'Janela a partir de hoje (padrão 30). Use negativo para olhar para trás.' },
          },
        },
        executar: async (a) => {
          const status = a.status?.length ? a.status : ['rascunho', 'aguardando_aprovacao', 'aprovado', 'publicando', 'publicado', 'erro'];
          const dias = Number.isFinite(a.dias) ? a.dias : 30;
          const agora = Date.now();
          const [de, ate] = dias >= 0
            ? [new Date(agora - 86400_000).toISOString(), new Date(agora + dias * 86400_000).toISOString()]
            : [new Date(agora + dias * 86400_000).toISOString(), new Date(agora + 86400_000).toISOString()];
          return this.banco.listarPosts({ status, de, ate }).map((p) => this.resumo(this.servico.completo(p)));
        },
      },
      {
        name: 'obter_post',
        description: 'Mostra um post da fila com todos os detalhes.',
        inputSchema: { type: 'object', properties: { id: idSchema }, required: ['id'] },
        executar: async (a) => this.resumo(this.servico.obter(a.id)),
      },
      {
        name: 'enviar_midia',
        description: 'Envia uma imagem (JPEG, PNG ou WEBP, proporção entre 4:5 e 1,91:1; ideal 1080x1350) ou vídeo MP4 por link público ou base64. Devolve o id da mídia para usar em criar_post.',
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Link público http(s) do arquivo.' },
            base64: { type: 'string', description: 'Conteúdo do arquivo em base64 (alternativa ao link).' },
            finalidade: { type: 'string', enum: ['feed', 'capa'], description: 'Use "capa" para a imagem de capa de um reels (qualquer proporção; ideal 9:16).' },
          },
        },
        executar: async (a) => {
          let buf: Buffer;
          if (a.url) buf = await this.midias.baixar(String(a.url));
          else if (a.base64) buf = Buffer.from(String(a.base64).replace(/^data:[^,]+,/, ''), 'base64');
          else throw new ErroRegra('Informe url ou base64.');
          // Link de arquivo que já está no Drive: guarda o id para não subir uma cópia.
          const idDrive = a.url ? /(?:googleusercontent\.com\/d\/|drive\.google\.com\/(?:file\/d\/|uc\?(?:export=\w+&)?id=))([\w-]{20,})/.exec(String(a.url))?.[1] ?? null : null;
          const m = await this.midias.salvar(buf, { finalidade: a.finalidade === 'capa' ? 'capa' : 'feed', driveFileId: idDrive });
          return { id: m.id, tipo: m.tipo, url: this.midias.urlPublica(m.arquivo), largura: m.largura, altura: m.altura };
        },
      },
      {
        name: 'criar_post',
        description: 'Cria um post na fila. Ele entra como "aguardando_aprovacao" e só é publicado depois que o Vitor aprovar no painel. O tipo é detectado pelas mídias (1 vídeo = reels, 1 imagem = post, 2+ = carrossel). Para stories, use formato "story" com 1 imagem ou 1 vídeo (sem legenda: stories não têm). Em posts do feed, compartilhar_story repete o post nos stories logo depois de publicar.',
        inputSchema: {
          type: 'object',
          properties: {
            tipo: { type: 'string', enum: ['auto', 'imagem', 'carrossel', 'reels', 'story'], description: 'Opcional; padrão auto.' },
            formato: { type: 'string', enum: ['feed', 'story'], description: 'Com 1 mídia: feed (post ou reels, padrão) ou story.' },
            compartilhar_story: { type: 'boolean', description: 'Posts do feed: também mostrar nos stories depois de publicar.' },
            legenda: { type: 'string', description: 'Legenda completa com hashtags (máx. 2.200 caracteres, 30 hashtags).' },
            agendado_para: dataSchema,
            midia_ids: { type: 'array', items: { type: 'integer' }, description: 'IDs devolvidos por enviar_midia, na ordem do carrossel.' },
            observacao: { type: 'string', description: 'Nota para quem aprova (tema, objetivo, fonte).' },
            capa_midia_id: { type: 'integer', description: 'Reels: id da imagem de capa (enviar_midia com finalidade "capa").' },
            capa_quadro_ms: { type: 'integer', description: 'Reels sem imagem de capa: momento do vídeo, em milissegundos, usado como capa.' },
          },
          required: ['midia_ids'],
        },
        executar: async (a, origem) => this.resumo(this.servico.criar({
          tipo: a.tipo ?? 'auto', legenda: a.legenda ?? '', agendado_para: this.data(a.agendado_para),
          formato: a.formato === 'story' ? 'story' : 'feed', compartilhar_story: Boolean(a.compartilhar_story),
          midia_ids: a.midia_ids ?? [], observacao: a.observacao ?? null,
          capa_midia_id: a.capa_midia_id ?? null, thumb_offset_ms: a.capa_quadro_ms ?? null,
        }, origem)),
      },
      {
        name: 'editar_post',
        description: 'Altera um post ainda não publicado. Se ele já estava aprovado, volta para aprovação.',
        inputSchema: {
          type: 'object',
          properties: {
            id: idSchema,
            tipo: { type: 'string', enum: ['imagem', 'carrossel', 'reels', 'story'] },
            formato: { type: 'string', enum: ['feed', 'story'] },
            compartilhar_story: { type: 'boolean' },
            legenda: { type: 'string' },
            agendado_para: dataSchema,
            midia_ids: { type: 'array', items: { type: 'integer' } },
            observacao: { type: 'string' },
            capa_midia_id: { type: ['integer', 'null'] },
            capa_quadro_ms: { type: ['integer', 'null'] },
          },
          required: ['id'],
        },
        executar: async (a, origem) => {
          const dados: Record<string, unknown> = {};
          for (const k of ['tipo', 'formato', 'compartilhar_story', 'legenda', 'midia_ids', 'observacao', 'capa_midia_id']) if (a[k] !== undefined) dados[k] = a[k];
          if (a.capa_quadro_ms !== undefined) dados.thumb_offset_ms = a.capa_quadro_ms;
          if (a.agendado_para !== undefined) dados.agendado_para = this.data(a.agendado_para);
          return this.resumo(this.servico.editar(a.id, dados, origem));
        },
      },
      {
        name: 'listar_drive',
        description: 'Lista imagens, vídeos e subpastas de uma pasta do Google Drive (padrão: a pasta da biblioteca escolhida no painel).',
        inputSchema: { type: 'object', properties: { pasta_id: { type: 'string', description: 'ID da pasta; omita para a biblioteca.' } } },
        executar: async (a) => {
          const drive = this.exigirDrive();
          const pasta = a.pasta_id || drive.pastaBiblioteca()?.id || 'root';
          const r = await drive.listar(pasta);
          return { pasta: { id: r.pasta.id, nome: r.pasta.name }, itens: r.itens.map((i) => ({ id: i.id, nome: i.name, tipo: i.mimeType.includes('folder') ? 'pasta' : i.mimeType.startsWith('video/') ? 'video' : 'imagem', modificado: i.modifiedTime })) };
        },
      },
      {
        name: 'importar_drive',
        description: 'Traz arquivos do Google Drive para a fila e devolve os ids de mídia para usar em criar_post.',
        inputSchema: {
          type: 'object',
          properties: {
            arquivo_ids: { type: 'array', items: { type: 'string' }, description: 'IDs dos arquivos no Drive (de listar_drive).' },
            finalidade: { type: 'string', enum: ['feed', 'capa'] },
          },
          required: ['arquivo_ids'],
        },
        executar: async (a) => importarDoDrive(this.exigirDrive(), this.midias, this.banco, a.arquivo_ids ?? [], a.finalidade === 'capa' ? 'capa' : 'feed'),
      },
      {
        name: 'cancelar_post',
        description: 'Tira um post da fila (não apaga posts já publicados no Instagram).',
        inputSchema: { type: 'object', properties: { id: idSchema }, required: ['id'] },
        executar: async (a, origem) => this.resumo(this.servico.cancelar(a.id, origem)),
      },
      {
        name: 'horarios_livres',
        description: 'Horários de postagem dos próximos dias que ainda não têm post (os horários vêm da análise das métricas; veja analisar_horarios).',
        inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Quantos dias à frente (padrão 7).' } } },
        executar: async (a) => this.servico.horariosLivres(Number.isFinite(a.dias) ? a.dias : 7)
          .map((iso) => ({ agendado_para: iso, local: formatarDataLocal(iso, this.fuso) })),
      },
      {
        name: 'analisar_horarios',
        description: 'Mostra os horários de postagem em uso, de onde vieram, e a proposta calculada pelas métricas (seguidores online por hora e alcance dos posts por hora de publicação). Use antes de definir_horarios.',
        inputSchema: { type: 'object', properties: {} },
        executar: async () => {
          const ativos = horariosAtivos(this.banco, this.servico.horariosPadrao);
          const a = analisarHorarios(this.banco, this.fuso, this.servico.horariosPadrao);
          return {
            em_uso: ativos.horarios.map((h) => ({ valor: h, texto: formatarHorario(h) })),
            origem: ativos.definicao ? { origem: ativos.definicao.origem, motivo: ativos.definicao.motivo, definido_em: ativos.definicao.definido_em } : { origem: 'padrao_env' },
            proposta: a.proposta.map((h) => ({ valor: h, texto: formatarHorario(h) })),
            motivo_proposta: a.motivo, base: a.base,
            seguidores_por_hora: a.seguidores_por_hora, desempenho_por_hora: a.desempenho_por_hora,
          };
        },
      },
      {
        name: 'definir_horarios',
        description: 'Define os horários de postagem (usados por horarios_livres). Formato "dia:HH:MM", dia 0 = domingo a 6 = sábado; ex.: ["1:18:00","3:12:00"]. Exige motivo baseado em métricas ou pesquisa. Não mexe em posts já agendados.',
        inputSchema: {
          type: 'object',
          properties: {
            horarios: { type: 'array', items: { type: 'string' } },
            motivo: { type: 'string', description: 'Por que esses horários (dados usados). Aparece no painel para o Vitor.' },
          },
          required: ['horarios', 'motivo'],
        },
        executar: async (a) => {
          if (!String(a.motivo ?? '').trim()) throw new ErroRegra('Explique o motivo dos horários.');
          let d;
          try { d = definirHorarios(this.banco, a.horarios, String(a.motivo), 'agente'); } catch (e) { throw new ErroRegra((e as Error).message); }
          return { horarios: d.horarios.map((h) => ({ valor: h, texto: formatarHorario(h) })), motivo: d.motivo };
        },
      },
      {
        name: 'metricas_posts',
        description: 'Última leitura das métricas de cada post publicado (visualizações, alcance, curtidas, comentários, salvamentos, compartilhamentos).',
        inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Posts publicados nos últimos N dias (padrão 30).' } } },
        executar: async (a) => {
          const dias = Number.isFinite(a.dias) ? a.dias : 30;
          return this.banco.metricasPosts(new Date(Date.now() - dias * 86400_000).toISOString())
            .map((r: any) => ({ ...r, legenda: String(r.legenda ?? '').slice(0, 140) }));
        },
      },
      {
        name: 'metricas_conta',
        description: 'Seguidores, alcance, visualizações e cliques no link da bio por dia.',
        inputSchema: { type: 'object', properties: { dias: { type: 'integer', description: 'Últimos N dias (padrão 30).' } } },
        executar: async (a) => {
          const dias = Number.isFinite(a.dias) ? a.dias : 30;
          return this.banco.metricasConta(new Date(Date.now() - dias * 86400_000).toISOString().slice(0, 10));
        },
      },
      {
        name: 'resumo_metricas',
        description: 'Resumo completo do período para analisar e planejar: totais com o período anterior, série diária, interações por tipo, alcance de seguidores x não seguidores, desempenho médio por formato (reels, carrossel, post, stories), ranking dos posts, horários com mais seguidores online e público (idade, gênero, cidades).',
        inputSchema: { type: 'object', properties: { dias: { type: 'integer', enum: [7, 30, 90], description: 'Período (padrão 30).' } } },
        executar: async (a) => {
          const dias = [7, 30, 90].includes(a.dias) ? a.dias : 30;
          const r = resumoMetricas(this.banco, this.fuso, dias, () => null);
          const enxuto = (p: any) => ({ ...p, legenda: p.legenda.slice(0, 120), miniatura: undefined });
          return { ...r, posts: r.posts.map(enxuto), stories: r.stories.map(enxuto) };
        },
      },
      {
        name: 'avisar_whatsapp',
        description: 'Manda uma mensagem de texto para o WhatsApp do Vitor (dono). Só vai para ele: não aceita outro número. Use para o relatório semanal, aviso de pauta pronta e alertas. Até 4.000 caracteres; limite de 30 por dia.',
        inputSchema: { type: 'object', properties: { texto: { type: 'string' } }, required: ['texto'] },
        executar: async (a, origem) => {
          if (!this.avisos) throw new Error('Avisos por WhatsApp não estão disponíveis neste servidor.');
          const r = await this.avisos.enviar(String(a.texto ?? ''), origem);
          if (!r.ok) throw new Error(r.erro);
          return { enviado: true };
        },
      },
      {
        name: 'status_servico',
        description: 'Situação do serviço: token da Meta e contagem de posts por status.',
        inputSchema: { type: 'object', properties: {} },
        executar: async () => {
          const contagem = this.banco.db.prepare('SELECT status, COUNT(*) AS total FROM posts GROUP BY status').all();
          return {
            token_status: this.banco.getConfig('token_status') ?? 'ainda não conferido',
            token_conferido_em: this.banco.getConfig('token_conferido_em'),
            token_erro: this.banco.getConfig('token_erro'),
            whatsapp_configurado: Boolean(this.avisos?.configurado),
            posts: contagem,
          };
        },
      },
    ];
  }

  private exigirDrive(): Drive {
    if (!this.drive || !this.drive.conectado) throw new ErroRegra('Google Drive não conectado. Conecte em Configurações no painel.');
    return this.drive;
  }

  // Processa uma mensagem JSON-RPC (ou um lote). Devolve null para notificações.
  async processar(msg: any, origem: Origem): Promise<any | null> {
    if (Array.isArray(msg)) {
      const r = (await Promise.all(msg.map((m) => this.processar(m, origem)))).filter((x) => x !== null);
      return r.length ? r : null;
    }
    if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Requisição inválida' } };
    }
    const id = msg.id;
    const ehNotificacao = id === undefined || id === null;
    const ok = (result: unknown) => (ehNotificacao ? null : { jsonrpc: '2.0', id, result });
    const erro = (code: number, message: string) => (ehNotificacao ? null : { jsonrpc: '2.0', id, error: { code, message } });

    switch (msg.method) {
      case 'initialize': {
        const pedida = msg.params?.protocolVersion;
        return ok({
          protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'escotilhaprodutora-social', version: '0.3.0' },
          instructions: 'Fila de posts do Instagram @deliveryzim. Fluxo: enviar_midia (ou importar_drive) para cada imagem ou vídeo, depois criar_post com os ids e um horário de horarios_livres. O tipo é detectado sozinho; stories com formato "story". Para analisar resultados, use resumo_metricas. Os posts ficam aguardando aprovação do Vitor no painel; nenhuma ferramenta publica direto. Horários no fuso America/Fortaleza.',
        });
      }
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: this.ferramentas.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
      case 'tools/call': {
        const f = this.ferramentas.find((t) => t.name === msg.params?.name);
        if (!f) return erro(-32602, `Ferramenta desconhecida: ${msg.params?.name}`);
        try {
          const resultado = await f.executar(msg.params?.arguments ?? {}, origem);
          return ok({ content: [{ type: 'text', text: JSON.stringify(resultado, null, 2) }], structuredContent: Array.isArray(resultado) ? { itens: resultado } : resultado });
        } catch (e) {
          const texto = e instanceof Error ? e.message : String(e);
          return ok({ content: [{ type: 'text', text: texto }], isError: true });
        }
      }
      default:
        if (msg.method.startsWith('notifications/')) return null;
        return erro(-32601, `Método não suportado: ${msg.method}`);
    }
  }
}
