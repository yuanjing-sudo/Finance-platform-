import assert from 'node:assert/strict';
import { isUsRegularSessionOpen, scoreLiveSetup, type ScanBar } from '../server/quant/liveSetupScanner.ts';

function fixture(count=220,stale=false):{bars:ScanBar[];benchmarkBars:ScanBar[]}{
  const bars:ScanBar[]=[],benchmarkBars:ScanBar[]=[];
  const end=Date.now()-(stale?30:0)*86_400_000;
  for(let i=0;i<count;i++){
    const time=new Date(end-(count-1-i)*86_400_000).toISOString().slice(0,10);
    const close=40*Math.exp(i*0.003+Math.sin(i/8)*0.018);
    const prior=bars[i-1]?.close??close*0.995;
    bars.push({time,open:prior,high:Math.max(prior,close)*1.012,low:Math.min(prior,close)*0.988,close,volume:2_000_000+Math.round(300_000*Math.sin(i/5))});
    const benchClose=500*Math.exp(i*0.0012+Math.sin(i/11)*0.006);
    const benchPrior=benchmarkBars[i-1]?.close??benchClose*0.998;
    benchmarkBars.push({time,open:benchPrior,high:Math.max(benchPrior,benchClose)*1.005,low:Math.min(benchPrior,benchClose)*0.995,close:benchClose,volume:30_000_000});
  }
  return {bars,benchmarkBars};
}
assert.equal(isUsRegularSessionOpen('2026-12-24',new Date('2026-12-24T15:00:00.000Z')),true,'US regular session should be detected in Eastern time.');
assert.equal(isUsRegularSessionOpen('2026-12-24',new Date('2026-12-24T22:00:00.000Z')),false,'US after-hours should not be treated as an incomplete daily candle.');
assert.equal(isUsRegularSessionOpen('2026-12-26',new Date('2026-12-26T15:00:00.000Z')),false,'Weekends must not be treated as regular sessions.');
const {bars,benchmarkBars}=fixture();
const result=scoreLiveSetup({symbol:'TEST',company:'Test Company',sector:'Technology',bars,benchmarkBars,source:'Unit-test fixture',fetchedAt:new Date().toISOString(),identity:'SEC_CIK'});
assert.ok(result.score>=0&&result.score<=100);
assert.ok(result.confidence>=0&&result.confidence<=100);
assert.ok(result.setup.triggerPrice>result.setup.invalidationReference);
assert.ok(result.setup.illustrativeTarget2R>result.setup.triggerPrice);
assert.ok(result.setup.illustrativeTarget3R>result.setup.illustrativeTarget2R);
assert.equal(result.dataQuality.fundamentals,'NOT_INCLUDED');
assert.equal(result.dataQuality.catalysts,'NOT_INCLUDED');
assert.ok(result.evidence.length>=4);
assert.throws(()=>scoreLiveSetup({symbol:'TEST',company:'Test',sector:'Technology',bars,benchmarkBars:benchmarkBars.slice(0,-1),source:'test',fetchedAt:new Date().toISOString(),identity:'SEC_CIK'}),/latest session/);
const stale=fixture(220,true);
const staleResult=scoreLiveSetup({symbol:'STALE',company:'Stale Company',sector:'Technology',...stale,source:'Unit-test fixture',fetchedAt:new Date().toISOString(),identity:'PROVISIONAL_TICKER'});
assert.equal(staleResult.dataQuality.status,'STALE');
assert.equal(staleResult.status,'NOT_QUALIFIED');
assert.ok(staleResult.risks.some(x=>x.includes('stale')));
console.log('Live setup scanner tests passed.');
