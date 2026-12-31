/** The file name of a path, with either separator: "C:\\docs\\report.yml" or "/docs/report.yml" -> "report.yml". */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The folder of a path, with either separator: "/docs/report.yml" -> "/docs". */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i <= 0 ? path.slice(0, i + 1) : path.slice(0, i);
}

/**
 * 'rel' resolved against 'root', with "." and ".." taken out ("../shared/x.yml" from
 * the project root is the shared folder beside it); an absolute 'rel' is kept as it is.
 */
export function resolvePath(root: string, rel: string): string {
  if (/^([a-z]:)?[\\/]/i.test(rel)) return rel;
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  const lead = root.match(/^([a-z]:)?[\\/]*/i)![0];
  const parts = root.slice(lead.length).split(/[\\/]+/).filter(Boolean);
  for (const p of rel.split(/[\\/]+/)) {
    if (!p || p === ".") continue;
    if (p === "..") parts.pop(); else parts.push(p);
  }
  return lead + parts.join(sep);
}

/** Whether 'rel' (relative to a project's root, as ymprint lists it) leads out of the project */
export function outsideRoot(rel: string): boolean {
  return /^([a-z]:)?[\\/]/i.test(rel) || /^\.\.([\\/]|$)/.test(rel);
}

/** A path under 'root' ("a/b.yml" relative, with "/"), with the root's own separator. */
export function joinPath(root: string, rel: string): string {
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + rel.split("/").join(sep);
}
