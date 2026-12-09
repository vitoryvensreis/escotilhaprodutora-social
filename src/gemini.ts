// Imagens de apoio geradas pelo Gemini (fotos, fundos, objetos) para compor as artes.
// Nunca texto nem logo: a marca é sempre montada pelos modelos de arte, com a logo oficial.
import type { Banco } from './db.ts';
import { agoraIso } from './util.ts';

const PROPORCOES = ['1:1', '4:5', '3:4', '9:16', '16:9', '4:3', '3:2', '2:3'];

export class ImagensGemini {
  banco: Banco;
  apiKey: string | null;
  modelo: string;
  limiteDia: number;
  url: string;

  constructor(banco: Banco, op: { apiKey: string | null; modelo: string; limiteDia: number; url?: string }) {
    this.banco = banco;
    this.apiKey = op.apiKey;
    this.modelo = op.modelo;
    this.limiteDia = op.limiteDia;
    this.url = op.url ?? 'https://generativelanguage.googleapis.com/v1beta';
  }

  get configurado(): boolean {
    return Boolean(this.apiKey);
  }

  // Conta por dia (UTC) para não estourar o custo.
  private contar(): void {
    const hoje = agoraIso().slice(0, 10);
    let c: { dia: string; n: number } = { dia: hoje, n: 0 };
    try { c = JSON.parse(this.banco.getConfig('gemini_uso') ?? '') ?? c; } catch { /* primeiro uso */ }
    if (c.dia !== hoje) c = { dia: hoje, n: 0 };
    if (c.n >= this.limiteDia) throw new Error(`Limite de ${this.limiteDia} imagens por dia do Gemini atingido. Tente amanhã ou ajuste GEMINI_LIMITE_DIA.`);
    c.n++;
    this.banco.setConfig('gemini_uso', JSON.stringify(c));
  }

  async gerar(descricao: string, proporcao = '4:5'): Promise<{ dados: Buffer; mime: string }> {
    if (!this.apiKey) throw new Error('Gemini não configurado: defina GEMINI_API_KEY no .env do servidor.');
    const texto = descricao.trim();
    if (texto.length < 10) throw new Error('Descreva a imagem com mais detalhes.');
    if (!PROPORCOES.includes(proporcao)) throw new Error(`Proporção deve ser uma destas: ${PROPORCOES.join(', ')}.`);
    this.contar();
    const prompt = `${texto}\n\nRegras: fotografia ou ilustração sem nenhum texto, letra, número, logotipo, marca d'água ou interface de aplicativo na imagem.`;
    const resp = await fetch(`${this.url}/models/${encodeURIComponent(this.modelo)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: proporcao } },
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const corpo: any = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(`Gemini recusou: ${corpo?.error?.message || resp.status}`);
    const partes: any[] = corpo?.candidates?.[0]?.content?.parts ?? [];
    const img = partes.find((p) => p.inlineData?.data || p.inline_data?.data);
    if (!img) {
      const motivo = corpo?.candidates?.[0]?.finishReason || corpo?.promptFeedback?.blockReason || 'sem imagem na resposta';
      throw new Error(`Gemini não gerou a imagem (${motivo}). Mude a descrição.`);
    }
    const d = img.inlineData ?? img.inline_data;
    this.banco.log('ia', 'gerar_imagem', null, { modelo: this.modelo, proporcao, descricao: texto.slice(0, 200) });
    return { dados: Buffer.from(d.data, 'base64'), mime: d.mimeType ?? d.mime_type ?? 'image/png' };
  }
}
