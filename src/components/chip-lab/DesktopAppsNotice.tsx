import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/utils/cn";

const WindowsMark = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
    <path d="M3 3h8.5v8.5H3zM12.5 3H21v8.5h-8.5zM3 12.5h8.5V21H3zM12.5 12.5H21V21h-8.5z" />
  </svg>
);

const AppleMark = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
    <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
  </svg>
);

const PLATFORMS: { name: string; mark: ReactNode }[] = [
  { name: "Windows", mark: <WindowsMark /> },
  { name: "macOS", mark: <AppleMark /> },
];

/**
 * Says that Windows and macOS applications are coming. Only for the two signed-out Chip Lab screens (the introduction
 * and the sign-in page), never the workspace. Plain text on purpose: there is nothing to download or open yet.
 */
export function DesktopAppsNotice({ className, large = false }: { className?: string; /** A full section of the introduction, not a note in the sign-in card. */ large?: boolean }) {
  return (
    <section aria-labelledby="desktop-apps-title" className={cn("space-y-3", className)} data-testid="desktop-apps-notice">
      <div className="space-y-1">
        <h2 id="desktop-apps-title" className={large ? "text-2xl font-bold tracking-tight" : "font-semibold tracking-tight"}>
          Chip Lab, coming to your desktop
        </h2>
        <p className={large ? "max-w-2xl text-muted-foreground" : "text-sm text-muted-foreground"}>{large ? "Take your semiconductor design experience beyond the browser. " : ""}Dedicated Semitree Chip Lab applications for Windows and macOS are coming soon.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {PLATFORMS.map((p) => (
          <li key={p.name} className={cn("flex items-center gap-3 rounded-xl border border-border bg-card", large ? "p-6" : "px-4 py-3")}>
            {p.mark}
            <div className="space-y-1">
              <p className="text-sm font-semibold leading-none">{p.name}</p>
              <Badge variant="brand" className="whitespace-nowrap">
                Coming Soon
              </Badge>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
