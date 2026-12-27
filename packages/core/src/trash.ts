/** Something in LobstackOS's Trash. See server/src/trash.ts. */
export interface TrashItem {
  id: string;
  name: string;
  /** Where it was, whole. */
  from: string;
  kind: 'folder' | 'file';
  /** Null for a folder that was too big to add up. */
  size: number | null;
  /** ISO-8601. */
  at: string;
}
