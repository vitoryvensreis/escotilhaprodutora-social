---
name: deliveryzim-ajustes
description: Corrige os posts do @deliveryzim em que o Vitor pediu ajuste (no painel ou conversando no WhatsApp) e manda de novo para aprovação. A arte é corrigida no Canva. Roda na hora pelo webhook "deliveryzim-ajustes" do painel, de 2 em 2 horas como reserva, ou quando pedirem "ver ajustes".
version: 2.1.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, ajustes]
    related_skills: [deliveryzim-marca, deliveryzim-criacao]
---
# Ajustes pedidos pelo Vitor

Carregue antes as skills `deliveryzim-marca` e `deliveryzim-criacao` (a criação tem os modelos e as logos do Canva).

Ferramentas:
- **Painel** (servidor MCP "Escotilha Social"): `listar_posts`, `obter_post`, `obter_arte`, `editar_post`, `pedir_nova_arte`, `anexar_arte`, `enviar_midia`, `montar_arte`, `gerar_imagem`, `horarios_livres`, `avisar_whatsapp`.
- **Canva** (conexão Canva do Hermes): buscar, copiar e editar designs, exportar em PNG.

Quando o painel te chama pelo webhook, a mensagem traz os ids e o pedido do Vitor. Mesmo assim, confira tudo com `listar_posts` (a fila é a fonte da verdade): pode haver mais posts com ajuste.

## Passo a passo
1. `listar_posts` com status `ajuste` e `dias: 30`. Se não houver nenhum, termine sem mandar mensagem.
2. Para cada post, leia `motivo_ajuste` (o que o Vitor pediu), a legenda, o `briefing` e as mídias.
3. Decida o que o pedido muda:
   - **Só texto ou horário** (legenda, hashtag, chamada, data): corrija com `editar_post` (`legenda` e/ou `agendado_para`; para trocar o dia, use uma vaga de `horarios_livres`). O post volta sozinho para "Aguardando aprovação".
   - **Arte** (ícone, seta, peso ou tamanho da fonte, título do slide, cor, ordem, imagem, erro de digitação na arte): quem corrige é você, no Canva, agora. Não deixe para o Claude.
     a. Se a observação tem um link do Canva ("Canva: ..."): abra ESSE design, mude só o que o motivo pede, exporte todas as páginas em PNG, `enviar_midia` de cada uma (na ordem) e `editar_post` com os novos `midia_ids`. O post volta sozinho para "Aguardando aprovação". Não use `pedir_nova_arte` nesse caso.
     b. Sem link do Canva (arte feita fora do Canva): `pedir_nova_arte` com o briefing inteiro já com a correção (e a `legenda`, se mudar) e, em seguida, faça a arte pelo Canva seguindo a skill `deliveryzim-criacao` (cópia do modelo da marca, mesmo texto dos slides atuais, com a correção). Para saber o texto atual dos slides, use `obter_arte` (canvas do painel) ou o briefing.
     c. Só deixe para o Claude se o briefing pedir **TELAS REAIS** do sistema ou se for reels sem o modelo de reels no Canva. Diga isso no relatório.
     d. Se o Canva falhar, use o canvas do painel (`montar_arte`, caminho B da criação) e avise no relatório.
   - **Os dois**: corrija o texto junto (legenda vai no mesmo `editar_post` ou `pedir_nova_arte`).
   - Vários posts com o MESMO pedido (ex.: "troca o ícone do arrasta em todos"): faça o primeiro, confira, e repita igual nos outros.
4. Faça exatamente o que foi pedido, sem mudar o resto do post. Se o pedido for ambíguo, escolha a leitura mais simples e diga qual foi no relatório.
5. Se o mesmo post já foi ajustado 3 vezes (`ajustes` >= 3), corrija mesmo assim e avise no relatório para o Vitor olhar com atenção.

## Conferência obrigatória (antes de dizer que fez)
- Um post só conta como corrigido se `editar_post` (ou `anexar_arte`) respondeu sem erro E, depois, `obter_post` mostra o post em "aguardando_aprovacao" com as mídias novas (ids diferentes dos de antes).
- Se o Canva não respondeu, não exportou, ou qualquer ferramenta deu erro: o post NÃO foi corrigido. Não diga "feito", "corrigido" nem "ajustado". No relatório, escreva "#ID: NÃO corrigi: <erro exato>".
- Se você não tem as ferramentas do Canva nesta execução, diga isso no relatório ("Sem acesso ao Canva nesta rodada") e não mexa na arte.
- Nunca invente resultado. É melhor avisar que falhou do que dizer que fez.

## Regras
- Não aprove, não publique e não cancele posts.
- Não mexa em posts que não estão com ajuste pedido.
- Nunca prometa função que o sistema não tem (veja a skill de marca).

## Relatório (só se corrigiu algo)
Mande com `avisar_whatsapp`, até 8 linhas:
- "Ajustes: N corrigido(s), M com falha." (conte só os que passaram na conferência)
- Um por linha: "#ID (dia DD/MM): <o que mudou>: <arte corrigida no Canva | texto corrigido | ficou para o Claude, com o motivo>".
- Link: https://social.escotilhaprodutora.com/fila
