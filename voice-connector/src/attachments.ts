import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttachmentError';
  }
}

export interface AttachmentInput {
  name: string;
  mime: string;
  data: Buffer;
}

export interface SavedAttachment {
  name: string;
  path: string;
  mime: string;
  bytes: number;
}

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.json',
  '.csv',
  '.tsv',
  '.log',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.py',
  '.rb',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.php',
  '.sh',
  '.bash',
  '.sql',
  '.toml',
  '.ini',
  '.env',
]);

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** Valida y decodifica la lista de adjuntos que llega al endpoint de voz. */
export function parseAttachments(value: unknown): AttachmentInput[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new AttachmentError('"attachments" debe ser una lista');
  if (value.length > MAX_ATTACHMENTS) {
    throw new AttachmentError(`Máximo ${MAX_ATTACHMENTS} archivos adjuntos`);
  }

  const result: AttachmentInput[] = [];
  let total = 0;

  value.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new AttachmentError(`Adjunto ${index + 1} inválido`);
    }
    const record = item as Record<string, unknown>;
    const rawName = typeof record.name === 'string' ? record.name.trim() : '';
    const name = sanitizeName(rawName);
    if (!name) throw new AttachmentError(`Adjunto ${index + 1} sin nombre válido`);

    const rawMime = typeof record.mime === 'string' ? record.mime : '';
    const mime = rawMime.toLowerCase().split(';')[0].trim();
    const ext = path.extname(name).toLowerCase();
    const isText =
      mime.startsWith('text/') ||
      ['application/json', 'application/xml', 'application/javascript', 'application/typescript'].includes(
        mime,
      ) ||
      ((!mime || mime === 'application/octet-stream') && TEXT_EXTENSIONS.has(ext));
    const isImage = IMAGE_MIMES.has(mime) || (!mime && !isText && isImageExtension(ext));

    if (!isText && !isImage) {
      throw new AttachmentError(`Tipo de archivo no permitido: ${name}`);
    }

    const rawData = typeof record.data === 'string' ? record.data : '';
    const base64 = rawData.replace(/^data:[^;]+;base64,/, '');
    if (!base64 || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
      throw new AttachmentError(`Contenido inválido en el adjunto ${name}`);
    }

    const data = Buffer.from(base64, 'base64');
    if (data.length === 0) throw new AttachmentError(`El adjunto ${name} está vacío`);
    if (data.length > MAX_ATTACHMENT_BYTES) {
      throw new AttachmentError(`El adjunto ${name} supera ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`);
    }
    total += data.length;
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new AttachmentError('Los adjuntos superan el tamaño total permitido');
    }

    result.push({ name, mime: mime || guessMime(ext, isImage), data });
  });

  return result;
}

/** Guarda los adjuntos en una carpeta por turno y devuelve sus rutas absolutas. */
export async function saveAttachments(
  baseDir: string,
  turnId: string,
  attachments: AttachmentInput[],
): Promise<SavedAttachment[]> {
  if (attachments.length === 0) return [];
  const folder = turnId.replace(/[^a-zA-Z0-9_-]/g, '') || 'turno';
  const dir = path.resolve(baseDir, folder);
  await mkdir(dir, { recursive: true });

  const saved: SavedAttachment[] = [];
  for (let i = 0; i < attachments.length; i++) {
    const attachment = attachments[i];
    const filePath = path.join(dir, `${i + 1}-${attachment.name}`);
    await writeFile(filePath, attachment.data);
    saved.push({
      name: attachment.name,
      path: filePath,
      mime: attachment.mime,
      bytes: attachment.data.length,
    });
  }
  return saved;
}

function sanitizeName(value: string): string {
  const base = path.basename(value.replace(/\\/g, '/'));
  const clean = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return clean.slice(0, 120);
}

function isImageExtension(ext: string): boolean {
  return ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext);
}

function guessMime(ext: string, isImage: boolean): string {
  if (isImage) {
    if (ext === '.png') return 'image/png';
    if (ext === '.gif') return 'image/gif';
    if (ext === '.webp') return 'image/webp';
    return 'image/jpeg';
  }
  if (ext === '.json') return 'application/json';
  return 'text/plain';
}
