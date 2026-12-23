import mark from "@/assets/usta-mark.svg";
import { cn } from "@/lib/utils";

export function UstaMark({ className }: { className?: string }) {
  return <img src={mark} alt="" aria-hidden="true" className={cn("size-9 shrink-0", className)} />;
}
