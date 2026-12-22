/**
 * WS47 panel: the retry button renders from unresolved cleanup,
 * not manifest count — an empty manifest with a journaled
 * companion failure must still offer "Retry vault cleanup"
 * (and no Clear vault, since nothing is vaulted), including on
 * a fresh mount after restart.
 */
import React from 'react';
import { Alert } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { ThemeProvider } from '../src/app/providers/ThemeProvider';
import { FavoritesProvider } from '../src/app/providers/FavoritesProvider';
import { VaultPanel } from '../src/features/vault/components/VaultPanel';
import {
  loadVaultState,
  retryVaultCleanup,
} from '../src/services/vaultService';

jest.mock('../src/services/vaultService', () => ({
  loadVaultState: jest.fn(),
  syncVault: jest.fn(),
  clearVault: jest.fn(),
  retryVaultCleanup: jest.fn(),
}));
jest.mock('../src/services/automationService', () => ({
  loadAutomation: jest.fn(async () => ({ enabled: false })),
  syncAutomation: jest.fn(async () => {}),
}));

const cleanupFailure = {
  id: null,
  path: '/data/vault/a.jpg.backup',
  message: 'locked',
  failedAt: '2026-12-22T00:00:00.000Z',
};

async function renderVault() {
  let renderer;
  await act(async () => {
    renderer = TestRenderer.create(
      <ThemeProvider>
        <FavoritesProvider>
          <VaultPanel />
        </FavoritesProvider>
      </ThemeProvider>,
    );
  });
  return renderer;
}
const texts = root =>
  root
    .findAll(node => typeof node.props?.children === 'string')
    .map(node => node.props.children);
const button = (root, label) =>
  root
    .findAllByProps({ accessibilityLabel: label })
    .find(node => node.props.onPress);

describe('WS47 VaultPanel retry button', () => {
  beforeEach(() => {
    loadVaultState.mockReset();
    retryVaultCleanup.mockReset();
  });
  afterEach(() => jest.restoreAllMocks());

  test('empty manifest + pending cleanup renders retry (not Clear); retry success removes it', async () => {
    loadVaultState.mockResolvedValue({
      manifest: {},
      cleanup: [cleanupFailure],
    });
    retryVaultCleanup.mockResolvedValue({ manifest: {}, cleanup: [] });
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((title, message, buttons) => {
        const confirm = buttons.find(b => b.style === 'destructive');
        return confirm.onPress();
      });

    const renderer = await renderVault();
    const root = renderer.root;
    expect(texts(root).some(t => /1 leftover vault file/.test(t))).toBe(true);
    expect(button(root, 'Clear offline vault')).toBeFalsy();
    const retry = button(root, 'Retry vault cleanup');
    expect(retry).toBeTruthy();

    await act(async () => {
      await retry.props.onPress();
    });
    expect(alertSpy).toHaveBeenCalled();
    expect(retryVaultCleanup).toHaveBeenCalledTimes(1);
    expect(button(root, 'Retry vault cleanup')).toBeFalsy();
    expect(texts(root)).toContain(
      'Vault cleanup complete. Leftover files removed.',
    );
    await act(async () => renderer.unmount());
  });

  test('empty manifest + no cleanup renders neither button', async () => {
    loadVaultState.mockResolvedValue({ manifest: {}, cleanup: [] });
    const renderer = await renderVault();
    expect(button(renderer.root, 'Retry vault cleanup')).toBeFalsy();
    expect(button(renderer.root, 'Clear offline vault')).toBeFalsy();
    await act(async () => renderer.unmount());
  });

  test('vaulted entries + pending cleanup render both buttons', async () => {
    loadVaultState.mockResolvedValue({
      manifest: {
        b: {
          id: 'b',
          path: '/data/vault/b.jpg',
          fileUri: 'file:///data/vault/b.jpg',
          bytes: 1000,
          width: 1080,
          height: 1920,
          downloadedAt: '2026-12-14T00:00:00.000Z',
          sourceUrl: 'https://example.com/b.jpg',
        },
      },
      cleanup: [cleanupFailure],
    });
    const renderer = await renderVault();
    expect(button(renderer.root, 'Retry vault cleanup')).toBeTruthy();
    expect(button(renderer.root, 'Clear offline vault')).toBeTruthy();
    await act(async () => renderer.unmount());
  });

  test('partial retry keeps the button rendered', async () => {
    loadVaultState.mockResolvedValue({
      manifest: {},
      cleanup: [cleanupFailure],
    });
    const partial = new Error(
      'Vault cleanup still incomplete: 0 removed, 1 could not be deleted. Tap Retry vault cleanup to retry the rest.',
    );
    partial.code = 'VAULT_CLEAR_PARTIAL';
    partial.manifest = {};
    partial.cleanup = [cleanupFailure];
    retryVaultCleanup.mockRejectedValue(partial);
    jest
      .spyOn(Alert, 'alert')
      .mockImplementation((title, message, buttons) =>
        buttons.find(b => b.style === 'destructive').onPress(),
      );

    const renderer = await renderVault();
    const retry = button(renderer.root, 'Retry vault cleanup');
    await act(async () => {
      await retry.props.onPress();
    });
    expect(button(renderer.root, 'Retry vault cleanup')).toBeTruthy();
    expect(texts(renderer.root).some(t => /still incomplete/.test(t))).toBe(
      true,
    );
    await act(async () => renderer.unmount());
  });
});
