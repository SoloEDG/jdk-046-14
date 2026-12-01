import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Route, ScanSearch } from 'lucide-react';
import type { PortId } from '../../../shared/document';
import {
  ASSIGNMENTS,
  COMMON_DEADLINE,
  MISSION_FUEL,
  STORAGE_LIMIT,
  STATIONS,
  buildSequences,
  type SequenceSpec,
} from '../model/scenario';
import { searchSequence, searchWithEngine, type EngineSearchResult } from '../lib/solve';

const PORT_NAME: Record<PortId, string> = { dawn: '曙光港', jade: '翡翠站', ember: '余烬港' };
const t1 = (n: number) => n.toFixed(0);

interface Row {
  spec: SequenceSpec;
  analyticFeasible: boolean;
  analyticFinal: number | null;
}

/**
 * 联程单（jdk-046 迭代14）调度面板：
 * 列出分派前可交换厂址/中途货单后的全部停港次序；规划层用网格枚举即时核算，
 * 直取次序再用仓库真实 simulateVoyage 做引擎回放核验（捕获门/点火/签收）。
 */
export function ConnectPanel() {
  const rows = useMemo<Row[]>(() => buildSequences().map((spec) => {
    const r = searchSequence(spec, {
      deadline: COMMON_DEADLINE, storageLimit: STORAGE_LIMIT, fuelCap: MISSION_FUEL,
    });
    return { spec, analyticFeasible: r.feasible, analyticFinal: r.bestTime?.finalArrival ?? null };
  }), []);

  const [engine, setEngine] = useState<Record<string, EngineSearchResult>>({});
  const [running, setRunning] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stay = rows.filter((row) => row.spec.detour === 'stay');
      for (const row of stay) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (cancelled) return;
        const result = searchWithEngine(row.spec, {
          deadline: COMMON_DEADLINE, storageLimit: STORAGE_LIMIT, fuelCap: MISSION_FUEL,
        });
        if (!cancelled) setEngine((prev) => ({ ...prev, [row.spec.id]: result }));
      }
      if (!cancelled) setRunning(false);
    })();
    return () => { cancelled = true; };
  }, [rows]);

  return (
    <section className="panel connect-panel" aria-label="联程单停港次序">
      <div className="panel-head">
        <h2><Route size={16} /> 联程调度 · 委外组装</h2>
        <span className="meta">D={COMMON_DEADLINE}T · 油 {MISSION_FUEL}u · 存放 {STORAGE_LIMIT}T</span>
      </div>
      <div className="panel-body">
        <p className="connect-ledger">
          两站产同规格件：<b className="rose-text">快站 {STATIONS.fastHeavy.process}T 交 {STATIONS.fastHeavy.rearMass.toFixed(1)}t 带夹具重件</b>；
          <b className="mint"> 慢站 {STATIONS.slowLight.process}T 交 {STATIONS.slowLight.rearMass.toFixed(1)}t 轻件</b>。
          模具送达后开工；预留产出超 {STORAGE_LIMIT}T 作废。厂址与中途货单可在分派前互换（{ASSIGNMENTS.length} 种分派 × 站型 × 是否绕行）。
        </p>
        <div className="connect-rows">
          {rows.map(({ spec, analyticFeasible, analyticFinal }) => {
            const er = engine[spec.id];
            const engBest = er?.bestTime ?? null;
            const isDetour = spec.detour === 'detour';
            return (
              <div key={spec.id} className={'connect-row ' + (engBest || (isDetour ? false : analyticFeasible) ? 'ok' : 'bad')}>
                <div className="connect-route">
                  <span className="connect-id">{spec.id.replace(/^(alpha|beta)-/, '')}</span>
                  <span className="connect-calls">{spec.portCalls.map((p, i) => (
                    <span key={i}>{i > 0 && <i className="connect-arrow">→</i>}{PORT_NAME[p]}</span>
                  ))}</span>
                </div>
                <div className="connect-status">
                  {isDetour ? (
                    <span className="connect-badge bad"><AlertTriangle size={13} />严格满油不补给：后段油竭</span>
                  ) : engBest ? (
                    <span className="connect-badge ok"><CheckCircle2 size={13} />引擎签收 T{t1(engBest.finalArrival)}（取件 T{t1(engBest.pickup)}，余油 {engBest.fuelLeft.toFixed(1)}）</span>
                  ) : running ? (
                    <span className="connect-badge pending"><ScanSearch size={13} />引擎回放核验中…</span>
                  ) : (
                    <span className="connect-badge bad"><AlertTriangle size={13} />期限内不可兑现{analyticFinal ? `（临界 T${t1(analyticFinal)}）` : ''}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <p className="connect-note">
          最快拿件（快站@翡翠、直取）压缩模具窗至 T20 到站时仅剩 5.1u，T54 后段 18.5t 重载 874 套计划全部点火失败；
          可兑现边界为模具 T30 到站、T64 取件、T90 签收（余油 0.07u）。绕行中途单在 X 港补给（+6T、油复位）后可于 T174–188 签收。
        </p>
      </div>
    </section>
  );
}
