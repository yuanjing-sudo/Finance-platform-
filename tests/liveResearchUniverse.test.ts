import assert from 'node:assert/strict';
import { LIVE_RESEARCH_UNIVERSE } from '../server/data/liveResearchUniverse.ts';
assert.equal(LIVE_RESEARCH_UNIVERSE.length,120,'Live research universe should contain 120 unique curated equities.');
assert.equal(new Set(LIVE_RESEARCH_UNIVERSE.map(x=>x.ticker)).size,120,'Live research tickers must be unique.');
assert.ok(!LIVE_RESEARCH_UNIVERSE.some(x=>x.ticker==='MACRO'),'Non-equity macro placeholders must not enter the stock scanner.');
assert.ok(LIVE_RESEARCH_UNIVERSE.some(x=>x.ticker==='AMD')&&LIVE_RESEARCH_UNIVERSE.some(x=>x.ticker==='REGN'),'The universe should span semiconductors and health care.');
assert.ok(LIVE_RESEARCH_UNIVERSE.every(x=>/^[A-Z0-9.\\-]{1,20}$/.test(x.ticker)&&x.company.trim().length>0&&x.sector.trim().length>0));
console.log('Live research universe tests passed: 120 unique securities.');
