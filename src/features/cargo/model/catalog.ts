export const HOLD_LIMIT = 9;
export const HULL_MASS = 12;

export const CARGO = [
  { id: 'medicine', name: '冷链医药', mass: 3.4, code: 'MED', color: 'mint' },
  { id: 'cells', name: '聚变电芯', mass: 4.6, code: 'PWR', color: 'amber' },
  { id: 'samples', name: '矿物样本', mass: 3.1, code: 'GEO', color: 'blue' },
  { id: 'valves', name: '耐压阀组', mass: 5.2, code: 'MEC', color: 'rose' },
  // 联程单（jdk-046 迭代14）台账：模具随船送达两站之一，同规格件与随件夹具
  { id: 'mold', name: '成形模具', mass: 2.0, code: 'MOLD', color: 'amber' },
  { id: 'part', name: '同规格组件', mass: 3.4, code: 'PCB', color: 'mint' },
  { id: 'jig', name: '随件夹具', mass: 3.1, code: 'JIG', color: 'rose' },
] as const;

export const cargo = (id: string) => CARGO.find(item => item.id === id)!;
