import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../../src/middleware/auth.ts";
import { createDistributedRateLimit } from "../../src/db/rateLimiter.ts";
import { runInstitutionalResearch, type AssetClass } from "../quant/researchOrchestrator.ts";

export const institutionalResearchRouter = Router();
const limit = createDistributedRateLimit({ namespace: "institutional-research", limit: 8, windowSeconds: 60 });
institutionalResearchRouter.use(requireAuth, requireRole(["analyst", "admin"]), limit);
const assetClass = z.enum(["equity","fixed_income","fx","commodity","digital_asset","option","index","other"]);
const schema = z.object({
  datasetId:z.string().min(1).max(160),sourceFingerprint:z.string().regex(/^sha256:[a-f0-9]{64}$/i),asOf:z.string().datetime({offset:true}),
  observations:z.array(z.object({id:z.string().min(1).max(160),symbol:z.string().min(1).max(20),assetClass,time:z.string().datetime({offset:true}),featureAvailableAt:z.string().datetime({offset:true}),labelAvailableAt:z.string().datetime({offset:true}),score:z.number().finite().min(0).max(100),forwardReturnPct:z.number().finite().gt(-100),volumeUsd:z.number().finite().nonnegative().optional(),marketCapUsd:z.number().finite().positive().optional(),factors:z.record(z.string(),z.number().finite()).optional()})).min(100).max(100000),
  assets:z.array(z.object({symbol:z.string().min(1).max(20),assetClass,currency:z.string().min(3).max(8),observations:z.array(z.object({time:z.string().datetime({offset:true}),return:z.number().finite().gt(-1)})).min(60).max(20000)})).min(2).max(50),
  scoreThreshold:z.number().min(0).max(100),trainFraction:z.number().min(.5).max(.85),transactionCostBps:z.number().min(0).max(500),slippageBps:z.number().min(0).max(500),periodsPerYear:z.number().int().min(1).max(366),riskFreeRateAnnual:z.number().gt(-1).lt(2).optional(),maxAssetWeight:z.number().gt(0).lte(1).optional(),stressShocks:z.record(z.string(),z.number().finite().gt(-1).lt(10)).optional(),
});
institutionalResearchRouter.post("/run",(req,res)=>{
 const parsed=schema.safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:"Invalid institutional research request.",details:parsed.error.flatten()});
 try {const input={...parsed.data,observations:parsed.data.observations.map(row=>({...row,assetClass:row.assetClass as AssetClass})),assets:parsed.data.assets.map(asset=>({...asset,assetClass:asset.assetClass as AssetClass}))};return res.json({result:runInstitutionalResearch(input)});}
 catch(error){return res.status(400).json({error:error instanceof Error?error.message:"Institutional research orchestration failed."});}
});
