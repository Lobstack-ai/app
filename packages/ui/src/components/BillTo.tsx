import { useEffect, useState } from 'react';
import { useActions } from '../state/app.js';

/**
 * The clients runs have already been billed to, as suggestions for a "Bill
 * to" box: typing "acme" when last month said "Acme" would still be one client
 * in the totals, but picking the same spelling keeps every list tidy.
 */
export function BillToSuggestions({ id }: { id: string }): JSX.Element {
  const actions = useActions();
  const [clients, setClients] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void actions.ask('runs.ledger', { limit: 1 }).then((got) => {
      if (live && got) setClients(got.clients);
    });
    return () => {
      live = false;
    };
  }, [actions]);
  return (
    <datalist id={id}>
      {clients.map((c) => (
        <option key={c} value={c} />
      ))}
    </datalist>
  );
}
