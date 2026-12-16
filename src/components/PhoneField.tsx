import CountrySelect from "./CountrySelect";
import { findCountry } from "../data/countries";
import { phoneRule, validateNationalPhone } from "../lib/phone";

/**
 * حقل رقم الهاتف: اختيار الدولة مع كود الاتصال، وضبط طول الرقم وعدده
 * حسب الدولة المختارة (طول الجوال الوطني المتوقع في كل بلد).
 */
export default function PhoneField({
  country,
  phone,
  onCountryChange,
  onPhoneChange,
  label = "رقم الهاتف",
  id,
}: {
  country: string;
  phone: string;
  onCountryChange: (code: string) => void;
  onPhoneChange: (digits: string) => void;
  label?: string;
  id?: string;
}) {
  const info = findCountry(country);
  const rule = phoneRule(country);
  const error = phone ? validateNationalPhone(country, phone) : "";

  return (
    <div className="phone-field">
      <span className="phone-field-label" id={id ? `${id}-label` : undefined}>
        {label}
      </span>
      <div className="phone-field-row">
        <CountrySelect value={country} onChange={onCountryChange} />
        <span className="phone-dial" dir="ltr" aria-hidden="true">
          {info?.dial ?? rule.dial}
        </span>
        <input
          inputMode="tel"
          dir="ltr"
          autoComplete="tel-national"
          aria-labelledby={id ? `${id}-label` : undefined}
          value={phone}
          maxLength={rule.length + 4}
          placeholder={rule.placeholder}
          onChange={(event) =>
            onPhoneChange(
              event.target.value.replace(/\D/g, "").slice(0, rule.length),
            )
          }
        />
      </div>
      {error ? (
        <span className="phone-error" role="alert">
          {error}
        </span>
      ) : (
        <span className="phone-hint">
          رقم {info?.ar ?? "الدولة"} يتكوّن من {rule.length} أرقام بعد كود {info?.dial ?? rule.dial}
        </span>
      )}
    </div>
  );
}
