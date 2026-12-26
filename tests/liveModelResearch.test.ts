import { describe, expect, it } from 'vitest';
import { buildLiveTechnicalModelFeatures } from '../server/quant/pitFeatureStore.ts';
import { buildLiveModelSignals } from '../server/quant/liveModelResearch.ts';
import type { LiveSetup } from '../server/quant/liveSetupScanner.ts';

function setup(): LiveSetup {
  return {
    symbol:'AAA',company:'Alpha',sector:'Technology',price:50,change1dPct:1,score:80,confidence:90,
    status:'HIGH_PRIORITY_RESEARCH',state:'EARLY_ACCUMULATION',scoreDelta:2,asOf:'2026-12-25',
    fetchedAt:'2026-12-26T00:00:00.000Z',source:'test',
    metrics:{momentum20Pct:8,momentum60Pct:20,relativeStrength20Pct:5,relativeStrength60Pct:12,
      sectorRelativeStrength20Pct:2,relativeVolume:1.4,averageDollarVolume20d:25_000_000,atrPct:3,
      volatilityCompression:0.7,distanceSma20Pct:2,distanceSma50Pct:6,breakoutProximityPct:-1,
      drawdownFromHigh20Pct:-2},
    setup:{type:'PULLBACK',triggerPrice:51,entryZoneLow:49,entryZoneHigh:51,invalidationReference:46,
      illustrativeTarget2R:61,illustrativeTarget3R:66,conditions:[]},
    evidence:[],risks:[],dataQuality:{status:'LIVE',identity:'SEC_CIK',bars:252,asOf:'2026-12-25',
      fetchedAt:'2026-12-26T00:00:00.000Z',fundamentals:'NOT_INCLUDED',catalysts:'NOT_INCLUDED'},
  };
}
function metric(passed:boolean) {
  return {
    calibrated:{positiveRatePct:50,rocAuc:passed?0.65:0.49,brierScore:passed?0.15:0.27,
      expectedCalibrationError10Bins:passed?0.05:0.2},
    calibratedConfidenceIntervals:{intervals:{rocAuc:{lower95:passed?0.55:0.42},
      brierScore:{upper95:passed?0.20:0.30}}},
  };
}
function result(passes:{random_forest:boolean;xgboost:boolean;catboost:boolean}, probabilities:{random_forest:number;xgboost:number;catboost:number}) {
  return {
    evaluation:{metrics:{random_forest:metric(passes.random_forest),xgboost:metric(passes.xgboost),catboost:metric(passes.catboost)}},
    predictions:[{permanentId:'CIK:1',symbol:'AAA',models:{
      random_forest:{calibratedProbability:probabilities.random_forest},
      xgboost:{calibratedProbability:probabilities.xgboost},
      catboost:{calibratedProbability:probabilities.catboost},
    }}],
  };
}
const prediction=[{permanentId:'CIK:1',symbol:'AAA',asOf:'2026-12-26T00:00:00.000Z',
  featureAvailableAt:'2026-12-26T00:00:00.000Z',features:{momentum20Pct:8,sector:'Technology'}}];

describe('live model research integration',()=>{
  it('uses the same compact v2 feature contract and excludes circular technical scores',()=>{
    const features=buildLiveTechnicalModelFeatures(setup(),'BULL');
    expect(Object.keys(features).sort()).toEqual([
      'momentum20Pct','momentum60Pct','relativeStrength20Pct','relativeStrength60Pct','relativeVolume',
      'averageDollarVolume20d','atrPct','volatilityCompression','distanceSma20Pct','distanceSma50Pct',
      'breakoutProximityPct','drawdownFromHigh20Pct','sector','marketRegime',
    ].sort());
    expect(features).not.toHaveProperty('setupScore');
    expect(features).not.toHaveProperty('confidence');
    expect(features).not.toHaveProperty('price');
  });

  it('blends only model families that pass every holdout and uncertainty gate',()=>{
    const scored=buildLiveModelSignals(
      result({random_forest:true,xgboost:true,catboost:false},{random_forest:0.7,xgboost:0.6,catboost:0.95}),
      prediction,new Map([['AAA',80]]),
    );
    const signal=scored.byPermanentId.get('CIK:1')!;
    expect(signal.status).toBe('VALIDATED_CONSENSUS');
    expect(signal.validatedModels).toBe(2);
    expect(signal.probabilityOutperformSPY20dPct).toBe(65);
    expect(signal.probabilityDispersionPp).toBe(10);
    expect(signal.researchRankScore).toBe(77);
    expect(signal.models.catboost.validationPassed).toBe(false);
    expect(signal.models.catboost.calibratedProbabilityPct).toBe(95);
  });

  it('does not alter the research rank when only one model passes',()=>{
    const scored=buildLiveModelSignals(
      result({random_forest:true,xgboost:false,catboost:false},{random_forest:0.7,xgboost:0.9,catboost:0.8}),
      prediction,new Map([['AAA',80]]),
    );
    const signal=scored.byPermanentId.get('CIK:1')!;
    expect(signal.status).toBe('LIMITED_VALIDATION');
    expect(signal.probabilityOutperformSPY20dPct).toBe(70);
    expect(signal.researchRankScore).toBeNull();
    expect(signal.validatedModels).toBe(1);
  });

  it('withholds consensus and rank when no model beats the validation baseline',()=>{
    const scored=buildLiveModelSignals(
      result({random_forest:false,xgboost:false,catboost:false},{random_forest:0.9,xgboost:0.8,catboost:0.7}),
      prediction,new Map([['AAA',80]]),
    );
    const signal=scored.byPermanentId.get('CIK:1')!;
    expect(signal.status).toBe('NO_MODEL_PASSES_VALIDATION');
    expect(signal.probabilityOutperformSPY20dPct).toBeNull();
    expect(signal.researchRankScore).toBeNull();
    expect(signal.validatedModels).toBe(0);
  });
});
