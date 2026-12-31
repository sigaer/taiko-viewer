import type { Presentation } from "../../internal/account/presentation.ts";
import {computeChannel} from '../../infrastructure/da2/compute-channel.ts';
import { isolatedWorker } from '../../infrastructure/da2/worker-environment.ts';
import { createError } from "h3";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PublicationUnavailableError } from "../../infrastructure/taiko-publication/client.ts";
import { getTaikoPython } from "../../utils/taiko-python.ts";

const execFileAsync = promisify(execFile);
const compute = async (module: string, args: string[], failure: string, view?: Presentation) => {
  try {
    if(process.env.TAIKO_DA2_MODE !== undefined){
      const kind = module === 'taiko_bot.offline.growth_compute' ? 'growth' : 'recommendation';
      return JSON.parse((await computeChannel(kind, args, undefined, view)).toString('utf8'));
    }
    const isolated = isolatedWorker();
    const result = await execFileAsync(getTaikoPython(), ["-I", "-m", module, ...args], {
      cwd: isolated.cwd, encoding: "utf8", maxBuffer: 12 * 1024 * 1024,
      timeout: 120_000, killSignal: "SIGKILL",
      env: { ...isolated.env, TAIKO_COMPUTE_ONLY: "1" }
    });
    return JSON.parse(String(result.stdout || ""));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 75) throw new PublicationUnavailableError();
    throw createError({ statusCode: 502, statusMessage: failure });
  }
};

export const runPythonJson = (args: string[], view?: Presentation) => compute("taiko_bot.offline.recommendation_intelligence", args, "个人数据计算结果无效", view);
export const runGrowthPythonJson = (taikoId: string, dataMode: string, limit = 3, view?: Presentation) =>
  compute("taiko_bot.offline.growth_compute", ["growth", "--user", taikoId, "--data-mode", dataMode, "--limit", String(limit)], "个人成长计算结果无效", view);
