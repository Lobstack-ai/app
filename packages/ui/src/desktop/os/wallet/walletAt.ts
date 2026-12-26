import { useSyncExternalStore } from 'react';
import { goApp } from '../../goApp.js';

/** Which of Wallet's pages is open: asked for from an agent's page, or from the Store. */
export type WalletPage = 'home' | 'approved' | 'cards' | 'activity' | { botId: string };
let at: { page: WalletPage; seq: number } = { page: 'home', seq: 0 };
const heard = new Set<() => void>();
export const walletAt = {
  open: (page: WalletPage): void => {
    at = { page, seq: at.seq + 1 };
    heard.forEach((h) => h());
    goApp('wallet');
  },
  set: (page: WalletPage): void => {
    at = { page, seq: at.seq + 1 };
    heard.forEach((h) => h());
  },
};
export const useWalletAt = (): typeof at =>
  useSyncExternalStore(
    (h) => {
      heard.add(h);
      return () => heard.delete(h);
    },
    () => at,
  );
