/* 补给缓解的正确复核：L0-L2 真实结转，回到 X 后补给(+6T, 油复位95)，再跑 L3。 */
import { buildSequences } from '../src/features/connect/model/scenario';
import { APP_GRID, simOneLeg, legDefsFor, type PlanChoice } from '../src/features/connect/lib/solve';

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const f2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const specs = buildSequences();

// 每条绕行链取 detour-check 找到的代表性近失元组（解析最优 L3 计划替换为时间优先搜索）
const seeds: Record<string, { p0: [number, number]; p1: [number, number]; p2: [number, number] }> = {
  'alpha-fastHeavy-detour': { p0: [0, 92], p1: [16, 22], p2: [0, 20] },
  'alpha-slowLight-detour': { p0: [0, 78], p1: [0, 38], p2: [0, 42] },
  'beta-slowLight-detour': { p0: [0, 92], p1: [24, 24], p2: [0, 22] },
};

for (const [id, seed] of Object.entries(seeds)) {
  const spec = specs.find((s) => s.id === id)!;
  const defs = legDefsFor(spec);
  const P = ([w, c]: [number, number]): PlanChoice => ({ wait: w, coast: c, correction: { x: 0, y: 0 }, guidedBrake: true });
  console.log('\n' + '='.repeat(90));
  console.log(`[REFUEL ${id}]`);
  // L0
  const o0 = simOneLeg(defs[0], { plan: P(seed.p0), startTime: 0 }, 95, 1e9);
  console.log(`L0 ${defs[0].stage}: ${o0.result} T=${f1(o0.endTime)} 油=${f2(o0.fuelLeft)}`);
  const ready = o0.endTime + (spec.station === 'fastHeavy' ? 34 : 56);
  // L1 start = L0 实际到站
  const o1 = simOneLeg(defs[1], { plan: P(seed.p1), startTime: o0.endTime }, o0.fuelLeft, 1e9);
  console.log(`L1 ${defs[1].stage}: ${o1.result} T=${f1(o1.endTime)} 油=${f2(o1.fuelLeft)} | ${o1.events.map((e) => `${f1(e.time)}:${e.label}`).join(';')}`);
  // L2 start = L1 实际到站
  const o2 = simOneLeg(defs[2], { plan: P(seed.p2), startTime: o1.endTime }, o1.fuelLeft, 1e9);
  console.log(`L2 ${defs[2].stage}: ${o2.result} T=${f1(o2.endTime)} 油=${f2(o2.fuelLeft)} | ${o2.events.map((e) => `${f1(e.time)}:${e.label}`).join(';')}`);
  const pickup = Math.max(o2.endTime, ready);
  const dwell = Math.max(0, o2.endTime - ready);
  console.log(`完工 ready=T${f1(ready)}；取件 T=${f1(pickup)}（存放滞留 ${f1(dwell)} / 限24）；在 X 港补给 +6T -> L3 开始 T=${f1(pickup + 6)}，油=95`);
  // L3：按偏移升序试网格计划，找最早引擎签收且 D=200 内
  const l3def = defs.at(-1)!;
  const ordered = [...APP_GRID].sort((a, b) => (a.wait + a.coast) - (b.wait + b.coast) || a.coast - b.coast);
  let rescued: { plan: PlanChoice; o: ReturnType<typeof simOneLeg> } | null = null;
  for (const plan of ordered) {
    const o3 = simOneLeg(l3def, { plan, startTime: pickup + 6 }, 95, 200);
    if (o3.result === 'delivered' && o3.endTime <= 200 + 1e-9) { rescued = { plan, o: o3 }; break; }
  }
  if (rescued) {
    console.log(`  补给后 L3 可兑现: w=${rescued.plan.wait} c=${rescued.plan.coast} -> ${rescued.o.result} T=${f1(rescued.o.endTime)} 实重=${f1(rescued.o.mass)}t 余油=${f2(rescued.o.fuelLeft)}`);
    console.log(`  事件: ${rescued.o.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
    console.log(`  => 整条绕行链在 D=200 内签收，总时钟 T_final=${f1(rescued.o.endTime)}`);
  } else {
    // 报告最快几个的结果
    for (const plan of ordered.slice(0, 6)) {
      const o3 = simOneLeg(l3def, { plan, startTime: pickup + 6 }, 95, 200);
      console.log(`  试 L3 w=${plan.wait} c=${plan.coast}: ${o3.result} T=${f1(o3.endTime)} 油=${f2(o3.fuelLeft)} ${o3.shortfall ? `缺口${f2(o3.shortfall)}` : ''}`);
    }
  }
}
console.log('\nREFUEL_CHECK_DONE');
