"use client";

import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { OPEN_SETTINGS_EVENT, type SettingsSection } from "@/lib/settings-modal";
import { useSheet } from "./useSheet";

// The panel is the site's biggest script (every settings section). It's only needed once the
// gear is pressed, so it loads then, not with the page.
const SettingsPanel = dynamic(() => import("./SettingsPanel"), {
  ssr: false,
  loading: () => <div className="skel" style={{ width: "min(720px, 92vw)", height: "min(70vh, 560px)", borderRadius: 16 }} />,
});

/** Settings as a pop-up over the current page; opened with openSettings(). */
export default function SettingsModal() {
  const [section, setSection] = useState<SettingsSection | null>(null);
  const pathname = usePathname();
  const close = useCallback(() => setSection(null), []);
  const { sheet, backdrop, grab, dismiss } = useSheet(close);

  useEffect(() => {
    const onOpen = (e: Event) => setSection((e as CustomEvent<SettingsSection>).detail ?? "profile");
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen);
  }, []);

  // Close when navigating away (e.g. "Manage history"), and stop the page behind from scrolling.
  useEffect(() => close(), [pathname, close]);
  useEffect(() => {
    if (!section) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [section]);

  if (!section) return null;
  return (
    <div className="smodal">
      <div ref={backdrop} className="sheet-dim" onClick={dismiss} />
      <SettingsPanel initial={section} onClose={dismiss} modal={{ sheet, grab }} />
    </div>
  );
}
