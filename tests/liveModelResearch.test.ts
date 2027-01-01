import assert from 'node:assert/strict';
import { buildLiveTechnicalModelFeatures } from '../server/quant/pitFeatureStore.ts';
import { buildLiveModelSignals, isExactSnapshotValidationReport, summarizeFeatureDrift } from '../server/quant/liveModelResearch.ts';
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
    model:'',
    overallCalibratedMetrics:{positiveRatePct:50,rocAuc:passed?0.65:0.49,brierScore:passed?0.15:0.27,
      expectedCalibrationError10Bins:passed?0.05:0.2},
    calibratedMetricConfidenceIntervals:{intervals:{rocAuc:{lower95:passed?0.55:0.42},
      brierScore:{upper95:passed?0.20:0.30}}},
    foldStability:{rocAuc:{foldsAvailable:4,mean:passed?0.65:0.49,standardDeviation:passed?0.03:0.08},
      brierScore:{foldsAvailable:4,mean:passed?0.15:0.27,standardDeviation:passed?0.01:0.05}},
  };
}
function validation(passes:{random_forest:boolean;xgboost:boolean;catboost:boolean}) {
  return {comparison:[
    {...metric(passes.random_forest),model:'random_forest'},
    {...metric(passes.xgboost),model:'xgboost'},
    {...metric(passes.catboost),model:'catboost'},
  ],dataLineage:{trainingArchiveSha256:'training-hash'}};
}
function inference(probabilities:{random_forest:number;xgboost:number;catboost:number}) {
  const expected=(p:number)=>p*0.05-0.02;
  return {predictions:[{permanentId:'CIK:1',symbol:'AAA',models:{
    random_forest:{calibratedProbability:probabilities.random_forest,expectedReturn:expected(probabilities.random_forest)},
    xgboost:{calibratedProbability:probabilities.xgboost,expectedReturn:expected(probabilities.xgboost)},
    catboost:{calibratedProbability:probabilities.catboost,expectedReturn:expected(probabilities.catboost)},
  }}],dataLineage:{trainingRowsSha256:'training-hash'}};
}
const prediction=[{permanentId:'CIK:1',symbol:'AAA',asOf:'2026-12-26T00:00:00.000Z',
  featureAvailableAt:'2026-12-26T00:00:00.000Z',features:{momentum20Pct:8,sector:'Technology'}}];

const features=buildLiveTechnicalModelFeatures(setup(),'BULL');
assert.deepEqual(Object.keys(features).sort(),[
  'momentum20Pct','momentum60Pct','relativeStrength20Pct','relativeStrength60Pct','relativeVolume',
  'averageDollarVolume20d','atrPct','volatilityCompression','distanceSma20Pct','distanceSma50Pct',
  'breakoutProximityPct','drawdownFromHigh20Pct','sector','marketRegime',
].sort());
assert.equal('setupScore' in features,false);
assert.equal('confidence' in features,false);
assert.equal('price' in features,false);

const consensus=buildLiveModelSignals(
  inference({random_forest:0.7,xgboost:0.6,catboost:0.95}),validation({random_forest:true,xgboost:true,catboost:false}),
  prediction,new Map([['AAA',80]]),'run-123',
);
const consensusSignal=consensus.byPermanentId.get('CIK:1')!;
assert.equal(consensusSignal.status,'VALIDATED_CONSENSUS');
assert.equal(Object.keys(consensusSignal.models).length,16);
assert.ok('ebm' in consensusSignal.models);
assert.equal(consensusSignal.validatedModels,2);
assert.equal(consensusSignal.probabilityOutperformSPY20dPct,65);
assert.equal(consensusSignal.probabilityDispersionPp,10);
assert.equal(consensusSignal.expectedExcessReturn20dPct,1.25);
assert.equal(consensusSignal.researchRankScore,77);
assert.equal(consensusSignal.models.catboost.validationPassed,false);
assert.equal(consensusSignal.models.catboost.calibratedProbabilityPct,95);
assert.equal(consensusSignal.validationRunId,'run-123');
assert.equal(consensusSignal.models.random_forest.foldRocAucStdDev,0.03);

const single=buildLiveModelSignals(
  inference({random_forest:0.7,xgboost:0.9,catboost:0.8}),validation({random_forest:true,xgboost:false,catboost:false}),
  prediction,new Map([['AAA',80]]),'run-123',
).byPermanentId.get('CIK:1')!;
assert.equal(single.status,'LIMITED_VALIDATION');
assert.equal(single.probabilityOutperformSPY20dPct,70);
assert.equal(single.researchRankScore,null);
assert.equal(single.validatedModels,1);

const rejected=buildLiveModelSignals(
  inference({random_forest:0.9,xgboost:0.8,catboost:0.7}),validation({random_forest:false,xgboost:false,catboost:false}),
  prediction,new Map([['AAA',80]]),'run-123',
).byPermanentId.get('CIK:1')!;
assert.equal(rejected.status,'NO_MODEL_PASSES_VALIDATION');
assert.equal(rejected.probabilityOutperformSPY20dPct,null);
assert.equal(rejected.researchRankScore,null);
assert.equal(rejected.validatedModels,0);

const specialistNames=[
  'random_forest','extra_trees','xgboost','catboost','lightgbm','hist_gradient_boosting',
  'gradient_boosting','adaboost','logistic_ridge','logistic_elasticnet','svm_rbf',
  'svm_linear','knn','mlp','gaussian_nb','ebm',
];
const reportNow=Date.parse('2026-12-30T00:00:00.000Z');
const archiveFingerprint='a'.repeat(64);
const exactReport={
  createdAt:new Date(reportNow-60_000).toISOString(),
  result:{
    modelVersion:'tree-ensemble-walk-forward-3.2.0',
    models:specialistNames,
    comparison:specialistNames.map(model=>({model})),
    evaluation:{foldCount:4},
    foldDiagnostics:[{fold:1},{fold:2},{fold:3},{fold:4}],
    modelArena:{models:specialistNames.map(modelId=>({modelId,weight:0}))},
    dataLineage:{trainingArchiveSha256:archiveFingerprint,targetDefinitionVersion:'EXCESS_RETURN_POSITIVE_20D_V1'},
  },
};
assert.equal(isExactSnapshotValidationReport(exactReport,archiveFingerprint,reportNow),true);
assert.equal(isExactSnapshotValidationReport(exactReport,'b'.repeat(64),reportNow),false);
assert.equal(isExactSnapshotValidationReport({
  ...exactReport,
  result:{...exactReport.result,models:exactReport.result.models.slice(1)},
},archiveFingerprint,reportNow),false);
assert.equal(isExactSnapshotValidationReport({
  ...exactReport,createdAt:new Date(reportNow-15*24*60*60*1000).toISOString(),
},archiveFingerprint,reportNow),false);

const arenaWeightedSignal=buildLiveModelSignals(
  inference({random_forest:0.7,xgboost:0.6,catboost:0.95}),
  validation({random_forest:true,xgboost:true,catboost:false}),
  prediction,new Map([['AAA',80]]),'run-arena',new Map([['random_forest',0.2],['xgboost',0.1]]),
).byPermanentId.get('CIK:1')!;
assert.equal(arenaWeightedSignal.probabilityOutperformSPY20dPct,55);
assert.equal(arenaWeightedSignal.expectedExcessReturn20dPct,0.4);
assert.equal(arenaWeightedSignal.validatedModels,2);
assert.equal(arenaWeightedSignal.models.random_forest.arenaWeightPct,20);
assert.equal(arenaWeightedSignal.models.xgboost.arenaWeightPct,10);

const invalidProbability=buildLiveModelSignals(
  inference({random_forest:1.5,xgboost:0.6,catboost:0.95}),
  validation({random_forest:true,xgboost:true,catboost:false}),
  prediction,new Map([['AAA',80]]),'run-124',
).byPermanentId.get('CIK:1')!;
assert.equal(invalidProbability.status,'LIMITED_VALIDATION');
assert.equal(invalidProbability.validatedModels,1);
assert.equal(invalidProbability.probabilityOutperformSPY20dPct,60);
assert.equal(invalidProbability.models.random_forest.calibratedProbabilityPct,null);

const threeFoldValidation=validation({random_forest:true,xgboost:true,catboost:true});
for(const item of threeFoldValidation.comparison){
  item.foldStability.rocAuc.foldsAvailable=3;
  item.foldStability.brierScore.foldsAvailable=3;
}
const threeFoldSignal=buildLiveModelSignals(
  inference({random_forest:0.7,xgboost:0.6,catboost:0.8}),
  threeFoldValidation,prediction,new Map([['AAA',80]]),'run-126',
).byPermanentId.get('CIK:1')!;
assert.equal(threeFoldSignal.validatedModels,0);
assert.equal(threeFoldSignal.status,'NO_MODEL_PASSES_VALIDATION');

const twoFoldValidation=validation({random_forest:true,xgboost:true,catboost:true});
for(const item of twoFoldValidation.comparison){
  item.foldStability.rocAuc.foldsAvailable=2;
  item.foldStability.brierScore.foldsAvailable=2;
}
const twoFoldSignal=buildLiveModelSignals(
  inference({random_forest:0.7,xgboost:0.6,catboost:0.8}),
  twoFoldValidation,prediction,new Map([['AAA',80]]),'run-125',
).byPermanentId.get('CIK:1')!;
assert.equal(twoFoldSignal.validatedModels,0);
assert.equal(twoFoldSignal.status,'NO_MODEL_PASSES_VALIDATION');

console.log('Live ensemble research integration tests passed.');


const driftSummary=summarizeFeatureDrift({
  foldDiagnostics:[
    {featureDistributionDrift:{features:{
      momentum:{populationStabilityIndex:0.31,status:'MATERIAL_SHIFT',missingRateDelta:0.02},
      sector:{populationStabilityIndex:0.12,status:'MODERATE_SHIFT',missingRateDelta:0},
    }}},
    {featureDistributionDrift:{features:{
      momentum:{populationStabilityIndex:0.28,status:'MATERIAL_SHIFT',missingRateDelta:0.04},
      sector:{populationStabilityIndex:0.08,status:'LOW_SHIFT',missingRateDelta:-0.01},
    }}},
    {featureDistributionDrift:{features:{
      momentum:{populationStabilityIndex:0.06,status:'LOW_SHIFT',missingRateDelta:0},
      sector:{populationStabilityIndex:0.09,status:'LOW_SHIFT',missingRateDelta:0},
    }}},
    {featureDistributionDrift:{features:{
      momentum:{populationStabilityIndex:0.30,status:'MATERIAL_SHIFT',missingRateDelta:0.03},
      sector:{populationStabilityIndex:0.11,status:'MODERATE_SHIFT',missingRateDelta:0.01},
    }}},
  ],
});
assert.equal(driftSummary.status,'MATERIAL');
assert.equal(driftSummary.folds,4);
assert.equal(driftSummary.materialShiftFeatureCount,1);
assert.equal(driftSummary.features.momentum.materialShiftFolds,3);
assert.equal(driftSummary.features.momentum.status,'MATERIAL');
assert.equal(driftSummary.features.sector.status,'MODERATE');
assert.equal(summarizeFeatureDrift({foldDiagnostics:[]}).status,'UNAVAILABLE');
