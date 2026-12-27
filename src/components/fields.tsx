import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  type ChangeEvent,
  type ComponentProps,
  type ElementType,
  type FormEvent,
  type ReactNode,
} from "react";

type FieldProps<Tag extends "input" | "select" | "textarea"> = ComponentProps<Tag> & {
  label: ReactNode;
  labelClass?: string;
  /** Class of the box around the label and the field. */
  box?: string;
  /** Goes under the field. */
  hint?: ReactNode;
};

/** A text field shows its value without line breaks. */
const oneLine = (text: unknown) => String(text).replace(/[\r\n]/g, "");

/** A label with its input, or another control named by `as`. */
export function Field({
  as: Control = "input",
  id,
  label,
  labelClass = "",
  box,
  hint,
  className = "",
  ...rest
}: FieldProps<"input"> & { as?: ElementType }) {
  const autoId = useId();
  const control = useRef<HTMLInputElement>(null);
  // What was typed, or filled in by a password manager, before this script ran is on the page
  // but not in `value`. Without this it would be lost, or an old value saved under it.
  const takeOver = useEffectEvent(() => {
    const field = control.current!;
    if (rest.value !== undefined && oneLine(field.value) !== oneLine(rest.value)) {
      rest.onChange?.({ target: field } as ChangeEvent<HTMLInputElement>);
    }
  });
  useEffect(() => takeOver(), []);
  return (
    <div className={box}>
      <label htmlFor={id ?? autoId} className={`label ${labelClass}`}>
        {label}
      </label>
      <Control ref={control} id={id ?? autoId} className={`input ${className}`} {...rest} />
      {hint}
    </div>
  );
}

export function TextArea(props: FieldProps<"textarea">) {
  return <Field {...(props as FieldProps<"input">)} as="textarea" />;
}

export type Option = readonly [value: string, label: string];

export const options = (list: readonly Option[]) =>
  list.map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));

/**
 * `children` are extra options before the list, such as "none". Each browser pads a select its own
 * way, so it gets the height of a text field (h-10.5) and no padding above or below.
 */
export function SelectField({
  list = [],
  children,
  className = "",
  ...props
}: FieldProps<"select"> & { list?: readonly Option[] }) {
  return (
    <Field {...(props as FieldProps<"input">)} as="select" className={`h-10.5 py-0! ${className}`}>
      {children}
      {options(list)}
    </Field>
  );
}

export const accountOptions = (accounts: { id: string; name: string; currency: string }[]) =>
  accounts.map((a): Option => [a.id, `${a.name} (${a.currency})`]);

export const nameOptions = (items: { id: string; name: string }[]) =>
  items.map((i): Option => [i.id, i.name]);

type CategoryChoice = { id: string; name: string; kind: string };

/** The categories for money in or out. The `chosen` one is always there, so what is shown is what gets saved. */
export function CategoryOptions({
  categories,
  moneyIn,
  chosen,
}: {
  categories: CategoryChoice[];
  moneyIn: boolean;
  chosen: string;
}) {
  const of = (fits: (c: CategoryChoice) => boolean) => options(nameOptions(categories.filter(fits)));
  if (!moneyIn) return of((c) => c.kind !== "income" || c.id === chosen);
  return (
    <>
      {of((c) => c.kind !== "expense")}
      <optgroup label="Refund or payback (lowers spending)">{of((c) => c.kind === "expense")}</optgroup>
    </>
  );
}

/** A choice from a fixed set and its labels, in the set's order. */
export const labelOptions = <K extends string>(keys: readonly K[], labels: Record<K, string>) =>
  keys.map((key): Option => [key, labels[key]]);

/** Input props for an amount of money. */
export const DECIMAL = { type: "number", step: "0.01", inputMode: "decimal" } as const;
export const AMOUNT = { ...DECIMAL, className: "amount", placeholder: "0.00" } as const;

/** Input props for a date, within the years `validation.ts` takes. */
export const DATE = { type: "date", min: "1900-01-01", max: "2199-12-31" } as const;

/** A typed amount as a number, or null when it isn't above zero. */
export function positiveAmount(text: string): number | null {
  const amount = parseFloat(text);
  return amount > 0 ? amount : null;
}

export function FormError({ error, className = "text-sm" }: { error: string | null; className?: string }) {
  return error && <p role="alert" className={`${className} text-negative`}>{error}</p>;
}

/** A form around its fields: runs `save`, shows how it went, and has the buttons. */
export function SaveForm({
  form,
  save,
  label,
  busyLabel = "Saving…",
  saved,
  onCancel,
  disabled,
  button = "",
  errorClass = "text-sm",
  className,
  children,
  value,
  middle,
  extra,
}: {
  form: { busy: boolean; done: boolean; error: string | null };
  save: (e: FormEvent) => unknown;
  label: ReactNode;
  busyLabel?: ReactNode;
  /** What to say once it worked. */
  saved?: string;
  /** Adds a Cancel button. */
  onCancel?: () => void;
  disabled?: boolean;
  /** Class for the buttons. */
  button?: string;
  errorClass?: string;
  className?: string;
  children: ReactNode;
  /** Tells the submit button apart when `middle` has another. */
  value?: string;
  /** Goes between the buttons, and after them. */
  middle?: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <form
      // Sent before this script runs, a "dialog" form outside a dialog does nothing. Any other
      // would reload the page and lose what was typed.
      method="dialog"
      onSubmit={(e) => {
        e.preventDefault();
        void save(e);
      }}
      className={className}
    >
      {children}
      <FormError error={form.error} className={errorClass} />
      {saved && form.done && (
        <p role="status" className="text-sm text-secondary">
          {saved}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          value={value}
          disabled={form.busy || disabled}
          className={`btn-primary ${button}`}
        >
          {form.busy ? busyLabel : label}
        </button>
        {middle}
        {onCancel && (
          <button type="button" onClick={onCancel} className={`btn-ghost ${button}`}>
            Cancel
          </button>
        )}
        {extra}
      </div>
    </form>
  );
}
