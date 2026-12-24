import { Select } from "@base-ui/react/select"
import { ChevronDown } from "lucide-react"

export type SelectOption = { value: string, label: string, disabled?: boolean }

type Props = {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  className?: string
  "aria-label"?: string
  "aria-describedby"?: string
}

/** Shared Base UI select for the toolbar, forms and picker. */
export function SelectField({ value, options, onChange, onOpenChange, disabled, className, ...aria }: Props) {
  return <Select.Root value={value} onValueChange={next => { if (next !== null) onChange(next) }} onOpenChange={onOpenChange} disabled={disabled} items={options}>
    <Select.Trigger className={className ? `base-select ${className}` : "base-select"} {...aria}>
      <Select.Value /><Select.Icon><ChevronDown size={14} /></Select.Icon>
    </Select.Trigger>
    <Select.Portal>
      <Select.Positioner sideOffset={4} className="base-select-positioner">
        <Select.Popup className="base-select-popup">
          <Select.List>{options.map(option => <Select.Item key={option.value} value={option.value} data-value={option.value} disabled={option.disabled} className="base-select-item">
            <Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator>✓</Select.ItemIndicator>
          </Select.Item>)}</Select.List>
        </Select.Popup>
      </Select.Positioner>
    </Select.Portal>
  </Select.Root>
}
