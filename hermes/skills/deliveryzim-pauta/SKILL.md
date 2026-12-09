---
name: deliveryzim-pauta
description: Monta a pauta da semana seguinte do @deliveryzim e deixa os posts aguardando aprovação no painel Social. Use toda sexta ou quando pedirem "pauta da semana".
version: 1.1.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, pauta]
    related_skills: [deliveryzim-marca]
---
# Pauta semanal do @deliveryzim

Carregue antes a skill `deliveryzim-marca`. As ferramentas do painel vêm do servidor MCP "Escotilha Social" (o nome de cada uma termina com o nome da ferramenta, ex.: `..._listar_posts`).

## Regras fixas
- Você **não aprova nem publica**. Tudo o que criar fica "aguardando aprovação"; quem aprova é o Vitor, no painel (https://social.escotilhaprodutora.com).
- Nunca apague nem cancele post que você não criou nesta mesma execução.
- Não repita tema usado nas últimas 6 semanas.
- Se algo falhar (ferramenta fora do ar, sem mídia), não invente: registre no relatório final.

## Passo a passo
1. `status_servico`: confira se o token está válido. Se não estiver, pare e avise no relatório.
2. `listar_posts` duas vezes: `dias: 14` (o que vem pela frente) e `dias: -45` com status `publicado` (o que já saiu): veja o que já está agendado e quais temas já foram usados (legenda + `observacao`). Conte os dias da semana seguinte (segunda a domingo) que ainda não têm post.
3. `resumo_metricas` com `dias: 30`: anote o formato com mais alcance médio e engajamento, os 3 melhores posts e quanto do alcance veio de não seguidores (`alcancePublico`). Use isso para escolher formato e tema (veja "Estratégia de alcance").
4. Escolha um tema por dia livre (máximo 7), alternando assuntos (operação, delivery, salão, dinheiro, dúvidas). Use a lista de ideias da skill de marca e o que as métricas mostraram.
5. Mídia: `listar_drive` na pasta da biblioteca. Para cada tema, procure arte pronta e não usada (nome da pasta/arquivo ajuda). Se houver, `importar_drive` com os ids na ordem dos slides.
6. Para cada tema **com mídia**: `horarios_livres` e `criar_post` com:
   - `midia_ids` na ordem;
   - `legenda` seguindo a fórmula da skill de marca;
   - `agendado_para` em uma vaga de `horarios_livres` (esses horários já vêm da análise das métricas; não invente outro horário);
   - `observacao`: "Pauta Hermes semana DD/MM: <tema em poucas palavras> — motivo: <por que este tema>";
   - não use `compartilhar_story`: o Vitor escolhe no painel como compartilhar nos stories.
7. Para cada tema **sem mídia**: não crie post. Escreva um briefing de arte (título de cada slide, texto curto, qual tela real do sistema mostrar) para o Vitor ou o Claude produzirem.

## Estratégia de alcance (o objetivo é chegar a mais donos de restaurante, não só agradar quem já segue)
- Formato: siga os números. Reels costuma levar a não seguidores; carrossel costuma gerar salvamentos e compartilhamentos. Na semana, priorize o formato com maior alcance médio, sem passar de 4 do mesmo.
- Se mais de 70% do alcance vem de seguidores, a conta está falando só com quem já conhece: inclua pelo menos 2 reels curtos com gancho nos 2 primeiros segundos.
- Temas que geram compartilhamento entre donos de restaurante (dinheiro perdido em taxa, erro comum na operação, comparação antes x depois) valem mais que temas institucionais.
- Toda legenda termina com uma chamada simples (salvar, mandar para o sócio, comentar uma palavra, link da bio), variando entre os posts.
- Hashtags: 3 a 5, específicas do nicho e da região (ex.: #pizzariafortaleza, #deliveryceara), nunca genéricas como #food.
- Não repita a mesma estrutura de capa duas semanas seguidas.

## Relatório final (curto)
Envie com a ferramenta `avisar_whatsapp` do painel (vai direto para o WhatsApp do Vitor). Se ela falhar, deixe o texto na resposta.
- "Pauta da semana DD a DD/MM pronta: X posts aguardando aprovação." com dia, horário, formato e tema de cada um.
- Briefings de arte que faltam (um por linha, com o título da capa).
- 1 frase sobre o que as métricas indicaram.
- Link: https://social.escotilhaprodutora.com/fila
