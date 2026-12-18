# FlashMacroJr — Automação TR-069 + Painel Web

Plataforma unificada do **FlashMacroJr** para provisionamento autônomo TR-069 em base mista de CPEs para o Flashman ACS, com painel web local/nuvem (Vite + React + Tailwind) preparado para **Cloudflare Pages** e **Supabase** (Auth + Postgres).

## Estrutura do Projeto

- `src/`, `index.html`, `package.json` — Frontend React/Vite (pronto para deploy estático no Cloudflare Pages com `npm run build` → `dist/`).
- `public/_redirects` — Regra SPA para Cloudflare Pages (`/* /index.html 200`).
- `backend/` — Motor autônomo em Python (`agent.py`, drivers Playwright, túnel SSH SOCKS5, SGP, Flashman ACS) + servidor local `api_bridge.py` (`http://127.0.0.1:8787`).
- `supabase/schema.sql` — Schema Postgres + políticas RLS para operar com **Supabase Auth** e banco em nuvem.

## Rodando Localmente (Interface + Agente Ao Vivo)

1. **Backend Python (`backend/`):**
   ```bash
   cd backend
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   .venv/bin/playwright install chromium
   cp .env.example .env && chmod 600 .env
   ```
2. **Compilar Frontend (`dist/`) e iniciar a interface + API Bridge:**
   ```bash
   npm install
   npm run build
   backend/.venv/bin/python backend/api_bridge.py --host 127.0.0.1 --port 8787
   ```
3. **Abrir no navegador:** acesse `http://127.0.0.1:8787` (clique em *Entrar*, ou use `?autostart=1` no modo local). A barra superior indicará **`API Local Ao Vivo`** com sincronização em tempo real do `backend/data/state.db` e controles reais de **Iniciar / Parar / Verificar ACS / Importar / Exportar**.

## Preparação para Cloudflare Pages + Supabase

1. Execute `supabase/schema.sql` no SQL Editor do seu projeto Supabase e habilite **Email/Password** em *Authentication*.
2. Configure no Cloudflare Pages as variáveis de ambiente:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - Build command: `npm run build` | Output directory: `dist`
3. Rode o `backend/` em um container/VPS persistente (para manter o túnel SSH + Playwright 24/7) sincronizado com o Supabase.
