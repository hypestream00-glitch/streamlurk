import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractKickCallbackUrl,
  isKickCallbackUrl,
  parseKickCallbackUrl,
  validateKickCallbackPayload
} from '../src/main/oauth/kickProtocol';

test('accepts valid callback url', () => {
  const parsed = parseKickCallbackUrl('streamlurk://auth/kick/callback?code=abc&state=xyz');
  assert.ok(parsed);
  assert.equal(parsed.code, 'abc');
  assert.equal(parsed.state, 'xyz');
});

test('accepts valid callback using legacy /callback path', () => {
  const parsed = parseKickCallbackUrl('streamlurk://auth/callback?code=abc&state=xyz');
  assert.ok(parsed);
  assert.equal(parsed.path, '/callback');
});

test('rejects non streamlurk scheme', () => {
  assert.equal(parseKickCallbackUrl('http://auth/kick/callback?code=abc&state=xyz'), null);
});

test('rejects wrong host', () => {
  assert.equal(parseKickCallbackUrl('streamlurk://evil/kick/callback?code=abc&state=xyz'), null);
});

test('rejects wrong path', () => {
  assert.equal(parseKickCallbackUrl('streamlurk://auth/other?code=abc&state=xyz'), null);
});

test('validates missing code as invalid payload', () => {
  const parsed = parseKickCallbackUrl('streamlurk://auth/kick/callback?state=xyz');
  assert.ok(parsed);
  const result = validateKickCallbackPayload(parsed);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing_code');
});

test('validates missing state as invalid payload', () => {
  const parsed = parseKickCallbackUrl('streamlurk://auth/kick/callback?code=abc');
  assert.ok(parsed);
  const result = validateKickCallbackPayload(parsed);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing_state');
});

test('treats oauth error callback as valid payload', () => {
  const parsed = parseKickCallbackUrl('streamlurk://auth/kick/callback?error=access_denied&error_description=cancelled');
  assert.ok(parsed);
  const result = validateKickCallbackPayload(parsed);
  assert.equal(result.ok, true);
});

test('extracts callback from argv with direct url', () => {
  const argv = ['StreamLurk.exe', 'streamlurk://auth/kick/callback?code=abc&state=xyz'];
  assert.equal(extractKickCallbackUrl(argv), 'streamlurk://auth/kick/callback?code=abc&state=xyz');
});

test('extracts callback from quoted argv', () => {
  const argv = ['StreamLurk.exe', '"streamlurk://auth/kick/callback?code=abc&state=xyz"'];
  assert.equal(extractKickCallbackUrl(argv), 'streamlurk://auth/kick/callback?code=abc&state=xyz');
});

test('extracts callback from encoded argv', () => {
  const argv = ['StreamLurk.exe', 'streamlurk:%2F%2Fauth%2Fkick%2Fcallback%3Fcode%3Dabc%26state%3Dxyz'];
  assert.equal(extractKickCallbackUrl(argv), 'streamlurk://auth/kick/callback?code=abc&state=xyz');
});

test('returns null when argv has no valid callback', () => {
  assert.equal(extractKickCallbackUrl(['StreamLurk.exe', '--foo=bar']), null);
});

test('isKickCallbackUrl matches parser behavior', () => {
  assert.equal(isKickCallbackUrl('streamlurk://auth/kick/callback?code=abc&state=xyz'), true);
  assert.equal(isKickCallbackUrl('streamlurk://auth/other?code=abc&state=xyz'), false);
});
