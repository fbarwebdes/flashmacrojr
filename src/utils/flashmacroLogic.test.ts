import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCliCommand,
  computeQueueSummary,
  detectUnsupportedModel,
  exportReportCsv,
  generateClientRequestChecklist,
  generateEnvFile,
  isApprovedProductionModel,
  isWithinActiveHours,
  matchDriverForModel,
  mergeSheetRows,
  parseClientSheetCsv,
  pickNextPendingTask,
  simulateClientProcessing,
  validateActiveHours,
} from './flashmacroLogic';
import { DEFAULT_CONFIG, SEED_CLIENTS } from '../data/seedData';

test('validateActiveHours accepts 24/7 and HH:MM-HH:MM and rejects malformed specs', () => {
  assert.equal(validateActiveHours('24/7'), null);
  assert.equal(validateActiveHours('08:00-22:00'), null);
  assert.equal(validateActiveHours('22:00-06:00'), null);
  assert.notEqual(validateActiveHours('8-22'), null);
  assert.notEqual(validateActiveHours('25:00-10:00'), null);
});

test('isWithinActiveHours handles daytime and overnight windows in America/Sao_Paulo', () => {
  // 2026-12-18T14:30:00Z is 11:30 in America/Sao_Paulo (UTC-3)
  const morningUtc = new Date('2026-12-18T14:30:00Z');
  assert.equal(isWithinActiveHours('24/7', morningUtc, 'America/Sao_Paulo'), true);
  assert.equal(isWithinActiveHours('08:00-18:00', morningUtc, 'America/Sao_Paulo'), true);
  assert.equal(isWithinActiveHours('12:00-18:00', morningUtc, 'America/Sao_Paulo'), false);
  // Overnight window 22:00-06:00 -> 11:30 is outside; 02:30 UTC (23:30 BRT) is inside
  assert.equal(isWithinActiveHours('22:00-06:00', morningUtc, 'America/Sao_Paulo'), false);
  const nightUtc = new Date('2026-12-19T02:30:00Z');
  assert.equal(isWithinActiveHours('22:00-06:00', nightUtc, 'America/Sao_Paulo'), true);
});

test('parseClientSheetCsv and mergeSheetRows deduplicate keeping Ativo and preserve terminal states', () => {
  const csv = [
    'Linha introdutoria da planilha',
    'Nome/Razão Social,Status,Marcação,Obs',
    'CLIENTE NOVO A,Ativo,,W5-1200G',
    'CLIENTE NOVO A,Suspenso,,duplicado',
    'CLIENTE SEM TR,Ativo,Ñ tem TR,RF301K',
    'MARIA DAS GRACAS OLIVEIRA,Ativo,,Ja concluida',
  ].join('\n');

  const rawRows = parseClientSheetCsv(csv);
  assert.equal(rawRows.length, 4);

  const result = mergeSheetRows(SEED_CLIENTS, rawRows, '2026-12-18T10:00:00Z');
  assert.equal(result.uniqueClients, 3);
  assert.equal(result.inserted, 2);
  assert.equal(result.updated, 1);

  const novo = result.clients.find((c) => c.client_name === 'CLIENTE NOVO A');
  assert.ok(novo);
  assert.equal(novo.contract_status, 'Ativo');
  assert.equal(novo.agent_status, 'PENDING');

  const semTr = result.clients.find((c) => c.client_name === 'CLIENTE SEM TR');
  assert.ok(semTr);
  assert.equal(semTr.agent_status, 'SEM_TR069');

  const maria = result.clients.find((c) => c.client_name === 'MARIA DAS GRACAS OLIVEIRA');
  assert.ok(maria);
  assert.equal(maria.agent_status, 'OK');
});

test('detectUnsupportedModel and matchDriverForModel match FlashMacro Jr drivers', () => {
  assert.equal(detectUnsupportedModel('Cliente usa Intelbras RF301K'), 'RF301K');
  assert.equal(detectUnsupportedModel('Roteador Archer C50 sem suporte'), 'TP-Link Archer C50');
  assert.equal(detectUnsupportedModel('Intelbras W5-1200G'), null);

  assert.equal(matchDriverForModel('Intelbras', 'W5-1200G').driver, 'IntelbrasW5Driver');
  assert.equal(matchDriverForModel('ZTE / Multilaser', 'F670L').driver, 'ZTEF670Driver');
  assert.equal(matchDriverForModel('TP-Link', 'XC220-G3v').driver, 'TPLinkTR069Driver');
  assert.equal(matchDriverForModel('Huawei', 'EG8145V5').driver, 'IntelligentFallback');
});

test('pickNextPendingTask prioritizes PENDING over retryable and respects attempts/sheet_row', () => {
  const next = pickNextPendingTask(SEED_CLIENTS, false);
  assert.ok(next);
  assert.equal(next.agent_status, 'PENDING');
  assert.equal(next.client_name, 'FERNANDA SOUZA BARRETO');
});

test('simulateClientProcessing obeys dryRun and verifyImmediately flags', () => {
  const pending = SEED_CLIENTS.find((c) => c.agent_status === 'PENDING')!;
  const fastPath = simulateClientProcessing(pending, { ...DEFAULT_CONFIG, dryRun: false, verifyImmediately: false });
  assert.equal(fastPath.updated.agent_status, 'AGUARDANDO_ACS');
  assert.equal(fastPath.updated.attempts, pending.attempts + 1);

  const dry = simulateClientProcessing(pending, { ...DEFAULT_CONFIG, dryRun: true });
  assert.equal(dry.updated.agent_status, 'DRY_RUN_OK');

  const immediate = simulateClientProcessing(pending, { ...DEFAULT_CONFIG, dryRun: false, verifyImmediately: true });
  assert.equal(immediate.updated.agent_status, 'OK');
  assert.equal(immediate.updated.acs_status, 'Conectado e confirmado');
});

test('exportReportCsv outputs all 14 ISP report columns and computeQueueSummary tallies correctly', () => {
  const csv = exportReportCsv(SEED_CLIENTS);
  const lines = csv.split('\n');
  assert.equal(lines.length, SEED_CLIENTS.length + 1);
  assert.ok(lines[0].startsWith('Linha Planilha,Nome/Razão Social,Status Contrato'));

  const summary = computeQueueSummary(SEED_CLIENTS);
  assert.equal(summary.total, SEED_CLIENTS.length);
  assert.equal(summary.completed, 3);
  assert.equal(summary.awaitingAcs, 3);
  assert.equal(summary.pending, 4);
});

test('generateEnvFile and buildCliCommand produce accurate agent.py config and flags', () => {
  const env = generateEnvFile({ ...DEFAULT_CONFIG, dryRun: true, activeHours: '08:00-20:00' });
  assert.ok(env.includes('ACTIVE_HOURS=08:00-20:00'));
  assert.ok(env.includes('DRY_RUN=true'));
  assert.ok(env.includes('SOCKS_PORT=48888'));

  const cmd = buildCliCommand({
    action: 'run',
    dryRun: true,
    retryOffline: true,
    limit: 5,
    clientName: 'FERNANDA SOUZA BARRETO',
  });
  assert.equal(
    cmd,
    '.venv/bin/python agent.py run --dry-run --retry-offline --limit 5 --client "FERNANDA SOUZA BARRETO"',
  );
});

test('isApprovedProductionModel approves only Intelbras W5-1200 series and checklist includes crucial items', () => {
  assert.equal(isApprovedProductionModel('Intelbras', 'W5-1200G'), true);
  assert.equal(isApprovedProductionModel('Intelbras', 'W5-1200GS'), true);
  assert.equal(isApprovedProductionModel('TP-Link', 'XC220-G3v'), false);
  assert.equal(isApprovedProductionModel('ZTE', 'F670L'), false);

  const checklist = generateClientRequestChecklist();
  assert.ok(checklist.includes('ISP (provedor)'));
  assert.ok(checklist.includes('SGP'));
  assert.ok(checklist.includes('Flashman'));
  assert.ok(checklist.includes('7547'));
});

