import type { ActiveOrder, FlightPlan, PortId } from '../../../shared/document';
import type { Vec } from '../../../shared/geometry';
import { makeBurns, fuelFor } from '../../maneuvers/lib/burns';
import { simulateVoyage } from '../../maneuvers/model/voyage';
import { STATIONS, moldLegMass, type SequenceSpec } from '../model/scenario';

export interface PlanChoice {
  wait: number;
  coast: number;
  correction: Vec;
  guidedBrake: boolean;
}

/** 与 maneuvers choosePlan 完全一致的搜索网格（wait 0..44 步2，coast 18..92 步2）。 */
export const APP_GRID: readonly PlanChoice[] = (() => {
  const grid: PlanChoice[] = [];
  for (let wait = 0; wait <= 44; wait += 2)
    for (let coast = 18; coast <= 92; coast += 2)
      grid.push({ wait, coast, correction: { x: 0, y: 0 }, guidedBrake: true });
  return grid;
})();

/** 与 UI 滑杆范围一致的细网格（wait 0..70，coast 12..98，步1），用于最快画像。 */
export const FINE_GRID: readonly PlanChoice[] = (() => {
  const grid: PlanChoice[] = [];
  for (let wait = 0; wait <= 70; wait += 1)
    for (let coast = 12; coast <= 98; coast += 1)
      grid.push({ wait, coast, correction: { x: 0, y: 0 }, guidedBrake: true });
  return grid;
})();

export interface LegEval {
  plan: PlanChoice;
  launch: number;
  arrival: number;
  costs: number[];
  totalCost: number;
  affordable: boolean;
  fuelLeft: number;
  failBurn?: number;
  shortfall?: number;
}

function stubOrder(origin: PortId, target: PortId, deadline: number): ActiveOrder {
  return { id: 'stub', title: 'stub', origin, target, cargoIds: [], duration: deadline, reward: 0, deadline };
}

/** 用仓库真实的 makeBurns/fuelFor 逐点火核对油量（扣油顺序与 simulateVoyage 一致）。 */
export function evaluateLeg(
  origin: PortId,
  target: PortId,
  start: number,
  fuel: number,
  mass: number,
  plan: PlanChoice,
): LegEval {
  const fp: FlightPlan = { ...plan, correction: { ...plan.correction } };
  const burns = makeBurns(stubOrder(origin, target, Infinity), fp, start);
  let remaining = fuel;
  const costs: number[] = [];
  for (let i = 0; i < burns.length; i += 1) {
    const cost = fuelFor(burns[i], mass);
    costs.push(cost);
    if (cost > remaining + 1e-7) {
      return {
        plan, launch: burns[0].time, arrival: burns[0].time + plan.coast,
        costs, totalCost: costs.reduce((s, c) => s + c, 0), affordable: false,
        fuelLeft: remaining, failBurn: i, shortfall: cost - remaining,
      };
    }
    remaining = Math.max(0, remaining - cost);
  }
  return {
    plan, launch: burns[0].time, arrival: burns[0].time + plan.coast,
    costs, totalCost: costs.reduce((s, c) => s + c, 0), affordable: true, fuelLeft: remaining,
  };
}

export interface ChainStep {
  stage: string;
  from: PortId;
  to: PortId;
  start: number;
  mass: number;
  eval: LegEval;
}

export interface ChainExecution {
  specId: string;
  steps: ChainStep[];
  moldDock: number;
  workStart: number;
  ready: number;
  pickup: number;
  storageDwell: number;
  finalArrival: number;
  fuelLeft: number;
  totalBurn: number;
  planCount: number;
}

export interface SearchOptions {
  deadline: number;
  storageLimit: number;
  fuelCap: number;
  grid?: readonly PlanChoice[];
}

export interface SearchResult {
  spec: SequenceSpec;
  feasible: boolean;
  /** 可行机动组合数（枚举深度计数） */
  feasibleCount: number;
  /** 最早交付的可行执行 */
  bestTime: ChainExecution | null;
  /** 余油最多的可行执行 */
  bestFuel: ChainExecution | null;
  /** 不设期限时的最小最终时刻（临界期限 D_min） */
  minFinalAnyDeadline: number | null;
}

function makeExecution(
  spec: SequenceSpec,
  steps: ChainStep[],
  clock: { moldDock: number; ready: number; pickup: number; dwell: number },
  planCount: number,
): ChainExecution {
  const last = steps.at(-1)!;
  return {
    specId: spec.id, steps,
    moldDock: clock.moldDock, workStart: clock.moldDock, ready: clock.ready,
    pickup: clock.pickup, storageDwell: clock.dwell,
    finalArrival: last.eval.arrival, fuelLeft: last.eval.fuelLeft,
    totalBurn: steps.reduce((s, st) => s + st.eval.totalCost, 0), planCount,
  };
}

/** 对一条停港次序做 exhaustive 约束搜索：网格枚举 + 真实油耗 + 期限/存放时限核对。 */
export function searchSequence(spec: SequenceSpec, opts: SearchOptions): SearchResult {
  const grid = opts.grid ?? APP_GRID;
  const D = opts.deadline;
  const sigma = opts.storageLimit;
  const F = opts.fuelCap;
  const proc = STATIONS[spec.station].process;
  const rearMass = STATIONS[spec.station].rearMass;

  let feasibleCount = 0;
  let bestTime: ChainExecution | null = null;
  let bestFuel: ChainExecution | null = null;
  let minFinalAny: number | null = null;

  const consider = (ex: ChainExecution) => {
    feasibleCount += 1;
    if (!bestTime || ex.finalArrival < bestTime.finalArrival - 1e-9 ||
      (Math.abs(ex.finalArrival - bestTime.finalArrival) < 1e-9 && ex.fuelLeft > bestTime.fuelLeft)) {
      bestTime = ex;
    }
    if (!bestFuel || ex.fuelLeft > bestFuel.fuelLeft + 1e-9) bestFuel = ex;
    if (minFinalAny === null || ex.finalArrival < minFinalAny) minFinalAny = ex.finalArrival;
  };

  const l0List: LegEval[] = [];
  for (const plan of grid) {
    const e = evaluateLeg('dawn', spec.x, 0, F, moldLegMass, plan);
    if (e.affordable) l0List.push(e);
  }

  for (const l0 of l0List) {
    const a0 = l0.arrival;
    const ready = a0 + proc;

    if (spec.detour === 'stay') {
      const pickup = ready;
      for (const p3 of grid) {
        const e3 = evaluateLeg(spec.x, 'dawn', pickup, l0.fuelLeft, rearMass, p3);
        if (!e3.affordable) continue;
        if (e3.arrival > D + 1e-9) continue;
        const steps: ChainStep[] = [
          { stage: 'L0 送模具（模具签收→开工）', from: 'dawn', to: spec.x, start: 0, mass: moldLegMass, eval: l0 },
          { stage: 'L3 候领取件→回母港签收', from: spec.x, to: 'dawn', start: pickup, mass: rearMass, eval: e3 },
        ];
        consider(makeExecution(spec, steps, { moldDock: a0, ready, pickup, dwell: 0 }, 1));
      }
      // 临界期限（忽略 D）：仅取最早到达的 L3 且油量可行
      for (const p3 of grid) {
        const e3 = evaluateLeg(spec.x, 'dawn', ready, l0.fuelLeft, rearMass, p3);
        if (e3.affordable && (minFinalAny === null || e3.arrival < minFinalAny)) minFinalAny = e3.arrival;
      }
      continue;
    }

    const side = spec.side!;
    const l1ArrBound = ready + sigma - 18; // L2 网格最小偏移 18，保证能在存放时限内返站
    for (const p1 of grid) {
      const e1 = evaluateLeg(spec.x, side.target, a0, l0.fuelLeft, side.shipMass, p1);
      if (!e1.affordable || e1.arrival > l1ArrBound + 1e-9) continue;
      const a1 = e1.arrival;
      for (const p2 of grid) {
        const e2 = evaluateLeg(side.target, spec.x, a1, e1.fuelLeft, 12, p2);
        if (!e2.affordable) continue;
        const a2 = e2.arrival;
        if (a2 > ready + sigma + 1e-9) continue; // 超过存放时限：预留产出作废
        const pickup = Math.max(a2, ready);
        const dwell = Math.max(0, a2 - ready);
        for (const p3 of grid) {
          const e3 = evaluateLeg(spec.x, 'dawn', pickup, e2.fuelLeft, rearMass, p3);
          if (!e3.affordable) continue;
          if (e3.arrival > D + 1e-9) continue;
          const steps: ChainStep[] = [
            { stage: 'L0 送模具（模具签收→开工）', from: 'dawn', to: spec.x, start: 0, mass: moldLegMass, eval: l0 },
            { stage: 'L1 中途货单（另一单签收）', from: spec.x, to: side.target, start: a0, mass: side.shipMass, eval: e1 },
            { stage: 'L2 返 X 站（候领）', from: side.target, to: spec.x, start: a1, mass: 12, eval: e2 },
            { stage: 'L3 取预留件→回母港签收', from: spec.x, to: 'dawn', start: pickup, mass: rearMass, eval: e3 },
          ];
          consider(makeExecution(spec, steps, { moldDock: a0, ready, pickup, dwell }, 1));
        }
        for (const p3 of grid) {
          const e3 = evaluateLeg(spec.x, 'dawn', pickup, e2.fuelLeft, rearMass, p3);
          if (e3.affordable && (minFinalAny === null || e3.arrival < minFinalAny)) minFinalAny = e3.arrival;
        }
      }
    }
  }

  return { spec, feasible: bestTime !== null, feasibleCount, bestTime, bestFuel, minFinalAnyDeadline: minFinalAny };
}

export interface EngineOutcome {
  stage: string;
  result: string;
  endTime: number;
  fuelLeft: number;
  mass: number;
  plan: PlanChoice;
  costs: number[];
  totalCost: number;
  affordable: boolean;
  shortfall?: number;
  events: Array<{ time: number; kind: string; label: string }>;
}

export interface EngineReplay {
  specId: string;
  outcomes: EngineOutcome[];
  verdict: string;
}

export interface LegInput {
  plan: PlanChoice;
  /** 该段开始时钟（含站加工/候领造成的时钟跳跃） */
  startTime: number;
}

export interface LegDef {
  stage: string;
  origin: PortId;
  target: PortId;
  mass: number;
  cargoIds: string[];
  orderId: string;
}

export function legDefsFor(spec: SequenceSpec): LegDef[] {
  const profile = STATIONS[spec.station];
  const defs: LegDef[] = [
    { stage: 'L0 送模具·开工触发', origin: 'dawn', target: spec.x, mass: moldLegMass, cargoIds: ['mold'], orderId: 'JD14-MOLD' },
  ];
  if (spec.detour === 'detour') {
    const side = spec.side!;
    defs.push({ stage: 'L1 中途货单签收', origin: spec.x, target: side.target, mass: side.shipMass, cargoIds: [side.cargoId], orderId: side.contractId });
    defs.push({ stage: 'L2 空船返站候领', origin: side.target, target: spec.x, mass: 12, cargoIds: [], orderId: 'JD14-RET' });
  }
  defs.push({
    stage: 'L3 重载取件·联程单签收', origin: spec.x, target: 'dawn', mass: profile.rearMass,
    cargoIds: spec.station === 'fastHeavy' ? ['part', 'jig'] : ['part'], orderId: 'JD14-MAIN',
  });
  return defs;
}

/** 单段真实引擎回放（含捕获门提前交会的真实行为）。 */
export function simOneLeg(
  def: LegDef,
  input: LegInput,
  fuel: number,
  deadline: number,
  unguided = false,
): EngineOutcome {
  const plan: PlanChoice = unguided ? { ...input.plan, guidedBrake: false } : input.plan;
  const preEval = evaluateLeg(def.origin, def.target, input.startTime, fuel, def.mass, plan);
  const order: ActiveOrder = {
    id: def.orderId, title: def.stage, origin: def.origin, target: def.target,
    cargoIds: def.cargoIds, duration: deadline, reward: 0, deadline,
  };
  const voyage = simulateVoyage({
    id: 1, order, plan: { ...plan, correction: { ...plan.correction } },
    cargoIds: def.cargoIds, time: input.startTime, fuel,
  });
  const lastFrame = voyage.frames.at(-1)!;
  return {
    stage: def.stage, result: voyage.result, endTime: lastFrame.time, fuelLeft: lastFrame.fuel, mass: lastFrame.mass,
    plan, costs: preEval.costs, totalCost: preEval.totalCost, affordable: preEval.affordable, shortfall: preEval.shortfall,
    events: voyage.events.map((ev) => ({ time: ev.time, kind: ev.kind, label: ev.label })),
  };
}

/** 用仓库真实 simulateVoyage 按给定时刻表逐段回放，产出订单结果与事件/帧记录。 */
export function verifyWithEngine(
  spec: SequenceSpec,
  legs: LegInput[],
  startFuel = 95,
  deadline = 200,
  unguidedStage?: number,
): EngineReplay {
  const defs = legDefsFor(spec);
  let fuel = startFuel;
  const outcomes: EngineOutcome[] = [];
  let verdict = '全部段次交会成功并签收';

  defs.forEach((def, i) => {
    const input = legs[i] ?? { plan: APP_GRID[0], startTime: 0 };
    const o = simOneLeg(def, input, fuel, deadline, i === unguidedStage);
    outcomes.push(o);
    fuel = o.fuelLeft;
    if (o.result !== 'delivered' && verdict.startsWith('全部')) verdict = `${def.stage} → ${o.result}`;
  });

  return { specId: spec.id, outcomes, verdict };
}

export interface EngineChain {
  specId: string;
  legs: LegInput[];
  outcomes: EngineOutcome[];
  moldDock: number;
  ready: number;
  pickup: number;
  storageDwell: number;
  finalArrival: number;
  fuelLeft: number;
}

export interface EngineSearchResult {
  spec: SequenceSpec;
  feasible: boolean;
  explored: number;
  chainCount: number;
  bestTime: EngineChain | null;
  bestFuel: EngineChain | null;
  dMin: number | null;
}

/**
 * 引擎驱动的 exhaustive DFS：每段用真实 simulateVoyage 判定（含捕获门提前 docking、
 * 点火失败、错过交会），时钟跳跃按生产/候领时刻表显式接入，油量跨段结转。
 */
export function searchWithEngine(spec: SequenceSpec, opts: SearchOptions): EngineSearchResult {
  const grid = opts.grid ?? APP_GRID;
  const D = opts.deadline;
  const sigma = opts.storageLimit;
  const F = opts.fuelCap;
  const proc = STATIONS[spec.station].process;
  const defs = legDefsFor(spec);
  const isDetour = spec.detour === 'detour';

  let explored = 0;
  const chains: EngineChain[] = [];
  const NODE_BUDGET = 4_000_000;

  const makeChain = (legs: LegInput[], outcomes: EngineOutcome[], clock: { moldDock: number; ready: number; pickup: number; dwell: number }): EngineChain => ({
    specId: spec.id, legs, outcomes,
    moldDock: clock.moldDock, ready: clock.ready, pickup: clock.pickup, storageDwell: clock.dwell,
    finalArrival: outcomes.at(-1)!.endTime, fuelLeft: outcomes.at(-1)!.fuelLeft,
  });

  // 递归到第 stage 段；fuel 为当前余油；startTime 为本段开始时钟；
  // clock 携带模具到站/完工/取件信息。
  const recurse = (
    stage: number,
    fuel: number,
    startTime: number,
    legs: LegInput[],
    outcomes: EngineOutcome[],
    clock: { moldDock: number; ready: number; pickup: number; dwell: number } | null,
  ): void => {
    if (explored > NODE_BUDGET) return;
    const def = defs[stage];
    for (const plan of grid) {
      explored += 1;
      if (explored > NODE_BUDGET) return;
      // 仅转移点火都付不起时，引擎必在点火处失败，跳过模拟
      const launchCost = fuelFor(makeBurns(stubOrder(def.origin, def.target, Infinity), { ...plan, correction: { ...plan.correction } }, startTime)[0], def.mass);
      if (launchCost > fuel + 1e-7) continue;
      const input: LegInput = { plan, startTime };
      const o = simOneLeg(def, input, fuel, Number.POSITIVE_INFINITY);
      if (o.result !== 'delivered') continue;
      const nextFuel = o.fuelLeft;
      const nextLegs = [...legs, input];
      const nextOutcomes = [...outcomes, o];

      if (stage === 0) {
        const moldDock = o.endTime;
        const ready = moldDock + proc;
        const nextClock = { moldDock, ready, pickup: ready, dwell: 0 };
        if (!isDetour) {
          // 下一段即 L3，开始于完工时刻
          recurse(1, nextFuel, ready, nextLegs, nextOutcomes, nextClock);
        } else {
          // L1 中途单：模具签收后立即出发（计划 wait 内可候）
          recurse(1, nextFuel, moldDock, nextLegs, nextOutcomes, nextClock);
        }
        continue;
      }

      if (isDetour && stage === 1) {
        // L1 完成 -> L2 从其中途港开始
        recurse(2, nextFuel, o.endTime, nextLegs, nextOutcomes, clock);
        continue;
      }

      if (isDetour && stage === 2) {
        // L2 返 X 完成：计算取件时刻与存放约束
        const ready = clock!.ready;
        const a2 = o.endTime;
        const pickup = Math.max(a2, ready);
        const dwell = Math.max(0, a2 - ready);
        if (pickup > ready + sigma + 1e-9) continue; // 超存放时限，作废
        const nextClock = { ...clock!, pickup, dwell };
        recurse(3, nextFuel, pickup, nextLegs, nextOutcomes, nextClock);
        continue;
      }

      // 末段 L3 完成：收集完整链，最优解在 DFS 结束后归约（避免闭包累加的窄化问题）
      const chainClock = clock ?? { moldDock: 0, ready: 0, pickup: startTime, dwell: 0 };
      chains.push(makeChain(nextLegs, nextOutcomes, chainClock));
    }
  };

  recurse(0, F, 0, [], [], null);

  let bestTime: EngineChain | null = null;
  let bestFuel: EngineChain | null = null;
  let dMin: number | null = null;
  for (const chain of chains) {
    if (!bestTime || chain.finalArrival < bestTime.finalArrival - 1e-9 ||
      (Math.abs(chain.finalArrival - bestTime.finalArrival) < 1e-9 && chain.fuelLeft > bestTime.fuelLeft)) bestTime = chain;
    if (!bestFuel || chain.fuelLeft > bestFuel.fuelLeft + 1e-9) bestFuel = chain;
    if (dMin === null || chain.finalArrival < dMin) dMin = chain.finalArrival;
  }
  const feasibleInD = bestTime !== null && bestTime.finalArrival <= D + 1e-9;
  return { spec, feasible: feasibleInD, explored, chainCount: chains.length, bestTime: feasibleInD ? bestTime : null, bestFuel, dMin };
}

/** 速度优先：在网格内取最早到达（同刻取油耗更低）的计划。 */
export function fastestPlanChoice(
  origin: PortId,
  target: PortId,
  start: number,
  mass: number,
  grid: readonly PlanChoice[],
): PlanChoice {
  let best = grid[0];
  let bestKey = Infinity;
  for (const plan of grid) {
    const e = evaluateLeg(origin, target, start, Infinity, mass, plan);
    const key = (start + plan.wait + plan.coast) * 1e6 + e.totalCost;
    if (key < bestKey) { bestKey = key; best = plan; }
  }
  return best;
}

export interface FastestDiagnosis {
  replay: EngineReplay;
  legs: LegInput[];
  pickupTheory: number;
  ready: number;
}

/** 速度优先画像：每段取网格内最早到达计划，按理论时刻表交真实引擎定位失败段。 */
export function diagnoseFastest(spec: SequenceSpec, grid: readonly PlanChoice[] = APP_GRID): FastestDiagnosis {
  const profile = STATIONS[spec.station];
  const proc = profile.process;

  const legs: LegInput[] = [];
  const p0 = fastestPlanChoice('dawn', spec.x, 0, moldLegMass, grid);
  legs.push({ plan: p0, startTime: 0 });
  const a0 = p0.wait + p0.coast;
  const ready = a0 + proc;
  let pickup = ready;
  if (spec.detour === 'detour') {
    const side = spec.side!;
    const p1 = fastestPlanChoice(spec.x, side.target, a0, side.shipMass, grid);
    legs.push({ plan: p1, startTime: a0 });
    const a1 = a0 + p1.wait + p1.coast;
    const p2 = fastestPlanChoice(side.target, spec.x, a1, 12, grid);
    legs.push({ plan: p2, startTime: a1 });
    const a2 = a1 + p2.wait + p2.coast;
    pickup = Math.max(a2, ready);
  }
  const p3 = fastestPlanChoice(spec.x, 'dawn', pickup, profile.rearMass, grid);
  legs.push({ plan: p3, startTime: pickup });
  const replay = verifyWithEngine(spec, legs, 95, Number.POSITIVE_INFINITY);
  return { replay, legs, pickupTheory: pickup, ready };
}

/** 由一条最优执行构造引擎回放输入（计划与时刻表均来自枚举结果）。 */
export function legsFromExecution(ex: ChainExecution): LegInput[] {
  return ex.steps.map((st) => ({ plan: st.eval.plan, startTime: st.start }));
}
