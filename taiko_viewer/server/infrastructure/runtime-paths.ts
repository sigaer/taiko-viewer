import { requireTarget } from './da2/connection.ts';
import { isolatedWorker } from './da2/worker-environment.ts';
import { resolve } from "node:path";

// Host configuration is shared by product adapters and storage composition.
export function getRuntimePaths() {
  if(process.env.TAIKO_DA2_MODE !== undefined) {
    requireTarget();
    const root='/nonexistent/da2';
    return {repoRoot:root,userdataDir:root+'/userdata',configPath:root+'/disabled',cacheDir:root+'/cache'};
  }
  const {TAIKO_CENTER_ROOT:repoRoot,TAIKO_USERDATA_DIR:userdataDir}=isolatedWorker().env;
  return {repoRoot,userdataDir,configPath:resolve(repoRoot,"disabled"),cacheDir:resolve(repoRoot,"cache")};
}
