import fs from 'fs';
import path from 'path';
import type {
  AlertRule,
  BacktestResult,
  PaperOrder,
  SavedScreen,
  TradeJournalEntry,
  Watchlist,
} from '../src/types/terminal.ts';
import type { RawPositionState } from './engines/portfolioEngine.ts';
import { getSecurityByTicker } from './engines/quantEngine.ts';

export interface AppState {
  cash: number;
  positions: RawPositionState[];
  orders: PaperOrder[];
  journal: TradeJournalEntry[];
  watchlists: Watchlist[];
  savedScreens: SavedScreen[];
  alerts: AlertRule[];
  backtests: BacktestResult[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.resolve(DATA_DIR, 'state.json');

function getDefaultState(): AppState {
  return {
    cash: 118420,
    positions: [
      { id: 'pos-1', ticker: 'CRDO', shares: 420, avgEntry: 82.4, stopLevel: 81.0, strategyTag: 'VCP Breakout' },
      { id: 'pos-2', ticker: 'VRT', shares: 240, avgEntry: 132.5, stopLevel: 129.0, strategyTag: 'Catalyst Base' },
      { id: 'pos-3', ticker: 'AVGO', shares: 165, avgEntry: 204.2, stopLevel: 206.0, strategyTag: 'RS Leader' },
      { id: 'pos-4', ticker: 'NVDA', shares: 210, avgEntry: 138.8, stopLevel: 134.5, strategyTag: 'Pullback Support' },
      { id: 'pos-5', ticker: 'CRWD', shares: 65, avgEntry: 362.0, stopLevel: 354.0, strategyTag: 'Higher-Low Base' },
      { id: 'pos-6', ticker: 'LLY', shares: 30, avgEntry: 842.0, stopLevel: 812.0, strategyTag: 'Defensive Growth' },
      { id: 'pos-7', ticker: 'VST', shares: 145, avgEntry: 151.2, stopLevel: 148.0, strategyTag: 'Power PPA Theme' },
    ],
    orders: [
      {
        id: 'ord-101',
        ticker: 'CRDO',
        side: 'BUY',
        orderType: 'LIMIT',
        quantity: 200,
        limitPrice: 84.5,
        filledPrice: 84.2,
        status: 'FILLED',
        strategyTag: 'VCP Breakout',
        notes: 'Added on inside-day volatility contraction hold above 21 EMA.',
        createdAt: '2026-12-16T15:12:00Z',
        filledAt: '2026-12-16T15:40:00Z',
      },
      {
        id: 'ord-102',
        ticker: 'ALAB',
        side: 'BUY',
        orderType: 'STOP',
        quantity: 120,
        stopPrice: 133.5,
        status: 'OPEN',
        strategyTag: 'Higher-Low Base',
        notes: 'Confirm breakout above 40-day pivot before entry.',
        createdAt: '2026-12-23T19:05:00Z',
      },
    ],
    journal: [
      {
        id: 'j-1',
        ticker: 'ANET',
        side: 'LONG',
        entryPrice: 96.4,
        exitPrice: 110.2,
        quantity: 220,
        realizedPnl: 3036,
        realizedPnlPct: 14.3,
        holdingDays: 24,
        strategyTag: 'VCP Breakout',
        catalystTag: 'Earnings',
        sector: 'AI Infrastructure',
        notes: 'Clean exit into post-earnings extension near 2.6R target.',
        closedAt: '2026-12-11T20:45:00Z',
      },
      {
        id: 'j-2',
        ticker: 'CEG',
        side: 'LONG',
        entryPrice: 244.0,
        exitPrice: 268.5,
        quantity: 80,
        realizedPnl: 1960,
        realizedPnlPct: 10.0,
        holdingDays: 18,
        strategyTag: 'Power PPA Theme',
        catalystTag: 'Regulatory',
        sector: 'Utilities & Power',
        notes: 'Trimmed core winner as nuclear PPA narrative reached consensus.',
        closedAt: '2026-12-04T19:20:00Z',
      },
      {
        id: 'j-3',
        ticker: 'RKLB',
        side: 'LONG',
        entryPrice: 27.8,
        exitPrice: 25.9,
        quantity: 500,
        realizedPnl: -950,
        realizedPnlPct: -6.8,
        holdingDays: 5,
        strategyTag: 'Momentum Chase',
        catalystTag: 'Routine',
        sector: 'Defense & Aero',
        notes: 'Lesson: Avoided respecting parabolic extension penalty; stopped cleanly.',
        closedAt: '2026-11-28T16:15:00Z',
      },
      {
        id: 'j-4',
        ticker: 'META',
        side: 'LONG',
        entryPrice: 572.0,
        exitPrice: 618.4,
        quantity: 45,
        realizedPnl: 2088,
        realizedPnlPct: 8.1,
        holdingDays: 29,
        strategyTag: 'RS Leader',
        catalystTag: 'Product Launch',
        sector: 'Software',
        notes: 'Held above rising 21 EMA through entire November consolidation.',
        closedAt: '2026-12-18T18:50:00Z',
      },
      {
        id: 'j-5',
        ticker: 'PANW',
        side: 'LONG',
        entryPrice: 204.6,
        exitPrice: 197.8,
        quantity: 90,
        realizedPnl: -612,
        realizedPnlPct: -3.3,
        holdingDays: 11,
        strategyTag: 'Higher-Low Base',
        catalystTag: 'Routine',
        sector: 'Cybersecurity',
        notes: 'Rotated out on flat RS vs CRWD leadership.',
        closedAt: '2026-12-09T15:05:00Z',
      },
    ],
    watchlists: [
      {
        id: 'wl-1',
        name: 'Prime VCP & Early Move',
        description: 'Tight bases coiling ahead of dated Q1 2027 catalysts.',
        tickers: ['CRDO', 'ALAB', 'VRT', 'VST', 'ANET', 'MSFT', 'GE'],
        notes: {
          CRDO: 'Watch $96.80 pivot close on >1.5x vol; Jan 8 analyst day.',
          VRT: 'Tight coil; strong book-to-bill backlog.',
          VST: 'FERC ruling late Jan creates asymmetric upside.',
        },
        createdAt: '2026-12-01T10:00:00Z',
      },
      {
        id: 'wl-2',
        name: 'Event & Asymmetric Biotech',
        description: 'Higher-volatility binary setups with defined risk levels.',
        tickers: ['VKTX', 'LLY', 'TSLA'],
        notes: {
          VKTX: 'Elevated IV rank & 18.4% short interest — size strictly for binary risk.',
        },
        createdAt: '2026-12-10T10:00:00Z',
      },
    ],
    savedScreens: [
      {
        id: 'scr-1',
        name: 'High-Conviction Pre-Breakout',
        filters: { minSetup: 72, minRelVol: 1.0, pattern: 'Volatility Contraction', maxPe: 60 },
        createdAt: '2026-12-14T12:00:00Z',
      },
      {
        id: 'scr-2',
        name: 'Short Squeeze + Catalyst',
        filters: { minShortInterest: 7, hasCatalyst30d: true },
        createdAt: '2026-12-19T12:00:00Z',
      },
    ],
    alerts: [
      {
        id: 'alt-1',
        ticker: 'CRDO',
        type: 'Setup Score',
        threshold: 80,
        conditionText: 'Alert when Setup Score >= 80',
        status: 'Triggered',
        triggeredAt: '2026-12-24T13:45:00Z',
        lastMessage: 'CRDO reached Setup Score 86/100 with ATR contracting 31%.',
        createdAt: '2026-12-15T10:00:00Z',
      },
      {
        id: 'alt-2',
        ticker: 'ALAB',
        type: 'Relative Volume',
        threshold: 1.8,
        conditionText: 'Alert when Relative Volume >= 1.8x',
        status: 'Active',
        createdAt: '2026-12-18T10:00:00Z',
      },
      {
        id: 'alt-3',
        ticker: 'PORTFOLIO',
        type: 'Portfolio Risk',
        threshold: 45,
        conditionText: 'Alert when single theme factor exposure exceeds 45%',
        status: 'Triggered',
        triggeredAt: '2026-12-24T14:00:00Z',
        lastMessage: 'AI Infrastructure factor concentration detected across CRDO, VRT, AVGO, NVDA.',
        createdAt: '2026-12-12T10:00:00Z',
      },
      {
        id: 'alt-4',
        ticker: 'VKTX',
        type: 'Catalyst Window',
        threshold: 21,
        conditionText: 'Alert inside 21 days of Phase 2b/3 clinical readout',
        status: 'Triggered',
        triggeredAt: '2026-12-24T09:00:00Z',
        lastMessage: 'Oral VK2735 readout window is now 21 days away (IV Rank: 68).',
        createdAt: '2026-12-05T10:00:00Z',
      },
    ],
    backtests: [],
  };
}

let state: AppState | null = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadState(): AppState {
  if (state) return state;
  try {
    if (STATE_FILE.startsWith(DATA_DIR + path.sep) && fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      state = JSON.parse(raw) as AppState;
      return state;
    }
  } catch {
    // Fallback to clean initial state if state file is corrupted
  }
  state = getDefaultState();
  saveState();
  return state;
}

export function saveState(): void {
  if (!state) return;
  try {
    ensureDir();
    if (STATE_FILE.startsWith(DATA_DIR + path.sep)) {
      fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf-8');
    }
  } catch {
    // Non-fatal in read-only ephemeral containers
  }
}

export function placePaperOrder(input: {
  ticker: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  quantity: number;
  limitPrice?: number;
  stopPrice?: number;
  strategyTag?: string;
  notes?: string;
}): { order: PaperOrder; state: AppState } {
  const s = loadState();
  const sec = getSecurityByTicker(input.ticker);
  if (!sec) {
    throw new Error(`Unknown ticker: ${input.ticker}`);
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('Quantity must be a positive number.');
  }

  const execPrice = sec.price;
  const now = new Date().toISOString();
  const shouldFill =
    input.orderType === 'MARKET' ||
    (input.orderType === 'LIMIT' &&
      input.limitPrice !== undefined &&
      ((input.side === 'BUY' && execPrice <= input.limitPrice) || (input.side === 'SELL' && execPrice >= input.limitPrice)));

  const order: PaperOrder = {
    id: `ord-${Date.now()}`,
    ticker: sec.ticker,
    side: input.side,
    orderType: input.orderType,
    quantity: Math.round(input.quantity),
    limitPrice: input.limitPrice,
    stopPrice: input.stopPrice,
    filledPrice: shouldFill ? execPrice : undefined,
    status: shouldFill ? 'FILLED' : 'OPEN',
    strategyTag: input.strategyTag?.trim() || 'Manual Thesis',
    notes: input.notes?.trim() || '',
    createdAt: now,
    filledAt: shouldFill ? now : undefined,
  };

  if (shouldFill) {
    const notional = execPrice * order.quantity;
    if (input.side === 'BUY') {
      if (s.cash < notional) {
        throw new Error(`Insufficient paper buying power ($${s.cash.toFixed(0)} available vs $${notional.toFixed(0)} required).`);
      }
      s.cash = Number((s.cash - notional).toFixed(2));
      const existing = s.positions.find((p) => p.ticker === sec.ticker);
      if (existing) {
        const totalShares = existing.shares + order.quantity;
        existing.avgEntry = Number(((existing.avgEntry * existing.shares + notional) / totalShares).toFixed(2));
        existing.shares = totalShares;
      } else {
        s.positions.push({
          id: `pos-${Date.now()}`,
          ticker: sec.ticker,
          shares: order.quantity,
          avgEntry: execPrice,
          stopLevel: sec.setup.invalidationLevel,
          strategyTag: order.strategyTag,
        });
      }
    } else {
      const existing = s.positions.find((p) => p.ticker === sec.ticker);
      if (!existing || existing.shares < order.quantity) {
        throw new Error(`Insufficient shares of ${sec.ticker} to sell.`);
      }
      s.cash = Number((s.cash + notional).toFixed(2));
      const realized = Number(((execPrice - existing.avgEntry) * order.quantity).toFixed(2));
      const realizedPct = Number((((execPrice - existing.avgEntry) / existing.avgEntry) * 100).toFixed(2));
      existing.shares -= order.quantity;
      if (existing.shares <= 0) {
        s.positions = s.positions.filter((p) => p.id !== existing.id);
      }
      s.journal.unshift({
        id: `j-${Date.now()}`,
        ticker: sec.ticker,
        side: 'LONG',
        entryPrice: existing.avgEntry,
        exitPrice: execPrice,
        quantity: order.quantity,
        realizedPnl: realized,
        realizedPnlPct: realizedPct,
        holdingDays: 1,
        strategyTag: existing.strategyTag,
        catalystTag: sec.catalysts[0]?.eventType ?? 'Routine',
        sector: sec.sector,
        notes: order.notes || 'Closed via paper trading ticket.',
        closedAt: now,
      });
    }
  }

  s.orders.unshift(order);
  saveState();
  return { order, state: s };
}
