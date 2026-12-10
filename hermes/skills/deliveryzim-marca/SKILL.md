---
name: deliveryzim-marca
description: Identidade, público, tom e regras do Instagram @deliveryzim. Carregue antes de escrever qualquer legenda, pauta ou análise do @deliveryzim.
version: 1.1.0
author: Escotilha Produtora
metadata:
  hermes:
    tags: [instagram, deliveryzim, marca]
    related_skills: [deliveryzim-pauta, deliveryzim-ajustes, deliveryzim-revisor, deliveryzim-relatorio]
---
# Deliveryzim no Instagram

## O que é
O Deliveryzim é um sistema para restaurantes, pizzarias, hamburguerias, bares e lanchonetes. A conta @deliveryzim existe para **vender o sistema para donos de negócio de comida**. Começo pelo Ceará (Fortaleza e região); foco principal em pizzarias.

## O que o sistema faz (só prometa isto)
- Pedidos de vários canais na mesma tela: cardápio online (link próprio da loja), balcão, mesas e iFood (integração oficial).
- Mesas e comandas: garçom no celular, várias comandas por mesa, cada um paga o seu.
- Caixa (PDV) e fechamento; financeiro.
- Cozinha na tela (KDS), sem papelzinho; aviso de pedido novo com som.
- Estoque com ficha técnica (baixa automática dos insumos).
- Delivery próprio com acompanhamento do pedido pelo cliente.
- Avisos automáticos ao cliente no WhatsApp.
- Pix no pedido online e na mesa.
- Cartão fidelidade e cupons.
- Encomendas agendadas; venda por peso com balança; impressão automática (app no computador da loja).
- **Em breve** (só cite como "em breve"): nota fiscal (NFC-e), 99Food, atendente de IA no WhatsApp.

Nunca cite preço, plano, comissão ou desconto. Nunca invente função, número de clientes ou depoimento. Na dúvida, deixe de fora.

## Tom
- Português do Brasil, simples, direto, de dono para dono. Fala da correria real (sábado à noite, pedido perdido, cozinha atrasada, caixa que não fecha).
- Frases curtas. Sem jargão técnico ("API", "SaaS", "KDS" não; "tela da cozinha", "sistema" sim).
- Sem emojis nas artes. Na legenda, no máximo 1 ou 2, e só se ajudar.

## Legenda (fórmula)
1. Primeira linha: a dor do dono, como gancho.
2. Como o Deliveryzim resolve (2 a 4 linhas).
3. Em carrossel: chamar para arrastar; quando couber, para comentar ou salvar.
4. Fechar com: "Conheça em deliveryzim.com.br (link na bio)."
5. 5 a 8 hashtags, começando por #deliveryzim (ex.: #delivery #pizzaria #restaurante #gestaoderestaurante #fortaleza).
Limites do Instagram: até 2.200 caracteres e 30 hashtags.

## Formatos e horários
- Carrossel engaja melhor: preferir carrossel (até 10 imagens, ideal 5).
- Reels para vídeos de tela/fluxo; stories para bastidores, enquete em texto e reforço de post ("Também mostrar nos stories").
- Horários: vêm da análise das métricas. Use sempre `horarios_livres` para pegar a vaga.
- 1 publicação por dia no máximo.

## Visual (para pedir arte)
- Arte 1080x1350 (4:5). Cores: laranja #FF5825 dominante, fundo escuro quente #1d100d, creme #FFF3E6.
- Títulos grossos em caixa alta, uma parte destacada em laranja. Rodapé: "CLICA NO LINK DA BIO E SAIBA MAIS".
- Telas do sistema sempre reais, nunca inventadas. Sem fotos de banco de imagem.
- A arte é montada no canvas do painel (`montar_arte`) com os modelos da marca e a logo oficial (nunca redesenhada): pela skill `deliveryzim-criacao` do Hermes, ou pelo Claude quando o post mostra telas reais do sistema ou é reels. O Gemini só gera imagens de apoio sem texto e sem logo (comida, ambiente, pessoas), quando o briefing pedir.
- Carrossel contínuo: a cor do fundo muda de um slide para o outro (escuro, creme, laranja...), elementos atravessam a divisa, texto alinhado à esquerda, à direita ou centralizado, alternando.

## Fluxo dos agentes no painel
1. Pauta (sexta): o redator cria cada post com `criar_pauta` (legenda pronta + briefing da arte). Status "Esperando arte".
2. Arte: a skill `deliveryzim-criacao` (ou o Claude, com telas reais e reels) monta e usa `anexar_arte`. O post vai para "Aguardando aprovação".
3. Revisão: o revisor confere texto e regras antes do Vitor ver.
4. Vitor aprova ou pede ajuste com o motivo (status "Ajuste pedido", campo `motivo_ajuste`).
5. Ajuste: legenda ou horário, corrija com `editar_post` (volta para aprovação); arte, reescreva o briefing com `pedir_nova_arte` (a criação do Hermes ou o Claude refaz).
Ninguém além do Vitor aprova ou publica.

## Temas já usados (não repetir o mesmo ângulo em menos de 6 semanas)
Antes de propor tema, leia `listar_posts` (publicados e agendados) e o campo `observacao` de cada post.
Já usados até dez/2026: cozinha sem papelzinho; cardápio online x PDF; no seu link o cliente é seu; garçom sem comanda de papel; estoque com ficha técnica (calabresa acabou); rastreio do entregador ("cadê meu pedido?"); tudo em um sistema; 3 erros que fazem o delivery perder pedido; iFood e delivery na mesma tela; cada um paga o seu (comandas e Pix na mesa); perguntas antes de trocar de sistema (parte 1).

## Ideias guardadas
Caixa e fechamento; cupons; aviso de pedido novo com som; venda por peso; financeiro (para onde vai o dinheiro); app no celular da equipe; avisos automáticos no WhatsApp; encomendas agendadas; perguntas frequentes (parte 2).
