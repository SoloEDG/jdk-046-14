import type { PortId } from '../../../shared/document';
import { HULL_MASS, cargo } from '../../cargo/model/catalog';
import { FUEL_CAPACITY } from '../../maneuvers/model/constants';

/**
 * jdk-046 / feature迭代-14：带委外组装的联程单调度场景。
 *
 * 叙事要素与本仓既有数值体系的对应（全部里程/耗油/港位仍由 maneuvers 引擎
 * 按 ports.ts 的轨道参数与 burns.ts 的质量油耗公式实算）：
 * - 母港与最终签收/委外组装地：曙光港 dawn（initialSession 的出发港，T=0、满油）。
 * - 两个可产出同规格件的供应站：翡翠站 jade、余烬港 ember（两站轨道港位不同）。
 * - 快站 F：加工 34（取 CONTRACTS 中「翡翠加急件」duration=34 的快节拍），
 *   交回「同规格组件 part(3.4t) + 随件夹具 jig(3.1t)」= 6.5t 重件；
 * - 慢站 S：加工 56（取「翡翠医疗补给」duration=56 的慢节拍），只交轻件 part=3.4t。
 * - 模具 mold(2.0t) 由船首程送达，站方收到模具才开工（开工时刻=模具交会签收时刻）。
 * - 预留产出存放时限 STORAGE_LIMIT：完工后超过该时长未取走即作废。
 * - 共同期限 COMMON_DEADLINE 与用油上限 MISSION_FUEL（= FUEL_CAPACITY 95）对所有次序相同。
 * - 中途货单复用既有合同：jade->ember 的 pwr（电芯 4.6t）、ember->dawn 的 mec（阀组 5.2t）；
 *   「交换厂址/中途货单」即下面两组 ASSIGNMENTS 把 F/S 与两条中途单配对互换。
 */

export const MOLD_MASS = cargo('mold').mass;
export const PART_MASS = cargo('part').mass;
export const JIG_MASS = cargo('jig').mass;

export const FAST_PROCESS = 34;
export const SLOW_PROCESS = 56;
export const STORAGE_LIMIT = 24;
export const COMMON_DEADLINE = 200;
export const MISSION_FUEL = FUEL_CAPACITY;
export const START_TIME = 0;

export type StationKind = 'fastHeavy' | 'slowLight';

export interface StationProfile {
  kind: StationKind;
  label: string;
  process: number;
  /** 后段（取件回母港）船总重 = 船体 + 实交载荷 */
  rearMass: number;
  payload: string;
}

export const STATIONS: Record<StationKind, StationProfile> = {
  fastHeavy: {
    kind: 'fastHeavy',
    label: '快站 · 快加工/带夹具重件',
    process: FAST_PROCESS,
    rearMass: HULL_MASS + PART_MASS + JIG_MASS, // 18.5 t
    payload: '同规格组件 3.4t + 随件夹具 3.1t = 6.5t',
  },
  slowLight: {
    kind: 'slowLight',
    label: '慢站 · 慢加工/轻件',
    process: SLOW_PROCESS,
    rearMass: HULL_MASS + PART_MASS, // 15.4 t
    payload: '同规格组件 3.4t（无夹具）',
  },
};

export interface Assignment {
  id: string;
  label: string;
  /** 快站厂址 */
  fastPort: PortId;
  /** 慢站厂址 */
  slowPort: PortId;
}

/** 分派前可交换厂址：α 为原始分派，β 为厂址互换（中途货单随之配对互换）。 */
export const ASSIGNMENTS: readonly Assignment[] = [
  { id: 'alpha', label: '原分派：快站@翡翠站 JADE，慢站@余烬港 EMBER', fastPort: 'jade', slowPort: 'ember' },
  { id: 'beta', label: '交换厂址：快站@余烬港 EMBER，慢站@翡翠站 JADE', fastPort: 'ember', slowPort: 'jade' },
];

export const HOME_PORT: PortId = 'dawn';

/** 中途货单菜单：以供应站 X 为起运港的既有合同（送另一单后必须返回 X 取预留件）。 */
export interface SideOrder {
  contractId: string;
  title: string;
  origin: PortId;
  target: PortId;
  cargoId: string;
  cargoMass: number;
  shipMass: number;
}

export function sideOrderAt(x: PortId): SideOrder | null {
  if (x === 'jade') {
    return { contractId: 'pwr', title: '边站电芯换装', origin: 'jade', target: 'ember', cargoId: 'cells', cargoMass: cargo('cells').mass, shipMass: HULL_MASS + cargo('cells').mass };
  }
  if (x === 'ember') {
    return { contractId: 'mec', title: '曙光阀组补货', origin: 'ember', target: 'dawn', cargoId: 'valves', cargoMass: cargo('valves').mass, shipMass: HULL_MASS + cargo('valves').mass };
  }
  return null;
}

export const moldLegMass = HULL_MASS + MOLD_MASS; // 14.0 t
export const emptyShipMass = HULL_MASS;            // 12.0 t

export type DetourMode = 'stay' | 'detour';

export interface SequenceSpec {
  /** 稳定标识 */
  id: string;
  assignmentId: string;
  assignmentLabel: string;
  station: StationKind;
  x: PortId;
  detour: DetourMode;
  side: SideOrder | null;
  /** 供展示的停港次序（角色化） */
  calls: string[];
  /** 机器可读的港口调用序列 */
  portCalls: PortId[];
}

export function buildSequences(): SequenceSpec[] {
  const out: SequenceSpec[] = [];
  for (const a of ASSIGNMENTS) {
    const choices: Array<{ station: StationKind; x: PortId }> = [
      { station: 'fastHeavy', x: a.fastPort },
      { station: 'slowLight', x: a.slowPort },
    ];
    for (const { station, x } of choices) {
      const st = STATIONS[station];
      const portName = (id: PortId) => id === 'dawn' ? '曙光港' : id === 'jade' ? '翡翠站' : '余烬港';
      // 直取：送模 -> 站内加工/候领 -> 取件 -> 回母港签收
      out.push({
        id: `${a.id}-${station}-stay`,
        assignmentId: a.id,
        assignmentLabel: a.label,
        station, x, detour: 'stay', side: null,
        calls: [`曙光港(起运/模具出库)`, `${portName(x)}(送模签收→开工 ${st.process}T→候领→取件)`, `曙光港(联程单组装交付·签收)`],
        portCalls: [HOME_PORT, x, HOME_PORT],
      });
      // 绕行中途单：送模 -> 中途港送另一单签收 -> 返 X 取预留件 -> 回母港
      const side = sideOrderAt(x);
      if (side) {
        out.push({
          id: `${a.id}-${station}-detour`,
          assignmentId: a.id,
          assignmentLabel: a.label,
          station, x, detour: 'detour', side,
          calls: [
            `曙光港(模具出库)`,
            `${portName(x)}(送模签收→开工)`,
            `${portName(side.target)}(送「${side.title}」·签收)`,
            `${portName(x)}(返站·候领/取预留件，存放≤${STORAGE_LIMIT}T)`,
            `曙光港(联程单组装交付·签收)`,
          ],
          portCalls: [HOME_PORT, x, side.target, x, HOME_PORT],
        });
      }
    }
  }
  return out;
}
