// Comandos do dono pelo WhatsApp: ver a fila, ver a arte, aprovar, pedir ajuste e cancelar.
// Só o número do .env (AVISO_WHATSAPP) é atendido; qualquer outro é ignorado em silêncio.
// Ações em lote ou que não têm volta (aprovar tudo, cancelar) pedem "SIM" antes.
import type { Banco } from './db.ts';
import type { Servico, PostCompleto } from './servico.ts';
import { ErroRegra } from './servico.ts';
import type { Avisos } from './whatsapp.ts';
import { formatarDataLocal } from './util.ts';

type Pendente = { acao: 'aprovar' | 'cancelar'; ids: number[]; expira: number };

const AJUDA = [
  'Comandos do Social @deliveryzim:',
  'fila - o que espera sua aprovação',
  'ver 12 - mostra a arte e a legenda do post #12',
  'aprovar 12 - aprova o #12 (pode mandar vários: aprovar 12 13)',
  'aprovar tudo - aprova tudo que está esperando',
  'ajuste 12 troca o título do slide 2 por ... - devolve para o agente corrigir',
  'cancelar 12 - tira o #12 da fila',
].join('\n');

export function normalizar(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

function ids(t: string): number[] {
  return [...new Set((t.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0))].slice(0, 20);
}

export class ComandosWhatsapp {
  banco: Banco;
  servico: Servico;
  avisos: Avisos;
  fuso: string;
  baseUrl: string;
  hermesLigado = false;

  constructor(banco: Banco, servico: Servico, avisos: Avisos, fuso: string, baseUrl: string) {
    this.banco = banco;
    this.servico = servico;
    this.avisos = avisos;
    this.fuso = fuso;
    this.baseUrl = baseUrl;
  }

  linha(p: PostCompleto): string {
    const primeira = String(p.legenda ?? '').split('\n')[0].trim();
    const titulo = (primeira.length > 90 ? `${primeira.slice(0, 90).replace(/\s+\S*$/, '')}...` : primeira) || p.tipo;
    return `#${p.id} ${formatarDataLocal(p.agendado_para, this.fuso)} (${p.tipo}): ${titulo}`;
  }

  pendente(): Pendente | null {
    try {
      const p = JSON.parse(this.banco.getConfig('wa_confirmar') ?? 'null') as Pendente | null;
      return p && p.expira > Date.now() ? p : null;
    } catch { return null; }
  }

  pedirConfirmacao(acao: Pendente['acao'], lista: number[]): void {
    this.banco.setConfig('wa_confirmar', JSON.stringify({ acao, ids: lista, expira: Date.now() + 10 * 60_000 }));
  }

  aprovar(lista: number[]): string {
    const ok: string[] = [];
    const falhas: string[] = [];
    for (const id of lista) {
      try { const p = this.servico.aprovar(id, 'whatsapp'); ok.push(`#${p.id} sai ${formatarDataLocal(p.agendado_para, this.fuso)}`); }
      catch (e) { falhas.push(`#${id}: ${e instanceof ErroRegra ? e.message : 'erro ao aprovar'}`); }
    }
    return [ok.length ? `Aprovado: ${ok.join('; ')}.` : '', falhas.length ? `Não aprovado: ${falhas.join(' | ')}` : ''].filter(Boolean).join('\n');
  }

  cancelar(lista: number[]): string {
    const ok: number[] = [];
    const falhas: string[] = [];
    for (const id of lista) {
      try { this.servico.cancelar(id, 'whatsapp'); ok.push(id); }
      catch (e) { falhas.push(`#${id}: ${e instanceof ErroRegra ? e.message : 'erro ao cancelar'}`); }
    }
    return [ok.length ? `Cancelado: ${ok.map((i) => `#${i}`).join(', ')}.` : '', falhas.length ? `Não cancelado: ${falhas.join(' | ')}` : ''].filter(Boolean).join('\n');
  }

  // Manda as imagens do post pelo WAHA ou, se ele recusar, os links de cada slide.
  async ver(id: number, rodape = true): Promise<string> {
    let p: PostCompleto;
    try { p = this.servico.obter(id); } catch { return `Não achei o post #${id}.`; }
    const imagens = p.midias.filter((x) => x.tipo === 'imagem');
    let foi = 0;
    for (const [i, img] of imagens.slice(0, 10).entries()) {
      if (await this.avisos.enviarImagem(img.url, i === 0 ? `#${p.id} (${imagens.length} slide(s))` : `${i + 1} / ${imagens.length}`)) foi++;
      else break;
    }
    const video = p.midias.find((x) => x.tipo === 'video');
    const links = foi ? '' : `\n${imagens.slice(0, 10).map((img, i) => `Slide ${i + 1}: ${img.url}`).join('\n')}${video ? `\nVídeo: ${video.url}` : ''}`;
    return `${this.linha(p)}\nStatus: ${p.status.replace(/_/g, ' ')}${p.permalink ? `\nNo Instagram: ${p.permalink}` : ''}${links}\n\nLegenda:\n${String(p.legenda ?? '').slice(0, 900)}${rodape ? `\n\nResponda "aprovar ${p.id}" ou "ajuste ${p.id} o que mudar".` : ''}`;
  }

  // Devolve o texto da resposta (null = não responder).
  async executar(texto: string): Promise<string | null> {
    const bruto = String(texto ?? '').trim();
    if (!bruto) return null;
    const t = normalizar(bruto);

    if (/^(sim|s|confirmo|confirma|pode)$/.test(t)) {
      const p = this.pendente();
      this.banco.setConfig('wa_confirmar', null);
      if (!p) return 'Não tenho nada esperando confirmação.';
      return p.acao === 'aprovar' ? this.aprovar(p.ids) : this.cancelar(p.ids);
    }
    if (/^(nao|n|deixa|esquece)$/.test(t)) {
      const tinha = Boolean(this.pendente());
      this.banco.setConfig('wa_confirmar', null);
      return tinha ? 'Ok, não fiz nada.' : null;
    }

    if (/^(fila|pendentes?|aguardando|o que tem\??)$/.test(t)) {
      const lista = this.banco.listarPosts({ status: ['aguardando_aprovacao'] }).map((p) => this.servico.completo(p));
      if (!lista.length) return 'Nada esperando sua aprovação.';
      const linhas = lista.slice(0, 12).map((p) => this.linha(p));
      if (lista.length > 12) linhas.push(`... e mais ${lista.length - 12}.`);
      return `Esperando sua aprovação (${lista.length}):\n${linhas.join('\n')}\n\nResponda "ver 12" para ver a arte ou "aprovar 12".`;
    }

    let m = /^ver\s+#?(\d+)/.exec(t);
    if (m) return this.ver(Number(m[1]));

    m = /^aprova(?:r|do|da)?\s+(.+)$/.exec(t);
    if (m) {
      if (/^(tudo|todos|todas|geral)\b/.test(m[1])) {
        const lista = this.banco.listarPosts({ status: ['aguardando_aprovacao'] });
        if (!lista.length) return 'Nada esperando sua aprovação.';
        this.pedirConfirmacao('aprovar', lista.map((p) => p.id));
        return `Aprovar estes ${lista.length} post(s)?\n${lista.slice(0, 12).map((p) => this.linha(this.servico.completo(p))).join('\n')}\n\nResponda SIM para confirmar (vale por 10 minutos).`;
      }
      const lista = ids(m[1]);
      if (!lista.length) return 'Diga o número do post: "aprovar 12".';
      return this.aprovar(lista);
    }

    m = /^(?:ajuste|ajustar|corrigir|corrige|mudar|muda|trocar|troca)\s+#?(\d+)\s*[:,-]?\s*([\s\S]*)$/.exec(t);
    if (m) {
      // O motivo vai como o dono escreveu (com acentos), sem o comando e o número.
      const motivo = bruto.replace(/^\S+\s+#?\d+\s*[:,-]?\s*/, '').trim();
      if (!motivo) return `Diga o que mudar: "ajuste ${m[1]} troca o título da capa por ...".`;
      try {
        const p = this.servico.devolver(Number(m[1]), motivo, 'whatsapp');
        return `Ajuste anotado no #${p.id}. ${this.hermesLigado ? 'Já mandei para o Hermes: ele corrige (no Canva, se a arte for de lá) e te manda de novo.' : 'O agente corrige (em até 2 horas) e manda de novo para você.'}`;
      } catch (e) { return e instanceof ErroRegra ? `#${m[1]}: ${e.message}` : 'Não consegui pedir o ajuste.'; }
    }

    m = /^cancela(?:r)?\s+(.+)$/.exec(t);
    if (m) {
      const lista = ids(m[1]);
      if (!lista.length) return 'Diga o número do post: "cancelar 12".';
      this.pedirConfirmacao('cancelar', lista);
      return `Tirar da fila ${lista.map((i) => `#${i}`).join(', ')}? Isso não tem volta. Responda SIM para confirmar.`;
    }

    if (/^(ajuda|menu|comandos|oi|ola|bom dia|boa tarde|boa noite|\?)/.test(t)) return `${AJUDA}\n\nPainel: ${this.baseUrl}/fila`;
    return `Não entendi.\n\n${AJUDA}`;
  }
}
