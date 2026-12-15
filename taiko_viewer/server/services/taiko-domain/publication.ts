import { getRuntimePaths } from "../../infrastructure/runtime-paths.ts";
import { withScoreRead, withScoreWrite, currentScoreScope, stageScoreText, removeScoreProjection, onScoreRollback, scorePublication, createScoreBackup, purgeScoreBackupArchives, clearScoreSource, verifyScoreBackup, restoreScoreBackup, publishScoreBatch } from "../../infrastructure/taiko-publication/scope.ts";

const options = (identity: string) => {
  const { userdataDir, repoRoot } = getRuntimePaths();
  return { root: userdataDir, repoRoot, identity, now: () => new Date().toISOString() };
};
export const withDomainScoreRead = <T>(identity: string, task: () => Promise<T>) => withScoreRead(options(identity), task);
export const withDomainScoreWrite = <T>(identity: string, task: () => Promise<T>) => withScoreWrite(options(identity), task);
export { currentScoreScope, stageScoreText, removeScoreProjection, onScoreRollback, scorePublication, createScoreBackup, purgeScoreBackupArchives, clearScoreSource, verifyScoreBackup, restoreScoreBackup, publishScoreBatch };

// The bridge resolves both sealed and managed current observations in PG.
// A history-only import must not claim a newer current score.
export const currentScoreUpdatedAt = (identity: string) => withDomainScoreRead(identity, async () => {
  const { reader, lease } = currentScoreScope(identity)!;
  if (!await reader.currentExists(identity)) return null;
  const { mtime } = await lease.fileTimes("current");
  return new Date(mtime * 1000).toISOString();
});
