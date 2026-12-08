// Funções pequenas usadas em vários módulos.
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';

export function agoraIso(): string {
  return new Date().toISOString();
}

export function idAleatorio(bytes = 18): string {
  return randomBytes(bytes).toString('base64url');
}

export function escapar(texto: unknown): string {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Senha do painel: guardada como "scrypt:salt:hash" (gerada com `node scripts/hash-senha.ts`).
export function gerarHashSenha(senha: string): string {
  const salt = randomBytes(16).toString('base64url');
  const hash = scryptSync(senha, salt, 64).toString('base64url');
  return `scrypt:${salt}:${hash}`;
}

export function conferirSenha(senha: string, guardado: string): boolean {
  const partes = guardado.split(':');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;
  const esperado = Buffer.from(partes[2], 'base64url');
  const calculado = scryptSync(senha, partes[1], esperado.length);
  return calculado.length === esperado.length && timingSafeEqual(calculado, esperado);
}

export function assinar(valor: string, segredo: string): string {
  return createHmac('sha256', segredo).update(valor).digest('base64url');
}

export function iguaisSeguro(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

// Datas: o banco guarda UTC (ISO). O painel mostra e recebe no fuso configurado.
export function formatarDataLocal(iso: string | null, fuso: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: fuso, weekday: 'short', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(iso));
}

// Valor para <input type="datetime-local"> no fuso configurado.
export function paraInputLocal(iso: string | null, fuso: string): string {
  if (!iso) return '';
  const p = partesNoFuso(new Date(iso), fuso);
  return `${p.ano}-${p.mes}-${p.dia}T${p.hora}:${p.minuto}`;
}

// Converte "2026-12-14T15:00" (hora local do fuso) para ISO UTC.
export function deInputLocal(valor: string, fuso: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(valor || '');
  if (!m) return null;
  const alvoUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // Descobre o deslocamento do fuso nesse instante e corrige.
  const p = partesNoFuso(new Date(alvoUtc), fuso);
  const comoUtc = Date.UTC(+p.ano, +p.mes - 1, +p.dia, +p.hora, +p.minuto);
  const deslocamento = comoUtc - alvoUtc;
  return new Date(alvoUtc - deslocamento).toISOString();
}

export function partesNoFuso(d: Date, fuso: string) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: fuso, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  });
  const o: Record<string, string> = {};
  for (const parte of f.formatToParts(d)) o[parte.type] = parte.value;
  const dias: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { ano: o.year, mes: o.month, dia: o.day, hora: o.hour, minuto: o.minute, diaSemana: dias[o.weekday] ?? 0 };
}

export function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
