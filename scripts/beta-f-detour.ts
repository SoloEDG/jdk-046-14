/* beta-F-detour（快站@余烬、中途单 ember->dawn->ember 返站）补给缓解的构造性复核。 */
import { buildSequences } from '../src/features/connect/model/scenario';
import { APP_GRID, simOneLeg, legDefsFor } from '../src/features/connect/lib/solve';

const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const f2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const spec = buildSequences().find((s) => s.id === 'beta-fastHeavy-detour')!;
const defs = legDefsFor(spec); // L0 dawn->ember(mold) L1 ember->dawn(mec) L2 dawn->ember(empty) L3 ember->dawn(heavy)
const ordered = [...APP_GRID].sort((a, b) => (a.wait + a.coast) - (b.wait + b.coast) || a.coast - b.coast);

let found: any = null;
outer: for (const p0 of APP_GRID) {
  const o0 = simOneLeg(defs[0], { plan: p0, startTime: 0 }, 95, Infinity);
  if (o0.result !== 'delivered') continue;
  const ready = o0.endTime + 34;
  for (const p1 of ordered) {
    const o1 = simOneLeg(defs[1], { plan: p1, startTime: o0.endTime }, o0.fuelLeft, Infinity);
    if (o1.result !== 'delivered') continue;
    for (const p2 of ordered) {
      const o2 = simOneLeg(defs[2], { plan: p2, startTime: o1.endTime }, o1.fuelLeft, Infinity);
      if (o2.result !== 'delivered') continue;
      const pickup = Math.max(o2.endTime, ready);
      const dwell = Math.max(0, o2.endTime - ready);
      if (pickup > ready + 24 + 1e-9) continue;
      // X=ember 港补给 +6T、油复位 95，再跑 L3
      for (const p3 of ordered) {
        const o3 = simOneLeg(defs[3], { plan: p3, startTime: pickup + 6 }, 95, 200);
        if (o3.result === 'delivered' && o3.endTime <= 200 + 1e-9) {
          found = { p0, o0, p1, o1, p2, o2, ready, pickup, dwell, p3, o3 };
          break outer;
        }
      }
    }
  }
}
if (found) {
  const g = found;
  console.log('BETA_F_DETOUR_REFUEL_RESCUED');
  console.log(`L0 w${g.p0.wait}/c${g.p0.coast}: T=${f1(g.o0.endTime)} 油=${f2(g.o0.fuelLeft)}`);
  console.log(`L1 w${g.p1.wait}/c${g.p1.coast}: T=${f1(g.o1.endTime)} 油=${f2(g.o1.fuelLeft)} | ${g.o1.events.map((e: any) => `${f1(e.time)}:${e.label}`).join(';')}`);
  console.log(`L2 w${g.p2.wait}/c${g.p2.coast}: T=${f1(g.o2.endTime)} 油=${f2(g.o2.fuelLeft)} | ${g.o2.events.map((e: any) => `${f1(e.time)}:${e.label}`).join(';')}`);
  console.log(`ready=T${f1(g.ready)} pickup=T${f1(g.pickup)} dwell=${f1(g.dwell)} -> 补给后 L3 start=T${f1(g.pickup + 6)}`);
  console.log(`L3 w${g.p3.wait}/c${g.p3.coast}: T_final=${f1(g.o3.endTime)} 油=${f2(g.o3.fuelLeft)} | ${g.o3.events.map((e: any) => `T${f1(e.time)}[${e.kind}]${e.label}`).join(' ; ')}`);
} else {
  console.log('BETA_F_DETOUR_REFUEL_NONE_WITHIN_D200');
}
