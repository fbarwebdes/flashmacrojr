# TR.Up — subida massiva de CPEs via TR-069

Sistema de automação para subida massiva de roteadores e ONTs via TR-069 para o Flashman ACS, criado e operado por **Fabricio Puga**.

O **TR.Up** (pronúncia: *"tê-erre-ãpe"*) combina um motor Python autônomo (túnel SSH SOCKS5, SGP, drivers multi-fabricante Playwright e reconciliação real no ACS) com um painel web desenhado para **clareza em 10 segundos**: quantos CPEs já subiram, quantos faltam, o que está travando e qual é o próximo passo.

## Estrutura do Projeto

- `src/`, `index.html`, `package.json` — Interface web **TR.Up** em React + Vite + Tailwind (tema claro de alto contraste, responsivo para notebook e celular).
- `public/_redirects` — Regra SPA para deploy estático no Cloudflare Pages (`/* /index.html 200`).
- `backend/` — Motor Python em produção (`agent.py`, `force.py`, drivers em `src/cpe/`, SGP, Flashman ACS) + servidor local `api_bridge.py` (`http://127.0.0.1:8787`).
- `supabase/schema.sql` — Schema Postgres + RLS opcional para autenticação e sincronização em nuvem.
- `REBRANDING.md` — Registro completo do rebranding de FlashMacroJr para **TR.Up** (o que foi renomeado, o que foi mantido internamente por segurança e como operar).

## Como Rodar Localmente

1. **Ambiente Python (`backend/`):**
   ```bash
   cd backend
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   .venv/bin/playwright install chromium
   cp .env.example .env && chmod 600 .env
   ```
2. **Compilar a interface TR.Up e subir o servidor local:**
   ```bash
   npm install
   npm run build
   backend/.venv/bin/python backend/api_bridge.py --host 127.0.0.1 --port 8787
   ```
3. **Abrir no navegador:** acesse `http://127.0.0.1:8787`. O painel exibirá a operação ativa, a contagem real do ACS, os grupos de bloqueio ("O que está travando"), a tabela paginada de clientes e a execução ao vivo.

## Comandos Úteis do Motor (Terminal)

Todos os comandos existentes continuam idênticos e compatíveis:
- `backend/.venv/bin/python backend/agent.py sgp-login` — renova a sessão do SGP em navegador visível.
- `backend/.venv/bin/python backend/agent.py start --retry-offline --workers 4` — inicia a automação contínua.
- `backend/.venv/bin/python backend/agent.py stop` — parada limpa do agente principal.
- `backend/.venv/bin/python backend/agent.py status` — resumo rápido da fila local.
- `backend/.venv/bin/python backend/force.py --mode multi --workers 4` — rodada completa com reconciliação 1:1 no ACS real e varredura multi-contrato.
