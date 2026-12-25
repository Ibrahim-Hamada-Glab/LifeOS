"use client";

import { useShell } from "@/components/shell/shell-context";
import type { AppSettings } from "@/services/settings";

type ChoiceProps<K extends "theme" | "direction"> = {
  name: K;
  legend: string;
  options: { value: AppSettings[K]; label: string }[];
};

function Choice<K extends "theme" | "direction">({ name, legend, options }: ChoiceProps<K>) {
  const { settings, saveSettings } = useShell();
  return (
    <fieldset className="flex flex-wrap items-center justify-between gap-3 py-4">
      <legend className="float-start text-sm font-medium">{legend}</legend>
      <div className="flex rounded-lg border border-line bg-bg p-1">
        {options.map(({ value, label }) => (
          <label
            key={value}
            className="cursor-pointer rounded-md px-3 py-1.5 text-sm text-muted has-checked:bg-accent has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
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
  return (
    <div className="divide-y divide-line px-1">
      <Choice
        name="theme"
        legend="Theme"
        options={[
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
        ]}
      />
      <Choice
        name="direction"
        legend="Layout direction"
        options={[
          { value: "ltr", label: "Left to right" },
          { value: "rtl", label: "Right to left" },
        ]}
      />
    </div>
  );
}
