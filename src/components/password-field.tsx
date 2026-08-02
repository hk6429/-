"use client";

import { useState } from "react";

export function PasswordField({
  id,
  label,
  value,
  onChange,
  name,
  minLength,
  required,
  autoComplete,
  describedBy,
  invalid = false,
  error,
  errorId = `${id}-error`,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  name?: string;
  minLength?: number;
  required?: boolean;
  autoComplete?: string;
  describedBy?: string;
  invalid?: boolean;
  error?: string | null;
  errorId?: string;
}) {
  const [visible, setVisible] = useState(false);
  const descriptionIds = [describedBy, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="password-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-control">
        <input
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          value={value}
          minLength={minLength}
          required={required}
          autoComplete={autoComplete}
          aria-invalid={invalid || undefined}
          aria-describedby={descriptionIds || undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          className="password-toggle button-tertiary"
          type="button"
          aria-label={`${visible ? "隱藏" : "顯示"}${label}`}
          aria-pressed={visible}
          onClick={() => setVisible((current) => !current)}
        >
          {visible ? "隱藏" : "顯示"}
        </button>
      </div>
      {error ? (
        <p
          id={errorId}
          className="error-message"
          role="status"
          aria-live="polite"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
