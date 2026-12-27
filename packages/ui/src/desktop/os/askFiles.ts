import type { Picked } from './MailCompose.js';

/** Stands in until the desktop's own file picker (os/files/Pick.tsx) is merged. Null: use the browser's. */
export const askFiles = async (_o: { title: string; ok?: string; sub?: string }): Promise<Picked[] | null> => null;
export const askFolder = async (_o: { title: string; ok?: string; from?: string | undefined }): Promise<string | null> => null;
