import { Checkbox } from "@base-ui/react/checkbox"
import { Check } from "lucide-react"

export function CheckboxField({ checked, disabled, onChange }: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return <Checkbox.Root className="base-checkbox" checked={checked} disabled={disabled} onCheckedChange={onChange}>
    <Checkbox.Indicator><Check size={13} /></Checkbox.Indicator>
  </Checkbox.Root>
}
