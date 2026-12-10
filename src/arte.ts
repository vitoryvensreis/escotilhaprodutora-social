// Motor de arte (o "canvas" do painel): monta cada slide a partir de camadas (fundo, textos,
// imagem, logo, rodapé) sobre modelos fixos da marca e desenha o PNG com o sharp.
// O texto é desenhado pelo Pango (via sharp) com as fontes de public/fonts: quebra de linha,
// tamanho que cabe na caixa e conferência de corte são feitos aqui, antes de qualquer mídia ser salva.
import { join } from 'node:path';
import type { Banco, Origem } from './db.ts';
import type { Midias } from './midias.ts';
import { ErroRegra } from './servico.ts';

export type Fundo = 'escuro' | 'creme' | 'laranja';
export type Modelo = 'capa' | 'texto' | 'imagem' | 'lista' | 'final';
export type FormatoArte = 'feed' | 'story';

export type SlideArte = {
  modelo: Modelo;
  fundo?: Fundo;
  etiqueta?: string;      // "ERRO 1", "PASSO 2"...
  titulo?: string;        // *trecho* sai em destaque (laranja ou escuro no fundo laranja)
  texto?: string;         // **trecho** sai em negrito
  itens?: string[];       // modelo lista (até 5)
  imagem_id?: number;     // mídia já enviada (imagem do Gemini ou tela real)
  botao?: string;         // modelo final
};

export type PedidoArte = { formato?: FormatoArte; slides: SlideArte[] };

export type Problema = { slide: number; campo: string; mensagem: string };

export type SlidePronto = { png: Buffer; largura: number; altura: number };

export const CORES = {
  escuro: '#1d100d',
  creme: '#FFF3E6',
  laranja: '#FF5825',
  branco: '#FFFFFF',
  textoCreme: '#3a2a26',
};

const BOTAO_PADRAO = 'CLICA NO LINK DA BIO E SAIBA MAIS';
const MARGEM = 80;

type Paleta = { fundo: string; titulo: string; destaque: string; texto: string; etiquetaFundo: string; etiquetaTexto: string; logo: 'clara' | 'escura' };

function paleta(f: Fundo): Paleta {
  if (f === 'creme') return { fundo: CORES.creme, titulo: CORES.escuro, destaque: CORES.laranja, texto: CORES.textoCreme, etiquetaFundo: CORES.escuro, etiquetaTexto: CORES.creme, logo: 'escura' };
  if (f === 'laranja') return { fundo: CORES.laranja, titulo: CORES.branco, destaque: CORES.escuro, texto: CORES.escuro, etiquetaFundo: CORES.escuro, etiquetaTexto: CORES.creme, logo: 'clara' };
  return { fundo: CORES.escuro, titulo: CORES.creme, destaque: CORES.laranja, texto: CORES.creme, etiquetaFundo: CORES.laranja, etiquetaTexto: CORES.escuro, logo: 'clara' };
}

// ---------- texto ----------

function escapar(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// *destaque* no título; **negrito** no texto. Sem marcação, devolve o texto escapado.
export function marcarTitulo(s: string, cor: string, destaque: string): string {
  const partes = s.split(/\*([^*]+)\*/g);
  return `<span foreground="${cor}">${partes.map((p, i) => (i % 2 ? `<span foreground="${destaque}">${escapar(p)}</span>` : escapar(p))).join('')}</span>`;
}

export function marcarTexto(s: string, cor: string): string {
  const partes = s.split(/\*\*([^*]+)\*\*/g);
  return `<span foreground="${cor}">${partes.map((p, i) => (i % 2 ? `<span font_weight="800">${escapar(p)}</span>` : escapar(p))).join('')}</span>`;
}

// Seta "→" em SVG, na altura da linha do texto (traço reto com ponta, cantos arredondados).
export function setaSvg(cor: string, altura: number): { svg: Buffer; largura: number } {
  const h = Math.max(20, altura);
  const larg = Math.round(h * 1.1);
  const meio = Math.round(h / 2);
  const tr = Math.max(4, Math.round(h * 0.13));
  const ponta = Math.round(h * 0.3);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${larg}" height="${h}"><g fill="none" stroke="${cor}" stroke-width="${tr}" stroke-linecap="round" stroke-linejoin="round"><line x1="${tr}" y1="${meio}" x2="${larg - tr}" y2="${meio}"/><polyline points="${larg - tr - ponta},${meio - ponta} ${larg - tr},${meio} ${larg - tr - ponta},${meio + ponta}"/></g></svg>`;
  return { svg: Buffer.from(svg), largura: larg };
}

export function caixaAlta(s: string): string {
  return s.toLocaleUpperCase('pt-BR');
}

type Fonte = 'titulo' | 'texto';

type Sharp = any;
let sharpCache: Sharp | null | undefined;
async function carregarSharp(): Promise<Sharp | null> {
  if (sharpCache !== undefined) return sharpCache;
  try { const m = await import('sharp'); sharpCache = (m as any).default ?? m; } catch { sharpCache = null; }
  return sharpCache;
}

export class MotorArte {
  banco: Banco;
  pastaFontes: string;

  constructor(banco: Banco, pastaPublica: string) {
    this.banco = banco;
    this.pastaFontes = join(pastaPublica, 'fonts');
  }

  private fonte(tipo: Fonte, tamanho: number): { font: string; fontfile: string } {
    return tipo === 'titulo'
      ? { font: `Novecento sans UltraBold ${tamanho}`, fontfile: join(this.pastaFontes, 'Novecento-UltraBold.otf') }
      // A família do arquivo variável é "DM Sans 9pt": só "DM Sans" fazia o Pango cair na fonte do título.
      : { font: `DM Sans 9pt Regular ${tamanho}`, fontfile: join(this.pastaFontes, 'DMSans.ttf') };
  }

  // Desenha o texto do maior tamanho ao menor até caber na caixa. null = não coube nem no menor.
  async textoQueCabe(markup: string, tipo: Fonte, caixa: { largura: number; altura: number }, tamanhos: { max: number; min: number }, alinhar: 'left' | 'centre' = 'left'): Promise<{ png: Buffer; largura: number; altura: number; tamanho: number } | null> {
    const sharp = await carregarSharp();
    if (!sharp) throw new Error('O motor de arte precisa da biblioteca sharp no servidor.');
    for (let t = tamanhos.max; t >= tamanhos.min; t -= Math.max(2, Math.round(t * 0.06))) {
      const r = await sharp({
        text: {
          text: markup, ...this.fonte(tipo, t), width: caixa.largura, dpi: 72, rgba: true, wrap: 'word', align: alinhar,
          spacing: tipo === 'titulo' ? -Math.round(t * 0.16) : Math.round(t * 0.1),
        },
      }).png().toBuffer({ resolveWithObject: true });
      if (r.info.width <= caixa.largura && r.info.height <= caixa.altura) return { png: r.data, largura: r.info.width, altura: r.info.height, tamanho: t };
    }
    return null;
  }

  logo(variante: 'clara' | 'escura'): Buffer | null {
    const v = this.banco.getConfig(`marca_logo_${variante}`) ?? this.banco.getConfig(`marca_logo_${variante === 'clara' ? 'escura' : 'clara'}`);
    return v ? Buffer.from(v, 'base64') : null;
  }

  async salvarLogo(variante: 'clara' | 'escura', buf: Buffer): Promise<{ largura: number; altura: number }> {
    const sharp = await carregarSharp();
    if (!sharp) throw new Error('Precisa da biblioteca sharp no servidor.');
    let r;
    try {
      r = await sharp(buf, { density: 300 }).resize({ height: 160, width: 700, fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
    } catch {
      throw new Error('Arquivo não reconhecido. Envie a logo em SVG ou PNG com fundo transparente.');
    }
    this.banco.setConfig(`marca_logo_${variante}`, r.data.toString('base64'));
    return { largura: r.info.width, altura: r.info.height };
  }

  // Confere o pedido sem desenhar (estrutura, limites e campos obrigatórios).
  conferir(p: PedidoArte, existeImagem: (id: number) => boolean): Problema[] {
    const prob: Problema[] = [];
    const formato = p.formato ?? 'feed';
    const slides = Array.isArray(p.slides) ? p.slides : [];
    if (!slides.length) prob.push({ slide: 0, campo: 'slides', mensagem: 'Envie pelo menos 1 slide.' });
    if (slides.length > 10) prob.push({ slide: 0, campo: 'slides', mensagem: 'No máximo 10 slides (limite do Instagram).' });
    if (formato === 'story' && slides.length > 1) prob.push({ slide: 0, campo: 'slides', mensagem: 'Stories têm 1 slide só.' });
    const modelos: Modelo[] = ['capa', 'texto', 'imagem', 'lista', 'final'];
    slides.forEach((s, i) => {
      const n = i + 1;
      if (!modelos.includes(s?.modelo)) prob.push({ slide: n, campo: 'modelo', mensagem: `Modelo inválido. Use: ${modelos.join(', ')}.` });
      if (s?.fundo && !['escuro', 'creme', 'laranja'].includes(s.fundo)) prob.push({ slide: n, campo: 'fundo', mensagem: 'Fundo inválido. Use escuro, creme ou laranja.' });
      if (!String(s?.titulo ?? '').trim() && s?.modelo !== 'imagem') prob.push({ slide: n, campo: 'titulo', mensagem: 'Slide sem título.' });
      if (s?.modelo === 'imagem' && !s.imagem_id) prob.push({ slide: n, campo: 'imagem_id', mensagem: 'O modelo "imagem" precisa de imagem_id.' });
      if (s?.modelo === 'lista' && (!Array.isArray(s.itens) || s.itens.length < 2 || s.itens.length > 5)) prob.push({ slide: n, campo: 'itens', mensagem: 'O modelo "lista" precisa de 2 a 5 itens.' });
      if (s?.imagem_id && !existeImagem(s.imagem_id)) prob.push({ slide: n, campo: 'imagem_id', mensagem: `Imagem ${s.imagem_id} não encontrada (precisa ser uma imagem já enviada).` });
      if (palavras(s?.titulo) > 12 || String(s?.titulo ?? '').length > 120) prob.push({ slide: n, campo: 'titulo', mensagem: 'Título com mais de 12 palavras: encurte (ideal até 8).' });
      if (palavras(s?.texto) > 45 || String(s?.texto ?? '').length > 320) prob.push({ slide: n, campo: 'texto', mensagem: 'Texto com mais de 45 palavras: encurte (ideal até 30).' });
      (Array.isArray(s?.itens) ? s.itens : []).forEach((it, k) => { if (palavras(it) > 12) prob.push({ slide: n, campo: `itens[${k}]`, mensagem: 'Item com mais de 12 palavras: encurte.' }); });
    });
    // Fundos: o carrossel não pode ser todo de uma cor só.
    if (slides.length >= 3) {
      const fundos = new Set(slides.map((s, i) => s?.fundo ?? fundoPadrao(i, slides.length)));
      if (fundos.size < 2) prob.push({ slide: 0, campo: 'fundo', mensagem: 'Alterne os fundos entre os slides (não use uma cor só no carrossel todo).' });
    }
    return prob;
  }

  // Desenha todos os slides. Devolve os PNGs ou a lista de problemas (nada é salvo se houver problema).
  async desenhar(p: PedidoArte, lerImagem: (id: number) => Promise<Buffer>): Promise<{ slides: SlidePronto[]; problemas: Problema[]; avisos: string[] }> {
    const sharp = await carregarSharp();
    if (!sharp) throw new Error('O motor de arte precisa da biblioteca sharp no servidor.');
    const formato = p.formato ?? 'feed';
    const L = 1080;
    const A = formato === 'story' ? 1920 : 1350;
    const total = p.slides.length;
    const fundos = p.slides.map((s, i) => s.fundo ?? fundoPadrao(i, total));
    const problemas: Problema[] = [];
    const avisos: string[] = [];
    if (!this.logo('clara') && !this.logo('escura')) avisos.push('Logo das artes ainda não enviada (Configurações > Logo das artes): os slides saíram só com o @deliveryzim.');
    const prontos: SlidePronto[] = [];

    for (let i = 0; i < total; i++) {
      const s = p.slides[i];
      const n = i + 1;
      const pal = paleta(fundos[i]);
      const camadas: { input: Buffer; top: number; left: number; blend?: string }[] = [];
      const ultimo = i === total - 1 && total > 1;
      const centro = s.modelo === 'capa' || s.modelo === 'final';
      const alinhar = centro ? 'centre' as const : 'left' as const;
      const largUtil = L - MARGEM * 2;

      // Topo: logo à esquerda e selo @deliveryzim à direita.
      const topoY = formato === 'story' ? 150 : 64;
      const logo = this.logo(pal.logo);
      if (logo) {
        const lg = await sharp(logo).resize({ height: 56, width: 360, fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
        camadas.push({ input: lg.data, top: topoY, left: MARGEM });
      }
      const selo = await this.selo('@deliveryzim', pal);
      camadas.push({ input: selo.png, top: topoY + 4, left: L - MARGEM - selo.largura });

      // Rodapé: "2 / 5" e "ARRASTA" nos slides do meio.
      const rodapeY = A - (formato === 'story' ? 260 : 110);
      if (total > 1 && !ultimo) {
        const cont = await this.textoQueCabe(`<span foreground="${pal.texto}" font_weight="700">${n} / ${total}</span>`, 'texto', { largura: 200, altura: 60 }, { max: 32, min: 32 });
        // A Novecento não tem o caractere da seta: ela é desenhada em SVG ao lado da palavra.
        const arr = await this.textoQueCabe(`<span foreground="${pal.destaque}">ARRASTA</span>`, 'titulo', { largura: 400, altura: 60 }, { max: 36, min: 36 });
        if (cont) camadas.push({ input: cont.png, top: rodapeY, left: MARGEM });
        if (arr) {
          const seta = setaSvg(pal.destaque, arr.altura);
          const xSeta = L - MARGEM - seta.largura;
          camadas.push({ input: seta.svg, top: rodapeY, left: xSeta });
          camadas.push({ input: arr.png, top: rodapeY, left: xSeta - 14 - arr.largura });
        }
      }

      // Área do conteúdo (as camadas do conteúdo vão para "conteudo" e são centralizadas na vertical no fim).
      const inicio = topoY + 130;
      let y = inicio;
      const conteudo: { input: Buffer; top: number; left: number }[] = [];
      const limite = (total > 1 && !ultimo ? rodapeY : A - 90) - 40;

      // Imagem (topo da área no modelo "imagem"; base da área nos outros).
      let imagem: Buffer | null = null;
      if (s.imagem_id) {
        try { imagem = await lerImagem(s.imagem_id); } catch (e) { problemas.push({ slide: n, campo: 'imagem_id', mensagem: `Não consegui abrir a imagem ${s.imagem_id}: ${(e as Error).message}` }); }
      }

      if (s.etiqueta) {
        const et = await this.etiqueta(caixaAlta(s.etiqueta), pal);
        conteudo.push({ input: et.png, top: y, left: centro ? Math.round((L - et.largura) / 2) : MARGEM });
        y += et.altura + 32;
      }

      if (s.modelo === 'imagem' && imagem) {
        const alturaImg = Math.round((limite - y) * 0.58);
        conteudo.push({ input: await recorteArredondado(sharp, imagem, largUtil, alturaImg, 36), top: y, left: MARGEM });
        y += alturaImg + 40;
      }

      const reservaImagem = imagem && s.modelo !== 'imagem' ? Math.min(Math.round((limite - y) * 0.42), 520) : 0;
      const reservaBotao = s.modelo === 'final' ? 150 : 0;
      const reservaItens = s.modelo === 'lista' ? Math.round((limite - y) * 0.55) : 0;
      const temTexto = Boolean(String(s.texto ?? '').trim());
      const espaco = limite - y - reservaImagem - reservaBotao - reservaItens;

      if (String(s.titulo ?? '').trim()) {
        const altTitulo = Math.round(espaco * (temTexto ? 0.66 : 1));
        const tamanhos = s.modelo === 'capa' || s.modelo === 'final' ? { max: 150, min: 80 } : { max: 132, min: 70 };
        const t = await this.textoQueCabe(marcarTitulo(caixaAlta(s.titulo!), pal.titulo, pal.destaque), 'titulo', { largura: largUtil, altura: altTitulo }, tamanhos, alinhar);
        if (!t) problemas.push({ slide: n, campo: 'titulo', mensagem: 'Título não cabe nem no menor tamanho: encurte.' });
        else {
          conteudo.push({ input: t.png, top: y, left: centro ? Math.round((L - t.largura) / 2) : MARGEM });
          y += t.altura + 36;
        }
      }

      if (temTexto) {
        const altTexto = limite - y - reservaImagem - reservaBotao - reservaItens;
        const t = altTexto > 40 ? await this.textoQueCabe(marcarTexto(s.texto!, pal.texto), 'texto', { largura: largUtil, altura: altTexto }, { max: 50, min: 34 }, alinhar) : null;
        if (!t) problemas.push({ slide: n, campo: 'texto', mensagem: 'Texto não cabe no espaço que sobrou: encurte o texto ou o título.' });
        else {
          conteudo.push({ input: t.png, top: y, left: centro ? Math.round((L - t.largura) / 2) : MARGEM });
          y += t.altura + 40;
        }
      }

      if (s.modelo === 'lista' && Array.isArray(s.itens)) {
        const altItem = Math.floor((limite - y - reservaImagem) / s.itens.length);
        for (let k = 0; k < s.itens.length; k++) {
          const bola = await this.numero(k + 1, pal);
          const t = await this.textoQueCabe(marcarTexto(s.itens[k], pal.texto), 'texto', { largura: largUtil - 100, altura: Math.max(40, altItem - 16) }, { max: 50, min: 28 });
          if (!t) { problemas.push({ slide: n, campo: `itens[${k}]`, mensagem: `Item ${k + 1} não cabe: encurte.` }); continue; }
          conteudo.push({ input: bola, top: y, left: MARGEM });
          conteudo.push({ input: t.png, top: y + Math.max(0, Math.round((64 - Math.min(t.altura, 64)) / 2)), left: MARGEM + 100 });
          y += Math.max(t.altura, 64) + 24;
        }
      }

      if (imagem && s.modelo !== 'imagem') {
        const alt = Math.max(160, limite - reservaBotao - y);
        if (alt < 160 || y + alt > limite - reservaBotao + 1) problemas.push({ slide: n, campo: 'imagem_id', mensagem: 'Sem espaço para a imagem: encurte o texto.' });
        else {
          conteudo.push({ input: await recorteArredondado(sharp, imagem, largUtil, alt, 36), top: y, left: MARGEM });
          y += alt + 30;
        }
      }

      if (s.modelo === 'final') {
        const b = await this.botao(caixaAlta(s.botao?.trim() || BOTAO_PADRAO), fundos[i]);
        if (!b) problemas.push({ slide: n, campo: 'botao', mensagem: 'Texto do botão longo demais.' });
        else {
          conteudo.push({ input: b.png, top: y + 10, left: Math.round((L - b.largura) / 2) });
          y += b.altura + 10;
        }
      }

      // Sem imagem ocupando o resto, o bloco fica no meio da área (sem sobra embaixo).
      const sobra = limite - y;
      const desloc = sobra > 0 ? Math.round(sobra / 2) : 0;
      for (const c of conteudo) camadas.push({ ...c, top: c.top + desloc });

      // Bolas de conexão: atravessam a divisa entre um slide e o próximo, com cor diferente dos dois fundos.
      const conexoes: string[] = [];
      const cy = Math.round(A * 0.5);
      if (i < total - 1) conexoes.push(`<circle cx="${L}" cy="${cy}" r="46" fill="${corDeConexao(fundos[i], fundos[i + 1])}"/>`);
      if (i > 0) conexoes.push(`<circle cx="0" cy="${cy}" r="46" fill="${corDeConexao(fundos[i - 1], fundos[i])}"/>`);
      if (conexoes.length) camadas.unshift({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${L}" height="${A}">${conexoes.join('')}</svg>`), top: 0, left: 0 });

      const png = await sharp({ create: { width: L, height: A, channels: 4, background: pal.fundo } }).composite(camadas).png().toBuffer();
      prontos.push({ png, largura: L, altura: A });
    }
    return { slides: prontos, problemas, avisos };
  }

  private async selo(texto: string, pal: Paleta) {
    const t = (await this.textoQueCabe(`<span foreground="${pal.titulo}" font_weight="700">${escapar(texto)}</span>`, 'texto', { largura: 500, altura: 60 }, { max: 30, min: 30 }))!;
    return { png: t.png, largura: t.largura };
  }

  private async etiqueta(texto: string, pal: Paleta) {
    const sharp = await carregarSharp();
    const t = (await this.textoQueCabe(`<span foreground="${pal.etiquetaTexto}">${escapar(texto)}</span>`, 'titulo', { largura: 800, altura: 80 }, { max: 34, min: 24 }))!;
    const w = t.largura + 48, h = t.altura + 22;
    const fundo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${h / 2}" fill="${pal.etiquetaFundo}"/></svg>`);
    const png = await sharp(fundo).composite([{ input: t.png, top: 11, left: 24 }]).png().toBuffer();
    return { png, largura: w, altura: h };
  }

  private async numero(n: number, pal: Paleta): Promise<Buffer> {
    const sharp = await carregarSharp();
    const t = (await this.textoQueCabe(`<span foreground="${pal.etiquetaTexto}">${n}</span>`, 'titulo', { largura: 64, altura: 64 }, { max: 34, min: 24 }))!;
    const bola = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32" fill="${pal.etiquetaFundo}"/></svg>`);
    return sharp(bola).composite([{ input: t.png, top: Math.round((64 - t.altura) / 2), left: Math.round((64 - t.largura) / 2) }]).png().toBuffer();
  }

  private async botao(texto: string, fundo: Fundo) {
    const sharp = await carregarSharp();
    const cor = fundo === 'laranja' ? CORES.escuro : CORES.laranja;
    const corTexto = fundo === 'laranja' ? CORES.creme : CORES.escuro;
    const t = await this.textoQueCabe(`<span foreground="${corTexto}">${escapar(texto)}</span>`, 'titulo', { largura: 820, altura: 70 }, { max: 40, min: 26 });
    if (!t) return null;
    const w = t.largura + 96, h = t.altura + 56;
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${h / 2}" fill="${cor}"/></svg>`);
    const png = await sharp(svg).composite([{ input: t.png, top: 28, left: 48 }]).png().toBuffer();
    return { png, largura: w, altura: h };
  }
}

function palavras(s: unknown): number {
  return String(s ?? '').trim().split(/\s+/).filter(Boolean).length;
}

export function fundoPadrao(i: number, total: number): Fundo {
  if (i === 0) return 'escuro';
  if (i === total - 1 && total > 1) return 'laranja';
  return i % 2 ? 'creme' : 'escuro';
}

export function corDeConexao(a: Fundo, b: Fundo): string {
  const opcoes: Fundo[] = ['laranja', 'creme', 'escuro'];
  const c = opcoes.find((o) => o !== a && o !== b) ?? 'laranja';
  return paleta(c).fundo;
}

async function recorteArredondado(sharp: Sharp, img: Buffer, w: number, h: number, raio: number): Promise<Buffer> {
  const mascara = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="${raio}" fill="#fff"/></svg>`);
  return sharp(img).rotate().resize({ width: w, height: h, fit: 'cover' }).composite([{ input: mascara, blend: 'dest-in' }]).png().toBuffer();
}

// Confere, desenha e salva as mídias (nada é salvo se houver problema). Usado pelo MCP e pelo editor do painel.
export async function montarArte(motor: MotorArte, banco: Banco, midias: Midias, pedido: PedidoArte, postId: number | null, origem: Origem): Promise<{ arteId: number; ids: number[]; previas: string[]; avisos: string[] }> {
  const p: PedidoArte = { formato: pedido.formato === 'story' ? 'story' : 'feed', slides: Array.isArray(pedido.slides) ? pedido.slides : [] };
  if (postId && !banco.post(postId)) throw new ErroRegra(`Post #${postId} não encontrado.`);
  const erros = motor.conferir(p, (id) => banco.midia(id)?.tipo === 'imagem');
  if (erros.length) throw new ErroRegra(`Arte recusada: ${erros.map((x) => `${x.slide ? `slide ${x.slide}, ` : ''}${x.campo}: ${x.mensagem}`).join(' | ')}`);
  const r = await motor.desenhar(p, async (id) => midias.lerImagem(banco.midia(id)!));
  if (r.problemas.length) throw new ErroRegra(`Arte recusada: ${r.problemas.map((x) => `slide ${x.slide}, ${x.campo}: ${x.mensagem}`).join(' | ')}`);
  const ids: number[] = [];
  const previas: string[] = [];
  for (let i = 0; i < r.slides.length; i++) {
    const m = await midias.salvar(r.slides[i].png, { finalidade: p.formato === 'story' ? 'story' : 'feed', nomeOriginal: `arte${postId ? ` post ${postId}` : ''} slide ${i + 1}` });
    ids.push(m.id);
    previas.push(midias.urlPublica(m.arquivo));
  }
  const arteId = banco.criarArte({ post_id: postId, formato: p.formato!, pedido: p, midia_ids: ids, criado_por: origem });
  banco.log(origem, 'montar_arte', postId, { arte_id: arteId, slides: ids.length });
  return { arteId, ids, previas, avisos: r.avisos };
}
