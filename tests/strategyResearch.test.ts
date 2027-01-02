import assert from 'node:assert/strict';
import { computeStrategyDiagnostics, rankCrossSectionalResearch, type StrategyBar } from '../server/quant/strategyResearch.ts';
const bars=(seed:number):StrategyBar[]=>{let p=40+seed;return Array.from({length:100},(_,i)=>{p*=1+Math.sin(i*.17+seed)*.002+(seed%2?.0007:-.0002);return{time:new Date(Date.UTC(2025,0,1+i)).toISOString(),open:p*.999,high:p*1.01,low:p*.99,close:p,volume:10000+i*10+seed*100};});};
const items=Array.from({length:6},(_,i)=>computeStrategyDiagnostics('T'+i,bars(i+1)));
assert.equal(items[0].observations,100);assert.ok(items.every(x=>x.rsi14>=0&&x.rsi14<=100));
const ranked=rankCrossSectionalResearch(items);assert.equal(ranked.length,6);assert.equal(ranked[0].rank,1);assert.ok(ranked[0].percentile>=ranked[5].percentile);
assert.throws(()=>computeStrategyDiagnostics('bad symbol',bars(1)));
assert.throws(()=>rankCrossSectionalResearch(items.slice(0,4)));
console.log('✓ Strategy diagnostics and cross-sectional ranking tests passed.');
