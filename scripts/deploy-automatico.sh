#!/usr/bin/env bash
# Deploy automático do Social a partir da branch main do GitHub (roda na VPS de mensageria, como root,
# pelo timer do systemd a cada 5 minutos). Só age quando há commit novo:
#   1. atualiza o código (só avança; se houver mudança local na VPS, para e avisa);
#   2. reconstrói o container com o commit gravado (aparece em status_servico);
#   3. confere o /health; se falhar, volta para o commit anterior;
#   4. se as skills do Hermes mudaram, copia para o Hermes e reinicia o gateway dele.
# Avisa no WhatsApp do dono (WAHA do .env) quando publica ou quando falha.
set -uo pipefail

REPO="${SOCIAL_REPO:-/opt/escotilhaprodutora-social}"
HERMES_USUARIO="${HERMES_USUARIO:-hermes}"
HERMES_SKILLS="${HERMES_SKILLS:-/home/hermes/.hermes/skills}"
TRAVA="/run/social-deploy.lock"

exec 9>"$TRAVA"
flock -n 9 || exit 0
cd "$REPO" || exit 1

# Como root num repositório de outro usuário o git recusa ("dubious ownership"): libera só este.
git() { command git -c safe.directory="$REPO" "$@"; }

registrar() { echo "$(date '+%F %T') $*"; }

avisar() {
  # Lê só as variáveis do WAHA do .env (sem executar o arquivo).
  local url chave sessao para
  url=$(grep -E '^WAHA_URL=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')
  chave=$(grep -E '^WAHA_API_KEY=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')
  sessao=$(grep -E '^WAHA_SESSAO=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')
  para=$(grep -E '^AVISO_WHATSAPP=' .env 2>/dev/null | cut -d= -f2- | tr -d '"')
  [ -n "$url" ] && [ -n "$chave" ] && [ -n "$para" ] || return 0
  local corpo
  corpo=$(node -e 'console.log(JSON.stringify({session:process.argv[1]||"default",chatId:process.argv[2]+"@c.us",text:process.argv[3]}))' "$sessao" "$para" "$1" 2>/dev/null) \
    || corpo=$(printf '{"session":"%s","chatId":"%s@c.us","text":"%s"}' "${sessao:-default}" "$para" "$(echo "$1" | tr -d '"\\')")
  curl -fsS -m 20 -X POST "${url%/}/api/sendText" -H 'Content-Type: application/json' -H "X-Api-Key: $chave" -d "$corpo" >/dev/null 2>&1 || true
}

saudavel() {
  for _ in $(seq 1 45); do
    curl -fsS -m 3 http://127.0.0.1:3080/health >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

subir() {
  GIT_COMMIT="$(git rev-parse --short HEAD)" docker compose up -d --build 2>&1 | tail -5
}

git fetch -q origin main || { registrar "falha no git fetch"; exit 1; }
ANTES=$(git rev-parse HEAD)
NOVO=$(git rev-parse origin/main)
[ "$ANTES" = "$NOVO" ] && exit 0
# Commit que já falhou: espera o próximo.
[ "$(git rev-parse -q --verify refs/social/falhou 2>/dev/null)" = "$NOVO" ] && exit 0

SKILLS_ANTES=$(git rev-parse "HEAD:hermes/skills" 2>/dev/null || echo nenhuma)
if ! git merge -q --ff-only origin/main; then
  registrar "não avançou: há mudança local na VPS ou histórico diferente"
  avisar "Social: deploy automático parado. A VPS tem mudança local que impede atualizar para ${NOVO:0:7}. Precisa olhar: cd $REPO && git status"
  git update-ref refs/social/falhou "$NOVO"
  exit 1
fi
registrar "publicando ${ANTES:0:7} -> ${NOVO:0:7}"
subir

if ! saudavel; then
  registrar "health falhou; voltando para ${ANTES:0:7}"
  git reset -q --hard "$ANTES"
  subir
  if saudavel; then
    avisar "Social: a versão ${NOVO:0:7} não subiu (health falhou). Voltei para ${ANTES:0:7}, que está no ar. O deploy fica parado até um commit novo."
  else
    avisar "Social FORA DO AR: a versão ${NOVO:0:7} falhou e a volta para ${ANTES:0:7} também. Olhar: docker compose logs --tail 100 (em $REPO)."
  fi
  # Não tenta de novo o mesmo commit a cada 5 minutos: marca como visto.
  git update-ref refs/social/falhou "$NOVO"
  exit 1
fi

SKILLS_DEPOIS=$(git rev-parse "HEAD:hermes/skills" 2>/dev/null || echo nenhuma)
SKILLS_MSG=""
if [ "$SKILLS_ANTES" != "$SKILLS_DEPOIS" ] && [ -d "$HERMES_SKILLS" ]; then
  cp -r "$REPO"/hermes/skills/* "$HERMES_SKILLS"/
  chown -R "$HERMES_USUARIO:$HERMES_USUARIO" "$HERMES_SKILLS"
  if su - "$HERMES_USUARIO" -c 'hermes gateway restart' >/dev/null 2>&1; then
    SKILLS_MSG=" Skills do Hermes atualizadas e gateway reiniciado."
  else
    SKILLS_MSG=" Skills do Hermes copiadas, mas o reinício do gateway falhou (rode: su - $HERMES_USUARIO -c 'hermes gateway restart')."
  fi
fi

registrar "no ar: ${NOVO:0:7}.$SKILLS_MSG"
avisar "Social atualizado para ${NOVO:0:7}: $(git log -1 --format=%s "$NOVO" | cut -c1-90).$SKILLS_MSG"
