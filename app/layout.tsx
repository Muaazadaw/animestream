import type { Metadata, Viewport } from "next";
import { Geist, Roboto } from "next/font/google";
import AppearanceClient from "@/components/AppearanceClient";
import FooterLinks from "@/components/FooterLinks";
import ImageRescue from "@/components/ImageRescue";
import SelectMenu from "@/components/SelectMenu";
import PwaClient from "@/components/PwaClient";
import Header from "@/components/Header";
import ListEditor from "@/components/ListEditor";
import SettingsModal from "@/components/SettingsModal";
import SyncClient from "@/components/SyncClient";
import { APPEARANCE_SCRIPT } from "@/lib/appearance";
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
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the saved theme/accent before the first paint, so it doesn't flash. */}
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: DEVICE_SCRIPT }} />
      </head>
      <body className={`${captionFont.variable} ${controlsFont.variable}`}>
        <SyncClient />
        <ImageRescue />
        <SelectMenu />
        <AppearanceClient />
        <PwaClient />
        <SettingsModal />
        <ListEditor />
        <Header />
        <main>{children}</main>
        <footer className="footer">
          <FooterLinks />
          <p>
            Mayoi · Anime data from <a href="https://anilist.co" target="_blank" rel="noreferrer">AniList</a>, title logos from{" "}
            <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer">TMDB</a> (this product uses the TMDB API but is
            not endorsed or certified by TMDB). This site does not host any files on its servers unless configured by the site owner.
          </p>
          <p className="footer__ver" title={`Last updated ${UPDATED}`}>
            <span>v{VERSION}</span> · {UPDATES.toLocaleString()} updates
          </p>
        </footer>
      </body>
    </html>
  );
}
