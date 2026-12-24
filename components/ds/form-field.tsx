"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * UX-002 Field (11 §5.2 "Forms", A11Y A4/A7): one label, hint and error
 * pattern for every form. It wires the control for you: `id`, `aria-describedby`
 * (hint and error), `aria-invalid` and `aria-required`, and says "required"
 * in words, not only with an asterisk. Works with any single control:
 *
 *   <FormField label="Plate number" required hint="As printed on the plate" error={errors.plate}>
 *     <Input value={plate} onChange={...} />
 *   </FormField>
 */
type ControlProps = {
  id?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  "aria-required"?: boolean | "true" | "false";
  required?: boolean;
};

export function FormField({
  label,
  hint,
  error,
  required,
  optional,
  id,
  className,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** Shown under the control and announced; also marks it invalid. */
  error?: React.ReactNode;
  required?: boolean;
  /** Say "optional" instead, on forms where most fields are required. */
  optional?: boolean;
  id?: string;
  className?: string;
  children: React.ReactElement<ControlProps>;
}) {
  const autoId = React.useId();
  const controlId = id ?? children.props.id ?? `field-${autoId}`;
  const hintId = hint ? `${controlId}-hint` : null;
  const errorId = error ? `${controlId}-error` : null;
  const describedBy = [children.props["aria-describedby"], hintId, errorId].filter(Boolean).join(" ") || undefined;

  const control = React.cloneElement(children, {
    id: controlId,
    "aria-describedby": describedBy,
    "aria-invalid": error ? true : children.props["aria-invalid"],
    "aria-required": required ? true : children.props["aria-required"],
    required: required ?? children.props.required,
  });

  return (
    <div className={cn("grid gap-1.5", className)} data-invalid={error ? "" : undefined}>
      <label htmlFor={controlId} className="text-sm font-medium leading-snug">
        {label}
        {required ? (
          <span className="ml-1 text-xs font-normal text-muted-foreground">(required)</span>
        ) : optional ? (
          <span className="ml-1 text-xs font-normal text-muted-foreground">(optional)</span>
        ) : null}
      </label>
      {control}
      {hint ? (
        <p id={hintId!} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId!} role="alert" className="text-xs font-medium text-destructive-soft-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}
