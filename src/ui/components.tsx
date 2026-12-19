import type { Child, FC, PropsWithChildren } from "hono/jsx";

/** مكوّنات الـ Design System. كله Tailwind classes، ومفيش style="" (الـ CSP بتمنعه). */

type Variant = "primary" | "secondary" | "ghost" | "danger";

const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-pill font-semibold transition-colors min-h-12 px-6 text-base disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer";

const buttonVariants: Record<Variant, string> = {
  primary: "bg-ink text-white hover:bg-ink-soft",
  secondary: "border border-ink text-ink bg-transparent hover:bg-surface-2",
  ghost: "text-ink hover:bg-surface-2",
  danger: "bg-danger text-white hover:opacity-90",
};

export const Button: FC<
  PropsWithChildren<{
    variant?: Variant;
    type?: "button" | "submit";
    name?: string;
    value?: string;
    full?: boolean;
    disabled?: boolean;
  }>
> = ({ variant = "primary", type = "button", full, children, ...rest }) => (
  <button
    type={type}
    class={`${buttonBase} ${buttonVariants[variant]} ${full ? "w-full" : ""}`}
    {...rest}
  >
    {children}
  </button>
);

export const LinkButton: FC<PropsWithChildren<{ href: string; variant?: Variant }>> = ({
  href,
  variant = "primary",
  children,
}) => (
  <a href={href} class={`${buttonBase} ${buttonVariants[variant]}`}>
    {children}
  </a>
);

export const Field: FC<{
  label: string;
  name: string;
  type?: string;
  value?: string;
  required?: boolean;
  autocomplete?: string;
  inputmode?: "numeric" | "decimal" | "email" | "text" | "tel";
  placeholder?: string;
  dirOverride?: "ltr" | "rtl";
  error?: string | undefined;
  hint?: string;
  maxlength?: number;
}> = ({ label, name, type = "text", error, hint, dirOverride, ...rest }) => {
  const id = `f-${name}`;
  return (
    <div class="flex flex-col gap-2">
      <label for={id} class="font-semibold text-sm">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        dir={dirOverride}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        class={`min-h-12 rounded-xl border bg-surface px-4 text-base outline-none focus:border-ink ${error ? "border-danger" : "border-line-strong"}`}
        {...rest}
      />
      {hint && !error ? (
        <p id={`${id}-hint`} class="text-sm text-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-err`} class="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
};

const controlClass =
  "min-h-12 rounded-xl border border-line-strong bg-surface px-4 text-base outline-none focus:border-ink";

export const SelectField: FC<{
  label: string;
  name: string;
  options: readonly { value: string; label: string }[];
  value?: string | null;
  hint?: string;
  required?: boolean;
}> = ({ label, name, options, value, hint, required }) => {
  const id = `f-${name}`;
  return (
    <div class="flex flex-col gap-2">
      <label for={id} class="text-sm font-semibold">
        {label}
      </label>
      <select id={id} name={name} required={required} class={controlClass}>
        {options.map((o) => (
          <option value={o.value} selected={o.value === (value ?? "")}>
            {o.label}
          </option>
        ))}
      </select>
      {hint ? <p class="text-sm text-muted">{hint}</p> : null}
    </div>
  );
};

export const TextAreaField: FC<{
  label: string;
  name: string;
  value?: string | null;
  rows?: number;
  hint?: string;
  dirOverride?: "ltr" | "rtl";
}> = ({ label, name, value, rows = 4, hint, dirOverride }) => {
  const id = `f-${name}`;
  return (
    <div class="flex flex-col gap-2">
      <label for={id} class="text-sm font-semibold">
        {label}
      </label>
      <textarea id={id} name={name} rows={rows} dir={dirOverride} class={`${controlClass} py-3`}>
        {value ?? ""}
      </textarea>
      {hint ? <p class="text-sm text-muted">{hint}</p> : null}
    </div>
  );
};

export const CheckboxField: FC<{
  label: string;
  name: string;
  value: string;
  checked?: boolean;
}> = ({ label, name, value, checked }) => (
  <label class="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm">
    <input type="checkbox" name={name} value={value} checked={checked} class="size-5 accent-ink" />
    {label}
  </label>
);

type Tone = "info" | "success" | "warning" | "danger";
const toneClass: Record<Tone, string> = {
  info: "bg-surface-2 text-ink",
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
};

export const Alert: FC<PropsWithChildren<{ tone?: Tone }>> = ({ tone = "info", children }) => (
  <div
    role={tone === "danger" ? "alert" : "status"}
    class={`rounded-2xl px-4 py-3 text-sm ${toneClass[tone]}`}
  >
    {children}
  </div>
);

export const Badge: FC<PropsWithChildren<{ tone?: Tone }>> = ({ tone = "info", children }) => (
  <span
    class={`inline-flex items-center rounded-pill px-3 py-1 text-xs font-semibold ${toneClass[tone]}`}
  >
    {children}
  </span>
);

export const Card: FC<PropsWithChildren<{ title?: string }>> = ({ title, children }) => (
  <section class="rounded-card border border-line bg-surface p-6">
    {title ? <h2 class="mb-4 text-lg font-bold">{title}</h2> : null}
    {children}
  </section>
);

/**
 * العملة. مؤقتاً "ر.س" / "SAR" نصاً: رمز الريال الجديد (U+20C1) هيتضاف كـ SVG من الملف الرسمي
 * للبنك المركزي (ساما) بدل ما نرسمه من الذاكرة.
 */
export const Currency: FC<{ label: string }> = ({ label }) => (
  <span class="text-[0.85em]">{label}</span>
);

export const Price: FC<{ amount: string; currency: string }> = ({ amount, currency }) => (
  <span class="inline-flex items-baseline gap-1 font-bold">
    <span dir="ltr">{amount}</span>
    <Currency label={currency} />
  </span>
);

export const Table: FC<{
  head: readonly string[];
  rows: readonly (readonly Child[])[];
  empty: string;
}> = ({ head, rows, empty }) => (
  <div class="overflow-x-auto rounded-card border border-line">
    <table class="w-full text-sm">
      <thead class="bg-surface-2 text-start">
        <tr>
          {head.map((h) => (
            <th scope="col" class="px-4 py-3 text-start font-semibold">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colspan={head.length} class="px-4 py-6 text-center text-muted">
              {empty}
            </td>
          </tr>
        ) : (
          rows.map((r) => (
            <tr class="border-t border-line">
              {r.map((cell) => (
                <td class="px-4 py-3">{cell}</td>
              ))}
            </tr>
          ))
        )}
      </tbody>
    </table>
  </div>
);
