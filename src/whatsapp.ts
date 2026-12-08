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
      const r = await fetch(`${(this.cfg.url as string).replace(/\/+$/, '')}/api/sendText`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': this.cfg.apiKey as string },
        body: JSON.stringify({ session: this.cfg.sessao, chatId: `${this.cfg.para}@c.us`, text: limpo }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) {
        const erro = `WAHA respondeu ${r.status}`;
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
