// Gatilho do Hermes: quando o Vitor pede ajuste (WhatsApp ou painel), o painel avisa o Hermes na hora
// pelo webhook do gateway dele (HMAC V2: X-Webhook-Timestamp + X-Webhook-Signature-V2), em vez de
// esperar a rotina de 2 em 2 horas. Vários ajustes seguidos (ex.: "ajusta todos") viram um só aviso.
// Se o Hermes não responder, nada se perde: o post continua "Ajuste pedido" e a rotina pega depois.
import { createHmac, randomUUID } from 'node:crypto';
import type { Banco } from './db.ts';

export type ConfigHermes = { url: string | null; segredo: string | null; esperaMs?: number };
type Pedido = { id: number; motivo: string; canva: boolean; quem: string };

export class GatilhoHermes {
  banco: Banco;
  cfg: ConfigHermes;
  private fila = new Map<number, Pedido>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(banco: Banco, cfg: ConfigHermes) {
    this.banco = banco;
    this.cfg = cfg;
  }

  get configurado(): boolean {
    return Boolean(this.cfg.url && this.cfg.segredo);
  }

  // Guarda o pedido e manda alguns segundos depois, juntando os que chegarem nesse meio tempo.
  ajustePedido(post: { id: number; motivo_ajuste?: string | null; observacao?: string | null }, quem: string): void {
    if (!this.configurado) return;
    this.fila.set(post.id, {
      id: post.id,
      motivo: String(post.motivo_ajuste ?? '').slice(0, 400),
      canva: /canva\.com\//i.test(String(post.observacao ?? '')),
      quem,
    });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = null; this.enviar().catch(() => {}); }, this.cfg.esperaMs ?? 20_000);
    this.timer.unref?.();
  }

  async enviar(): Promise<boolean> {
    const pedidos = [...this.fila.values()];
    this.fila.clear();
    if (!pedidos.length || !this.configurado) return false;
    const origem = pedidos.some((p) => p.quem === 'whatsapp') ? 'WhatsApp' : 'painel';
    const resumo = pedidos.map((p) => `#${p.id}${p.canva ? ' (arte no Canva)' : ''}: ${p.motivo}`).join('\n');
    const corpo = JSON.stringify({
      event_type: 'ajuste_pedido',
      origem,
      ids: pedidos.map((p) => `#${p.id}`).join(', '),
      resumo,
      posts: pedidos,
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const assinatura = createHmac('sha256', this.cfg.segredo as string).update(`${ts}.${corpo}`).digest('hex');
    try {
      const r = await fetch(this.cfg.url as string, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Timestamp': ts,
          'X-Webhook-Signature-V2': assinatura,
          'X-Request-ID': randomUUID(),
        },
        body: corpo,
        signal: AbortSignal.timeout(15_000),
      });
      const ok = r.ok;
      this.banco.log('sistema', ok ? 'hermes_avisado' : 'hermes_falhou', null, { ids: pedidos.map((p) => p.id), status: r.status });
      this.banco.setConfig('hermes_ultimo_aviso', JSON.stringify({ em: new Date().toISOString(), ok, status: r.status }));
      return ok;
    } catch (e) {
      this.banco.log('sistema', 'hermes_falhou', null, { ids: pedidos.map((p) => p.id), msg: (e as Error).message });
      this.banco.setConfig('hermes_ultimo_aviso', JSON.stringify({ em: new Date().toISOString(), ok: false, erro: (e as Error).message }));
      return false;
    }
  }
}
