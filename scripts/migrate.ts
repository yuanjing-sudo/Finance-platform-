import "dotenv/config";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL is required to run migrations.");
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.DATABASE_SSL==="true"?{rejectUnauthorized:true}:undefined,max:2,connectionTimeoutMillis:5000});
const directory=path.resolve(process.cwd(),"server/db/migrations");
try{
 await pool.query("CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
 const files=(await readdir(directory)).filter(f=>/^\d+.*\.sql$/.test(f)).sort();
 for(const file of files){
  const exists=await pool.query("SELECT 1 FROM schema_migrations WHERE name=$1",[file]);
  if(exists.rowCount)continue;
  const sql=(await readFile(path.join(directory,file),"utf8")).replace(/^\s*BEGIN\s*;/im,"").replace(/^\s*COMMIT\s*;\s*$/im,"");
  const client=await pool.connect();
  try{await client.query("BEGIN");await client.query(sql);await client.query("INSERT INTO schema_migrations(name) VALUES($1)",[file]);await client.query("COMMIT");}
  catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  process.stdout.write(`Applied ${file}\n`);
 }
}finally{await pool.end();}
