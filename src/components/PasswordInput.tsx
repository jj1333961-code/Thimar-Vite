import { useState, type CSSProperties, type KeyboardEventHandler } from "react";
import { EyeIcon } from "./ui";

/**
 * حقل كلمة المرور مع زر «العين» لإظهار الرقم السري أو إخفائه.
 * يستخدمه كل نموذج فيه كلمة مرور: الدخول، إنشاء الحساب، طالب، تغيير الرقم.
 */
export default function PasswordInput({
  value,
  onChange,
  placeholder,
  autoComplete = "current-password",
  dir,
  style,
  id,
  name,
  disabled,
  ariaLabel,
  autoFocus,
  onKeyDown,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  dir?: "ltr" | "rtl";
  style?: CSSProperties;
  id?: string;
  name?: string;
  disabled?: boolean;
  ariaLabel?: string;
  autoFocus?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLInputElement>;
}) {
  const [shown, setShown] = useState(false);
  return (
    <span className="password-field">
      <input
        id={id}
        name={name}
        dir={dir}
        type={shown ? "text" : "password"}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        disabled={disabled}
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        style={style}
        onKeyDown={onKeyDown}
        onChange={(event) => onChange(event.target.value)}
      />
      <button
        type="button"
        className={`password-toggle${shown ? " is-shown" : ""}`}
        tabIndex={-1}
        aria-pressed={shown}
        aria-label={shown ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
        title={shown ? "إخفاء" : "إظهار"}
        disabled={disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setShown((prev) => !prev)}
      >
        <EyeIcon />
      </button>
    </span>
  );
}
