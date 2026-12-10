# Instruções para o Claude neste repositório

- Serviço interno separado do Deliveryzim. Nunca acessar o banco ou o código do `cardapim` daqui.
- TypeScript executado direto pelo Node 22.18+ (type stripping): só sintaxe apagável (sem enum, namespace ou parameter properties) e imports com extensão `.ts`.
- Evitar dependências novas; hoje a única é `sharp`.
- CSS e JS do painel sempre em `public/`, sem estilos ou scripts inline. Sem emojis na interface. Status sempre com texto, não só cor.
- Textos da interface em português, linguagem simples.
- Nenhuma ferramenta do MCP pode aprovar ou publicar posts. Aprovação só do dono: no painel ou na conversa do WhatsApp dele (o painel executa; o Gemini só interpreta).
- Segredos só no `.env` do servidor; nunca no git.
- Antes de commitar: `npm test` precisa passar.
- Deploy: `git pull && docker compose up -d --build` na VPS de mensageria. Não afirmar deploy sem confirmar.
