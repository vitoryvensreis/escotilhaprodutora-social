// Ponto de entrada: sobe o servidor e os agendadores de cada conta do Instagram.
// A conta principal vem do .env; as outras são adicionadas pelo painel (Contas) e cada uma
// tem banco, mídias, fila, publicador e rotinas próprios em data/contas/<conta>.
import { carregarConfig, type Config } from './config.ts';
import { Banco } from './db.ts';
import { Midias } from './midias.ts';
import { Graph } from './graph.ts';
import { Publicador } from './publicador.ts';
import { Rotinas } from './rotinas.ts';
import { Servico } from './servico.ts';
import { ServidorMcp } from './mcp.ts';
import { criarTratador } from './web/servidor.ts';
import { criarServidorContas, type ContaAtiva } from './web/multicontas.ts';
import { Drive, arquivarPublicados, enviarPendentesAoDrive, filaDrive, guardarEnviado, liberarLocais } from './drive.ts';
import { Avisos } from './whatsapp.ts';
import { recalcularSemanal } from './horarios.ts';
import { ImagensGemini } from './gemini.ts';
import { MotorArte } from './arte.ts';
import { ComandosWhatsapp } from './comandos.ts';
import { ConversaWhatsapp } from './conversa.ts';
import { join } from 'node:path';
import { aprovarAutomatico, conferirAgenda, textoAviso } from './autonomo.ts';
import { partesNoFuso } from './util.ts';
import { GatilhoHermes } from './hermes.ts';
import { AvisosConta, RegistroContas, rotularTexto, slugDe } from './contas.ts';

const config = carregarConfig();
const usuarioPrincipal = (process.env.CONTA_PRINCIPAL || 'deliveryzim').replace(/^@/, '');
const slugPrincipal = slugDe(usuarioPrincipal) || 'principal';
const registrar = (onde: string) => (e: unknown) => console.error(`[${onde}]`, e);

type Rodando = ContaAtiva & { parar: () => void; banco: Banco; servico: Servico; comandos: ComandosWhatsapp; hermesLigado: boolean };

const bancoPrincipal = new Banco(config.dataDir);
const avisosPrincipal = new Avisos(bancoPrincipal, { url: config.wahaUrl, apiKey: config.wahaApiKey, sessao: config.wahaSessao, para: config.avisoWhatsapp });
const registro = new RegistroContas(bancoPrincipal, config.segredoSessao);
const contas: Rodando[] = [];

function montarConta(dados: { slug: string; usuario: string; igUserId: string; igToken: string; principal: boolean; criadoEm: string | null }): Rodando {
  const { slug, usuario, principal } = dados;
  const dataDir = principal ? config.dataDir : join(config.dataDir, 'contas', slug);
  const baseMidias = principal ? config.baseUrl : `${config.baseUrl}/c/${slug}`;
  const cfg: Config = { ...config, dataDir, igUserId: dados.igUserId, igToken: dados.igToken };
  const rotulo = (t: string) => rotularTexto(t, usuarioPrincipal, usuario);

  const banco = principal ? bancoPrincipal : new Banco(dataDir);
  const avisos = principal ? avisosPrincipal : new AvisosConta(avisosPrincipal, usuario, usuarioPrincipal);
  const avisar = (texto: string) => { avisos.enviar(texto, 'sistema').catch(() => {}); };
  const midias = new Midias(dataDir, banco, baseMidias);
  const graph = new Graph(config.graphUrl, dados.igToken);
  const publicador = new Publicador(banco, midias, graph, { igUserId: dados.igUserId, tentativasMax: config.tentativasMax, avisar });
  const rotinas = new Rotinas(banco, graph, dados.igUserId, dataDir, config.fuso);
  rotinas.avisar = avisar;
  const servico = new Servico(banco, midias, config.fuso, config.horariosPadrao);
  const drive = new Drive(banco, { clientId: config.googleClientId, clientSecret: config.googleClientSecret, baseUrl: config.baseUrl, segredo: config.segredoSessao });
  const imagens = new ImagensGemini(banco, { apiKey: config.geminiApiKey, modelo: config.geminiModeloImagem, limiteDia: config.geminiLimiteDia });
  const motor = new MotorArte(banco, join(import.meta.dirname, '..', 'public'));
  motor.usuario = usuario;
  const mcp = new ServidorMcp(servico, midias, banco, config.fuso, drive, avisos, imagens, motor);
  mcp.rotular = rotulo;

  // O Hermes fica só na conta principal. A conversa pelo WhatsApp entra pela principal e enxerga todas as contas.
  const comandos = new ComandosWhatsapp(banco, servico, avisos, config.fuso, config.baseUrl);
  let conversa: ConversaWhatsapp | null = null;
  let hermesLigado = false;
  if (principal) {
    const hermes = new GatilhoHermes(banco, { url: config.hermesWebhookUrl, segredo: config.hermesWebhookSegredo });
    servico.aoPedirAjuste = (p, quem) => hermes.ajustePedido(p, quem);
    mcp.hermes = hermes;
    hermesLigado = hermes.configurado;
    conversa = new ConversaWhatsapp(banco, servico, comandos, config.fuso, { apiKey: config.geminiApiKey, modelo: config.geminiModeloTexto });
    conversa.hermesLigado = hermesLigado;
    conversa.slugPrincipal = slug;
    conversa.usuarioPrincipal = usuario;
    conversa.contas = () => contas.map((c) => ({ slug: c.slug, usuario: c.usuario, principal: c.principal, banco: c.banco, servico: c.servico, comandos: c.comandos, hermesLigado: c.hermesLigado, fluxo: c.fluxo.ler }));
    comandos.hermesLigado = hermesLigado;
  }
  const fluxo = {
    ler: () => banco.getConfig('fluxo_n8n_url'),
    salvar: (url: string | null) => { banco.setConfig('fluxo_n8n_url', url); banco.log('painel', url ? 'fluxo_n8n_ligado' : 'fluxo_n8n_desligado', null); },
  };
  const tratar = criarTratador({ config: cfg, banco, midias, servico, mcp, rotinas, drive, motor, avisos, conversa });

  // Arquivos novos vão direto para o Drive (se a conta tiver Drive conectado). Se falhar, tenta de novo a cada 10 min.
  const sincronizarDrive = filaDrive(async () => {
    await enviarPendentesAoDrive(drive, midias, banco, config.fuso);
    liberarLocais(drive, midias, banco);
  });
  midias.aoSalvar = sincronizarDrive;
  midias.buscarNoDrive = (id) => drive.baixar(id);
  midias.guardarNoDrive = (buf, m) => guardarEnviado(drive, banco, config.fuso, buf, m);
  midias.miniaturaDoDrive = (id) => drive.miniaturaDoArquivo(id);

  rotinas.adicionar('ultimo_arquivo_drive', 4, () => arquivarPublicados(drive, midias, banco, config.fuso));
  rotinas.adicionar('ultimo_calculo_horarios', 6, () => recalcularSemanal(banco, config.fuso, config.horariosPadrao));
  rotinas.adicionar('ultima_limpeza_soltas', 4, () => rotinas.limparSoltas((a) => midias.removerLocal(a)));

  const onde = (o: string) => registrar(`${slug}:${o}`);
  // Modo automático (ligado só pelo painel de cada conta).
  const autonomo = () => {
    try {
      const texto = textoAviso(aprovarAutomatico(banco, servico), config.fuso, config.baseUrl);
      if (texto) avisar(texto);
      if (Number(partesNoFuso(new Date(), config.fuso).hora) >= 9) {
        const agenda = conferirAgenda(banco, servico, config.fuso, config.baseUrl);
        if (agenda) avisar(agenda);
      }
    } catch (e) { onde('autonomo')(e); }
  };

  const tDrive = setInterval(sincronizarDrive, 10 * 60_000);
  const tPublicador = setInterval(() => publicador.rodar().catch(onde('publicador')), config.publicadorIntervaloMs);
  const tRotinas = setInterval(() => rotinas.tick().catch(onde('rotinas')), 10 * 60_000);
  const tAutonomo = setInterval(autonomo, 10 * 60_000);
  (async () => {
    sincronizarDrive();
    await publicador.recuperar().catch(onde('recuperar'));
    await rotinas.conferirToken().then((r) => console.log(`[${slug}] ${r.mensagem}`)).catch(onde('token'));
    autonomo();
    publicador.rodar().catch(onde('publicador'));
    rotinas.tick().catch(onde('rotinas'));
  })();

  return {
    slug, usuario, principal, ig_user_id: dados.igUserId, criado_em: dados.criadoEm, tratar, graph, banco, servico, comandos, hermesLigado, fluxo,
    parar: () => {
      for (const t of [tDrive, tPublicador, tRotinas, tAutonomo]) clearInterval(t);
      if (!principal) banco.db.close();
    },
  };
}

function ligarSalva(slug: string): void {
  const c = registro.conta(slug);
  const token = c ? registro.token(slug) : null;
  if (!c || !token || contas.some((x) => x.slug === slug)) return;
  contas.push(montarConta({ slug, usuario: c.usuario, igUserId: c.ig_user_id, igToken: token, principal: false, criadoEm: c.criado_em }));
}

contas.push(montarConta({ slug: slugPrincipal, usuario: usuarioPrincipal, igUserId: config.igUserId, igToken: config.igToken, principal: true, criadoEm: null }));
for (const c of registro.listar()) {
  try { ligarSalva(c.slug); } catch (e) { registrar(`conta ${c.slug}`)(e); }
}

const servidor = criarServidorContas({ config, principal: slugPrincipal, registro, contas: () => contas, ligar: ligarSalva });
servidor.listen(config.porta, () => {
  console.log(`escotilhaprodutora-social ouvindo na porta ${config.porta} (${config.baseUrl}) com ${contas.length} conta(s): ${contas.map((c) => `@${c.usuario}`).join(', ')}`);
});

function encerrar(): void {
  for (const c of contas) c.parar();
  servidor.close(() => {
    bancoPrincipal.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);
