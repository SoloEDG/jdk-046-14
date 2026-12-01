/* 最小可兑现取件时刻扫描：F 直取链，逐 L0 窗口检查后段是否存在可签收计划。 */
import { buildSequences } from '../src/features/connect/model/scenario';
import { APP_GRID, simOneLeg, legDefsFor } from '../src/features/connect/lib/solve';

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const specs = buildSequences();
for (const id of ['alpha-fastHeavy-stay', 'beta-fastHeavy-stay', 'beta-slowLight-stay', 'alpha-slowLight-stay']) {
  const spec = specs.find((s) => s.id === id)!;
  const defs = legDefsFor(spec);
  const l0def = defs[0]; const l3def = defs[1];
  const proc = spec.station === 'fastHeavy' ? 34 : 56;
  console.log(`\n[${id}]`);
  let firstFeasiblePickup: number | null = null;
  const rows: string[] = [];
  for (const plan0 of APP_GRID) {
    const o0 = simOneLeg(l0def, { plan: plan0, startTime: 0 }, 95, Infinity);
    if (o0.result !== 'delivered') continue;
    const a0 = o0.endTime;
    const pickup = a0 + proc;
    // 后段是否存在任一引擎签收计划（D 放宽）
    let rearBest: { end: number; plan: any; fuel: number } | null = null;
    let rearFail = 0;
    for (const p3 of APP_GRID) {
      const o3 = simOneLeg(l3def, { plan: p3, startTime: pickup }, o0.fuelLeft, Infinity);
      if (o3.result === 'delivered') {
        if (!rearBest || o3.endTime < rearBest.end) rearBest = { end: o3.endTime, plan: p3, fuel: o3.fuelLeft };
      } else rearFail += 1;
    }
    if (rearBest && firstFeasiblePickup === null) firstFeasiblePickup = pickup;
    if (pickup <= (id.includes('fast') ? 90 : 130)) {
      rows.push(`L0 w${plan0.wait}/c${plan0.coast} 到站T${f1(a0)} 余油${f1(o0.fuelLeft)} -> 取件T${f1(pickup)}: ${rearBest ? `后段可签收 最早T${f1(rearBest.end)} w${rearBest.plan.wait}/c${rearBest.plan.coast} 余油${f2(rearBest.fuel)}` : `后段874计划全失败(${rearFail})`}`);
    }
  }
  console.log(rows.slice(0, 14).join('\n'));
  console.log(`  >> 最小可兑现取件 T_pick_min=${firstFeasiblePickup === null ? '无' : f1(firstFeasiblePickup)}`);
}
function f2(n: number) { return (Math.round(n * 100) / 100).toFixed(2); }
console.log('\nPICKUP_SCAN_DONE');
