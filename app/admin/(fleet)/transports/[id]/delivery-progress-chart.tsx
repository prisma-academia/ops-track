"use client";

import { Pie, PieChart } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";

// recharts needs the browser, so the pie is the only client part of the overview.
export function DeliveryProgressChart({ slices }: { slices: { name: string; value: number; fill: string }[] }) {
  return (
    <ChartContainer
      config={{
        distributed: { label: "Distributed", color: "var(--primary)" },
        remaining: { label: "Remaining", color: "#f59e0b" },
        shortage: { label: "Shortage", color: "#ef4444" },
      }}
      className="h-48 w-full mb-6 mx-auto flex justify-center"
    >
      <PieChart>
        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" hideLabel />} />
        <Pie
          data={slices}
          dataKey="value"
          nameKey="name"
          innerRadius={30}
          outerRadius={60}
          paddingAngle={5}
          stroke="none"
          cornerRadius={4}
        />
      </PieChart>
    </ChartContainer>
  );
}
