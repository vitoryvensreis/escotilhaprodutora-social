# escotilhaprodutora-social

Serviço interno da Escotilha Produtora que cuida do Instagram **@deliveryzim**: fila de posts, aprovação, publicação agendada pela API oficial da Meta, métricas e um servidor MCP para o Claude e o Hermes.

Projeto separado do Deliveryzim (`cardapim`): não acessa o banco nem o código do sistema das lojas.

## Como funciona

1. O Claude ou o Hermes (pelo MCP) ou você (pelo painel) cria um post com as mídias e o horário.
2. Posts criados por IA entram como **Aguardando aprovação**; os do painel entram como **Rascunho**.
3. Você aprova no painel (um por um ou "Aprovar todos"). Nenhuma ferramenta do MCP aprova ou publica.
4. A cada minuto o serviço publica os posts aprovados cujo horário chegou.
5. Todo dia: backup do banco (3h), arquivo no Google Drive e limpeza de mídias soltas (4h), conferência do token (6h) e leitura das métricas (7h).

## Painel

- **Calendário** (mês ou semana; no celular vira agenda) com cada post, miniatura, horário, tipo e status escrito.
- **Fila** com o que espera aprovação e o botão "Aprovar os próximos 8 dias".
- **Editor**: arraste as mídias, reordene, escolha do computador ou do Drive. O tipo é detectado sozinho: 1 vídeo vira reels, 1 imagem vira post, 2 ou mais viram carrossel.
- **Capa do reels**: escolha um quadro do vídeo (vai como `thumb_offset`) ou envie uma imagem de capa (vai como `cover_url`, ideal 1080 x 1920).
- **Stories**: com 1 arquivo o editor pergunta "reels ou stories?" (vídeo) ou "post ou stories?" (imagem). Stories não têm legenda; imagem que não é vertical vai sobre o fundo laranja da marca em 1080 x 1920.
- **Também mostrar nos stories**: em posts do feed, depois de publicar o painel cria e publica um story com a mesma mídia (a API da Meta não deixa usar o adesivo "compartilhar post", então vai a mídia em si; reels usa o mesmo vídeo).
- **Métricas** com gráficos: totais do período comparados com o anterior (7, 30 ou 90 dias), alcance e visualizações por dia, seguidores, ganhos e perdas, seguidores x não seguidores, visualizações e alcance médio por formato, interações por tipo, horários com mais seguidores online, público (idade, gênero, cidades), ranking de posts e números dos stories.
- **Configurações** (Drive, token da Meta, MCP, horários).
- Visual com a identidade da home do Deliveryzim (carvão, laranja, creme, DM Sans e Novecento).

## Métricas coletadas

- Todo dia às 7h: perfil, conta dia a dia (a primeira leitura busca 30 dias; depois relê os 3 últimos, porque a Meta atrasa até 48h), quebras de seguidores, formato e botões, horários online e público. Posts do feed dos últimos 30 dias.
- De hora em hora: stories no ar (a Meta só guarda números de stories por 24h).
- Seguidores ganhos/perdidos, horários online e público só aparecem com 100 seguidores ou mais (regra da Meta).

## Google Drive (biblioteca + arquivo)

- Conecte em Configurações → Conectar Google Drive e escolha a pasta da biblioteca (ex.: `Post-Deliveryzim`).
- Com o Drive conectado, nenhum arquivo de mídia é gravado na VPS. O envio pelo computador, pelo Hermes ou pelo Claude é tratado em memória (imagem vira JPEG) e vai direto para `Enviados pelo Social/AAAA-MM` na pasta da biblioteca.
- "Escolher do Drive" não copia nada: vídeos e JPEGs prontos (até 8 MB) apontam para o próprio arquivo do Drive; PNG/WEBP viram um JPEG novo em `Enviados pelo Social`.
- O link `/midia/...` busca o arquivo no Drive na hora (imagem como JPEG, vídeo repassado em pedaços). Imagens ficam um tempo na memória (até ~60 MB).
- Miniaturas (`/miniatura/...`) também não são guardadas: são geradas na hora a partir da imagem no Drive, ficam na memória (até ~20 MB) e no cache do navegador por 1 dia. Em vídeos, o quadro escolhido no editor é guardado no Drive; sem ele, usa a miniatura que o próprio Drive gera.
- Se o Drive estiver fora do ar ou desconectado na hora do envio, o arquivo espera em `data/midia/` e sobe sozinho (tentativa a cada 10 minutos); com a cópia confirmada, sai da VPS. Não apague nem mova no Drive arquivos de posts que ainda não foram publicados.
- Precisa de `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` no `.env` (cliente OAuth "Aplicativo da Web" com o redirecionamento `BASE_URL/google/callback`). O token de acesso fica criptografado no banco.

Status de um post: `rascunho` → `aguardando_aprovacao` → `aprovado` → `publicando` → `publicado` (ou `erro`, com o motivo, ou `cancelado`).

## Tecnologia

- Node.js 22.18 ou mais novo, TypeScript executado direto pelo Node (sem etapa de build).
- Banco SQLite nativo do Node (`node:sqlite`), um arquivo em `DATA_DIR`.
- Servidor HTTP nativo, sem framework. Única dependência: `sharp` (converte PNG/WEBP em JPEG).
- Painel em HTML renderizado no servidor; CSS e JS em `public/`.

```
src/
  main.ts          inicia servidor e agendadores
  config.ts        variáveis de ambiente
  db.ts            banco, migrações e consultas
  midias.ts        armazenamento e conversão de imagens/vídeos
  graph.ts         cliente da API Graph da Meta
  publicador.ts    publicação (imagem, carrossel, reels) e validações
  rotinas.ts       token, métricas e backup diários
  servico.ts       regras da fila (criar, editar, aprovar, cancelar, horários livres)
  mcp.ts           servidor MCP (JSON-RPC sobre HTTP)
  web/servidor.ts  rotas do painel, mídias públicas e /mcp
  web/views.ts     páginas do painel
public/            CSS e JS do painel
test/run.ts        testes com um servidor falso da Meta
```

## Rodar localmente

```bash
npm install                 # instala o sharp
cp .env.example .env        # preencha; para testar, BASE_URL=http://localhost:3080
node scripts/hash-senha.ts "uma senha forte"   # cole o resultado em PAINEL_SENHA_HASH
set -a; . ./.env; set +a
npm start
npm test                    # testes de ponta a ponta (não chamam a Meta de verdade)
```

## Deploy na VPS de mensageria

1. Aponte `social.escotilhaprodutora.com` para a VPS (no Cloudflare, com proxy ligado).
2. Na VPS:
   ```bash
   git clone git@github.com:vitoryvensreis/escotilhaprodutora-social.git
   cd escotilhaprodutora-social
   cp .env.example .env && nano .env          # token, chaves e senha
   mkdir -p data && sudo chown 1000:1000 data # o container roda como usuário node (uid 1000)
   docker compose up -d --build
   curl -s http://127.0.0.1:3080/health       # {"ok":true}
   ```
3. Publique a porta local `127.0.0.1:3080` em HTTPS pelo proxy reverso que já serve o WAHA. Exemplo com Nginx:
   ```nginx
   server {
     server_name social.escotilhaprodutora.com;
     client_max_body_size 300m;
     location / {
       proxy_pass http://127.0.0.1:3080;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_read_timeout 300s;
     }
   }
   ```
4. Atualizar depois: `git pull && GIT_COMMIT=$(git rev-parse --short HEAD) docker compose up -d --build` (ou deixe o deploy automático abaixo cuidar disso).

### Deploy automático (GitHub main -> VPS)
Um timer do systemd roda `scripts/deploy-automatico.sh` a cada 5 minutos, como root. Ele só age quando há commit novo na `main`:

1. Avança o código. Se a VPS tiver alguma mudança local, ele para e avisa.
2. Reconstrói o container gravando o commit, que aparece em `status_servico` para confirmar o deploy.
3. Confere o `/health`. Se falhar, volta para o commit anterior, avisa e não tenta de novo o mesmo commit.
4. Se `hermes/skills/` mudou, copia as skills para o Hermes e reinicia o gateway dele.

Os avisos de publicado, falhou ou voltou vão para o WhatsApp do dono, pelo WAHA do `.env`. O registro fica em `/var/log/social-deploy.log`.

Instalar uma vez (como root, na VPS):
```bash
cd /opt/escotilhaprodutora-social && git pull --ff-only
GIT_COMMIT=$(git rev-parse --short HEAD) docker compose up -d --build
cp -r hermes/skills/* /home/hermes/.hermes/skills/ && chown -R hermes:hermes /home/hermes/.hermes/skills && su - hermes -c 'hermes gateway restart'
cp scripts/systemd/social-deploy.service scripts/systemd/social-deploy.timer /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now social-deploy.timer
systemctl list-timers social-deploy.timer
```
Atenção: com o timer ligado, tudo o que entra na `main` vai para o ar em até 5 minutos.

O link `BASE_URL/midia/...` precisa abrir de fora (a Meta baixa as imagens por ele). Se o Cloudflare tiver alguma regra de bloqueio de bots, libere o caminho `/midia/`.

## Várias contas do Instagram (um painel só)

- A conta principal continua vindo do `.env` (`IG_USER_ID`, `IG_TOKEN`; o @ dela em `CONTA_PRINCIPAL`, padrão `deliveryzim`) e usa a pasta `data/` de sempre.
- Outras contas entram pelo painel: clique no @ no topo do menu > **Adicionar conta**, cole o ID da conta do Instagram e o token. O painel confere o token na Meta e guarda cifrado no banco principal (tabela `contas`).
- Cada conta secundária tem pasta própria (`data/contas/<conta>/`): banco, mídias, fila, calendário, horários, métricas, Drive e backups separados. Publicador, rotinas e modo automático rodam para todas.
- O seletor no topo do menu troca a conta aberta (cookie `conta`). Mídias públicas das contas secundárias ficam em `/c/<conta>/midia/...`.
- MCP por conta: `/mcp?conta=<conta>` (sem o parâmetro, conta principal). Mesma chave `MCP_TOKEN`.
- Avisos no WhatsApp: mesmo número e mesmo limite diário; a mensagem diz de qual conta é.
- Conversa pelo WhatsApp: entra pela conta principal e responde sobre todas as contas (fila, aprovar, ajuste, ver, métricas). Post novo só nas contas com **fluxo do n8n** ligado (Contas > Ligar fluxo do n8n, com a Production URL do webhook de entrada do fluxo). O painel manda `{ marca, conta, acao: 'criar', formato, tema, origem: 'whatsapp' }`; o segredo fica no caminho do webhook. O Hermes continua só na conta principal.
- A conta precisa ter papel no app da Meta (dona ou testador do Instagram) enquanto o app não passar pela revisão.

## Conectar o Claude

Nas configurações do Claude, adicione um conector personalizado com o endereço:

```
https://social.escotilhaprodutora.com/mcp/SEU_MCP_TOKEN?origem=claude
```

O token no caminho funciona como senha do conector. Trate esse endereço como segredo.

## Conectar o Hermes

Servidor MCP HTTP com cabeçalho:

- URL: `https://social.escotilhaprodutora.com/mcp?origem=hermes`
- Cabeçalho: `Authorization: Bearer SEU_MCP_TOKEN`

## Ferramentas do MCP

| Ferramenta | O que faz |
| --- | --- |
| `listar_posts` | Lista a fila por status e período |
| `obter_post` | Detalhes de um post |
| `enviar_midia` | Recebe imagem/vídeo por link público ou base64 e devolve o id (`finalidade: capa` para capa de reels) |
| `listar_drive` | Lista a pasta da biblioteca no Drive |
| `importar_drive` | Traz arquivos do Drive para a fila e devolve os ids |
| `criar_post` | Cria post (tipo automático; reels aceita `capa_midia_id` ou `capa_quadro_ms`; entra como aguardando aprovação) |
| `editar_post` | Altera post não publicado; se estava aprovado, volta para aprovação |
| `cancelar_post` | Tira da fila |
| `horarios_livres` | Horários de postagem dos próximos dias sem post |
| `analisar_horarios` | Horários em uso, de onde vieram e a proposta calculada pelas métricas |
| `definir_horarios` | Define os horários de postagem (exige motivo; não mexe em posts agendados) |
| `criar_pauta` | Post sem arte, com legenda e briefing (status "Esperando arte") |
| `anexar_arte` | Anexa a arte a uma pauta e manda para aprovação (confere as regras do Instagram) |
| `pedir_nova_arte` | Post com ajuste pedido em que o problema é a arte: volta para "Esperando arte" com briefing novo |
| `gerar_imagem` | Imagem de apoio do Gemini (sem texto, sem logo), guardada no Drive |
| `montar_arte` | Canvas do painel: recebe o texto de cada slide (e imagens já enviadas) e desenha a arte com a marca; recusa o que não cabe; devolve as mídias |
| `obter_arte` | Camadas de uma arte montada (para ajustar só o que foi pedido) |
| `metricas_posts` | Última leitura das métricas de cada post |
| `metricas_conta` | Números da conta por dia |
| `resumo_metricas` | Resumo do período para análise: totais, série, formatos, ranking, horários e público |
| `status_servico` | Situação do token e contagem por status |

Horários aceitam `AAAA-MM-DDTHH:MM` no fuso de Fortaleza ou ISO com fuso.

### Horários de postagem
`HORARIOS_PADRAO` no `.env` só vale no começo. Toda manhã (6h) o painel confere se já há dados e, no máximo uma vez por semana, recalcula: pontua cada hora entre 8h e 22h pelos seguidores online nela e na hora seguinte, mais o alcance médio dos posts publicados naquela hora (com 2 posts ou mais). O agente pode ajustar com `definir_horarios` (com motivo) e o cálculo automático respeita a escolha por 7 dias. Em Configurações aparece de onde vieram os horários, com botões para recalcular ou voltar aos iniciais.

## Motor de arte (canvas do painel)

`montar_arte` desenha cada slide no próprio servidor, com o `sharp` (texto pelo Pango, com as fontes de `public/fonts`): sem navegador e sem dependência nova.

- Formatos: feed 1080 x 1350 e stories 1080 x 1920.
- Modelos: `capa`, `texto`, `imagem`, `lista` e `final` (botão "CLICA NO LINK DA BIO E SAIBA MAIS").
- Fundos: escuro `#1d100d`, creme `#FFF3E6` e laranja `#FF5825`. O padrão é capa escura, slides do meio alternando e final laranja. O carrossel não pode ter uma cor só.
- Em todo slide: logo e `@deliveryzim` no topo. Nos slides do meio, rodapé "2 / 5" e "ARRASTA". Bolas de conexão atravessam a divisa entre um slide e o próximo, numa cor diferente dos dois fundos.
- No título, `*trecho*` sai em destaque. No texto, `**trecho**` sai em negrito.
- O tamanho do texto é ajustado sozinho, com mínimos legíveis. Se algo não couber, ou passar de 12 palavras no título ou 45 no texto, a ferramenta recusa e diz o slide e o campo. Nada é salvo.
- As camadas ficam na tabela `artes`, ligadas ao post. Um ajuste lê com `obter_arte` e muda só o que foi pedido.
- A logo vem de Configurações > Logo das artes: versão clara para fundo escuro ou laranja, versão escura para fundo creme. Envie os arquivos oficiais (`logo-branca.svg` e `logo-colorida.svg`). Sem logo, a arte sai só com o `@deliveryzim` e a ferramenta avisa.

## Arte 3:4 vira 4:5
O Canva cria posts verticais em 1080 x 1440 (3:4), mas a API da Meta só aceita de 4:5 a 1,91:1. Por isso, toda imagem de feed entre 3:4 e 4:5 é cortada no meio ao chegar (`midias.salvar`) e vira 1080 x 1350. Capas e stories não são cortados. Os modelos da marca no Canva deixam 45 px livres em cima e embaixo para esse corte.

## Regras do Instagram aplicadas

- Imagens em JPEG, até 8 MB. No feed, proporção entre 4:5 e 1,91:1 (ideal 1080 x 1350), conferida na aprovação. Stories aceitam qualquer imagem (ideal 1080 x 1920) e vídeos de até 60 segundos, sem legenda e sem adesivos (limite da API).
- Carrossel com 2 a 10 itens; reels com 1 vídeo MP4.
- Legenda até 2.200 caracteres e 30 hashtags.
- Limite da Meta: 100 posts pela API a cada 24 horas.

## Segurança

- Token da Meta, senha do painel e chave do MCP ficam só no `.env` do servidor.
- O token vai sempre no cabeçalho `Authorization` das chamadas à Meta, nunca na URL.
- Painel com senha (scrypt), sessão assinada, cookie `HttpOnly`/`SameSite=Strict`, CSRF e limite de tentativas de login.
- `enviar_midia` por link bloqueia endereços internos da rede.
- Registro de todas as ações na tabela `log_acoes`.

## Backup

O banco é copiado todo dia para `data/backup/` (últimos 14 dias). As mídias ficam no Drive; `data/midia/` só guarda, por pouco tempo, o que não conseguiu subir. Para guardar fora da VPS, copie a pasta `data/` inteira.

## Pendências conhecidas

- Login OAuth no MCP (hoje é chave no caminho ou no cabeçalho).
- `node:sqlite` ainda é marcado como experimental no Node 22; funciona, mas o aviso é suprimido na inicialização.

## Fontes

`public/fonts/`: DM Sans (licença OFL, arquivo junto) e Novecento UltraBold, a mesma fonte da home. A licença da Novecento é a mesma pendência registrada no plano da home: confirmar o uso na web.

## Conversa pelo WhatsApp (aprovação sem comandos)

Em Configurações > Conversa pelo WhatsApp, o botão "Ligar conversa" adiciona o webhook do painel na sessão do WAHA, mantendo os webhooks de outros sistemas. O endereço é `BASE_URL/whatsapp/webhook/<segredo>`, e o segredo sai do `SEGREDO_SESSAO`.

- Só as mensagens do `AVISO_WHATSAPP` são atendidas. Contas que chegam como `@lid` são conferidas pelo WAHA. Qualquer outro número é ignorado em silêncio.
- O Gemini (`GEMINI_MODELO_TEXTO`, padrão `gemini-flash-latest`) entende a mensagem com a fila e o histórico da conversa e responde em linguagem natural. Ele só indica as ações: aprovar, ajuste, cancelar, ver e confirmar.
- Quem executa as ações é o painel, e só com ids que estão na fila. Aprovar mais de 3 posts de uma vez e cancelar pedem confirmação.
- O resultado na resposta é escrito pelo painel, não pelo Gemini.
- Sem Gemini, ou se ele falhar, valem comandos simples: `fila`, `ver 12`, `aprovar 12`, `ajuste 12 ...`, `cancelar 12`.
- "Ver" manda as imagens de cada slide pelo WAHA (`/api/sendImage`). Se o WAHA recusar a imagem, manda o link de cada slide.

## Avisos no WhatsApp

Com `WAHA_URL`, `WAHA_API_KEY`, `WAHA_SESSAO` e `AVISO_WHATSAPP` no `.env`, o serviço avisa no WhatsApp do dono quando um post falha ou o token da Meta para de funcionar. A ferramenta MCP `avisar_whatsapp` manda mensagens só para esse número (limite de 30 por dia); o Hermes usa para o relatório e a pauta.

## Hermes (agente na mesma VPS)

### Fluxo dos agentes
1. **Pauta** (Hermes, sexta 19h, skill `deliveryzim-pauta`): pesquisa, escolhe temas pelas métricas e cria cada post com `criar_pauta` (legenda + briefing). Status "Esperando arte".
2. **Arte**:
   - **Hermes** (skill `deliveryzim-criacao`):
     - O GPT escreve o texto de cada slide.
     - A arte é montada no **Canva**, conectado ao Hermes, a partir dos modelos da marca (`Modelo Deliveryzim - Carrossel`, `- Post` e `- Stories`). Depois é exportada em PNG e anexada ao post.
     - O link do design fica na observação do post, para o Vitor editar no Canva e pedir a atualização.
     - O Gemini (`gerar_imagem`) faz só a imagem de apoio.
     - Sem Canva ou sem modelo, ele usa o canvas do painel (`montar_arte`).
   - **Claude** (tarefa agendada 2x por dia): os posts com telas reais do sistema e os reels.
3. **Revisão** (Hermes, toda noite, skill `deliveryzim-revisor`): confere promessas, legenda e regras, corrige texto e deixa "Revisado: ..." na observação.
4. **Aprovação** (Vitor): no painel ou conversando pelo WhatsApp. Ele aprova ou pede ajuste com o motivo, e o post fica "Ajuste pedido".
5. **Ajustes** (Hermes, skill `deliveryzim-ajustes`): assim que o Vitor pede ajuste (painel ou WhatsApp), o painel chama o webhook do Hermes (veja "Ajuste na hora" abaixo). Texto ou horário com `editar_post`; arte corrigida no **Canva** (o design do link "Canva:" da observação, ou uma cópia do modelo da marca), exportada e trocada com `editar_post` (volta para aprovação). Só posts com telas reais ou reels sem modelo ficam para o Claude. A rotina de 2 em 2 horas continua como reserva. Avisa no WhatsApp.

Nenhum agente aprova ou publica.

### Modo automático (opcional, ligado só no painel)
Em Configurações > Modo automático, o Vitor pode ligar a aprovação automática: os posts dos agentes com "Revisado: ok" (ou "Revisado: corrigi ...") são aprovados sozinhos X horas antes do horário (2, 6, 12 ou 24). Posts com "Revisado: atenção", sem revisão ou criados no próprio painel ficam segurados. Cada aprovação automática e cada post segurado gera aviso no WhatsApp, com o link para cancelar. Mudar a legenda ou a arte depois da revisão apaga a marca "Revisado". Com o modo ligado, o painel também avisa uma vez por dia se faltar post nos próximos 3 dias. Nenhuma ferramenta MCP liga o modo nem aprova.

### Ajuste na hora (webhook do Hermes)
Quando um post vai para "Ajuste pedido", o painel espera 20 segundos (para juntar vários pedidos da mesma mensagem) e faz um POST assinado (HMAC-SHA256 V2: `X-Webhook-Timestamp` + `X-Webhook-Signature-V2`) no webhook do gateway do Hermes, com `event_type: ajuste_pedido`, os ids e o pedido de cada post. Se o Hermes estiver fora, o post continua "Ajuste pedido" e a rotina de 2 em 2 horas pega. O resultado do último aviso aparece em `status_servico` (`hermes_ultimo_aviso`).

Para ligar (uma vez, na VPS):

```bash
# 1. Webhook do gateway do Hermes ouvindo só para o Docker (não expor a porta 8644 na internet)
su - hermes -c 'cat >> ~/.hermes/.env' <<'EOF2'
WEBHOOK_ENABLED=true
WEBHOOK_PORT=8644
EOF2
#    e em ~/.hermes/config.yaml: platforms.webhook.extra.host: 172.17.0.1 (IP do docker0; confira com `ip -4 addr show docker0`)

# 2. Rota que dispara a tarefa agendada de ajustes (a rotina de 2 em 2 h, que tem o Canva e a skill).
#    Rota de webhook "solta" roda com ferramentas mínimas (sem Canva, uma skill só): por isso usa --cron-job.
su - hermes -c 'hermes cron list'   # anote o ID da tarefa de ajustes
su - hermes -c "hermes webhook subscribe deliveryzim-ajustes --events ajuste_pedido --cron-job ID_DA_TAREFA \
  --description 'Ajustes pedidos pelo Vitor no painel Social' \
  --prompt 'O Vitor acabou de pedir ajuste pelo {origem} nos posts {ids}:\n{resumo}'"
su - hermes -c 'hermes gateway restart'

# 3. No .env do painel (a URL com host.docker.internal no lugar do IP/localhost)
HERMES_WEBHOOK_URL=http://host.docker.internal:8644/webhooks/deliveryzim-ajustes
HERMES_WEBHOOK_SEGREDO=<segredo devolvido no passo 2>
docker compose up -d --build

# 4. Teste
su - hermes -c "hermes webhook test deliveryzim-ajustes --payload '{\"event_type\":\"ajuste_pedido\",\"origem\":\"teste\",\"ids\":\"nenhum\",\"resumo\":\"teste, nao mexa em nada\"}'"
```

As skills ficam em `hermes/skills/` (marca, pauta, criação, ajustes, revisor e relatório). Para instalar ou atualizar no usuário `hermes`:

```bash
cp -r /opt/escotilhaprodutora-social/hermes/skills/* /home/hermes/.hermes/skills/
chown -R hermes:hermes /home/hermes/.hermes/skills
```

O Hermes conecta no MCP com `?origem=hermes` e só cria posts "aguardando aprovação".

O container roda com o uid 10001 (desde a v0.3.1). Ao atualizar de uma versão anterior, antes do `docker compose up -d --build`:

```bash
chown -R 10001:10001 /opt/escotilhaprodutora-social/data && chmod 700 /opt/escotilhaprodutora-social/data
```
