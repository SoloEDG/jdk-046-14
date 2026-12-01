/* jdk-046 迭代14：绕行链近失枚举（时间窗剪枝 + 起始时刻成本表）+ 引擎复核/补给缓解；港位捕获门测量。 */
import { buildSequences, STORAGE_LIMIT } from '../src/features/connect/model/scenario';
import {
  APP_GRID, evaluateLeg, simOneLeg, legDefsFor, verifyWithEngine,
  type PlanChoice, type LegInput, type LegEval,
} from '../src/features/connect/lib/solve';
import { simulateVoyage } from '../src/features/maneuvers/model/voyage';
import type { ActiveOrder } from '../src/shared/document';
import { portState } from '../src/features/orbits';

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const f2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const specs = buildSequences();

/** 对给定航段与起始时钟，求网格内总油耗最低的计划（成本与油量无关），带缓存。 */
const minCostCache = new Map<string, LegEval>();
function minCostPlan(origin: any, target: any, start: number, mass: number): LegEval {
  const key = `${origin}->${target}@${start}:${mass}`;
  const cached = minCostCache.get(key);
  if (cached) return cached;
  let best: LegEval | null = null;
  for (const plan of APP_GRID) {
    const e = evaluateLeg(origin, target, start, Infinity, mass, plan);
    if (!best || e.totalCost < best.totalCost) best = e;
  }
  minCostCache.set(key, best!);
  return best!;
}

interface Cand { penalty: number; tuple: PlanChoice[]; starts: number[]; note: string; }

for (const spec of specs.filter((s) => s.detour === 'detour')) {
  const side = spec.side!;
  const proc = spec.station === 'fastHeavy' ? 34 : 56;
  const rearMass = spec.station === 'fastHeavy' ? 18.5 : 15.4;
  console.log('\n' + '='.repeat(100));
  console.log(`[DETOUR ${spec.id}] ${spec.portCalls.join(' -> ')} sigma=${STORAGE_LIMIT}`);

  const cands: Cand[] = [];
  const consider = (c: Cand) => {
    cands.push(c); cands.sort((a, b) => a.penalty - b.penalty);
    if (cands.length > 30) cands.splice(30);
  };

  // L0 全部计划（t=0）
  const l0 = APP_GRID.map((p) => ({ p, e: evaluateLeg('dawn', spec.x, 0, 95, 14, p) })).filter((x) => x.e.affordable);
  for (const { p: p0, e: e0 } of l0) {
    const a0 = e0.arrival; const fuel0 = e0.fuelLeft; const ready = a0 + proc;
    const off1Max = ready + STORAGE_LIMIT - 18 - a0; // L1 偏移上界（保证 L2 最小偏移后仍在存放窗内）
    for (const p1 of APP_GRID) {
      const off1 = p1.wait + p1.coast;
      if (off1 > off1Max + 1e-9) continue;
      const e1 = evaluateLeg(spec.x, side.target, a0, fuel0, side.shipMass, p1);
      if (!e1.affordable) continue;
      const a1 = e1.arrival; const fuel1 = e1.fuelLeft;
      for (const p2 of APP_GRID) {
        const off2 = p2.wait + p2.coast;
        const a2 = a1 + off2;
        if (a2 > ready + STORAGE_LIMIT + 1e-9) continue;
        const e2 = evaluateLeg(side.target, spec.x, a1, fuel1, 12, p2);
        if (!e2.affordable) continue;
        const fuel2 = e2.fuelLeft;
        const pickup = Math.max(a2, ready);
        const dwell = Math.max(0, a2 - ready);
        // L3 取总油耗最低计划评估缺口
        const e3best = minCostPlan(spec.x, 'dawn', pickup, rearMass);
        const e3 = evaluateLeg(spec.x, 'dawn', pickup, fuel2, rearMass, e3best.plan);
        const pen3 = e3.affordable ? 0 : (e3.shortfall ?? 99);
        const penalty = pen3 + dwell * 0.01;
        if (penalty < 1e6) consider({
          penalty,
          tuple: [p0, p1, p2, e3best.plan],
          starts: [0, a0, a1, pickup],
          note: `a0=${f1(a0)} fuel0=${f2(fuel0)} | a1=${f1(a1)} fuel1=${f2(fuel1)} | a2=${f1(a2)} fuel2=${f2(fuel2)} dwell=${f1(dwell)} pick=${f1(pickup)} | L3minCost=${f2(e3best.totalCost)} vs fuel2=${f2(fuel2)} -> ${e3.affordable ? '可行' : `缺${f2(pen3)}`}`,
        });
      }
    }
  }

  console.log(`  枚举近失最优候选（按后段油量缺口排序）top3：`);
  cands.slice(0, 3).forEach((c, i) => {
    console.log(`  #${i} penalty=${f2(c.penalty)} plans=[${c.tuple.map((p) => `w${p.wait}/c${p.coast}`).join(' ')}]`);
    console.log(`      ${c.note}`);
    const legs: LegInput[] = c.tuple.map((plan, k) => ({ plan, startTime: c.starts[k] }));
    const rep = verifyWithEngine(spec, legs, 95, 1e9);
    console.log(`      引擎无补给复核: ${rep.verdict}`);
    rep.outcomes.forEach((o) => console.log(`        ${o.stage}: ${o.result} T=${f1(o.endTime)} 油=${f2(o.fuelLeft)} | ${o.events.map((e) => `T${f1(e.time)}:${e.label}`).join(' ; ')}`));
    const legsR: LegInput[] = legs.map((l, k) => (k === 3 ? { plan: l.plan, startTime: l.startTime + 6 } : l));
    const repR = verifyWithEngine(spec, legsR, 95, 200);
    const lastR = repR.outcomes.at(-1)!;
    console.log(`      +X港补给(+6T,油95): 末段=${lastR.result} T=${f1(lastR.endTime)} 油=${f2(lastR.fuelLeft)} D200=${lastR.endTime <= 200 ? '达标' : '逾期'} | ${repR.verdict}`);
  });
  if (cands.length === 0) console.log('  无候选（时间窗内无任何 L0/L1/L2 油量可行组合）');
}

/* ---------- 干净的「错过港位」现场 ---------- */
console.log('\n' + '='.repeat(100));
console.log('港位捕获门测量：alpha F@jade，较快 L0 状态下后段 unguided 扫描');
{
  const spec = specs.find((s) => s.id === 'alpha-fastHeavy-stay')!;
  const defs = legDefsFor(spec);
  const l0def = defs[0]; const l3def = defs[1];
  const l0Results = APP_GRID.map((plan) => ({ plan, o: simOneLeg(l0def, { plan, startTime: 0 }, 95, Infinity) }))
    .filter((x) => x.o.result === 'delivered').sort((a, b) => a.o.endTime - b.o.endTime);
  let found = false;
  for (const l0 of l0Results.slice(0, 40)) {
    const ready = l0.o.endTime + 34;
    for (const plan of APP_GRID) {
      const u = simOneLeg(l3def, { plan, startTime: ready }, l0.o.fuelLeft, Infinity, true);
      if (u.result === 'missed') {
        const order: ActiveOrder = { id: 'x', title: 'x', origin: l3def.origin, target: l3def.target, cargoIds: ['part', 'jig'], duration: 1e9, reward: 0, deadline: 1e9 };
        const v = simulateVoyage({ id: 1, order, plan: { ...plan, correction: { x: 0, y: 0 }, guidedBrake: false }, cargoIds: ['part', 'jig'], time: ready, fuel: l0.o.fuelLeft });
        let minD = Infinity; let minRel = Infinity; let atT = 0;
        for (const fr of v.frames) {
          const body = portState(l3def.target, fr.time);
          const d = Math.hypot(fr.position.x - body.position.x, fr.position.y - body.position.y);
          const rv = Math.hypot(fr.velocity.x - body.velocity.x, fr.velocity.y - body.velocity.y);
          if (d < minD) { minD = d; minRel = rv; atT = fr.time; }
        }
        console.log(`  L0 w=${l0.plan.wait}/c=${l0.plan.coast} 到站T=${f1(l0.o.endTime)} 余油=${f2(l0.o.fuelLeft)}`);
        console.log(`  后段 unguided w=${plan.wait}/c=${plan.coast} start=T${f1(ready)} -> missed T=${f1(u.endTime)}`);
        console.log(`  最近接近 T=${f1(atT)}: 距离=${f2(minD)}（捕获R=4.5），相对速度=${f2(minRel)}（捕获V=2.4）=> 双门均不满足，错过港位`);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  if (!found) console.log('  未出现 fuel 可行的 missed（燃料约束先触发）');
}

console.log('\nDETOUR_CHECK_DONE');
