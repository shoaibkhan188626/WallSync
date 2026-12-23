import { createContext } from 'react';

/**
 * Context for the always-mounted AutomationSyncProvider.
 * Kept in its own module so Settings/VaultPanel can read the live
 * config and route resyncs through the provider without importing
 * the provider's service dependencies (or creating import cycles).
 */
export const AutomationSyncContext = createContext(null);
