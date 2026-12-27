import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/src/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-full px-2.5 py-1 text-xs leading-4 font-semibold", {
  variants: {
    variant: {
      neutral: "bg-secondary text-secondary-foreground",
      brand: "bg-brand-soft text-brand",
      success: "bg-accent text-accent-foreground",
      danger: "bg-warm text-warm-foreground",
    },
  },
  defaultVariants: {
    variant: "neutral",
  },
});

export function Badge({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
