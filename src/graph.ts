// Cliente mínimo da API Graph da Meta. O token vai no cabeçalho, nunca na URL.
export class ErroGraph extends Error {
  codigo: number | null;
  subcodigo: number | null;
  status: number;
  constructor(mensagem: string, status: number, codigo: number | null, subcodigo: number | null) {
    super(mensagem);
    this.status = status;
    this.codigo = codigo;
    this.subcodigo = subcodigo;
  }
  // Erros que não adianta tentar de novo (token, permissão, parâmetro).
  get definitivo(): boolean {
    return this.codigo === 190 || this.codigo === 10 || this.codigo === 200 || this.codigo === 100 || this.status === 400 && this.codigo === 36003;
  }
}

export class Graph {
  base: string;
  token: string;

  constructor(base: string, token: string) {
    this.base = base;
    this.token = token;
  }

  private async chamar(metodo: 'GET' | 'POST', caminho: string, params: Record<string, string | number | boolean | undefined>): Promise<any> {
    const limpos: Record<string, string> = {};
    for (const [k, v] of Object.entries(params)) if (v !== undefined) limpos[k] = String(v);
    let url = `${this.base}/${caminho.replace(/^\//, '')}`;
    const init: RequestInit = {
      method: metodo,
      headers: { Authorization: `Bearer ${this.token}` },
      signal: AbortSignal.timeout(60_000),
    };
    if (metodo === 'GET') {
      const qs = new URLSearchParams(limpos).toString();
      if (qs) url += `?${qs}`;
    } else {
      init.body = new URLSearchParams(limpos);
    }
    const resp = await fetch(url, init);
    const texto = await resp.text();
    let corpo: any;
    try { corpo = JSON.parse(texto); } catch { corpo = { raw: texto }; }
    if (!resp.ok || corpo?.error) {
      const e = corpo?.error ?? {};
      const msg = e.error_user_msg || e.message || `HTTP ${resp.status}`;
      throw new ErroGraph(msg, resp.status, e.code ?? null, e.error_subcode ?? null);
    }
    return corpo;
  }

  get(caminho: string, params: Record<string, string | number | boolean | undefined> = {}) {
    return this.chamar('GET', caminho, params);
  }

  post(caminho: string, params: Record<string, string | number | boolean | undefined> = {}) {
    return this.chamar('POST', caminho, params);
  }
}
