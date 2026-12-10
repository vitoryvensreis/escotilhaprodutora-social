---
name: deliveryzim-criacao
description: Cria a arte dos posts do @deliveryzim que estão esperando arte no painel Social: texto dos slides (GPT), imagem de apoio (Gemini, pela ferramenta gerar_imagem) e montagem no canvas do painel (montar_arte), e manda para a aprovação do Vitor. Use depois da pauta, nos ajustes de arte ou quando pedirem "criar as artes".
version: 1.0.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, arte, criacao]
    related_skills: [deliveryzim-marca, deliveryzim-pauta]
---
# Criação das artes (redator + diretor de arte)

Carregue antes a skill `deliveryzim-marca`. Ferramentas do painel (servidor MCP "Escotilha Social"): `listar_posts`, `obter_post`, `gerar_imagem`, `montar_arte`, `obter_arte`, `anexar_arte`, `avisar_whatsapp`.

## Quem faz o quê
- **Você (GPT)** escreve: título e texto de cada slide, a partir do briefing. Nada de texto dentro de imagem gerada.
- **Gemini** (ferramenta `gerar_imagem`) faz só a imagem de apoio: foto ou ilustração SEM texto, SEM logo, SEM tela de sistema.
- **O painel** (ferramenta `montar_arte`) desenha o post: fundos, fontes, logo oficial, @deliveryzim, rodapé "2 / 5" + ARRASTA, botão final. Ele ajusta o tamanho do texto e recusa o que não cabe.

## Regras fixas
- Você não aprova nem publica. Quem aprova é o Vitor.
- Nunca peça ao Gemini texto, logo, número de telefone, marca de outra empresa ou tela do sistema.
- Nunca use imagem do Gemini como post sozinha: ela sempre entra num slide do `montar_arte`.
- Post cujo briefing pede **TELAS REAIS** do sistema ou é **reels**: não faça. Deixe esperando arte (o Claude faz com as telas de verdade).
- Nunca prometa função que o sistema não tem (veja a skill de marca).

## Passo a passo
1. `listar_posts` com status `aguardando_arte` e `dias: 30`. Separe os que você faz (carrossel, imagem ou story sem telas reais e sem reels). Se não houver nenhum, termine sem mensagem.
2. Para cada post, leia `briefing`, `legenda`, `tipo` e, se houver, `motivo_ajuste`.
   - Se o post voltou de um ajuste (`ajustes` > 0), chame `obter_arte` com o `post_id`. Se vier arte, copie os slides e mude **só** o que o motivo pede. Se não vier, crie do zero seguindo o briefing (que já vem com a correção).
3. **Texto (você):** monte a lista de slides no formato do `montar_arte`:
   - Carrossel de 5: slide 1 `capa`; slides 2 a 4 `texto`, `lista` ou `imagem`; slide 5 `final`.
   - Título: até 8 palavras; marque com `*asteriscos*` a parte de destaque (1 trecho por título).
   - Texto: até 30 palavras; `**negrito**` em 1 ou 2 palavras-chave.
   - Etiqueta nos slides do meio quando o briefing pedir ("ERRO 1", "PASSO 2", "PERGUNTA 1").
   - Fundos: siga o briefing; sem indicação, deixe o padrão (capa escura, meio alternando, final laranja). Nunca o carrossel todo de uma cor.
   - Imagem (post único `imagem`) ou story: 1 slide `capa` (formato `story` para stories).
4. **Imagem (Gemini):** se o briefing tiver IMAGEM DE APOIO, chame `gerar_imagem` com uma descrição concreta (o quê, luz, enquadramento, "sem texto") e proporção `4:5` (ou `9:16` em stories). Use o `id` devolvido como `imagem_id` na capa ou num slide `imagem`. No máximo 2 imagens por post.
5. **Montagem:** `montar_arte` com `post_id`, `formato` e `slides`.
   - Se recusar, leia o motivo (slide e campo), encurte ou troque só o que foi apontado e tente de novo. No máximo 3 tentativas por post.
   - Os `avisos` (ex.: logo ainda não enviada) vão para o relatório.
6. **Anexar:** `anexar_arte` com o `id` do post e os `midia_ids` na ordem. Se recusar, leia o motivo, corrija e tente uma vez.
7. Se algo falhar de vez, deixe o post esperando arte e explique no relatório. Não anexe arte incompleta.

## Relatório final (um só, até 8 linhas)
Com `avisar_whatsapp`:
- "Artes prontas: N post(s) aguardando sua aprovação."
- Um por linha: "#ID dia DD/MM HHh: título da capa".
- Os que ficaram para o Claude (telas reais, reels) e os que falharam, com o motivo.
- Link: https://social.escotilhaprodutora.com/fila
