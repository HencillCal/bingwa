import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export type SelectOption = { value: string; label: string };

type SelectProps = {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  /** Phase 23 — some dropdowns are disabled while a save is in flight. */
  disabled?: boolean;
  /** Phase 23 — "sm" for compact rows (customer status, filters). */
  size?: "md" | "sm";
};

export function Select({ value, onChange, options, placeholder = "Select", ariaLabel, className = "", disabled = false, size = "md" }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listId = useId().replace(/:/g, "");

  const selectedIndex = options.findIndex(option => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : null;

  useEffect(() => {
    if (!open) return;
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
    // Open state only: re-seeding active on every value change would fight arrow keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = (option: SelectOption) => {
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(index => (index >= last ? 0 : index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(index => (index <= 0 ? last : index - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(last);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (options[active]) choose(options[active]);
    } else if (event.key === "Escape" || event.key === "Tab") {
      setOpen(false);
    }
  };

  return <div ref={rootRef} className={`relative ${className}`}>
    <button
      ref={triggerRef}
      type="button"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-label={ariaLabel}
      onClick={() => { if (!disabled) setOpen(isOpen => !isOpen); }}
      onKeyDown={onKeyDown}
      disabled={disabled}
      className={`flex w-full items-center justify-between gap-2 rounded-xl border bg-white px-3 text-left outline-none transition ${size === "sm" ? "h-9 text-xs" : "h-11 text-sm"} ${disabled ? "cursor-not-allowed border-[#d7e3dc] bg-[#f4f8f5] text-[#8b9892]" : open ? "border-[#16a34a] ring-2 ring-[#16a34a]/15" : "border-[#d7e3dc] hover:border-[#b9d6c4]"}`}
    >
      <span className={`truncate ${selected ? "text-[#1b2a26]" : "text-[#a4afaa]"}`}>{selected?.label ?? placeholder}</span>
      <ChevronDown className={`size-4 shrink-0 transition-transform duration-150 ${open ? "rotate-180 text-[#16a34a]" : "text-[#7b8a85]"}`} />
    </button>

    {open && <div
      id={listId}
      role="listbox"
      aria-label={ariaLabel}
      aria-activedescendant={`${listId}-${active}`}
      className="absolute inset-x-0 top-[calc(100%+6px)] z-40 max-h-64 overflow-y-auto rounded-2xl border border-[#dfe9e2] bg-white p-1.5 shadow-[0_18px_40px_rgba(16,24,20,0.16)]"
    >
      {options.map((option, index) => {
        const isSelected = option.value === value;
        return <button
          key={option.value}
          id={`${listId}-${index}`}
          type="button"
          role="option"
          aria-selected={isSelected}
          tabIndex={-1}
          onPointerDown={event => event.preventDefault()}
          onMouseEnter={() => setActive(index)}
          onClick={() => choose(option)}
          className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm transition ${isSelected ? "bg-[#eaf6ef] font-semibold text-[#128a3e]" : index === active ? "bg-[#f1f6f3] text-[#1b2a26]" : "text-[#42554f]"}`}
        >
          <span className="truncate">{option.label}</span>
          {isSelected && <Check className="size-4 shrink-0 text-[#16a34a]" />}
        </button>;
      })}
    </div>}
  </div>;
}
