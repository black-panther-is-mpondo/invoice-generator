import { useEffect, useId, useState } from 'react';
import { useForm } from 'react-hook-form';
import type { RegisterOptions } from 'react-hook-form';

import { ConfirmAction } from '@/components/ui/ConfirmAction';
import { useRequest } from './useRequest';

export type Values = Record<string, string>;
export type Field = {
  name: string;
  label: string;
  kind?: 'area' | 'select' | 'email' | 'tel';
  options?: readonly { value: string; label: string }[];
  mode?: 'decimal' | 'numeric';
  required?: boolean;
  maxLength?: number;
  hint?: string;
  full?: boolean;
  validate?: (value: string, values: Values) => string | true;
};
export interface FormSnapshot<R> {
  version: string;
  values: Values;
  prepare(values: Values): () => Promise<R>;
}

export function FormEditor<R>({
  snapshot,
  fields,
  label,
  saved,
  onSaved,
  readOnly,
}: {
  snapshot: FormSnapshot<R>;
  fields: readonly Field[];
  label: string;
  saved?: string;
  onSaved?: (result: R) => void;
  readOnly?: boolean;
}) {
  const [baseline, setBaseline] = useState(snapshot);
  const [success, setSuccess] = useState('');
  const request = useRequest();
  const id = useId();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isDirty },
  } = useForm<Values>({
    defaultValues: baseline.values,
    values: baseline.values,
  });
  const locked = Boolean(request.pending || request.retry);
  const changed = baseline.version !== snapshot.version;
  if (changed && !isDirty && !locked) setBaseline(snapshot);

  useBeforeUnload(isDirty || locked);

  return (
    <form
      className="space-y-5"
      noValidate
      onSubmit={handleSubmit((values) => {
        if (changed || locked || readOnly) return;
        setSuccess('');
        const send = snapshot.prepare(values);
        request.submit(async () => {
          const result = await send();
          return () => {
            reset(values);
            setSuccess(saved ?? '');
            onSaved?.(result);
          };
        });
      })}
    >
      <fieldset
        disabled={locked || readOnly}
        className="grid min-w-0 gap-4 sm:grid-cols-2"
      >
        {fields.map((field) => {
          const inputId = id + field.name;
          const error = errors[field.name]?.message;
          const constraints: RegisterOptions<Values, string> = {
            validate: (value, values) => {
              if (field.required && !value.trim())
                return 'Enter ' + field.label.toLowerCase() + '.';
              if (field.maxLength && value.trim().length > field.maxLength)
                return 'Use ' + field.maxLength + ' characters or fewer.';
              return field.validate?.(value.trim(), values) ?? true;
            },
          };
          const props = {
            ...register(field.name, constraints),
            id: inputId,
            className: 'control',
            required: field.required,
            'aria-invalid': error ? true : undefined,
            'aria-describedby':
              [field.hint && inputId + '-hint', error && inputId + '-error']
                .filter(Boolean)
                .join(' ') || undefined,
          };
          return (
            <div
              key={field.name}
              className={field.full ? 'min-w-0 sm:col-span-2' : 'min-w-0'}
            >
              <label className="field-label" htmlFor={inputId}>
                {field.label}
                {!field.required && (
                  <span className="text-muted-foreground"> (optional)</span>
                )}
              </label>
              {field.kind === 'select' ? (
                <select {...props}>
                  {field.options?.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </select>
              ) : field.kind === 'area' ? (
                <textarea {...props} rows={3} />
              ) : (
                <input
                  {...props}
                  type={field.kind ?? 'text'}
                  inputMode={field.mode}
                  autoComplete="off"
                />
              )}
              {field.hint && (
                <p id={inputId + '-hint'} className="field-hint mt-1">
                  {field.hint}
                </p>
              )}
              {error && (
                <p
                  id={inputId + '-error'}
                  className="mt-1 text-destructive"
                  role="alert"
                >
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </fieldset>
      {changed && isDirty && (
        <div className="space-y-2">
          <p role="status" className="text-warning">
            A newer saved version is available. Your edits are still here.
          </p>
          <ConfirmAction
            label="Load latest version"
            title="Discard your unsaved edits?"
            disabled={locked}
            confirm={() => {
              setBaseline(snapshot);
              reset(snapshot.values);
              setSuccess('');
              request.clearError();
            }}
          >
            The form will open with the latest saved values.
          </ConfirmAction>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {!readOnly && (
          <button
            className="button"
            disabled={locked || changed || (!isDirty && Boolean(success))}
            type="submit"
          >
            {request.pending ? 'Saving…' : label}
          </button>
        )}
        {request.retry && (
          <button
            className="button button-secondary"
            type="button"
            onClick={request.retry}
          >
            Retry same request
          </button>
        )}
        {success && !isDirty && (
          <p role="status" className="text-success">
            {success}
          </p>
        )}
      </div>
      {request.error && (
        <p role="alert" className="text-destructive">
          {request.error}
        </p>
      )}
    </form>
  );
}

export function useBeforeUnload(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const confirm = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', confirm);
    return () => window.removeEventListener('beforeunload', confirm);
  }, [dirty]);
}
