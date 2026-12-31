import Image from "next/image";
import { cn } from "@/lib/utils";
import type { MobileModule } from "./modules";

/**
 * Replica of a home-screen tile in the mobile app. Colors are the app's own and
 * stay fixed in both themes, because the app has a single light theme.
 */
export function ModuleTile({
  module,
  waiting = 0,
  className,
}: {
  module: MobileModule;
  /** Records not synced yet. Zero shows the green "up to date" dot. */
  waiting?: number;
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl border border-[#e8eaf0] bg-white p-3.5 text-left", className)}>
      <div
        className="relative mb-3 flex size-11 items-center justify-center rounded-xl"
        style={{ backgroundColor: module.tint }}
      >
        <Image src={module.icon} alt="" width={24} height={24} />
        {waiting > 0 ? (
          <span className="absolute -top-2 -right-2 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-white bg-red-600 px-1 text-[10px] leading-none font-bold text-white">
            {waiting}
          </span>
        ) : (
          <span className="absolute -top-1 -right-1 size-3.5 rounded-full border-2 border-white bg-emerald-500" />
        )}
      </div>
      <p className="text-[13px] font-semibold text-[#000e2d]">{module.title}</p>
      <p className="mt-0.5 text-[11px] leading-tight text-[#64748b]">{module.subtitle}</p>
    </div>
  );
}
