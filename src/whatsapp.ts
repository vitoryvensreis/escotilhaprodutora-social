// Avisos no WhatsApp do dono, pela sessão do WAHA que já roda na VPS de mensageria.
// Só manda para um número fixo (AVISO_WHATSAPP): quem usa (painel, Hermes, Claude) não escolhe o destino.
import type { Banco } from './db.ts';

export type ConfigAvisos = { url: string | null; apiKey: string | null; sessao: string; para: string | null };

const LIMITE_DIA = 30;
const LIMITE_RESPOSTAS_DIA = 200;
const LIMITE_TEXTO = 4000;

export class Avisos {
  banco: Banco;
  cfg: ConfigAvisos;

  constructor(banco: Banco, cfg: ConfigAvisos) {
    this.banco = banco;
    this.cfg = cfg;
  }

  get configurado(): boolean {
    return Boolean(this.cfg.url && this.cfg.apiKey && this.cfg.para);
  }

  private base(): string {
    return (this.cfg.url as string).replace(/\/+$/, '');
  }

  // O WhatsApp pode registrar o número com ou sem o 9 extra: pergunta ao WAHA qual é o certo e guarda.
  private async destino(): Promise<string> {
    const para = this.cfg.para as string;
    try {
      const g = JSON.parse(this.banco.getConfig('aviso_chat_id') ?? 'null') as { para: string; chatId: string } | null;
      if (g && g.para === para && g.chatId) return g.chatId;
    } catch { /* ignora */ }
    const candidatos = [para];
    if (para.startsWith('55') && para.length === 12) candidatos.push(`${para.slice(0, 4)}9${para.slice(4)}`);
    if (para.startsWith('55') && para.length === 13 && para[4] === '9') candidatos.push(`${para.slice(0, 4)}${para.slice(5)}`);
    for (const c of candidatos) {
      try {
        const r = await fetch(`${this.base()}/api/contacts/check-exists?phone=${c}&session=${encodeURIComponent(this.cfg.sessao)}`, {
          headers: { 'X-Api-Key': this.cfg.apiKey as string }, signal: AbortSignal.timeout(15_000),
        });
        if (!r.ok) continue;
        const j = await r.json() as { numberExists?: boolean; chatId?: string };
        if (j.numberExists && j.chatId) {
          const chatId = j.chatId.replace(/@s\.whatsapp\.net$/, '@c.us');
          this.banco.setConfig('aviso_chat_id', JSON.stringify({ para, chatId }));
          return chatId;
        }
      } catch { /* tenta o próximo */ }
    }
    return `${para}@c.us`;
  }

  private async api(metodo: string, caminho: string, corpo?: unknown): Promise<Response> {
    return fetch(`${this.base()}${caminho}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'X-Api-Key': this.cfg.apiKey as string },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
      signal: AbortSignal.timeout(20_000),
    });
  }

  // A mensagem veio do dono? Compara com o número do .env; contas novas do WhatsApp chegam como "@lid"
  // e o WAHA diz a qual número o lid pertence.
  async ehDono(from: string): Promise<boolean> {
    if (!this.configurado || !from || from.endsWith('@g.us')) return false;
    const para = this.cfg.para as string;
    const variantes = new Set([para]);
    if (para.startsWith('55') && para.length === 13 && para[4] === '9') variantes.add(`${para.slice(0, 4)}${para.slice(5)}`);
    if (para.startsWith('55') && para.length === 12) variantes.add(`${para.slice(0, 4)}9${para.slice(4)}`);
    const numero = (jid: string) => jid.split('@')[0].split(':')[0].replace(/\D/g, '');
    if (from.endsWith('@c.us') || from.endsWith('@s.whatsapp.net')) return variantes.has(numero(from));
    if (from.endsWith('@lid')) {
      let mapa: Record<string, string> = {};
      try { mapa = JSON.parse(this.banco.getConfig('wa_lids') ?? '{}'); } catch { mapa = {}; }
      if (mapa[from] === undefined) {
        try {
          const r = await this.api('GET', `/api/${encodeURIComponent(this.cfg.sessao)}/lids/${encodeURIComponent(from)}`);
          const j = r.ok ? await r.json() as { pn?: string | null } : {};
          mapa[from] = j.pn ? numero(j.pn) : '';
          this.banco.setConfig('wa_lids', JSON.stringify(mapa));
        } catch { return false; }
      }
      return Boolean(mapa[from]) && variantes.has(mapa[from]);
    }
    return false;
  }

  // Resposta a um comando do dono: limite próprio, separado dos avisos.
  async responder(texto: string): Promise<{ ok: boolean; erro?: string }> {
    const hoje = new Date().toISOString().slice(0, 10);
    const chave = `respostas_${hoje}`;
    const n = Number(this.banco.getConfig(chave) ?? 0);
    if (n >= LIMITE_RESPOSTAS_DIA) return { ok: false, erro: 'Limite de respostas do dia atingido.' };
    this.banco.setConfig(chave, String(n + 1));
    return this.enviar(texto, 'whatsapp', true);
  }

  // Imagem com legenda (WAHA Plus). Na versão grátis do WAHA não existe: devolve false e quem chamou manda o link.
  async enviarImagem(url: string, legenda: string): Promise<boolean> {
    if (!this.configurado) return false;
    try {
      const r = await this.api('POST', '/api/sendImage', { session: this.cfg.sessao, chatId: await this.destino(), file: { url, mimetype: 'image/jpeg', filename: 'arte.jpg' }, caption: legenda.slice(0, 1000) });
      return r.ok;
    } catch { return false; }
  }

  // Webhook do painel na sessão do WAHA (para receber as mensagens do dono). Mantém os outros webhooks da sessão.
  async situacaoWebhook(url: string): Promise<{ ligado: boolean; erro?: string }> {
    if (!this.configurado) return { ligado: false, erro: 'WhatsApp não configurado.' };
    try {
      const r = await this.api('GET', `/api/sessions/${encodeURIComponent(this.cfg.sessao)}`);
      if (!r.ok) return { ligado: false, erro: `WAHA respondeu ${r.status}` };
      const j = await r.json() as { config?: { webhooks?: { url: string }[] } };
      return { ligado: (j.config?.webhooks ?? []).some((w) => w.url === url) };
    } catch (e) { return { ligado: false, erro: (e as Error).message }; }
  }

  async definirWebhook(url: string, ligar: boolean): Promise<void> {
    if (!this.configurado) throw new Error('WhatsApp não configurado (WAHA_URL, WAHA_API_KEY e AVISO_WHATSAPP no .env).');
    const sessao = encodeURIComponent(this.cfg.sessao);
    const r = await this.api('GET', `/api/sessions/${sessao}`);
    if (!r.ok) throw new Error(`WAHA respondeu ${r.status} ao ler a sessão.`);
    const atual = await r.json() as { name?: string; config?: Record<string, unknown> & { webhooks?: { url: string; events?: string[] }[] } };
    const config = { ...(atual.config ?? {}) };
    const outros = (config.webhooks ?? []).filter((w) => w.url !== url);
    config.webhooks = ligar ? [...outros, { url, events: ['message'] }] : outros;
    const p = await this.api('PUT', `/api/sessions/${sessao}`, { name: atual.name ?? this.cfg.sessao, config });
    if (!p.ok) throw new Error(`WAHA respondeu ${p.status} ao salvar a sessão.`);
    this.banco.log('painel', ligar ? 'whatsapp_comandos_ligado' : 'whatsapp_comandos_desligado', null, null);
  }

  // Devolve true se o WAHA aceitou. Nunca lança: aviso não pode derrubar quem chamou.
  async enviar(texto: string, origem: string, semLimite = false): Promise<{ ok: boolean; erro?: string }> {
    if (!this.configurado) return { ok: false, erro: 'WhatsApp não configurado (WAHA_URL, WAHA_API_KEY e AVISO_WHATSAPP no .env).' };
    const limpo = String(texto ?? '').trim().slice(0, LIMITE_TEXTO);
    if (!limpo) return { ok: false, erro: 'Mensagem vazia.' };
    const hoje = new Date().toISOString().slice(0, 10);
    const chave = `avisos_${hoje}`;
    const enviados = Number(this.banco.getConfig(chave) ?? 0);
    if (!semLimite && enviados >= LIMITE_DIA) return { ok: false, erro: `Limite de ${LIMITE_DIA} avisos por dia atingido.` };
    try {
      const chatId = await this.destino();
      const r = await fetch(`${this.base()}/api/sendText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': this.cfg.apiKey as string },
        body: JSON.stringify({ session: this.cfg.sessao, chatId, text: limpo }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) {
        const detalhe = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
        const erro = `WAHA respondeu ${r.status}${detalhe ? `: ${detalhe}` : ''}`;
        this.banco.setConfig('aviso_chat_id', null);
        this.banco.log('sistema', 'falha_aviso_whatsapp', null, { origem, erro });
        return { ok: false, erro };
      }
      if (!semLimite) this.banco.setConfig(chave, String(enviados + 1));
      this.banco.log(origem, 'aviso_whatsapp', null, { caracteres: limpo.length });
      return { ok: true };
    } catch (e) {
      const erro = e instanceof Error ? e.message : String(e);
      this.banco.log('sistema', 'falha_aviso_whatsapp', null, { origem, erro });
      return { ok: false, erro };
    }
  }
}
