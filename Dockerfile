FROM node:22-slim

ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3080 \
    TZ=America/Fortaleza

WORKDIR /app

COPY package.json ./
# sharp converte PNG/WEBP em JPEG; é a única dependência.
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY fontconfig ./fontconfig

# Fontes do motor de arte: só as da marca (public/fonts), sem fontes do sistema.
ENV FONTCONFIG_FILE=/app/fontconfig/fonts.conf

# Commit publicado (o deploy automático passa; aparece em status_servico para conferir o deploy).
ARG GIT_COMMIT=desconhecido
ENV GIT_COMMIT=$GIT_COMMIT

# Usuário próprio (uid 10001): não coincide com o primeiro usuário da VPS (uid 1000),
# então outros programas do servidor (ex.: o Hermes) não leem o banco nem mexem no processo.
RUN groupadd -g 10001 social && useradd -u 10001 -g social -M -s /usr/sbin/nologin social \
  && mkdir -p /data && chown social:social /data
USER social
VOLUME ["/data"]
EXPOSE 3080

HEALTHCHECK --interval=60s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
