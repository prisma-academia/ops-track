import {
  ArrowDownLeft,
  ArrowUpRight,
  BadgeDollarSign,
  CircleDot,
  Droplets,
  HandCoins,
  Package,
  Receipt,
  Truck,
  Warehouse,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { formatTransactionCategoryLabel } from "@/lib/finance/transaction-labels";

const CATEGORY_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  TRANSPORT_PAYMENT: Truck,
  CLIENT_PAYMENT: HandCoins,
  SUPPLIER_PAYMENT: Warehouse,
  PRODUCT_SUPPLY: Droplets,
  FLEET_EXPENSE: Receipt,
  EXPENSE: Receipt,
  SALARY_PAYMENT: BadgeDollarSign,
  ASSET_PURCHASE: Package,
  OTHER_INFLOW: ArrowDownLeft,
  OTHER_OUTFLOW: ArrowUpRight,
};

export function categoryIcon(category: string) {
  return CATEGORY_ICONS[category] ?? CircleDot;
}

/** Colourless outline badge with a category-specific prefix icon. */
export function PaymentCategoryBadge({
  category,
  className,
}: {
  category: string;
  className?: string;
}) {
  const Icon = categoryIcon(category);
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium text-foreground", className)}>
      <Icon className="size-3.5 text-muted-foreground" aria-hidden />
      {formatTransactionCategoryLabel(category)}
    </Badge>
  );
}
