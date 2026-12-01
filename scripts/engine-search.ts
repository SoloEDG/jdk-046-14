/* jdk-046 迭代14：引擎驱动的权威枚举 + 最快方案失败边界（CLI）。 */
import {
  buildSequences,
  COMMON_DEADLINE,
  STORAGE_LIMIT,
  MISSION_FUEL,
} from '../src/features/connect/model/scenario';
import {
  APP_GRID,
  searchWithEngine,
  simOneLeg,
  legDefsFor,
  fastestPlanChoice,
  evaluateLeg,
  type LegInput,
} from '../src/features/connect/lib/solve';

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const f2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const sep = '='.repeat(100);

const specs = buildSequences();
console.log(`D=${COMMON_DEADLINE} sigma=${STORAGE_LIMIT} F=${MISSION_FUEL} grid=APP_GRID（真实 simulateVoyage DFS）`);
const t0 = Date.now();

const summaries: Array<{ id: string; r: ReturnType<typeof searchWithEngine> }> = [];
for (const spec of specs) {
  const r = searchWithEngine(spec, { deadline: COMMON_DEADLINE, storageLimit: STORAGE_LIMIT, fuelCap: MISSION_FUEL, grid: APP_GRID });
  summaries.push({ id: spec.id, r });
  console.log('\n' + sep);
  console.log(`[${spec.id}] ${spec.portCalls.join(' -> ')}`);
  console.log(`  D内可兑现=${r.feasible} 完整链数=${r.chainCount} 枚举计划点=${r.explored} 全局临界 D_min=${r.dMin === null ? '-' : f1(r.dMin)}`);
  const bt = r.bestTime;
  if (bt) {
    console.log(`  最早交付(引擎实测): T_final=${f1(bt.finalArrival)} T_pick=${f1(bt.pickup)} ready=${f1(bt.ready)} 模具到站=${f1(bt.moldDock)} 存放滞留=${f1(bt.storageDwell)} 余油=${f2(bt.fuelLeft)}`);
    bt.outcomes.forEach((o, i) => {
      const p = bt.legs[i].plan;
      console.log(`    ${o.stage}: start=${f1(bt.legs[i].startTime)} w=${p.wait} c=${p.coast} -> ${o.result} T=${f1(o.endTime)} 重=${f1(o.mass)}t 油=${f2(o.fuelLeft)} 耗=[${o.costs.map(f2).join(',')}]`);
      console.log(`       事件: ${o.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
    });
  } else {
    // 报告全局最优（不受 D 限），看差在哪
    const bg = r.bestFuel;
    console.log(`  D=200 内无解；全局最早 D_min=${r.dMin ?? '-'}；余油最多链 final=${bg ? f1(bg.finalArrival) : '-'}`);
  }
}
console.log(`\n搜索耗时 ${Date.now() - t0} ms`);

/* ---------- 最快拿件方案的失败边界（F 直取：alpha F@jade / beta F@ember） ---------- */
console.log('\n' + sep + '\n最快拿件失败边界：F 站直取链，L0 用真实引擎枚举最快可达模具窗，后段扫描重载剖面');
for (const spec of specs.filter((s) => s.station === 'fastHeavy' && s.detour === 'stay')) {
  const defs = legDefsFor(spec);
  const l0def = defs[0];
  const l3def = defs[1];
  console.log(`\n### ${spec.id}（快站@${spec.x}）`);
  // 枚举 L0 全部计划的真实引擎结果，按实际到站排序取前若干
  const l0Results: Array<{ plan: any; o: any }> = [];
  for (const plan of APP_GRID) {
    const o = simOneLeg(l0def, { plan, startTime: 0 }, 95, Infinity);
    if (o.result === 'delivered') l0Results.push({ plan, o });
  }
  l0Results.sort((a, b) => a.o.endTime - b.o.endTime);
  console.log(`  L0 成功计划数=${l0Results.length}；最快 5 个模具到站窗口：`);
  for (const { plan, o } of l0Results.slice(0, 5)) {
    console.log(`    L0 w=${plan.wait} c=${plan.coast}: 实测到站 T=${f1(o.endTime)} 余油=${f2(o.fuelLeft)} 实重=${f1(o.mass)} 事件=${o.events.map((e) => e.label).join(';')}`);
  }
  // 对最快 L0 状态，扫描后段（重载 18.5t）所有计划的真实结果分类
  const fastestL0 = l0Results[0];
  const a0 = fastestL0.o.endTime;
  const ready = a0 + 34;
  console.log(`  取最快 L0（T=${f1(a0)}，余油=${f2(fastestL0.o.fuelLeft)}）=> 快站完工 ready=T${f1(ready)}；后段 ${spec.x}->dawn 重载 18.5t 扫描：`);
  const rearClass: Record<string, number> = {};
  let fastestDelivered: { plan: any; o: any } | null = null;
  let fastestAttempt: { plan: any; o: any } | null = null;
  for (const plan of APP_GRID) {
    const o = simOneLeg(l3def, { plan, startTime: ready }, fastestL0.o.fuelLeft, Infinity);
    rearClass[o.result] = (rearClass[o.result] ?? 0) + 1;
    if (!fastestAttempt) fastestAttempt = { plan, o }; // 网格首个 = w0 c18
    if (o.result === 'delivered') {
      if (!fastestDelivered || o.endTime < fastestDelivered.o.endTime) fastestDelivered = { plan, o };
    }
  }
  console.log(`    后段 874 计划引擎结果分布: ${JSON.stringify(rearClass)}`);
  const fa = fastestAttempt!;
  console.log(`    最激进后段 w=${fa.plan.wait} c=${fa.plan.coast}: ${fa.o.result} 终T=${f1(fa.o.endTime)} 余油=${f2(fa.o.fuelLeft)} 油耗=[${fa.o.costs.map(f2).join(',')}]${fa.o.shortfall ? ` 缺口=${f2(fa.o.shortfall)}` : ''}`);
  console.log(`      事件: ${fa.o.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
  if (fastestDelivered) {
    console.log(`    该 L0 状态下后段最快可签收: w=${fastestDelivered.plan.wait} c=${fastestDelivered.plan.coast} T=${f1(fastestDelivered.o.endTime)} 余油=${f2(fastestDelivered.o.fuelLeft)}`);
  } else {
    console.log('    该 L0 状态下后段无任何可签收计划（重货耗油切断）');
  }
  // 错过港位：同一激进后段关闭交会制动
  const unguided = simOneLeg(l3def, { plan: fastestAttempt!.plan, startTime: ready }, fastestL0.o.fuelLeft, Infinity, true);
  console.log(`    同剖面关闭制动(unguided): ${unguided.result} 终T=${f1(unguided.endTime)} 事件: ${unguided.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
  // 找一个“带制动但因油量在制动点火失败”的后段案例（后段重货耗油的标准现场）
  const fuelKill = (() => {
    for (const plan of APP_GRID) {
      const o = simOneLeg(l3def, { plan, startTime: ready }, fastestL0.o.fuelLeft, Infinity);
      if (o.result === 'outOfFuel' && o.events.some((e) => e.label.includes('燃料不足') && e.time >= ready + plan.coast - 1e-6)) return { plan, o };
    }
    return null;
  })();
  if (fuelKill) {
    console.log(`    后段制动点火缺油现场: w=${fuelKill.plan.wait} c=${fuelKill.plan.coast} 油耗=[${fuelKill.o.costs.map(f2).join(',')}] 余油=${f2(fuelKill.o.fuelLeft)} 缺口=${f2(fuelKill.o.shortfall ?? 0)}`);
    console.log(`      事件: ${fuelKill.o.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
  }
}

/* ---------- 绕行链在“X 港补给一次(+6T, 油复位95)”下是否可兑现（引擎 DFS 不方便插补给，做定点验证） ---------- */
console.log('\n' + sep + '\n绕行链 + 后段前补给(+6T/复位95) 定点验证（取解析最优链计划）');
for (const spec of specs.filter((s) => s.detour === 'detour')) {
  // 用引擎 DFS 的全局最优（不受 D）若存在；否则用速度+油量折中手工：这里直接跑 searchWithEngine 宽松 D
  const r = searchWithEngine(spec, { deadline: 1e9, storageLimit: 24, fuelCap: 95, grid: APP_GRID });
  if (!r.bestTime) { console.log(`[${spec.id}] 无任何无补给链`); continue; }
  const bt = r.bestTime;
  // 复制链，在 L3 前插入补给：L3 startTime += 6，fuel=95
  const legs: LegInput[] = bt.legs.map((l, i) => (i === bt.legs.length - 1 ? { plan: l.plan, startTime: l.startTime + 6 } : l));
  const defs = legDefsFor(spec);
  let fuel = 95; // 假设 L0..L2 后在 X 补给；为严格起见仍逐段结转直到 L2，再复位
  // 逐段回放：前几段用链上实际余油
  const outs: any[] = [];
  let f = 95;
  defs.forEach((d, i) => {
    if (i === defs.length - 1) f = 95; // X 港补给
    const o = simOneLeg(d, legs[i], f, 200);
    outs.push(o);
    f = o.fuelLeft;
  });
  const last = outs.at(-1)!;
  console.log(`[${spec.id}] 原全局最优链 T_final=${f1(bt.finalArrival)}（${bt.chainCount}链）；补给后 L3 start=${f1(legs.at(-1)!.startTime)} -> ${last.result} T=${f1(last.endTime)} 余油=${f2(last.fuelLeft)}（D=200 ${last.endTime <= 200 ? '达标' : '逾期'}）`);
}

console.log('\nENGINE_SEARCH_DONE');
