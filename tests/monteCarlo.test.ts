import assert from "node:assert/strict";
import { runBlockBootstrapMonteCarlo } from "../server/quant/monteCarlo.ts";
const returns=Array.from({length:120},(_,i)=>i%7===0?-.025:.004);
const a=runBlockBootstrapMonteCarlo(returns,{horizonObservations:63,paths:500,blockLength:5,seed:42});
const b=runBlockBootstrapMonteCarlo(returns,{horizonObservations:63,paths:500,blockLength:5,seed:42});
assert.deepEqual(a,b);assert.equal(a.method,"circular-moving-block-bootstrap");assert.equal(a.paths,500);
assert.ok(a.finalValueQuantiles.p1<=a.finalValueQuantiles.p50);assert.ok(a.finalValueQuantiles.p50<=a.finalValueQuantiles.p99);
assert.ok(a.fan.length>2);assert.throws(()=>runBlockBootstrapMonteCarlo([.01],{horizonObservations:10,paths:100,blockLength:1,seed:1}));
console.log("✓ Deterministic moving-block-bootstrap Monte Carlo tests passed.");
