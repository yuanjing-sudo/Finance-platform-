import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../../src/middleware/auth.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import {
  auditPointInTimeDataset, buildPurgedWalkForwardFolds, evaluateCrossSectionalAlpha,
  decomposePortfolioRisk, diagnoseMarketRegimes, evaluateProbabilisticModel,
  analyzeSynchronousMultiAsset, runIntegratedResearch,
} from '../quant/researchPlatform.ts';

export const researchPlatformRouter=Router();
const limit=createDistributedRateLimit({namespace:'integrated-research-platform',limit:20,windowSeconds:60});
researchPlatformRouter.use(requireAuth,requireRole(['admin','analyst']),limit);

const timestamp=z.string().datetime({offset:true});
const pitRow=z.object({symbol:z.string().min(1).max(32),field:z.string().min(1).max(100),observationTime:timestamp,availableAt:timestamp,value:z.number().finite().nullable(),source:z.string().min(1).max(200),currency:z.string().length(3).optional(),adjustmentBasis:z.string().max(80).optional()});
const alphaRow=z.object({time:timestamp,symbol:z.string().min(1).max(32),signal:z.number().finite(),forwardReturn:z.number().finite().gt(-1)});
const portfolioAsset=z.object({symbol:z.string().min(1).max(32),weight:z.number().finite().min(-5).max(5),timestamps:z.array(timestamp).min(30).max(10000),returns:z.array(z.number().finite().gt(-1)).min(30).max(10000)});
const regimeRow=z.object({time:timestamp,return:z.number().finite().gt(-1)});
const prediction=z.object({probability:z.number().min(0).max(1),label:z.union([z.literal(0),z.literal(1)])});
const multiAsset=z.object({symbol:z.string().min(1).max(32),assetClass:z.string().min(1).max(80),observations:z.array(z.object({time:timestamp,value:z.number().finite().gt(-1)})).min(10).max(10000)});
const safe=(res:any,error:unknown)=>res.status(422).json({error:error instanceof Error?error.message:'Research calculation failed.'});

researchPlatformRouter.get('/capabilities',(_req,res)=>res.json({
  version:'integrated-research-v1',
  pillars:[
    {id:'data-integrity',name:'Point-in-time data integrity',endpoint:'/api/research-platform/data/audit'},
    {id:'validation',name:'Purged walk-forward validation',endpoint:'/api/research-platform/validation/walk-forward'},
    {id:'alpha',name:'Cross-sectional alpha diagnostics',endpoint:'/api/research-platform/alpha/evaluate'},
    {id:'portfolio',name:'Portfolio risk decomposition',endpoint:'/api/research-platform/portfolio/decompose'},
    {id:'regimes',name:'Market regime diagnostics',endpoint:'/api/research-platform/regimes/diagnose'},
    {id:'models',name:'Probabilistic model diagnostics',endpoint:'/api/research-platform/models/diagnostics'},
    {id:'multi-asset',name:'Synchronous multi-asset dependence',endpoint:'/api/research-platform/multi-asset/analyze'},
    {id:'orchestration',name:'Integrated research orchestration',endpoint:'/api/research-platform/orchestrate'}
  ],
  access:'Authenticated analyst/admin research endpoint',
  output:'Deterministic diagnostics with explicit limitations; no security recommendations.'
}));

researchPlatformRouter.post('/data/audit',(req,res)=>{
  const p=z.object({asOf:timestamp,rows:z.array(pitRow).min(1).max(250000)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid point-in-time dataset.',details:p.error.flatten()});
  try{return res.json({result:auditPointInTimeDataset(p.data.rows,p.data.asOf)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/validation/walk-forward',(req,res)=>{
  const p=z.object({timestamps:z.array(timestamp).min(60).max(10000),trainSize:z.number().int().min(30),validationSize:z.number().int().min(5),testSize:z.number().int().min(5),stepSize:z.number().int().min(1),purgeBars:z.number().int().min(0).max(500).default(0),embargoBars:z.number().int().min(0).max(500).default(0),maxFolds:z.number().int().min(1).max(100).default(50)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid walk-forward request.',details:p.error.flatten()});
  try{return res.json({result:buildPurgedWalkForwardFolds(p.data.timestamps,p.data)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/alpha/evaluate',(req,res)=>{
  const p=z.object({observations:z.array(alphaRow).min(60).max(250000)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid alpha evaluation request.',details:p.error.flatten()});
  try{return res.json({result:evaluateCrossSectionalAlpha(p.data.observations)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/portfolio/decompose',(req,res)=>{
  const p=z.object({assets:z.array(portfolioAsset).min(2).max(50),periodsPerYear:z.number().int().min(1).max(366)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid portfolio decomposition request.',details:p.error.flatten()});
  try{return res.json({result:decomposePortfolioRisk(p.data.assets,p.data.periodsPerYear)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/regimes/diagnose',(req,res)=>{
  const p=z.object({observations:z.array(regimeRow).min(30).max(10000),window:z.number().int().min(10).max(500).default(20)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid regime request.',details:p.error.flatten()});
  try{return res.json({result:diagnoseMarketRegimes(p.data.observations,p.data.window)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/models/diagnostics',(req,res)=>{
  const p=z.object({observations:z.array(prediction).min(30).max(250000),bins:z.number().int().min(2).max(50).default(10)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid model diagnostic request.',details:p.error.flatten()});
  try{return res.json({result:evaluateProbabilisticModel(p.data.observations,p.data.bins)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/multi-asset/analyze',(req,res)=>{
  const p=z.object({assets:z.array(multiAsset).min(2).max(50),minimumOverlap:z.number().int().min(10).max(10000).default(30)}).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid multi-asset request.',details:p.error.flatten()});
  try{return res.json({result:analyzeSynchronousMultiAsset(p.data.assets,p.data.minimumOverlap)});}catch(e){return safe(res,e);}
});
researchPlatformRouter.post('/orchestrate',(req,res)=>{
  const p=z.object({
    asOf:timestamp,pointInTimeRows:z.array(pitRow).min(1).max(250000),timestamps:z.array(timestamp).min(60).max(10000),
    alphaObservations:z.array(alphaRow).min(60).max(250000),portfolioAssets:z.array(portfolioAsset).min(2).max(50),
    periodsPerYear:z.number().int().min(1).max(366),regimeReturns:z.array(regimeRow).min(60).max(10000),
    modelPredictions:z.array(prediction).min(30).max(250000),multiAssetSeries:z.array(multiAsset).min(2).max(50)
  }).safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid integrated research request.',details:p.error.flatten()});
  try{return res.json({result:runIntegratedResearch(p.data)});}catch(e){return safe(res,e);}
});
