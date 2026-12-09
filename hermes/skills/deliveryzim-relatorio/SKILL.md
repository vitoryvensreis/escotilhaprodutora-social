---
name: deliveryzim-relatorio
description: Resumo semanal das métricas do @deliveryzim com o que funcionou e o que mudar. Use toda segunda ou quando pedirem "como foi a semana no Instagram".
version: 1.1.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, metricas]
    related_skills: [deliveryzim-marca]
---
# Relatório semanal do @deliveryzim

Carregue antes a skill `deliveryzim-marca`. Ferramentas do painel (servidor MCP "Escotilha Social"): `resumo_metricas`, `metricas_posts`, `listar_posts`, `analisar_horarios`, `definir_horarios`, `avisar_whatsapp`.

## Passo a passo
1. `resumo_metricas` com `dias: 7` e depois com `dias: 30`.
2. Compare os 7 dias com o período anterior (`kpis.*.valor` x `kpis.*.anterior`). Só fale em alta ou queda quando houver número anterior; se vier vazio, diga "sem comparação ainda".
3. Veja o melhor e o pior post da semana por alcance e por engajamento (interações / alcance), e o formato que foi melhor.
4. Veja `alcancePublico` (seguidores x não seguidores): é o principal sinal de crescimento.
5. Horários: chame `analisar_horarios`.
   - Se `base` for `metricas` e a proposta for diferente dos horários em uso, chame `definir_horarios` com a proposta e um motivo curto com os números (ex.: "seguidores mais online às 20h; posts das 19h com alcance médio 850").
   - Se você tiver um motivo melhor nos dados (ex.: reels das 12h com o dobro do alcance em 3 semanas), pode definir outros horários, sempre explicando no motivo.
   - Se `base` for `sem_dados` ou os horários em uso foram definidos há menos de 7 dias, não mude nada.
   - Mudar horários não mexe em posts já agendados.
6. Stories: alcance e quantos saíram (`navegacao.TAP_EXIT`) em relação às visualizações.

## Regras
- Use só os números que vieram das ferramentas. Nunca estime nem invente.
- Números abaixo de 100 seguidores não trazem público nem horários: diga isso uma vez, sem repetir toda semana.
- Não aprove, não publique e não altere posts. Definir horários é permitido.

## Envio
No fim, mande a mensagem com a ferramenta `avisar_whatsapp` do painel (vai direto para o WhatsApp do Vitor). Se ela falhar, deixe o texto na resposta.

## Formato da mensagem (WhatsApp, até 15 linhas)
- Título: "Instagram @deliveryzim — semana DD a DD/MM"
- Seguidores: total e variação.
- Alcance, visualizações e interações da semana (com % vs. semana anterior quando houver).
- Melhor post: tema, formato, alcance e engajamento.
- Horários: se mudaram, quais ficaram e por quê (1 linha).
- O que fazer na próxima pauta: 2 ou 3 recomendações práticas para alcançar mais não seguidores (formato, tema, gancho).
- Link: https://social.escotilhaprodutora.com/metricas?dias=7
