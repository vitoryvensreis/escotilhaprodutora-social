// Servidor de várias contas: escolhe a conta de cada requisição e entrega para o tratador dela.
//   /c/<conta>/...      mídias e miniaturas públicas das contas secundárias (a Meta baixa daqui)
//   /mcp?conta=<conta>  ferramentas da IA na fila da conta (sem o parâmetro: conta principal)
//   /contas...          lista, troca e cadastro de contas
//   resto               conta escolhida no seletor (cookie "conta"); sem cookie, a principal
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import type { Config } from '../config.ts';
import { contextoContas, slugDe, type ContaVisivel, type RegistroContas } from '../contas.ts';
import { Graph } from '../graph.ts';
import { assinar, iguaisSeguro } from '../util.ts';
import { ErroHttp, comMensagem, cookies, html, json, lerCorpo, redirecionar, type Tratador } from './servidor.ts';
import { paginaContas } from './views.ts';

export type ContaAtiva = ContaVisivel & {
  ig_user_id: string; criado_em: string | null; tratar: Tratador; graph: Graph;
  // Webhook do fluxo de criação no n8n desta conta (a conversa do WhatsApp usa para pedir post novo).
  fluxo: { ler: () => string | null; salvar: (url: string | null) => void };
};

export type OpcoesContas = {
  config: Config;
  principal: string;
  registro: RegistroContas;
  contas: () => ContaAtiva[];
  // Monta e liga uma conta recém-cadastrada (fila, publicador, rotinas).
  ligar: (slug: string) => void;
};

const SLUG = /^[a-z0-9-]{1,40}$/;

export function criarServidorContas(op: OpcoesContas): Server {
  const { config, registro } = op;
  const seguro = () => config.baseUrl.startsWith('https://');
  const buscar = (slug: string | null | undefined) => (slug ? op.contas().find((c) => c.slug === slug) : undefined);
  const principal = () => buscar(op.principal) as ContaAtiva;
  const visiveis = (): ContaVisivel[] => op.contas().map(({ slug, usuario, principal: p }) => ({ slug, usuario, principal: p }));

  const sessaoValida = (req: IncomingMessage): string | null => {
    const s = cookies(req).sessao;
    if (!s) return null;
    const [valor, assinatura] = s.split('.');
    if (!valor || !assinatura || !iguaisSeguro(assinatura, assinar(valor, config.segredoSessao))) return null;
    if (Number(valor) < Date.now()) return null;
    return s;
  };
  const cookieConta = (slug: string) =>
    `conta=${encodeURIComponent(slug)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${365 * 86400}${seguro() ? '; Secure' : ''}`;

  // Confere o token na Meta e devolve o @ da conta.
  async function conferirToken(igUserId: string, token: string): Promise<string> {
    const r = await new Graph(config.graphUrl, token).get(igUserId, { fields: 'username' });
    if (!r?.username) throw new Error('A Meta não devolveu o nome da conta.');
    return String(r.username);
  }

  async function tratarContas(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const caminho = url.pathname;
    const metodo = req.method ?? 'GET';
    const sessao = sessaoValida(req);
    if (!sessao) { redirecionar(res, '/login'); return; }
    const csrf = assinar(`csrf:${sessao}`, config.segredoSessao);

    if (caminho === '/contas/trocar' && metodo === 'GET') {
      const alvo = buscar(url.searchParams.get('para'));
      if (!alvo) { redirecionar(res, comMensagem('/contas', 'erro', 'Conta não encontrada.')); return; }
      redirecionar(res, '/calendario', { 'Set-Cookie': cookieConta(alvo.slug) });
      return;
    }

    if (caminho === '/contas' && metodo === 'GET') {
      const atual = buscar(cookies(req).conta) ?? principal();
      const contas = op.contas();
      contextoContas.run({ atual, contas: visiveis() }, () => {
        html(res, 200, paginaContas({
          csrf, aviso: url.searchParams.get('aviso'), erro: url.searchParams.get('erro'),
          contas: contas.map(({ slug, usuario, principal: p, ig_user_id, criado_em, fluxo }) => ({ slug, usuario, principal: p, ig_user_id, criado_em, fluxo: fluxo.ler() })),
        }));
      });
      return;
    }

    if (caminho === '/contas/fluxo' && metodo === 'POST') {
      const origem = req.headers.origin;
      if (origem && origem !== config.baseUrl && origem !== `http://localhost:${config.porta}`) throw new ErroHttp(403, 'Origem não permitida.');
      const f = new URLSearchParams((await lerCorpo(req, 20_000)).toString('utf8'));
      if (!iguaisSeguro(f.get('csrf') ?? '', csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
      const conta = buscar(f.get('slug'));
      if (!conta) { redirecionar(res, comMensagem('/contas', 'erro', 'Conta não encontrada.')); return; }
      const url = (f.get('fluxo_url') ?? '').trim();
      if (f.get('remover') === '1' || !url) {
        conta.fluxo.salvar(null);
        redirecionar(res, comMensagem('/contas', 'aviso', `A conta @${conta.usuario} não cria mais posts pelo WhatsApp.`));
        return;
      }
      let ok = false;
      try { const u = new URL(url); ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.pathname.length > 1; } catch { ok = false; }
      if (!ok || url.length > 500) { redirecionar(res, comMensagem('/contas', 'erro', 'Cole o endereço do webhook do n8n (começa com https://).')); return; }
      conta.fluxo.salvar(url);
      redirecionar(res, comMensagem('/contas', 'aviso', `Fluxo de criação da @${conta.usuario} ligado. Agora dá para pedir post novo dessa conta pelo WhatsApp.`));
      return;
    }

    if ((caminho === '/contas/nova' || caminho === '/contas/token') && metodo === 'POST') {
      const origem = req.headers.origin;
      if (origem && origem !== config.baseUrl && origem !== `http://localhost:${config.porta}`) throw new ErroHttp(403, 'Origem não permitida.');
      const f = new URLSearchParams((await lerCorpo(req, 20_000)).toString('utf8'));
      if (!iguaisSeguro(f.get('csrf') ?? '', csrf)) throw new ErroHttp(403, 'Sessão expirada. Recarregue a página.');
      const token = (f.get('ig_token') ?? '').trim();
      if (!token) { redirecionar(res, comMensagem('/contas', 'erro', 'Cole o token da Meta.')); return; }

      if (caminho === '/contas/nova') {
        const igUserId = (f.get('ig_user_id') ?? '').replace(/\D/g, '');
        if (igUserId.length < 5) { redirecionar(res, comMensagem('/contas', 'erro', 'O ID da conta do Instagram é um número longo (ex.: 17841400000000000).')); return; }
        let usuario: string;
        try { usuario = await conferirToken(igUserId, token); } catch (e) {
          redirecionar(res, comMensagem('/contas', 'erro', `A Meta recusou esse token para essa conta: ${(e as Error).message}`));
          return;
        }
        const slug = slugDe(usuario);
        if (!SLUG.test(slug)) { redirecionar(res, comMensagem('/contas', 'erro', 'Nome de conta inválido.')); return; }
        if (buscar(slug) || op.contas().some((c) => c.ig_user_id === igUserId)) {
          redirecionar(res, comMensagem('/contas', 'erro', `A conta @${usuario} já está no painel. Para trocar o token dela, use "Trocar token".`));
          return;
        }
        registro.criar({ slug, usuario, ig_user_id: igUserId, ig_token: token });
        op.ligar(slug);
        redirecionar(res, comMensagem('/calendario', 'aviso', `Conta @${usuario} adicionada. Você está nela agora.`), { 'Set-Cookie': cookieConta(slug) });
        return;
      }

      const slug = f.get('slug') ?? '';
      const conta = registro.conta(slug);
      const ativa = buscar(slug);
      if (!conta || !ativa) { redirecionar(res, comMensagem('/contas', 'erro', 'Conta não encontrada.')); return; }
      let usuario: string;
      try { usuario = await conferirToken(conta.ig_user_id, token); } catch (e) {
        redirecionar(res, comMensagem('/contas', 'erro', `A Meta recusou esse token: ${(e as Error).message}`));
        return;
      }
      registro.trocarToken(slug, token, usuario);
      ativa.graph.token = token;
      ativa.usuario = usuario;
      redirecionar(res, comMensagem('/contas', 'aviso', `Token de @${usuario} trocado e conferido.`));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Página não encontrada');
  }

  async function tratar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://local');
    const caminho = url.pathname;

    if (caminho === '/health') { json(res, 200, { ok: true, contas: op.contas().length }); return; }

    let conta: ContaAtiva | undefined;
    const prefixo = /^\/c\/([a-z0-9-]{1,40})(\/.*)$/.exec(caminho);
    if (prefixo) {
      conta = buscar(prefixo[1]);
      if (!conta) { res.writeHead(404); res.end(); return; }
      req.url = prefixo[2] + url.search;
    } else if (caminho === '/mcp' || caminho.startsWith('/mcp/')) {
      const pedida = url.searchParams.get('conta');
      conta = pedida ? buscar(pedida) : principal();
      if (!conta) { json(res, 404, { jsonrpc: '2.0', id: null, error: { code: -32004, message: `Conta desconhecida: ${pedida}` } }); return; }
    } else if (caminho === '/contas' || caminho.startsWith('/contas/')) {
      await tratarContas(req, res, url);
      return;
    } else {
      conta = buscar(cookies(req).conta) ?? principal();
    }
    const alvo = conta;
    await contextoContas.run({ atual: alvo, contas: visiveis() }, () => alvo.tratar(req, res));
  }

  return createServer((req, res) => {
    tratar(req, res).catch((e) => {
      const status = e instanceof ErroHttp ? e.status : 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(status === 500 ? 'Erro interno' : e.message);
      } else {
        res.end();
      }
    });
  });
}
