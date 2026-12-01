# JDK-046 迭代14 求解脚本

这些脚本直接复用 `src/` 下的真实引擎（`maneuvers` 点火/油耗/仿真、`orbits` 港位、`orders` 结算），
用 esbuild 打包后以 Node 运行（依赖已 `npm ci`）。所有输出已归档到 `reports/`。

| 脚本 | 作用 | 对应报告 |
|---|---|---|
| `solve-jdk046.ts` | 总报告：台账、8 条次序规划层枚举、最优链引擎回放、速度优先画像（APP/FINE 网格）、港位复现、补给初查 | `reports/full-report.txt` |
| `engine-search.ts` | 引擎驱动 DFS 权威枚举 4 条直取次序（含捕获门提前交会）+ 最快 F 链失败边界扫描 | `reports/engine-search.txt` |
| `pickup-scan.ts` | 每条直取链的最小可兑现取件时刻扫描（逐模具窗 × 874 后段计划） | `reports/pickup-boundary.txt` |
| `detour-check.ts` | 4 条绕行链近失枚举 + 引擎复核、补给前后对比、未制动港位捕获门距离/相对速测量 | `reports/detour-nearmiss-and-slot.txt` |
| `refuel-check.ts` | 3 条代表性绕行链「返回 X 补给（+6T、油复位 95）」的正确复核 | `reports/refuel-rescue.txt` |
| `beta-f-detour.ts` | 最紧的 β-F 余烬绕行链补给救援构造搜索 | `reports/beta-f-detour-refuel.txt` |
| `ssr-smoke.tsx` | 用 react-dom/server 渲染整个 App，验证新面板与全树无渲染期错误 | 终端输出 `SSR_OK … connectRows=8/8` |

通用运行方式（以 engine-search 为例）：

```sh
npx esbuild scripts/engine-search.ts --bundle --platform=node --format=esm --jsx=automatic \
  --outfile=/tmp/jdk046-engine.mjs && node /tmp/jdk046-engine.mjs
```

`ssr-smoke.tsx` 需用 `--format=cjs` 输出 `.cjs`（React DOM Server 在 ESM 包下的 builtin require 限制）。

改场景参数：编辑 `src/features/connect/model/scenario.ts`（`COMMON_DEADLINE`、`STORAGE_LIMIT`、
`STATIONS` 加工时长/质量、`ASSIGNMENTS` 厂址），或在脚本里改 `searchSequence/searchWithEngine` 的
`deadline/storageLimit/fuelCap/grid`。
