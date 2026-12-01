/* jdk-046 迭代14：联程单停港次序枚举 + 真实引擎回放核对（CLI）。
 * 用法：node scripts/run-solve.mjs （由 esbuild 打包本文件后运行）
 */
import {
  buildSequences,
  COMMON_DEADLINE,
  STORAGE_LIMIT,
  MISSION_FUEL,
  STATIONS,
} from '../src/features/connect/model/scenario';
import {
  APP_GRID,
  FINE_GRID,
  searchSequence,
  verifyWithEngine,
  diagnoseFastest,
  legsFromExecution,
  type PlanChoice,
  type LegInput,
} from '../src/features/connect/lib/solve';

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const f2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const sep = '='.repeat(96);

function printHeader(title: string) {
  console.log('\n' + sep + '\n' + title + '\n' + sep);
}

const specs = buildSequences();

printHeader('0. 场景台账（参数锚定 src 既有数值体系；飞行/耗油/港位全部走真实引擎）');
console.log(`共同期限 D=${COMMON_DEADLINE} T；用油上限 F=${MISSION_FUEL} u（=FUEL_CAPACITY，T0 满油、任务中不补给）`);
console.log(`存放时限 sigma=${STORAGE_LIMIT} T（完工后超期未取 => 作废）；时间单位与合同 duration/轨道周期一致`);
for (const k of ['fastHeavy', 'slowLight'] as const) {
  const s = STATIONS[k];
  console.log(`${s.label}: 加工 ${s.process}T；后段实重 ${f1(s.rearMass)}t（${s.payload}）`);
}
console.log(`模具腿船重 ${f1(12 + 2.0)}t（模具 2.0t，送达即留在站）；空船 12.0t`);
console.log(`网格：APP_GRID wait 0..44 步2 × coast 18..92 步2（同 choosePlan 推荐搜索）；FINE_GRID 到滑杆范围`);
console.log('港口港位： dawn 曙光 r72/P104/捕获R4.5/V2.4；jade 翡翠 r132/P162/R5/V2.7；ember 余烬 r184/P229/R6/V2.8');

printHeader('1. 基准枚举 D=200, sigma=24, F=95：8 条停港次序的可兑现性');
const results = specs.map((spec) => searchSequence(spec, { deadline: COMMON_DEADLINE, storageLimit: STORAGE_LIMIT, fuelCap: MISSION_FUEL }));
for (const r of results) {
  const s = r.spec;
  console.log(`\n[${s.id}] ${s.assignmentLabel}`);
  console.log(`  次序: ${s.portCalls.join(' -> ')}`);
  console.log(`  角色: ${s.calls.join(' ｜ ')}`);
  console.log(`  可兑现=${r.feasible}  可行机动组合数=${r.feasibleCount}  临界期限 D_min(忽略D,守sigma)=${r.minFinalAnyDeadline === null ? '-' : f1(r.minFinalAnyDeadline)}`);
  const bt = r.bestTime;
  if (bt) {
    console.log(`  最早交付方案: T_final=${f1(bt.finalArrival)}  取件 T_pick=${f1(bt.pickup)}  完工 T_ready=${f1(bt.ready)}  模具到站/开工 T=${f1(bt.moldDock)}  存放滞留=${f1(bt.storageDwell)}T`);
    console.log(`    总耗油=${f2(bt.totalBurn)}u  到港余油=${f2(bt.fuelLeft)}u`);
    for (const st of bt.steps) {
      const p = st.eval.plan;
      console.log(`    - ${st.stage} | start=${f1(st.start)} mass=${f1(st.mass)} | wait=${p.wait} coast=${p.coast} 到=${f1(st.eval.arrival)} | 点火油耗 [${st.eval.costs.map(f2).join(', ')}] 合计=${f2(st.eval.totalCost)} | 余油=${f2(st.eval.fuelLeft)}`);
    }
    // 真实引擎回放核对
    const replay = verifyWithEngine(s, legsFromExecution(bt), 95, COMMON_DEADLINE);
    console.log(`  引擎回放核对: ${replay.verdict}`);
    for (const o of replay.outcomes) {
      console.log(`    · ${o.stage}: result=${o.result} endT=${f1(o.endTime)} 实重=${f1(o.mass)}t 余油=${f2(o.fuelLeft)} | 事件: ${o.events.map((e) => `T${f1(e.time)}:${e.label}`).join(' ; ')}`);
    }
  }
}

printHeader('2. 期限/存放时限敏感性（可行 ? 与最早交付 T）');
for (const sigma of [12, 24, 36, 48]) {
  const row: string[] = [];
  for (const spec of specs) {
    const r = searchSequence(spec, { deadline: 100000, storageLimit: sigma, fuelCap: 95 });
    row.push(`${spec.id.replace(/^(alpha|beta)-/, '').replace('-', '/')}:${r.bestTime ? f1(r.bestTime.finalArrival) : 'X'}`);
  }
  console.log(`sigma=${sigma.toString().padStart(2)}  ` + row.join('  '));
}
console.log('（单元格为该存放时限下最早可兑现交付时刻；X=无油量/时序可行解；D 放宽到 1e5）');

printHeader('3. 最快拿件画像（速度优先网格=每段 wait+coast 最小；真实引擎判定）');
for (const spec of specs.filter((s) => s.station === 'fastHeavy')) {
  for (const [gname, grid] of [['APP_GRID', APP_GRID], ['FINE_GRID', FINE_GRID]] as const) {
    const d = diagnoseFastest(spec, grid);
    console.log(`\n[${spec.id}] 网格=${gname} 理论完工 ready=${f1(d.ready)} 理论取件 T_pick=${f1(d.pickupTheory)}`);
    d.legs.forEach((l, i) => {
      console.log(`  计划段${i}: start=${f1(l.startTime)} wait=${l.plan.wait} coast=${l.plan.coast} guidedBrake=${l.plan.guidedBrake}`);
    });
    console.log(`  引擎结论: ${d.replay.verdict}`);
    for (const o of d.replay.outcomes) {
      console.log(`    · ${o.stage}: result=${o.result} endT=${f1(o.endTime)} 实重=${f1(o.mass)}t 余油=${f2(o.fuelLeft)}`);
      console.log(`      逐点火油耗=[${o.costs.map(f2).join(', ')}] 合计=${f2(o.totalCost)} 油量可行=${o.affordable}${o.shortfall ? ` 缺口=${f2(o.shortfall)}u` : ''}`);
      console.log(`      事件: ${o.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
    }
  }
}

printHeader('4. 「错过港位」复现：最快 F 直取链后段关闭交会制动（压缩剖面下相对速度超出捕获门）');
for (const spec of specs.filter((s) => s.station === 'fastHeavy' && s.detour === 'stay')) {
  const d = diagnoseFastest(spec, APP_GRID);
  const lastIdx = d.legs.length - 1;
  const replayUnguided = verifyWithEngine(spec, d.legs, 95, Number.POSITIVE_INFINITY, lastIdx);
  console.log(`\n[${spec.id}] 后段 ${spec.x}->dawn 计划 wait=${d.legs[lastIdx].plan.wait} coast=${d.legs[lastIdx].plan.coast}（unguided）`);
  for (const o of replayUnguided.outcomes) {
    console.log(`  · ${o.stage}: result=${o.result} endT=${f1(o.endTime)} 余油=${f2(o.fuelLeft)}`);
    console.log(`    事件: ${o.events.map((e) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
  }
  // 对照：同计划保持交会制动
  const replayGuided = verifyWithEngine(spec, d.legs, 95, Number.POSITIVE_INFINITY);
  const rear = replayGuided.outcomes.at(-1)!;
  console.log(`  对照(带制动): 后段 result=${rear.result} endT=${f1(rear.endTime)} 余油=${f2(rear.fuelLeft)}；事件=${rear.events.map((e) => e.label).join(';')}`);
}

printHeader('5. 补给缓解（应用内「补给」：停靠耗时 +6T、油复位 95）对绕行链的影响');
for (const r of results.filter((r) => r.spec.detour === 'detour')) {
  const bt = r.bestTime;
  if (!bt) { console.log(`[${r.spec.id}] 基准无可行解`); continue; }
  // 在 X 取件后、L3 前补给一次：L3 开始时钟 +6，油 95
  const legs: LegInput[] = legsFromExecution(bt).map((l, i) =>
    i === bt.steps.length - 1 ? { plan: l.plan, startTime: l.startTime + 6 } : l);
  const replay = verifyWithEngine(r.spec, legs, 95, COMMON_DEADLINE);
  const last = replay.outcomes.at(-1)!;
  console.log(`[${r.spec.id}] 后段前补给+6T: 最终 result=${last.result} T_end=${f1(last.endTime)}（D=${COMMON_DEADLINE}）余油=${f2(last.fuelLeft)} | ${replay.verdict}`);
}

console.log('\nDONE');
