import type { Artifact } from '@harness/core';
import type { useActions } from '../../../state/app.js';
import { attachmentBytes } from '../../../lib/attachmentUrl.js';
import { filesChanged } from '../../filesAt.js';
import { openFile } from '../../openFile.js';
import { nameOf } from './look.js';
import { problem, putFile } from './work.js';

/** Something the app keeps, as a file of the person's own in a folder of theirs. */
export async function saveKept(actions: ReturnType<typeof useActions>, a: Pick<Artifact, 'sha256' | 'name'>, folder: string, folderName = nameOf(folder)): Promise<string | null> {
  try {
    const path = await putFile(actions, folder, a.name, new Blob([(await attachmentBytes(a.sha256)) as BlobPart]));
    filesChanged();
    actions.store.toast('info', `${nameOf(path)} saved in ${folderName}`, { label: 'Open', run: () => openFile(path) });
    return path;
  } catch (err) {
    problem(actions, err);
    return null;
  }
}
