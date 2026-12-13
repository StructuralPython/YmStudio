/** The file name of a path, with either separator: "C:\\docs\\report.yml" or "/docs/report.yml" -> "report.yml". */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The folder of a path, with either separator: "/docs/report.yml" -> "/docs". */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i <= 0 ? path.slice(0, i + 1) : path.slice(0, i);
}

/** A path under 'root' ("a/b.yml" relative, with "/"), with the root's own separator. */
export function joinPath(root: string, rel: string): string {
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + rel.split("/").join(sep);
}
