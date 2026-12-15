import { useState } from 'react';
import { usePasskeys } from '../client/queries.js';
import { askedForPasskey } from './passkey-ask.js';
import { PasskeysDialog } from './PasskeysDialog.js';

/**
 * Asks someone who has no passkey yet to add one, once, so the next sign-in needs no email: what
 * the first owner of a site with no email set up needs most. Nothing is shown while their passkeys
 * are asked for, or when that fails.
 */
export function PasskeyAsk({ userId }: { readonly userId: string }) {
  const passkeys = usePasskeys();
  const [isClosed, setClosed] = useState(false);
  if (isClosed || !passkeys.isSuccess || passkeys.data.length > 0) return null;
  return (
    <PasskeysDialog
      isAsking
      onClose={() => {
        askedForPasskey(userId);
        setClosed(true);
      }}
    />
  );
}
