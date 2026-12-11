// Ponto de entrada: sobe o servidor e os agendadores.
import { carregarConfig } from './config.ts';
import { Banco } from './db.ts';
import { Midias } from './midias.ts';
import { Graph } from './graph.ts';
import { Publicador } from './publicador.ts';
import { Rotinas } from './rotinas.ts';
import { Servico } from './servico.ts';
import { ServidorMcp } from './mcp.ts';
import { criarServidor } from './web/servidor.ts';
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

const config = carregarConfig();
const banco = new Banco(config.dataDir);
const avisos = new Avisos(banco, { url: config.wahaUrl, apiKey: config.wahaApiKey, sessao: config.wahaSessao, para: config.avisoWhatsapp });
const avisar = (texto: string) => { avisos.enviar(texto, 'sistema').catch(() => {}); };
const midias = new Midias(config.dataDir, banco, config.baseUrl);
const graph = new Graph(config.graphUrl, config.igToken);
const publicador = new Publicador(banco, midias, graph, { igUserId: config.igUserId, tentativasMax: config.tentativasMax, avisar });
const rotinas = new Rotinas(banco, graph, config.igUserId, config.dataDir, config.fuso);
rotinas.avisar = avisar;
const servico = new Servico(banco, midias, config.fuso, config.horariosPadrao);
const hermes = new GatilhoHermes(banco, { url: config.hermesWebhookUrl, segredo: config.hermesWebhookSegredo });
servico.aoPedirAjuste = (p, quem) => hermes.ajustePedido(p, quem);
const drive = new Drive(banco, { clientId: config.googleClientId, clientSecret: config.googleClientSecret, baseUrl: config.baseUrl, segredo: config.segredoSessao });
const imagens = new ImagensGemini(banco, { apiKey: config.geminiApiKey, modelo: config.geminiModeloImagem, limiteDia: config.geminiLimiteDia });
const motor = new MotorArte(banco, join(import.meta.dirname, '..', 'public'));
const mcp = new ServidorMcp(servico, midias, banco, config.fuso, drive, avisos, imagens, motor);
mcp.hermes = hermes;
const comandos = new ComandosWhatsapp(banco, servico, avisos, config.fuso, config.baseUrl);
const conversa = new ConversaWhatsapp(banco, servico, comandos, config.fuso, { apiKey: config.geminiApiKey, modelo: config.geminiModeloTexto });
conversa.hermesLigado = hermes.configurado;
comandos.hermesLigado = hermes.configurado;
const servidor = criarServidor({ config, banco, midias, servico, mcp, rotinas, drive, motor, avisos, conversa });

// Arquivos novos vão direto para o Drive (nada é gravado na VPS). Se o Drive falhar na hora, o arquivo
// fica na VPS e a cada 10 min tenta subir de novo; depois da cópia confirmada, sai da VPS.
const sincronizarDrive = filaDrive(async () => {
  await enviarPendentesAoDrive(drive, midias, banco, config.fuso);
  liberarLocais(drive, midias, banco);
});
midias.aoSalvar = sincronizarDrive;
midias.buscarNoDrive = (id) => drive.baixar(id);
midias.guardarNoDrive = (buf, m) => guardarEnviado(drive, banco, config.fuso, buf, m);
midias.miniaturaDoDrive = (id) => drive.miniaturaDoArquivo(id);
setInterval(sincronizarDrive, 10 * 60_000);
sincronizarDrive();

// 4h: guarda no Drive o que foi publicado há mais de um dia e libera espaço na VPS.
rotinas.adicionar('ultimo_arquivo_drive', 4, () => arquivarPublicados(drive, midias, banco, config.fuso));
// 6h: confere se os horários de postagem precisam mudar com as métricas novas (no máximo 1 vez por semana).
rotinas.adicionar('ultimo_calculo_horarios', 6, () => recalcularSemanal(banco, config.fuso, config.horariosPadrao));
rotinas.adicionar('ultima_limpeza_soltas', 4, () => rotinas.limparSoltas((a) => midias.removerLocal(a)));

const registrar = (onde: string) => (e: unknown) => console.error(`[${onde}]`, e);

servidor.listen(config.porta, () => {
  console.log(`escotilhaprodutora-social ouvindo na porta ${config.porta} (${config.baseUrl})`);
});

await publicador.recuperar().catch(registrar('recuperar'));
await rotinas.conferirToken().then((r) => console.log(r.mensagem)).catch(registrar('token'));

const tPublicador = setInterval(() => publicador.rodar().catch(registrar('publicador')), config.publicadorIntervaloMs);
const tRotinas = setInterval(() => rotinas.tick().catch(registrar('rotinas')), 10 * 60_000);

// Modo autônomo (ligado só pelo painel): aprova os posts revisados dos agentes antes do horário e avisa no WhatsApp.
const autonomo = () => {
  try {
    const texto = textoAviso(aprovarAutomatico(banco, servico), config.fuso, config.baseUrl);
    if (texto) avisar(texto);
    if (Number(partesNoFuso(new Date(), config.fuso).hora) >= 9) {
      const agenda = conferirAgenda(banco, servico, config.fuso, config.baseUrl);
      if (agenda) avisar(agenda);
    }
  } catch (e) { registrar('autonomo')(e); }
};
const tAutonomo = setInterval(autonomo, 10 * 60_000);
autonomo();
publicador.rodar().catch(registrar('publicador'));
rotinas.tick().catch(registrar('rotinas'));

function encerrar(): void {
  clearInterval(tPublicador);
  clearInterval(tRotinas);
  clearInterval(tAutonomo);
  servidor.close(() => {
    banco.db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 10_000).unref();
}
process.on('SIGTERM', encerrar);
process.on('SIGINT', encerrar);
