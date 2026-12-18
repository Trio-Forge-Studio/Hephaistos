import { revalidateLogic, useForm, useSelector } from "@tanstack/react-form";
import {
  CircleAlertIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderCircleIcon,
  LockKeyholeIcon,
  MailIcon,
  UserRoundIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { auth, connectionError, errorMessage, verificationURL } from "@/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Turnstile } from "@/Turnstile";

type Status =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "challenge-error"; message: string }
  | { kind: "error"; message: string }
  | { kind: "done" };

export function Alert({ children, focus = true }: { children: ReactNode; focus?: boolean }) {
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (focus) alert.current?.focus();
  }, [focus]);
  return (
    <p
      className="flex items-start gap-2.5 rounded-lg border border-destructive/25 bg-destructive/10 p-3 text-destructive"
      role="alert"
      tabIndex={-1}
      ref={alert}
    >
      <CircleAlertIcon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      {children}
    </p>
  );
}

type Submission<Values> = {
  defaultValues: Values;
  action: (
    values: Values,
    options: { headers: Record<string, string> },
  ) => Promise<{ code?: string | undefined; message?: string | undefined } | null>;
};

function useAuthForm<Values>({ defaultValues, action }: Submission<Values>) {
  const element = useRef<HTMLFormElement>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [token, setToken] = useState<string>();
  const form = useForm({
    defaultValues,
    onSubmitMeta: token,
    validationLogic: revalidateLogic(),
    onSubmitInvalid: () => {
      requestAnimationFrame(() =>
        element.current?.querySelector<HTMLElement>('[role="alert"]')?.focus(),
      );
    },
    onSubmit: async ({ value, formApi, meta: captchaToken }) => {
      setStatus({ kind: "idle" });
      setToken(undefined);
      try {
        const error = await action(value, {
          headers: captchaToken ? { "x-captcha-response": captchaToken } : {},
        });
        if (error) {
          setStatus({ kind: "error", message: errorMessage(error) });
        } else {
          formApi.reset();
          setStatus({ kind: "done" });
        }
      } catch {
        setStatus({ kind: "error", message: connectionError });
      }
    },
  });
  return { form, element, status, setStatus, token, setToken };
}

export function AuthForm<Values>({
  children,
  submit,
  done,
  secondary = false,
  captcha,
  ...submission
}: Submission<Values> & {
  children?: (Field: ReturnType<typeof useAuthForm<Values>>["form"]["Field"]) => ReactNode;
  submit: ReactNode;
  done?: ReactNode;
  secondary?: boolean;
  captcha?: "on-mount" | "on-submit";
}) {
  const { form, element, status, setStatus, token, setToken } = useAuthForm(submission);
  const pending = useSelector(form.store, (state) => state.isSubmitting);
  const active = !pending && (captcha === "on-mount" || status.kind === "checking");
  const waiting = active && !token;
  const checking = waiting && status.kind !== "challenge-error";
  return (
    <form
      ref={element}
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (form.state.isSubmitting || waiting) return;
        if (captcha === "on-submit") setStatus({ kind: "checking" });
        else void form.handleSubmit();
      }}
    >
      <fieldset
        className={cn("grid min-w-0", captcha === "on-submit" ? "gap-2" : "gap-5")}
        disabled={pending}
      >
        {children?.(form.Field)}
        {captcha && (
          <Turnstile
            active={active}
            onSuccess={(response) => {
              if (captcha === "on-submit") {
                if (!form.state.isSubmitting) void form.handleSubmit(response);
                return;
              }
              setToken(response);
              if (status.kind === "challenge-error") setStatus({ kind: "idle" });
            }}
            onError={(reason) => {
              const messages = {
                expired: "The security check expired. Please try again.",
                failed: "The security check failed. Please try again.",
                unavailable:
                  captcha === "on-submit"
                    ? "Could not load the security check. Try resending the email."
                    : "Could not load the security check. Refresh the page to try again.",
              };
              setToken(undefined);
              setStatus({ kind: "challenge-error", message: messages[reason] });
            }}
          />
        )}
        <Button
          variant={secondary ? "secondary" : "default"}
          className={cn("min-h-12 rounded-[0.6rem]", !captcha && "not-first:mt-3")}
          type="submit"
          disabled={waiting}
          aria-busy={pending || checking}
        >
          {checking && (
            <LoaderCircleIcon
              className="motion-safe:animate-spin"
              aria-label="Security check in progress"
            />
          )}
          {pending ? "Please wait…" : submit}
        </Button>
      </fieldset>
      {(status.kind === "error" || status.kind === "challenge-error") && (
        <Alert>{status.message}</Alert>
      )}
      {status.kind === "done" && done && <p role="status">{done}</p>}
    </form>
  );
}

type TextField = {
  name: string;
  state: { value: string; meta: { errors: readonly unknown[] } };
  handleChange: (value: string) => void;
  handleBlur: () => void;
};

function Field({
  field,
  label,
  icon: Icon,
  recovery,
  children,
  ...props
}: ComponentProps<typeof Input> & {
  field: TextField;
  label: string;
  icon: LucideIcon;
  recovery?: boolean;
}) {
  const id = useId();
  const error = field.state.meta.errors[0];
  return (
    <div className="grid grid-cols-[1fr_auto] items-baseline gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative col-span-full flex min-w-0 items-center">
        <Icon
          className="pointer-events-none absolute left-4 size-[1.125rem] text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          id={id}
          name={field.name}
          value={field.state.value}
          onChange={(event) => field.handleChange(event.target.value)}
          onBlur={field.handleBlur}
          aria-invalid={Boolean(error)}
          aria-errormessage={error ? id + "-error" : undefined}
          aria-describedby={props.minLength ? id + "-hint" : undefined}
          className={cn(
            "h-[3.125rem] rounded-[0.6rem] pl-11 placeholder:text-[#92918c] hover:border-white/30",
            "focus:border-ring focus:ring-3 focus:ring-primary/15 focus:outline-hidden motion-safe:transition-colors",
            children && "pr-12",
          )}
          required
          {...props}
        />
        {children}
      </div>
      {props.minLength && (
        <span id={id + "-hint"} className="col-start-2 row-start-1 text-sm text-muted-foreground">
          At least {props.minLength} characters
        </span>
      )}
      {recovery && (
        <a
          className="col-start-2 row-start-1 text-sm font-medium text-primary hover:underline"
          href="/forgot-password"
        >
          Forgot password?
        </a>
      )}
      {typeof error === "string" && (
        <div className="col-span-full" id={id + "-error"}>
          <Alert focus={false}>{error}</Alert>
        </div>
      )}
    </div>
  );
}

export function Name({ field }: { field: TextField }) {
  return (
    <Field
      label="Name"
      icon={UserRoundIcon}
      field={field}
      autoComplete="name"
      placeholder="Your name"
      pattern=".*\S.*"
    />
  );
}

export function Email({ field }: { field: TextField }) {
  return (
    <Field
      label="Email"
      icon={MailIcon}
      type="email"
      field={field}
      autoComplete="email"
      placeholder="you@example.com"
    />
  );
}

const passwordPlaceholders = {
  currentPassword: "Enter your password",
  password: "Create a password",
  confirm: "Repeat your password",
};

export function Password({
  label = "Password",
  field,
  recovery = false,
}: {
  label?: string;
  field: TextField & { name: keyof typeof passwordPlaceholders };
  recovery?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const { name } = field;
  const Icon = visible ? EyeOffIcon : EyeIcon;
  const description = name === "confirm" ? "password confirmation" : label.toLowerCase();
  return (
    <Field
      label={label}
      icon={LockKeyholeIcon}
      recovery={recovery}
      type={visible ? "text" : "password"}
      field={field}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      autoComplete={name === "currentPassword" ? "current-password" : "new-password"}
      minLength={name === "password" ? 8 : undefined}
      maxLength={name === "confirm" ? undefined : 128}
      placeholder={passwordPlaceholders[name]}
    >
      <Button
        variant="icon"
        size="icon"
        type="button"
        className="absolute right-1 text-muted-foreground"
        aria-label={`${visible ? "Hide" : "Show"} ${description}`}
        onClick={() => setVisible(!visible)}
      >
        <Icon aria-hidden="true" />
      </Button>
    </Field>
  );
}

export function Resend({ email }: { email: string }) {
  return (
    <AuthForm
      key={email}
      defaultValues={{}}
      submit="Resend verification email"
      captcha="on-submit"
      done="Check your email for a new link."
      action={async (_, options) =>
        (await auth.sendVerificationEmail({ email, callbackURL: verificationURL() }, options)).error
      }
    />
  );
}
