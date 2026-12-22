# Rebranding: FlashMacroJr → TR.Up

**Produto:** TR.Up (*"tê-erre-ãpe"* — TR de TR-069 + Up de subir)  
**Tagline oficial:** `TR.Up — subida massiva de CPEs via TR-069`  
**Autor / Operação:** Fabricio Puga  
**Data:** 22/12/2026

---

## 1. O que foi renomeado e redesenhado

### Identidade visual e marca (100% visível ao usuário)
- **Logotipo SVG próprio (`src/components/BrandMark.tsx`):** marca tipográfica **"TR"** em alto contraste + **".Up"** em verde esmeralda (`#059669`) com seta ascendente integrada ao ponto — sem imagens externas.
- **Favicon e título da aba (`index.html`):** favicon SVG embutido e título oficial `TR.Up — subida massiva de CPEs via TR-069`.
- **Paleta de alto contraste (`src/index.css`):** tema claro padrão (`#F8FAFC` / `#FFFFFF`), texto escuro (`#0F172A`, contraste WCAG AA+), destaque único em verde esmeralda (`#059669`) para ações/sucesso, âmbar (`#D97706`) para atenção e vermelho (`#DC2626`) apenas para erros. Tema escuro opcional mantido de forma enxuta.
- **Textos, telas, downloads e documentação:** removidas todas as referências visíveis ao nome antigo (`FlashMacroJr` / `FlashMacro Jr` / `flashmacro-jr`) em `index.html`, `README.md`, `LoginView.tsx`, `App.tsx`, `OverviewView.tsx`, `QueueView.tsx`, `LogsView.tsx`, `ConfigView.tsx` (arquivo exportado agora `tr-up.env`) e `src/utils/flashmacroLogic.ts`.

### Redesenho UX/UI (foco em clareza em 10 segundos)
- **Cabeçalho enxuto (`src/App.tsx`):** logo **TR.Up**, nome da operação atual, indicador visual claro do agente (**Rodando** / **Parado**) e botões principais grandes (**Iniciar**, **Parar** e **Atualizar**).
- **4 cartões no topo + barra de progresso da meta acima da dobra (`src/components/OverviewView.tsx`):** *Confirmados no ACS*, *Online agora*, *Pendentes* e *Sem suporte a TR-069*, seguidos da barra de meta (`X de Y clientes — Z%`).
- **Seção "O que está travando" (`src/components/OverviewView.tsx`):** agrupa todos os bloqueios reais com nome amigável + código técnico entre parênteses, quantidade e ação necessária. Clicar em qualquer grupo abre imediatamente a lista filtrada com busca por nome e botão **Exportar lista (CSV)** (sem credenciais), além de opção de reprocessar o grupo com confirmação.
- **Tabela de clientes rápida e paginada (`src/components/QueueView.tsx`):** busca instantânea, filtro por grupo/status, colunas essenciais (*Cliente*, *Modelo*, *Status*, *Última tentativa*, *Motivo*), etiquetas coloridas e paginação de 50 registros por página.
- **Execução ao vivo amigável (`src/components/OverviewView.tsx` & `src/components/LogsView.tsx`):** mostra cliente/etapa atual e resumo em português com pílulas (`Ativo no ACS`, `Aguardando ACS`, `Não Ativo no ACS`); detalhes técnicos completos recolhidos atrás do botão **"Ver detalhes técnicos"**.
- **Confirmação pré-execução e rotação segura de agentes (`src/App.tsx`):** toda ação principal exibe parâmetros antes de confirmar (workers, modo, estratégias, URL TR-069) e permite alternar entre Automação Contínua e Rodada Profunda sem conflito de túnel SSH.

---

## 2. O que foi mantido internamente (e por quê)

Para garantir **zero impacto** na operação em produção, nenhuma lógica de negócio, rota de API, banco de dados ou limite de segurança foi quebrado:

| Item mantido | Motivo |
| :--- | :--- |
| Pasta raiz do repositório (`flashmacro-jr/`) | Evitar quebrar atalhos locais, venv Python (`.venv`) e scripts de ambiente já configurados. |
| Banco SQLite (`backend/data/state.db`), snapshots (`acs_stats.json`, `acs_ground_truth.txt`) e sessão SGP (`sgp_storage_state.json`) | Preservar 100% do histórico de 460 clientes e sessão autenticada sem perda de dados. |
| Scripts e comandos CLI (`backend/agent.py`, `backend/force.py`, `backend/api_bridge.py`) | Manter 100% de compatibilidade com `start`, `stop`, `status`, `sgp-login` e logs em `backend/logs/agent.log` e `backend/logs/force.log`. |
| Rotas HTTP da API local (`/api/state`, `/api/logs`, `/api/acs-sync`, `/api/daemon/*`, `/api/force/*`, `/api/export/*`) | Compatibilidade total sem necessidade de migração do backend. |
| Chaves `localStorage` (`flashmacrojr_*`) e módulos internos (`src/types/flashmacro.ts`, `src/utils/flashmacroLogic.ts`) | Evitar deslogar sessões existentes ou quebrar testes unitários e importações internas. |
| Trava anti-lockout, drivers CPE e critérios de classificação (`OK`, `AGUARDANDO_ACS`, `UNREACHABLE`, `OFFLINE`, `AUTH_FAILED`, `SEM_TR069`) | Requisito inegociável: nenhuma regra de negócio ou segurança foi alterada. |

---

## 3. Como operar o TR.Up após a mudança

1. **Subir o painel local (se ainda não estiver rodando):**
   ```bash
   backend/.venv/bin/python backend/api_bridge.py --host 127.0.0.1 --port 8787
   ```
2. **Abrir no navegador:** `http://127.0.0.1:8787`
3. **Fluxo diário do operador (10 segundos):**
   - Clique em **Atualizar** no cabeçalho para ler a contagem real do Flashman ACS.
   - Veja nos cartões do topo quantos CPEs já estão **Confirmados no ACS**, quantos estão **Online agora** e quantos ainda estão **Pendentes**.
   - Role até **"O que está travando"** para ver cada motivo de bloqueio, clicar no grupo para ver/buscar clientes e clicar em **Exportar lista (CSV)** para enviar ao provedor.
   - Clique em **Iniciar** (cabeçalho) ou escolha uma rodada em **Ações do operador**, revise workers e estratégias no modal de confirmação e acompanhe ao vivo na área de execução (ou abra **Ver detalhes técnicos** se precisar do log bruto).
   - Para encerrar com segurança, clique em **Parar** no cabeçalho.



---

## 4. Evolução Multi-ISP & Menu Auto-Recolhível (22/12/2026)

### Menu lateral auto-recolhível (`src/components/SidebarNav.tsx`)
- **Expandido (`w-64`):** ícone + rótulo + contadores de *Visão geral*, *Operação*, *Clientes*, *Bloqueios*, *Relatórios*, *Detalhes técnicos*, *Configurações* e *Ajuda*.
- **Recolhido (`w-[72px]`):** apenas ícones com destaque da seção ativa e tooltip acessível instantâneo no hover/foco.
- **Comportamento automático:** recolhe após `3,5s` sem interação ou imediatamente ao iniciar uma execução; expande ao passar o mouse, navegar via teclado (`Tab`/foco) ou tocar no botão de menu (mobile/tablet em gaveta overlay).
- **Fixar/Soltar (Pin):** preferência salva em `localStorage` (`trup_sidebar_pinned_v1`).

### Arquitetura Multi-ISP sem cliente fixo (`src/types/operation.ts`, `src/services/operationStore.ts`, `src/components/OperationsView.tsx`)
- **Zero nome de ISP fixo na interface (`src/`, `index.html`, `README.md`):** o nome da ISP/cliente só aparece no contexto da operação selecionada/executável, no formato **`Operação executável — ISP (cliente X)`** quando em execução, saindo do destaque do cabeçalho ao encerrar.
- **Isolamento por operação:** cada operação mantém sua própria ISP, base de clientes, contadores, bloqueios e exportações CSV dinâmicas (`tr-up-<slug>-*.csv`).

### Varredura de ocorrências remanescentes de ISP no repositório (mantidas apenas no backend por compatibilidade)
| Local | Ocorrência mantida | Motivo |
| :--- | :--- | :--- |
| `backend/src/agent_runner.py` | Classe interna legada do agente | Mantida para não quebrar compatibilidade de imports do CLI `agent.py`. |
| `backend/force.py`, `backend/api_bridge.py` | Exportações neutralizadas (`relatorio_force.csv`, `relatorio_clientes.csv`, `tr-up-*.csv`) | Caminhos e cabeçalhos HTTP de download 100% agnósticos de ISP. |
| `backend/src/*.py` | Docstrings históricos internos | Comentários técnicos internos sem exposição ao usuário final; mantidos sem alterar lógica de negócio. |
| `src/`, `index.html`, `README.md` | **0 ocorrências fixas** | Interface e documentação 100% agnósticas de ISP. |
