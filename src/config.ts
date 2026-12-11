// Configuração lida das variáveis de ambiente (arquivo .env no servidor, fora do git).
import { resolve } from 'node:path';

function obrigatoria(nome: string): string {
  const v = process.env[nome];
  if (!v) throw new Error(`Variável de ambiente ${nome} não definida`);
  return v;
}

export type Config = {
  porta: number;
  baseUrl: string;
  dataDir: string;
  fuso: string;
  igUserId: string;
  igToken: string;
  graphUrl: string;
  senhaPainelHash: string;
  segredoSessao: string;
  mcpToken: string;
  horariosPadrao: string[];
  publicadorIntervaloMs: number;
  tentativasMax: number;
  googleClientId: string | null;
  googleClientSecret: string | null;
  wahaUrl: string | null;
  wahaApiKey: string | null;
  wahaSessao: string;
  avisoWhatsapp: string | null;
  geminiApiKey: string | null;
  geminiModeloImagem: string;
  geminiModeloTexto: string;
  geminiLimiteDia: number;
  hermesWebhookUrl: string | null;
  hermesWebhookSegredo: string | null;
};

export function carregarConfig(): Config {
  const graphHost = process.env.GRAPH_HOST || 'https://graph.facebook.com';
  const graphVersao = process.env.GRAPH_VERSION || 'v25.0';
  return {
    porta: Number(process.env.PORT || 3080),
    baseUrl: obrigatoria('BASE_URL').replace(/\/+$/, ''),
    dataDir: resolve(process.env.DATA_DIR || './data'),
    fuso: process.env.TZ || 'America/Fortaleza',
    igUserId: obrigatoria('IG_USER_ID'),
    igToken: obrigatoria('IG_TOKEN'),
    graphUrl: `${graphHost.replace(/\/+$/, '')}/${graphVersao}`,
    senhaPainelHash: obrigatoria('PAINEL_SENHA_HASH'),
    segredoSessao: obrigatoria('SESSAO_SEGREDO'),
    mcpToken: obrigatoria('MCP_TOKEN'),
    horariosPadrao: (process.env.HORARIOS_PADRAO || '1:15:00,2:15:00,3:15:00,4:15:00,5:15:00,6:10:00')
      .split(',').map((s) => s.trim()).filter(Boolean),
    publicadorIntervaloMs: Number(process.env.PUBLICADOR_INTERVALO_MS || 60_000),
    tentativasMax: Number(process.env.TENTATIVAS_MAX || 3),
    googleClientId: process.env.GOOGLE_CLIENT_ID || null,
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || null,
    wahaUrl: process.env.WAHA_URL || null,
    wahaApiKey: process.env.WAHA_API_KEY || null,
    wahaSessao: process.env.WAHA_SESSAO || 'default',
    avisoWhatsapp: (process.env.AVISO_WHATSAPP || '').replace(/\D/g, '') || null,
    geminiApiKey: process.env.GEMINI_API_KEY || null,
    geminiModeloImagem: process.env.GEMINI_MODELO_IMAGEM || 'gemini-3.1-flash-image',
    geminiModeloTexto: process.env.GEMINI_MODELO_TEXTO || 'gemini-flash-latest',
    geminiLimiteDia: Number(process.env.GEMINI_LIMITE_DIA || 30),
    hermesWebhookUrl: process.env.HERMES_WEBHOOK_URL || null,
    hermesWebhookSegredo: process.env.HERMES_WEBHOOK_SEGREDO || null,
  };
}
