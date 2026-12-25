import { Pool, type PoolClient } from "pg";
export interface ResearchRunInput { inputType:string; inputKey:string; snapshotHash:string; asOf:string; }
export interface CreateResearchRun {
 runId:string;strategyVersion:string;modelVersion:string;config:unknown;datasetManifest:unknown;
 codeCommit?:string;randomSeed?:number;inputs:ResearchRunInput[];
}
let pool:Pool|undefined;
function getPool():Pool{
 if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is not configured.");
 if(!pool)pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_SSL==="true"?{rejectUnauthorized:true}:undefined,max:10,connectionTimeoutMillis:5000,idleTimeoutMillis:30000,statement_timeout:10000});
 return pool;
}
async function transaction<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
 const client=await getPool().connect();try{await client.query("BEGIN");const value=await work(client);await client.query("COMMIT");return value;}catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}
export async function createResearchRun(run:CreateResearchRun):Promise<void>{
 await transaction(async client=>{
  await client.query(`INSERT INTO research_runs(run_id,strategy_version,model_version,config,dataset_manifest,code_commit,random_seed,status)
   VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7,'queued')`,
   [run.runId,run.strategyVersion,run.modelVersion,JSON.stringify(run.config),JSON.stringify(run.datasetManifest),run.codeCommit??null,run.randomSeed??null]);
  for(const input of run.inputs)await client.query(`INSERT INTO research_run_inputs(run_id,input_type,input_key,snapshot_hash,as_of) VALUES($1,$2,$3,$4,$5)`,[run.runId,input.inputType,input.inputKey,input.snapshotHash,input.asOf]);
 });
}
export async function getResearchRun(runId:string):Promise<Record<string,unknown>|null>{
 const result=await getPool().query("SELECT run_id,created_at,strategy_version,model_version,config,dataset_manifest,code_commit,random_seed,status,result,error_summary FROM research_runs WHERE run_id=$1",[runId]);
 return result.rows[0]??null;
}
export async function closeResearchPool():Promise<void>{if(pool){const current=pool;pool=undefined;await current.end();}}
