import { RowSkeleton } from "@/components/Skeletons";

// Shown while a page without its own loading screen renders: rows of placeholder cards in the
// page's shape rather than a lone spinner.
export default function Loading() {
  return (
    <div className="container page" aria-busy="true" aria-label="Loading">
      <div className="skel skel--title" style={{ marginBottom: 8 }} />
      <RowSkeleton />
      <RowSkeleton />
    </div>
  );
}
