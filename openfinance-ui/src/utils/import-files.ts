import type { ImportSourceFile } from '@/types/import';

/** BankInbox stores a stable "Provider · YYYY-MM-DD" label. Format it only for display. */
export function formatBankBatchName(
  name: string | undefined,
  date: (value: string) => string
): string {
  return (name ?? '').replace(/ · (\d{4}-\d{2}-\d{2})$/, (_, day: string) => ' · ' + date(day));
}

export function readImportFiles(metadata?: string): ImportSourceFile[] {
  try {
    const parsed: unknown = JSON.parse(metadata || '{}');
    if (!parsed || typeof parsed !== 'object' || !('importFiles' in parsed)) return [];
    if (!Array.isArray(parsed.importFiles)) return [];
    return parsed.importFiles.filter(
      (file): file is ImportSourceFile =>
        file && typeof file.uploadId === 'string' && typeof file.fileName === 'string'
    );
  } catch {
    return [];
  }
}
