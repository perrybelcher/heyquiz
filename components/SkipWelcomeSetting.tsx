import type { FormSchemaType } from "@/lib/schema";

export default function SkipWelcomeSetting({ form, onChange }: {
  form: FormSchemaType;
  onChange: (form: FormSchemaType) => void;
}) {
  return <label className="flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm">
    <input type="checkbox" className="mt-0.5 size-4 shrink-0" aria-label="Skip welcome screen"
      checked={!!form.settings.skipWelcome}
      onChange={event => onChange({ ...form, settings: { ...form.settings, skipWelcome: event.target.checked } })} />
    <span><strong>Skip welcome screen</strong>
      <span className="mt-1 block text-slate-600">Open directly on the first question. Opening the quiz counts as a start{form.settings.timerMinutes ? " and starts the timer" : ""}. Your welcome screen stays saved.</span>
    </span>
  </label>;
}
