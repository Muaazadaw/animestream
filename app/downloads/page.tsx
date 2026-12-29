import type { Metadata } from "next";
import { Suspense } from "react";
import Downloads from "./Downloads";

export const metadata: Metadata = { title: "Downloads" };

// Always the same page: what it shows is on the device. That is also what lets it open without internet (public/sw.js).
export const dynamic = "force-static";

export default function DownloadsPage() {
  return (
    <Suspense>
      <Downloads />
    </Suspense>
  );
}
