'use client';

import { BusyButton } from './busy-button';
import { AlertIcon, LogOutIcon } from './icons';
import { useAction } from './use-action';

/**
 * Logging out, wherever the button is: the sidebar's Log out, the notice page's, and the
 * error card's when the page could not even read who is signed in.
 *
 * One action, one name: the officer's own word, "Log out", on every button.
 */
export function useSignOut(apiUrl: string): {
  pending: boolean;
  error: string | null;
  signOut: () => void;
} {
  // Pending until the sign-in page has replaced this one, not merely until the session is
  // gone: the page being left stays on screen meanwhile, and looks as if nothing happened.
  const action = useAction();

  function signOut() {
    action.run(
      () => fetch(`${apiUrl}/v1/auth/signout`, { method: 'POST', credentials: 'include' }),
      (_response, router) => {
        router.replace('/signin');
        router.refresh();
      },
    );
  }

  return { pending: action.pending, error: action.error, signOut };
}

/** The name and a Log out link, on one line: the notice page for anyone not the officer. */
export function SignOutButton({ apiUrl, name }: { apiUrl: string; name: string }) {
  const { pending, error, signOut } = useSignOut(apiUrl);

  return (
    <span className="whoami">
      {name}
      {' · '}
      <BusyButton
        type="button"
        className="link-button inline"
        busy={pending}
        busyLabel="Logging out…"
        onClick={signOut}
      >
        Log out
      </BusyButton>
      {/* Only a request that never reached the API lands here. Say so: a log-out that
          quietly did nothing leaves the register open to whoever sits down next. */}
      {error && <span role="alert"> · Log-out did not go through.</span>}
    </span>
  );
}

/** The full-width Log out button at the foot of the sidebar, and on the error card. */
export function LogOutButton({ apiUrl }: { apiUrl: string }) {
  const { pending, error, signOut } = useSignOut(apiUrl);

  return (
    <div className="logout">
      <BusyButton
        type="button"
        className="logout-button"
        busy={pending}
        busyLabel="Logging out…"
        onClick={signOut}
      >
        <LogOutIcon />
        Log out
      </BusyButton>
      {/* As above: say so when the request never reached the API. */}
      {error && (
        <p className="logout-error" role="alert">
          <AlertIcon />
          Log-out did not go through.
        </p>
      )}
    </div>
  );
}
