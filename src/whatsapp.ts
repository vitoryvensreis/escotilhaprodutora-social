// Avisos no WhatsApp do dono, pela sessão do WAHA que já roda na VPS de mensageria.
// Só manda para um número fixo (AVISO_WHATSAPP): quem usa (painel, Hermes, Claude) não escolhe o destino.
import type { Banco } from './db.ts';

export type ConfigAvisos = { url: string | null; apiKey: string | null; sessao: string; para: string | null };

const LIMITE_DIA = 30;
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

  // Devolve true se o WAHA aceitou. Nunca lança: aviso não pode derrubar quem chamou.
  async enviar(texto: string, origem: string): Promise<{ ok: boolean; erro?: string }> {
    if (!this.configurado) return { ok: false, erro: 'WhatsApp não configurado (WAHA_URL, WAHA_API_KEY e AVISO_WHATSAPP no .env).' };
    const limpo = String(texto ?? '').trim().slice(0, LIMITE_TEXTO);
    if (!limpo) return { ok: false, erro: 'Mensagem vazia.' };
    const hoje = new Date().toISOString().slice(0, 10);
    const chave = `avisos_${hoje}`;
    const enviados = Number(this.banco.getConfig(chave) ?? 0);
    if (enviados >= LIMITE_DIA) return { ok: false, erro: `Limite de ${LIMITE_DIA} avisos por dia atingido.` };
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
      this.banco.setConfig(chave, String(enviados + 1));
      this.banco.log(origem, 'aviso_whatsapp', null, { caracteres: limpo.length });
      return { ok: true };
    } catch (e) {
      const erro = e instanceof Error ? e.message : String(e);
      this.banco.log('sistema', 'falha_aviso_whatsapp', null, { origem, erro });
      return { ok: false, erro };
    }
  }
}
