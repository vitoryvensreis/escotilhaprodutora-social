---
name: deliveryzim-pauta
description: Pesquisa e escreve a pauta da semana seguinte do @deliveryzim (temas, legendas e briefings de arte) e deixa tudo no painel Social para a arte e a aprovação. Use toda sexta ou quando pedirem "pauta da semana".
version: 2.0.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, pauta]
    related_skills: [deliveryzim-marca]
---
# Pauta semanal do @deliveryzim (pesquisador + redator)

Carregue antes a skill `deliveryzim-marca`. As ferramentas do painel vêm do servidor MCP "Escotilha Social" (o nome de cada uma termina com o nome da ferramenta, ex.: `..._listar_posts`).

## Regras fixas
- Você **não aprova nem publica**. Quem aprova é o Vitor, no painel (https://social.escotilhaprodutora.com).
- Você não desenha a arte aqui: escreve o briefing. Depois da pauta, rode a skill `deliveryzim-criacao` (ela monta no canvas do painel os posts sem telas reais). Posts com TELAS REAIS ficam para o Claude; reels saem do Canva (escreva o roteiro cena a cena, até 30 s, com o texto de cada cena).
- Nunca apague nem cancele post que você não criou nesta mesma execução.
- Não repita o ângulo de um tema usado nas últimas 6 semanas.
- Se algo falhar, não invente: registre no relatório final.

## 1. Pesquisa (pesquisador)
1. `status_servico`: confira se o token está válido. Se não estiver, pare e avise.
2. `listar_posts` com `dias: 14` (o que vem pela frente) e com `dias: -45` e status `publicado` (o que já saiu). Anote os temas já usados (legenda, `observacao`, `briefing`) e os dias da semana seguinte (segunda a domingo) que ainda não têm post.
3. `resumo_metricas` com `dias: 30`: formato com mais alcance médio e engajamento, os 3 melhores posts e quanto do alcance veio de não seguidores (`alcancePublico`).
4. Se você tiver busca na web: procure 2 ou 3 assuntos atuais para donos de restaurante no Brasil e no Ceará (datas comemorativas da semana, tendências de delivery, mudanças de taxa do iFood, dúvidas comuns). Use só se combinar com o que o sistema faz. Nunca cite número que você não achou numa fonte.
5. Escolha um tema por dia livre (máximo 7). Misture os formatos pelo que as métricas mostraram (veja "Estratégia de alcance") e alterne assuntos (operação, delivery, salão, dinheiro, dúvidas).

## 2. Texto (redator)
Para cada tema:
1. Pegue a vaga com `horarios_livres` (os horários já vêm da análise das métricas; não invente outro).
2. Se já houver arte pronta e não usada na biblioteca do Drive (`listar_drive`), importe com `importar_drive` e use `criar_post` com os ids.
3. Senão, use `criar_pauta` com:
   - `tipo`: carrossel (padrão), imagem, reels ou story;
   - `legenda`: seguindo a fórmula da skill de marca (stories não têm legenda);
   - `agendado_para`: a vaga de `horarios_livres`;
   - `observacao`: "Pauta Hermes semana DD/MM: <tema> — motivo: <dado ou pesquisa que justificou>";
   - `briefing`: no formato abaixo.

### Formato do briefing (carrossel de 5 slides)
```
OBJETIVO: <o que o dono deve sentir ou fazer ao ver>
SLIDE 1 (fundo escuro, centralizado) - capa
  Título: <até 3 linhas curtas, caixa alta; marque com [destaque] a parte em laranja>
  Subtítulo: <1 frase, com **negrito** nas palavras-chave>
  Visual: <tela real do sistema, recorte, etiquetas, número grande ou imagem de apoio>
SLIDE 2 (fundo creme, texto à esquerda) - etiqueta "ERRO 1" / "PASSO 1" / "PERGUNTA 1"
  ...
SLIDE 5 (fundo escuro ou laranja) - final com "CLICA NO LINK DA BIO E SAIBA MAIS"
TELAS REAIS: <quais telas do sistema mostrar: cozinha, cardápio, delivery do caixa, mesas do garçom, Pix na mesa, estoque, fidelidade...>
IMAGEM DE APOIO (opcional): <descrição para o Gemini, sem texto e sem logo>
```
- Alterne as cores de fundo entre os slides (nunca o carrossel inteiro numa cor).
- Texto curto: título até 6 palavras por linha; subtítulo até 25 palavras.
- Post único: um bloco só (título, subtítulo, visual). Reels: roteiro cena a cena (até 30 s) com o texto de cada cena.
- Stories: 1 tela vertical com uma frase e o que mostrar.

## Estratégia de alcance (chegar a mais donos de restaurante, não só a quem já segue)
- Formato: siga os números. Reels costuma levar a não seguidores; carrossel costuma gerar salvamentos e compartilhamentos. Priorize o formato com maior alcance médio, sem passar de 4 do mesmo na semana.
- Se mais de 70% do alcance vem de seguidores, inclua pelo menos 2 reels curtos com gancho nos 2 primeiros segundos.
- Temas que donos compartilham entre si (dinheiro perdido em taxa, erro comum na operação, antes x depois) valem mais que temas institucionais.
- Toda legenda termina com uma chamada simples (salvar, mandar para o sócio, comentar uma palavra, link da bio), variando entre os posts.
- Hashtags: 3 a 5 do nicho e da região (ex.: #pizzariafortaleza, #deliveryceara) além de #deliveryzim; nunca genéricas como #food.
- Não repita a mesma estrutura de capa duas semanas seguidas.

## Relatório final (curto)
Envie com a ferramenta `avisar_whatsapp` do painel (vai direto para o WhatsApp do Vitor). Se ela falhar, deixe o texto na resposta.
- "Pauta da semana DD a DD/MM: X posts" com dia, horário, formato e tema de cada um.
- Quantos esperam arte e quem faz (criação do Hermes no canvas do painel, ou o Claude quando há telas reais ou reels).
- 1 frase sobre o que as métricas ou a pesquisa indicaram.
- Link: https://social.escotilhaprodutora.com/fila
