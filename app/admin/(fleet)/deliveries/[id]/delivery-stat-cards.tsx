import { Droplets, Receipt, RotateCcw, TrendingDown, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card, CardContent } from "@/components/ui/card";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { StatCard, StatIcon } from "./delivery-summary";

const ICONS: Record<StatIcon, LucideIcon> = {
  droplets: Droplets,
  receipt: Receipt,
  trendingDown: TrendingDown,
  trendingUp: TrendingUp,
  rotate: RotateCcw,
  wallet: Wallet,
};

/** The row of tiles under the header; hovering a tile shows the full figure. */
export function DeliveryStatCards({ cards, withPnl }: { cards: StatCard[]; withPnl: boolean }) {
  const colWidth = withPnl ? "lg:w-1/4 md:w-1/2" : "lg:w-1/3 md:w-1/3";
  const mdCols = withPnl ? 2 : 3;
  return (
    <TooltipProvider delayDuration={200}>
      <Card className="p-0 shadow-xs border-border/40">
        <CardContent className="flex items-center w-full lg:flex-nowrap flex-wrap px-0">
          {cards.map((item, index) => {
            const Icon = ICONS[item.icon];
            const last = index === cards.length - 1;
            return (
              <div
                key={item.title}
                className={cn(
                  "w-full border-border",
                  colWidth,
                  last ? "border-b-0" : "border-b",
                  (index + 1) % mdCols === 0 ? "md:border-e-0" : "md:border-e",
                  index >= mdCols ? "md:border-b-0" : "md:border-b",
                  "lg:border-b-0",
                  last ? "lg:border-e-0" : "lg:border-e"
                )}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="p-4 flex items-start justify-between cursor-default hover:bg-muted/30 transition-colors h-full">
                      <div className="flex flex-col gap-2">
                        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">{item.title}</p>
                        <p className={cn("text-md font-semibold text-card-foreground", item.valueColor)}>{item.value}</p>
                      </div>
                      <div className="p-2.5 rounded-full bg-muted/30 outline outline-1 outline-border/50">
                        <Icon size={14} aria-hidden="true" className={cn("text-muted-foreground", item.iconColor)} />
                      </div>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent className="font-mono text-sm tracking-tight px-3 py-1.5">{item.fullValue}</TooltipContent>
                </Tooltip>
              </div>
            );
          })}
        </CardContent>
      </Card>
    </TooltipProvider>
  );
}
