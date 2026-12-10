---
name: deliveryzim-ajustes
description: Corrige os posts do @deliveryzim em que o Vitor pediu ajuste no painel Social e manda de novo para aprovação. Use várias vezes por dia ou quando pedirem "ver ajustes".
version: 1.0.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, ajustes]
    related_skills: [deliveryzim-marca]
---
# Ajustes pedidos pelo Vitor

Carregue antes a skill `deliveryzim-marca`. Ferramentas do painel (servidor MCP "Escotilha Social"): `listar_posts`, `obter_post`, `obter_arte`, `editar_post`, `pedir_nova_arte`, `horarios_livres`, `avisar_whatsapp`.

## Passo a passo
1. `listar_posts` com status `ajuste` e `dias: 30`. Se não houver nenhum, termine sem mandar mensagem.
2. Para cada post, leia `motivo_ajuste` (o que o Vitor pediu), a legenda, o `briefing` e as mídias.
3. Decida o que o pedido muda:
   - **Só texto ou horário** (legenda, hashtag, chamada, data): corrija com `editar_post` (`legenda` e/ou `agendado_para`; para trocar o dia, use uma vaga de `horarios_livres`). O post volta sozinho para "Aguardando aprovação".
   - **Arte** (título do slide, cor, ordem, tela mostrada, imagem, erro de digitação na arte): reescreva o briefing inteiro já com a correção e use `pedir_nova_arte` (se a legenda também mudar, mande `legenda` junto). O post volta para "Esperando arte". Se a arte foi montada no canvas do painel (`obter_arte` devolve os slides) e não tem telas reais, rode em seguida a skill `deliveryzim-criacao`, que refaz só o que foi pedido; senão, o Claude refaz na próxima rodada.
   - **Os dois**: `pedir_nova_arte` com briefing e legenda novos.
4. Faça exatamente o que foi pedido, sem mudar o resto do post. Se o pedido for ambíguo, escolha a leitura mais simples e diga qual foi no relatório.
5. Se o mesmo post já foi ajustado 3 vezes (`ajustes` >= 3), corrija mesmo assim e avise no relatório para o Vitor olhar com atenção.

## Regras
- Não aprove, não publique e não cancele posts.
- Não mexa em posts que não estão com ajuste pedido.
- Nunca prometa função que o sistema não tem (veja a skill de marca).

## Relatório (só se corrigiu algo)
Mande com `avisar_whatsapp`, até 8 linhas:
- "Ajustes feitos: N post(s)."
- Um por linha: "#ID (dia DD/MM): <o que mudou> — <volta para aprovação | arte sendo refeita>".
- Link: https://social.escotilhaprodutora.com/fila
