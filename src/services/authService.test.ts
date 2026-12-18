import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDemoSession,
  requestPasswordReset,
  signInWithPassword,
  validateEmailOnly,
  validateLoginCredentials,
} from './authService';

test('validateLoginCredentials rejects empty/invalid email and short password', () => {
  const empty = validateLoginCredentials('', '');
  assert.ok(empty.email);
  assert.ok(empty.password);

  const badEmail = validateLoginCredentials('operador-sem-arroba', '123456');
  assert.ok(badEmail.email);
  assert.equal(badEmail.password, undefined);

  const shortPass = validateLoginCredentials('suporte@isp-provedor.net.br', '123');
  assert.equal(shortPass.email, undefined);
  assert.ok(shortPass.password);
});

test('signInWithPassword returns valid session for proper credentials', () => {
  const res = signInWithPassword('carlos.silva@isp-provedor.net.br', 'senha123', true);
  assert.equal(res.ok, true);
  assert.ok(res.session);
  assert.equal(res.session.user.email, 'carlos.silva@isp-provedor.net.br');
  assert.equal(res.session.user.name, 'Carlos Silva');
  assert.equal(res.session.remember, true);
});

test('requestPasswordReset validates email before succeeding', () => {
  assert.equal(requestPasswordReset('invalido').ok, false);
  assert.equal(requestPasswordReset('suporte@isp-provedor.net.br').ok, true);
  assert.equal(validateEmailOnly('suporte@isp-provedor.net.br'), null);
});

test('createDemoSession builds deterministic operator session', () => {
  const demo = createDemoSession();
  assert.equal(demo.user.email, 'operador@isp-provedor.net.br');
  assert.equal(demo.provider, 'local-preview');
});
