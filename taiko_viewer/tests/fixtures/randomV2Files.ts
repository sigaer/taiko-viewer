import { constants } from "node:fs";
import { open, lstat } from "node:fs/promises";
import { join } from "node:path";
import { digest, parseRandomV2 } from "../../server/services/content/randomV2Files.ts";

const files = ["manifest.json", "summary.csv", "skipped.csv"] as const;
function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw Error(message);
}

async function load(dir: string) {
  const [manifest, summary, skipped] = await Promise.all(files.map(async name => {
    const fd = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await fd.stat();
      check(info.isFile() && (name !== "manifest.json" || info.size < 8 * 1024 * 1024), "invalid_dataset_file");
      return await fd.readFile();
    } finally {
      await fd.close();
    }
  }));
  return parseRandomV2(manifest.toString("utf8"), name => name === "summary.csv" ? summary : skipped);
}

export async function fileRevision(paths: string[]) {
  return JSON.stringify(
    await Promise.all(
      paths.map(async (path) => {
        const s = await lstat(path, { bigint: true });
        check(s.isFile(), "invalid_dataset_file");
        // On coarse-clock filesystems an in-place rewrite can retain all stat fields.
        // Tiny manifests and skip lists are cheap to fingerprint directly.
        let signature = "";
        if (s.size <= 4096) {
          const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            signature = digest(await fd.readFile());
          } finally {
            await fd.close();
          }
        }
        return [path, s.ino, s.size, s.ctimeNs, s.mtimeNs, signature].map(String);
      }),
    ),
  );
}
let cache: { key: string; result: ReturnType<typeof load> } | undefined;
export async function readRandomV2Files(dir: string) {
  const paths = files.map((name) => join(dir, name));
  const key = await fileRevision(paths);
  if (cache?.key !== key) {
    const result = load(dir).then(async (dataset) => {
      check((await fileRevision(paths)) === key, "dataset_changed");
      return dataset;
    });
    cache = { key, result };
  }
  return cache.result;
}
