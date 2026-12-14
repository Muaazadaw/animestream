import type { Metadata, Viewport } from "next";
import { Geist, Roboto } from "next/font/google";
import FooterLinks from "@/components/FooterLinks";
import Header from "@/components/Header";
import ListEditor from "@/components/ListEditor";
import SettingsModal from "@/components/SettingsModal";
import SiteChrome from "@/components/SiteChrome";
import { APPEARANCE_SCRIPT } from "@/lib/appearance";
import { CHANGELOG } from "@/lib/changelog";
import { DEVICE_SCRIPT } from "@/lib/device";
import { UPDATED, UPDATES, VERSION } from "@/lib/version";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Mayoi", template: "%s · Mayoi" },
  description: "Mayoi — discover, track and watch anime.",
  applicationName: "Mayoi",
  // iPhone "Add to Home Screen": opens full screen with its own name and icon (app/apple-icon.png).
  appleWebApp: { capable: true, title: "Mayoi", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#111113",
  // Use the whole screen on phones with a notch / rounded corners; the layout pads itself (safe-area insets).
  viewportFit: "cover",
};

// Subtitle font (the usual fansub face); only exposed as a CSS variable.
const captionFont = Roboto({ subsets: ["latin"], weight: ["700"], variable: "--font-caption", display: "swap" });
// The watch page's controls (audio / server menus, episode buttons, toggles) use Geist, a clean variable sans.
const controlsFont = Geist({ subsets: ["latin"], variable: "--font-controls", display: "swap" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Only the newest entry is shown; passing it down keeps the whole changelog out of every page's script.
  const latest = CHANGELOG[0] ?? null;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the saved theme/accent before the first paint, so it doesn't flash. */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: DEVICE_SCRIPT }} />
      </head>
      <body className={`${captionFont.variable} ${controlsFont.variable}`}>
        <SiteChrome />
        <SettingsModal />
        <ListEditor />
        <Header />
        <main>{children}</main>
        <footer className="footer">
          <FooterLinks latest={latest} />
          <p>Copyright Mayoi. All rights reserved.</p>
          <p className="footer__credits">
            Data from <a href="https://anilist.co" target="_blank" rel="noreferrer">AniList</a> and artwork from{" "}
            <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">TMDB</a>. This product uses the TMDB API but is not
            endorsed or certified by TMDB.
          </p>
          <p className="footer__ver" title={`Last updated ${UPDATED}`}>
            <span>v{VERSION}</span> · {UPDATES.toLocaleString()} updates
          </p>
        </footer>
      </body>
    </html>
  );
}
