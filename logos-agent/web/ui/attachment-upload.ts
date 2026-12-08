export interface UploadedAttachment { name: string; path: string; size: number; }

/** Allocate a unique project-relative upload name without truncating Unicode or extensions. */
export function attachmentTarget(file: Pick<File, "name" | "size">, id: string): UploadedAttachment {
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 64 * 1024 * 1024) throw new Error("文件须非空且不超过 64 MiB");
  if (!/^[a-zA-Z0-9-]{1,80}$/.test(id)) throw new Error("附件上传标识无效");
  const name = file.name.normalize("NFC").replace(/[\\/\u0000-\u001f\u007f]/g, "_");
  if (!name.trim() || name === "." || name === "..") throw new Error("附件文件名无效");
  if (new TextEncoder().encode(name).byteLength > 240) throw new Error("附件文件名过长，请缩短名称后重新添加（最多 240 字节）");
  return { name, path: "assets/attachments/" + id + "/" + name, size: file.size };
}
