import type { Metadata } from "next";
import "@/app/globals.css";
import { Shell } from "../components/Shell";

export const metadata: Metadata = { title: "Semitree Chip Lab" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-background text-foreground">
        <div className="chip-lab contents">
          <Shell>{children}</Shell>
        </div>
      </body>
    </html>
  );
}
