import {
  DEFAULT_ALERTS,
  DEFAULT_INITIAL_CASH,
  DEFAULT_JOURNAL,
  DEFAULT_ORDERS,
  DEFAULT_POSITIONS,
  DEFAULT_SAVED_SCREENS,
  DEFAULT_WATCHLISTS,
} from '../src/db/seedDefaults.ts';

/**
 * JSON file storage (.data/state.json) has been retired.
 * All authenticated portfolio, order, watchlist, screen, alert, and backtest state
 * is persisted in Cloud SQL PostgreSQL via src/db/repository.ts.
 *
 * This module provides read-only reference defaults solely for unauthenticated
 * public market overview snapshots.
 */
export function getPublicReferencePortfolio() {
  return {
    cash: DEFAULT_INITIAL_CASH,
    positions: DEFAULT_POSITIONS,
    orders: DEFAULT_ORDERS,
    journal: DEFAULT_JOURNAL,
    watchlists: DEFAULT_WATCHLISTS,
    savedScreens: DEFAULT_SAVED_SCREENS,
    alerts: DEFAULT_ALERTS,
  };
}
