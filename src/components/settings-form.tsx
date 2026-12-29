"use client";

import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { LANGUAGE_NAMES, LANGUAGES } from "@/i18n/languages";
import type { AppSettings } from "@/services/settings";

type ChoiceProps<K extends "theme" | "language"> = {
  name: K;
  legend: string;
  options: { value: AppSettings[K]; label: string }[];
};

function Choice<K extends "theme" | "language">({ name, legend, options }: ChoiceProps<K>) {
  const { settings, saveSettings } = useShell();
  return (
    <fieldset className="flex flex-wrap items-center justify-between gap-3 py-4">
      <legend className="float-start text-sm font-medium">{legend}</legend>
      <div className="flex rounded-lg border border-line bg-bg p-1">
        {options.map(({ value, label }) => (
          <label
            key={value}
            className="cursor-pointer rounded-md px-3 py-1.5 text-sm text-muted has-checked:bg-accent has-checked:text-on-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-fg"
          >
            <input
              type="radio"
              name={name}
              className="sr-only"
              checked={settings[name] === value}
              onChange={() => saveSettings({ [name]: value })}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function SettingsForm() {
  const { t } = useTranslation("settings");
  return (
    <div className="divide-y divide-line px-1">
      <Choice
        name="theme"
        legend={t("appearance.theme")}
        options={[
          { value: "dark", label: t("appearance.dark") },
          { value: "light", label: t("appearance.light") },
        ]}
      />
      <Choice
        name="language"
        legend={t("appearance.language")}
        options={LANGUAGES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
      />
    </div>
  );
}
