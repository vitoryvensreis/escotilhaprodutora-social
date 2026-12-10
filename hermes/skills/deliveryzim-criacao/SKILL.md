---
name: deliveryzim-criacao
description: Cria a arte (e os reels) dos posts do @deliveryzim que estão esperando arte no painel Social. O texto é seu; a arte e o vídeo são montados no Canva (editável pelo Vitor) a partir dos modelos da marca e exportada para o painel; o Gemini (gerar_imagem) faz só imagem de apoio. Sem Canva, usa o canvas do painel (montar_arte). Use depois da pauta, nos ajustes de arte ou quando pedirem "criar as artes" ou "atualizar a arte do post N com a versão do Canva".
version: 2.1.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, arte, criacao, canva]
    related_skills: [deliveryzim-marca, deliveryzim-pauta]
---
# Criação das artes (redator + diretor de arte)

Carregue antes a skill `deliveryzim-marca`.

Ferramentas:
- **Painel** (servidor MCP "Escotilha Social"): `listar_posts`, `obter_post`, `gerar_imagem`, `enviar_midia`, `anexar_arte`, `editar_post`, `montar_arte`, `obter_arte`, `avisar_whatsapp`.
- **Canva** (conexão Canva do Hermes): buscar designs, copiar ou criar design, editar textos e imagens de um design, enviar imagem por link, exportar em PNG.

## Quem faz o quê
- **Você** escreve: título e texto de cada slide, a partir do briefing.
- **Canva**: a arte, partindo SEMPRE de um modelo da marca, para o Vitor poder abrir e editar depois.
- **Gemini** (`gerar_imagem` do painel): só imagem de apoio, sem texto, sem logo e sem tela de sistema.
- **Painel**: recebe os PNGs exportados, confere as regras do Instagram e manda para a aprovação do Vitor.

## Regras fixas
- Você não aprova nem publica. Quem aprova é o Vitor (painel ou conversa no WhatsApp).
- Nunca crie arte "do zero" com IA do Canva sem partir de um modelo da marca, e nunca redesenhe ou distorça a logo. As cores, fontes e a logo vêm do modelo.
- Nunca use imagem do Gemini como post sozinha.
- Post cujo briefing pede **TELAS REAIS** do sistema: não faça. Deixe esperando arte (o Claude faz). Reels: faça pelo Canva (seção Reels); sem o modelo de reels, deixe para o Claude.
- Nunca prometa função que o sistema não tem (skill de marca).
- Não apague designs do Canva. Não mexa nos modelos originais: sempre trabalhe numa cópia.

## Modelos da marca no Canva
Procure no Canva estes designs pelo nome. Eles foram criados em 10/12/2026, e o Vitor pode ajustar o visual:
- `Modelo Deliveryzim - Carrossel`: 5 páginas (capa, ERRO 1, ERRO 2, lista, final com "CLICA NO LINK DA BIO E SAIBA MAIS").
- `Modelo Deliveryzim - Post`: 1 página.
- `Modelo Deliveryzim - Stories`: 1080 x 1920.
- `Modelo Deliveryzim - Reels`: ainda não existe. Enquanto não existir, reels ficam para o Claude.
Se faltar o modelo do formato, use o caminho B (canvas do painel) e avise no relatório: "Falta o modelo X no Canva".

Tamanho e corte:
- Os modelos de feed são 1080 x 1440 (3:4, o padrão do Canva).
- O painel corta sozinho 45 px em cima e 45 px embaixo, e a arte vira 1080 x 1350 (4:5, o que a API do Instagram aceita).
- Por isso, nada importante pode ficar nos 45 px de cima ou de baixo. Os modelos já têm essa margem: mantenha.

Logos oficiais (já estão na conta do Canva; nunca use outra, nunca redesenhe):
- Branca `MAHdXO34vAg`: fundos escuro e laranja.
- Laranja `MAHdXKnZc18`: fundo creme.
- Escura `MAHdXBC0oqs`: fundos claros sem laranja.
- Ícone "Z" `MAHdXHlc6H4`: só quando faltar espaço.
As imagens dos modelos (celular com apps, caixa, cozinha) são de exemplo. Troque pela imagem de apoio do Gemini ou deixe as do modelo, mas nunca mostre logo de outra empresa em destaque.

## Passo a passo
1. `listar_posts` com status `aguardando_arte` e `dias: 30`. Separe os que você faz (carrossel, imagem, story ou reels, sem telas reais). Se não houver nenhum, termine sem mensagem.
2. Para cada post, leia `briefing`, `legenda`, `tipo`, `motivo_ajuste` e `observacao`.
   - Se o post voltou de um ajuste e a observação tem um link do Canva ("Canva: ..."), edite ESSE design e mude só o que o motivo pede.
3. **Texto:** para cada slide, título (até 8 palavras) e texto (até 30 palavras), seguindo o briefing. Carrossel de 5: capa, 3 do meio, final.
4. **Imagem de apoio (se o briefing pedir):** `gerar_imagem` (proporção 4:5 ou 9:16, descrição concreta, "sem texto"). Use a `url` devolvida para colocar a imagem no Canva (enviar imagem por link) no lugar da foto do modelo.

### Caminho A: Canva (padrão)
5. Faça uma cópia do modelo com o nome `Deliveryzim #<id do post> - <tema>`.
6. Troque os textos de cada página pelos seus (título, texto, etiqueta como "ERRO 1"). Ajuste a quantidade de páginas ao número de slides, duplicando ou removendo páginas do meio. Não mude cores, fontes nem a logo.
7. Exporte em PNG, todas as páginas, no tamanho do modelo.
8. Para cada página exportada, na ordem: `enviar_midia` com o link do PNG (ou base64). Guarde os ids.
9. `anexar_arte` com o id do post e os `midia_ids` na ordem.
10. `editar_post` só com `observacao`: o texto atual + `Canva: <link de edição do design>`, para o Vitor abrir e editar.

### Caminho B: canvas do painel (reserva)
Use se o Canva falhar, se faltar o modelo, ou se a exportação não vier certa:
- `montar_arte` com `post_id`, `formato` e `slides` (modelos capa, texto, imagem, lista, final; `*destaque*` no título, `**negrito**` no texto; `imagem_id` = id do `gerar_imagem`). Se recusar, encurte o que foi apontado e tente de novo (até 3 vezes).
- `anexar_arte` com os `midia_ids` devolvidos.

### Reels (vídeo no Canva)
Só com o `Modelo Deliveryzim - Reels` no Canva e um roteiro cena a cena no briefing.
1. Copie o modelo com o nome `Deliveryzim #<id> - <tema>`.
2. Uma página do modelo por cena do roteiro. Em cada uma, troque o texto pelo da cena, com até 8 palavras e grande. Gancho forte na primeira cena (2 segundos). A última cena chama para o link da bio.
3. Duração total de 10 a 30 segundos. Ajuste a duração de cada página para dar tempo de ler (cerca de 1 segundo a cada 3 palavras, mínimo 2 s).
4. Imagens de apoio: só as do `gerar_imagem` (sem texto). Trilha: só a que já está no modelo ou da biblioteca do Canva liberada para redes sociais. Nunca música de fora.
5. Exporte em **MP4** 1080 x 1920.
6. `enviar_midia` com o link do MP4 (até 300 MB). Para a capa, exporte a primeira página em PNG e mande com `enviar_midia` e `finalidade: capa`.
7. `anexar_arte` com o id do post, `midia_ids: [id do vídeo]` e `capa_midia_id` (ou `capa_quadro_ms: 0` se a capa falhar).
8. `editar_post` só com `observacao`: o texto atual + `Canva: <link de edição>`.
- Se o Canva não exportar o vídeo, ou ele sair fora de 9:16, sem som quebrado ou com mais de 90 s, não anexe: deixe para o Claude e diga o motivo no relatório.

### Atualizar com a versão editada no Canva
Quando o Vitor disser que editou um post no Canva ("atualiza o post 12 com o Canva"):
1. `obter_post` e pegue o link "Canva:" da observação.
2. Exporte o design (PNG por página; reels em MP4), `enviar_midia` de cada arquivo, e `editar_post` com os novos `midia_ids` na ordem (o post volta para a aprovação dele).

## Conferência antes de anexar
- Número de páginas exportadas = número de slides planejados.
- Proporção 4:5 (feed) ou 9:16 (stories).
- Nenhum texto do modelo esquecido ("Título aqui", "Lorem ipsum", textos de exemplo).
- Se algo estiver errado, corrija no Canva e exporte de novo. Não anexe arte incompleta.

## Relatório final (um só, até 8 linhas)
Com `avisar_whatsapp`:
- "Artes prontas: N post(s) aguardando sua aprovação."
- Um por linha: "#ID dia DD/MM HHh: título da capa (Canva | painel)".
- Os que ficaram para o Claude (telas reais, ou reels sem o modelo) e os que falharam, com o motivo.
- "Para editar: abra o link do Canva na observação do post. Depois me peça para atualizar."
- Link: https://social.escotilhaprodutora.com/fila
