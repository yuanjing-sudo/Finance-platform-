import assert from 'node:assert/strict';
import { runBayesianLinearRegression } from '../server/quant/bayesianRegression.ts';
const rows=Array.from({length:180},(_,i)=>{const x=Math.sin(i*.19),z=Math.cos(i*.07);return{time:new Date(Date.UTC(2025,0,1+i)).toISOString(),target:.002+1.4*x-.6*z+Math.sin(i*1.7)*.001,features:{market:x,value:z}};});
const result=runBayesianLinearRegression(rows,{features:['market','value'],priorVariance:100});
assert.equal(result.observations,180);assert.ok(Math.abs(result.coefficients[1].posteriorMean-1.4)<.03);
assert.ok(Math.abs(result.coefficients[2].posteriorMean+.6)<.03);assert.ok(result.coefficients[1].approximate95Interval[0]<1.4);
assert.throws(()=>runBayesianLinearRegression(rows,{features:['market','market']}));
assert.throws(()=>runBayesianLinearRegression(rows,{features:['market'],priorMean:[0]}));
console.log('✓ Bayesian linear regression tests passed.');
