"use client";

import { useEffect, useState } from "react";
import LogoFill from "./LogoFill";

/** Where the watch page's loading logo has filled to when its data lands; the player carries on from here. */
export const SHELL_FILL = 20;

/**
 * The watch page's loading logo while the page's data is fetched: it eases towards SHELL_FILL,
 * where the player's own loading screen (finding the stream, then buffering the episode) takes over.
 */
export default function ShellFill({ logo, title }: { logo: string | null; title: string }) {
  const [fill, setFill] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setFill((p) => p + (SHELL_FILL - p) * 0.08), 200);
    return () => clearInterval(t);
  }, []);
  return <LogoFill logo={logo} title={title} progress={fill} />;
}
