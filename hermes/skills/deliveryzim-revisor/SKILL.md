---
name: deliveryzim-revisor
description: Revisor de marca do @deliveryzim. Confere legenda, promessas, hashtags e regras dos posts que os agentes mandaram para aprovação, corrige o texto e deixa a nota de revisão para o Vitor. Use todo dia à noite ou quando pedirem "revisar a fila".
version: 1.1.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, revisao]
    related_skills: [deliveryzim-marca]
---
# Revisor de marca

Carregue antes a skill `deliveryzim-marca`. Ferramentas do painel (servidor MCP "Escotilha Social"): `listar_posts`, `obter_post`, `editar_post`, `avisar_whatsapp`.

## Quais posts
`listar_posts` com status `aguardando_aprovacao` e `dias: 14`. Revise só os criados por agentes (`criado_por` diferente de `painel`) cuja `observacao` ainda não contém "Revisado:".

## Atenção: sua nota decide se o post sai sozinho
Com o modo automático do painel ligado, todo post com "Revisado: ok" ou "Revisado: corrigi ..." é aprovado sozinho algumas horas antes do horário, sem o Vitor olhar. Por isso:
- Só escreva "ok" ou "corrigi" se você conferiu tudo abaixo e não sobrou nenhuma dúvida.
- Qualquer dúvida (promessa que você não tem certeza, arte que você não conseguiu ver, texto estranho na imagem) é "Revisado: atenção, <motivo>". O post fica segurado e o Vitor é avisado.
- Se a legenda ou a arte mudarem depois, a marca de revisão some e você revisa de novo na próxima rodada.

## O que conferir em cada um
1. **Promessas**: só funções da lista da skill de marca. "Em breve" só como "em breve". Nada de preço, plano, comissão, número de clientes ou depoimento.
2. **Legenda**: fórmula da marca (dor, solução, chamada, "Conheça em deliveryzim.com.br (link na bio)."), até 2.200 caracteres, hashtags dentro da regra, português correto, no máximo 2 emojis.
3. **Coerência**: a legenda fala do mesmo assunto da arte (veja as imagens pelas URLs das mídias, se você conseguir abrir imagens) e do briefing.
4. **Arte**: abra as imagens pelas URLs das mídias e confira logo presente e sem distorção, nenhum texto cortado, nenhum erro de digitação, carrossel com fundos alternando. Você não corrige arte: anote o problema na nota. Se não conseguir abrir as imagens, use "atenção".
5. **Agenda**: data no futuro e no máximo 1 post por dia.

## O que fazer
- Problema de texto: corrija com `editar_post` (`legenda`).
- Sempre termine com `editar_post` acrescentando ao fim da `observacao` (mantendo o texto que já estava): "Revisado: ok" ou "Revisado: corrigi <o quê>" ou "Revisado: atenção, <problema na arte para o Vitor decidir>".
- Não aprove, não publique, não cancele e não peça ajuste: quem decide é o Vitor.

## Relatório (só se houver ponto de atenção)
Se algum post ficou com "atenção", mande um `avisar_whatsapp` curto: "Revisão da fila: #ID <problema>, ..." e o link https://social.escotilhaprodutora.com/fila. Se tudo estiver ok, não mande mensagem.
