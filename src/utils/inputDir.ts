import { homedir } from "node:os";
import { isAbsolute, parse, relative, sep } from "node:path";

/** True when `target` is strictly inside `root` (both absolute). */
export const isInside = (root: string, target: string) => {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
};

/**
 * Why `dir` (absolute) is too broad or unusable as the sandbox, or undefined.
 * The file system root, the home directory and any ancestor of it would let
 * the model send dotfiles, keys and documents.
 */
export function inputDirProblem(dir: string): string | undefined {
  if (!isAbsolute(dir)) {
    return `REPLICATE_INPUT_DIR must be an absolute path (or start with ~/), got "${dir}".`;
  }
  if (dir === parse(dir).root) {
    return `REPLICATE_INPUT_DIR must not be the file system root (${dir}).`;
  }
  if (dir === homedir() || isInside(dir, homedir())) {
    return `REPLICATE_INPUT_DIR must not be the home directory or contain it (${dir}); use a dedicated folder such as ~/replicate-inputs.`;
  }
  return undefined;
}

