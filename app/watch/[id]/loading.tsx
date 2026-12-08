import WatchShell from "@/components/WatchShell";

// Shown for the instant between the click and the watch page's own shell. It has the page's
// shape (player, controls, episode list), never a lone spinner over empty space.
export default function WatchLoading() {
  return <WatchShell message="Opening the player…" />; // no title yet: the player box is empty until the page knows the show
}
