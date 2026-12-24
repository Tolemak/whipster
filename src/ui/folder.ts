export function folderName(path: string): string {
  return path.split(/[\\/]/u).findLast(Boolean) ?? "";
}
