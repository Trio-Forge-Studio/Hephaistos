import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { AccountError, type AccountFailure } from "@rofoundry/contracts";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Check, Copy, LoaderCircle, RefreshCw, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Session, runtime } from "./atoms.ts";
import { useMessages } from "./i18n/runtime.ts";

export const accountAtom = runtime.atom(Session.use(({ client }) => client.accountStatus()));
const signOutAtom = runtime.fn(() => Session.use(({ client }) => client.accountSignOut()));
// One atom per attempt: unmounting the attempt interrupts the poll on the server.
const signInAttempt = () =>
  runtime
    .atom(Stream.unwrap(Session.useSync(({ client }) => client.accountSignIn())))
    .pipe(Atom.setIdleTTL(0));

const isAccountError = Schema.is(AccountError);
const reason = (cause: Cause.Cause<unknown>): AccountFailure => {
  const error = Cause.squash(cause);
  return isAccountError(error) ? error.reason : "failed";
};

export function useAccountUser() {
  const status = useAtomValue(accountAtom);
  return AsyncResult.isSuccess(status) && status.value.state === "signedIn"
    ? status.value.user
    : null;
}

export function AccountAvatar({ name, size = 28 }: { name: string | null; size?: number }) {
  const initial = name?.trim().charAt(0).toUpperCase();
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-ember font-semibold text-on-ember"
      style={{ width: size, height: size }}
    >
      {initial || <UserRound size={size * 0.55} />}
    </span>
  );
}

export function AccountSettings() {
  const t = useMessages().settings.accountPage;
  const status = useAtomValue(accountAtom);
  const refresh = useAtomRefresh(accountAtom);
  const signOut = useAtomSet(signOutAtom, { mode: "promiseExit" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AccountFailure | null>(null);

  const finish = (failure: AccountFailure | null) => {
    setAttempt(0);
    setError(failure);
    if (!failure) refresh();
  };
  const leave = async () => {
    setBusy(true);
    setError(null);
    const exit = await signOut();
    if (Exit.isFailure(exit)) setError(reason(exit.cause));
    refresh();
    setBusy(false);
  };

  const current = AsyncResult.isSuccess(status) ? status.value : undefined;
  const failure = AsyncResult.isFailure(status) ? reason(status.cause) : null;
  return (
    <div className="pref-content">
      <div className="appearance-heading">
        <h2>{t.heading}</h2>
        {failure && (
          <button className="secondary" disabled={status.waiting} onClick={refresh}>
            <RefreshCw size={14} className={status.waiting ? "animate-spin" : ""} />
            {t.checkAgain}
          </button>
        )}
      </div>
      {(error ?? failure) && (
        <p role="alert" className="mb-3 text-danger">
          {t.errors[error ?? failure ?? "failed"]}
        </p>
      )}
      {!current ? (
        !failure && (
          <p role="status" className="text-muted">
            {t.checking}
          </p>
        )
      ) : current.state === "unavailable" ? (
        <p className="text-muted">{t.errors.unavailable}</p>
      ) : current.state === "signedIn" ? (
        <div className="setting-group">
          <div className="pref-line">
            <div className="flex min-w-0 items-center gap-3">
              <AccountAvatar name={current.user.name} size={32} />
              <div className="min-w-0">
                <strong className="block truncate">{current.user.name}</strong>
                <p className="truncate text-sm text-muted">{current.user.email}</p>
              </div>
            </div>
            <button className="secondary shrink-0" disabled={busy} onClick={() => void leave()}>
              {busy && <LoaderCircle size={14} className="animate-spin" />}
              {busy ? t.signingOut : t.signOut}
            </button>
          </div>
        </div>
      ) : attempt ? (
        <SignIn key={attempt} finish={finish} />
      ) : (
        <div className="setting-group">
          <div className="pref-line">
            <p className="text-muted">{t.signedOut}</p>
            <button
              className="primary shrink-0"
              onClick={() => {
                setError(null);
                setAttempt((value) => value + 1);
              }}
            >
              {t.signIn}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function SignIn({ finish }: { finish: (failure: AccountFailure | null) => void }) {
  const t = useMessages().settings.accountPage;
  const [source] = useState(signInAttempt);
  const result = useAtomValue(source);
  const [copied, setCopied] = useState(false);
  const step = AsyncResult.isSuccess(result) ? result.value : undefined;
  const failure = AsyncResult.isFailure(result) ? reason(result.cause) : null;
  const done = step?.step === "signedIn";
  useEffect(() => {
    if (done) finish(null);
    else if (failure) finish(failure);
  }, [done, failure, finish]);

  return (
    <div className="setting-group">
      {step?.step === "code" ? (
        <>
          <div className="pref-line flex-wrap">
            <div className="min-w-0">
              <strong>{t.code}</strong>
              <span className="mt-1 block font-mono text-2xl font-semibold tracking-widest select-text">
                {step.userCode}
              </span>
            </div>
            <button className="secondary shrink-0" onClick={() => finish(null)}>
              {t.cancel}
            </button>
          </div>
          <div className="pref-line">
            <div className="min-w-0">
              <p>{step.opened ? t.opened : t.openManually}</p>
              <p className="mt-1 font-mono text-sm break-all text-muted select-text">{step.url}</p>
            </div>
            <button
              className="secondary shrink-0"
              onClick={async () => {
                await navigator.clipboard.writeText(step.url);
                setCopied(true);
              }}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
              {copied ? t.copied : t.copyLink}
            </button>
          </div>
          <p role="status" className="flex items-center gap-2 px-3 py-2 text-sm text-muted">
            <LoaderCircle size={14} className="animate-spin" />
            {t.waiting}
          </p>
        </>
      ) : (
        <p role="status" className="flex items-center gap-2 px-3 py-2 text-muted">
          <LoaderCircle size={14} className="animate-spin" />
          {t.checking}
        </p>
      )}
    </div>
  );
}
