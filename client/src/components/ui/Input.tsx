import React, { forwardRef, useRef } from 'react';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  inputSize?: 'sm' | 'md';
  label?: string;
  error?: string | null;
  helperText?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ inputSize = 'md', label, error, helperText, className = '', id, style, ...props }, ref) => {
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
        {label && (
          <label
            htmlFor={inputId}
            style={{
              fontSize: '0.84rem',
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {label}
          </label>
        )}
        <input
          ref={ref}
          id={inputId}
          className={`cr-input ${inputSize === 'sm' ? 'cr-input-sm' : ''} ${className}`.trim()}
          style={{
            borderColor: error ? 'var(--color-danger-border)' : undefined,
            ...style,
          }}
          {...props}
        />
        {error && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-danger-border)', fontWeight: 600 }}>
            {error}
          </span>
        )}
        {!error && helperText && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
            {helperText}
          </span>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

export interface SearchInputProps extends InputProps {
  /** Called when the suffix clear (X) button is clicked */
  onClear?: () => void;
  /** Optional callback triggered when clearing (or changing) search text */
  onSearch?: (value: string) => void;
  /** Render the leading magnifying glass icon inside the input (default true) */
  showSearchIcon?: boolean;
  /** Optional wrapper style */
  containerStyle?: React.CSSProperties;
}

/**
 * Shared search field with a built-in prefix search icon and a suffix clear (X)
 * button inside reserved horizontal padding so typed text never overlaps either icon.
 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  (
    {
      inputSize = 'md',
      label,
      error,
      helperText,
      onClear,
      onSearch,
      showSearchIcon = true,
      containerStyle,
      className = '',
      id,
      style,
      value,
      onChange,
      ...props
    },
    ref
  ) => {
    const localRef = useRef<HTMLInputElement | null>(null);
    const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);
    const hasValue = String(value ?? '').length > 0;

    const setMergedRef = (el: HTMLInputElement | null) => {
      localRef.current = el;
      if (typeof ref === 'function') ref(el);
      else if (ref) (ref as React.MutableRefObject<HTMLInputElement | null>).current = el;
    };

    const handleClear = () => {
      if (onClear) {
        onClear();
      } else if (onChange) {
        const synthetic = {
          target: { value: '' },
          currentTarget: { value: '' },
        } as React.ChangeEvent<HTMLInputElement>;
        onChange(synthetic);
      }
      onSearch?.('');
      localRef.current?.focus();
    };

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%', ...containerStyle }}>
        {label && (
          <label
            htmlFor={inputId}
            style={{
              fontSize: '0.84rem',
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {label}
          </label>
        )}
        <div className="cr-search-input-wrap">
          {showSearchIcon && <i className="fas fa-magnifying-glass cr-search-prefix-icon" aria-hidden="true" />}
          <input
            ref={setMergedRef}
            id={inputId}
            type="text"
            value={value}
            onChange={(e) => {
              onChange?.(e);
              onSearch?.(e.target.value);
            }}
            className={`cr-input ${inputSize === 'sm' ? 'cr-input-sm' : ''} cr-search-input ${showSearchIcon ? 'cr-search-input--with-icon' : ''} ${className}`.trim()}
            style={{
              borderColor: error ? 'var(--color-danger-border)' : undefined,
              ...style,
            }}
            {...props}
          />
          {hasValue && (
            <button
              type="button"
              className="cr-search-clear-btn"
              onClick={handleClear}
              onMouseDown={(e) => e.preventDefault()}
              aria-label="Clear search"
              title="Clear search"
            >
              <i className="fas fa-xmark" aria-hidden="true" />
            </button>
          )}
        </div>
        {error && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-danger-border)', fontWeight: 600 }}>
            {error}
          </span>
        )}
        {!error && helperText && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
            {helperText}
          </span>
        )}
      </div>
    );
  }
);

SearchInput.displayName = 'SearchInput';

export interface SelectOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string | null;
  helperText?: string;
  options?: SelectOption[];
  containerStyle?: React.CSSProperties;
  placeholder?: string;
  /** Stretch to the width of the parent (the default; kept for explicit call sites). */
  fullWidth?: boolean;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, helperText, options, placeholder, fullWidth = true, children, className = '', id, style, containerStyle, value, ...props }, ref) => {
    const selectId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);
    const isUnselected = value === '' || value === undefined || value === null;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: fullWidth ? '100%' : 'auto', minWidth: 0, maxWidth: '100%', boxSizing: 'border-box', ...containerStyle }}>
        {label && (
          <label
            htmlFor={selectId}
            style={{
              fontSize: '0.84rem',
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {label}
          </label>
        )}
        <div style={{ position: 'relative', width: '100%', boxSizing: 'border-box' }}>
          <select
            ref={ref}
            id={selectId}
            value={value}
            className={`cr-select ${isUnselected ? 'cr-select-placeholder' : ''} ${className}`.trim()}
            style={{
              borderColor: error ? 'var(--color-danger-border)' : undefined,
              color: isUnselected ? 'var(--color-text-muted, #94a3b8)' : undefined,
              paddingRight: 36,
              backgroundImage: 'none',
              ...style,
            }}
            {...props}
          >
            {placeholder && (
              <option value="" disabled hidden>
                {placeholder}
              </option>
            )}
            {options
              ? options.map((opt) => (
                  <option key={opt.value} value={opt.value} disabled={opt.disabled}>
                    {opt.label}
                  </option>
                ))
              : children}
          </select>
          <div
            style={{
              position: 'absolute',
              right: 14,
              top: '50%',
              transform: 'translateY(-50%)',
              pointerEvents: 'none',
              color: isUnselected ? 'var(--color-text-muted, #94a3b8)' : '#94a3b8',
              fontSize: '0.74rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: 0.7,
            }}
            aria-hidden="true"
          >
            <i className="fas fa-chevron-down" />
          </div>
        </div>
        {error && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-danger-border)', fontWeight: 600 }}>
            {error}
          </span>
        )}
        {!error && helperText && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
            {helperText}
          </span>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string | null;
  helperText?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, helperText, className = '', id, style, ...props }, ref) => {
    const textareaId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
        {label && (
          <label
            htmlFor={textareaId}
            style={{
              fontSize: '0.84rem',
              fontWeight: 700,
              color: 'var(--color-text-primary)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={textareaId}
          className={`cr-input ${className}`.trim()}
          style={{
            borderColor: error ? 'var(--color-danger-border)' : undefined,
            minHeight: 80,
            resize: 'vertical',
            fontFamily: 'inherit',
            lineHeight: 1.5,
            ...style,
          }}
          {...props}
        />
        {error && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-danger-border)', fontWeight: 600 }}>
            {error}
          </span>
        )}
        {!error && helperText && (
          <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
            {helperText}
          </span>
        )}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';
