# FlashMacroJr v1 — Agente Autônomo TR-069 (Flashman ACS)

Agente sequencial em 2 passagens para automação de provisionamento TR-069 de CPEs (roteadores e ONTs de base mista) para o **Flashman ACS** via túnel SSH SOCKS5 + consulta ao SGP.

## Recursos (v1)
- **Túnel SSH SOCKS5 persistente** (`ssh -N -D`) com sessão única estável.
- **Consulta SGP** (`Sessões Radius` online + `Cadastro → Outros → Outras Informações`), com suporte a sessão autenticada interativa (`agent.py sgp-login`) ou Chrome CDP (`SGP_CDP_URL`).
- **Fluxo rápido em 2 passagens**:
  1. Configura TR-069 em HTTP (porta `57547`), grava e avança imediatamente para o próximo cliente (`AGUARDANDO_ACS`), sem bloquear por cliente.
  2. Ao final da fila, varre o `/devicelist` do Flashman ACS (`verify-acs`) promovendo para `OK` os equipamentos que subiram.
- **Drivers dedicados + motor adaptativo**: Intelbras (`W5-1200GS`, `W5-1200G`, `Action RG1200`), Multilaser/ZTE (`F670L`, `F6600P`), TP-Link (`XC220-G3`, `EC220-G5`), além de fallback semântico DOM/Visão com catálogo extraído da [Wiki Anlix](https://wiki.anlix.io/pt-br/tr069_config_manual) e destravamento seguro de `Service Type` em ONTs.
- **Ritmo discreto (anti-invasão)**: 1 CPE por vez, sem scan de portas/sub-redes e sem força bruta.

## Instalação e Uso

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/playwright install chromium

cp .env.example .env
chmod 600 .env
# Preencha suas credenciais no .env (nunca versione o .env!)
```

### Comandos principais
```bash
.venv/bin/python agent.py sgp-login   # Login manual único no SGP (salva sessão em data/)
.venv/bin/python agent.py sync        # Sincroniza planilha Google Sheets CSV para data/state.db
.venv/bin/python agent.py run --dry-run --limit 1
.venv/bin/python agent.py start       # Inicia em segundo plano (24/7 ou janela ACTIVE_HOURS)
.venv/bin/python agent.py status      # Exibe status e contadores da fila
.venv/bin/python agent.py verify-acs  # Varre AGUARDANDO_ACS no Flashman ACS
.venv/bin/python agent.py export      # Exporta data/relatorio_speedbahia.csv
.venv/bin/python agent.py stop        # Para o daemon com segurança
```
