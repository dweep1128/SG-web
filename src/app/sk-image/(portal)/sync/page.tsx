import { BusySyncPanel } from "@/components/sk-image/busy-sync-panel";
import { SyncHealth } from "@/components/sk-image/sync-health";
import { EmptyState } from "@/components/ui";
import { currentRole } from "@/lib/supabase-server";

export default async function BusySyncPage() {
  if ((await currentRole()) !== "owner") return <div className="shell page"><EmptyState title="Owner only">Ask the owner to open this page.</EmptyState></div>;
  return (
    <div className="shell page">
      <div className="page__head">
        <h1 className="sk-title">BUSY sync</h1>
        <SyncHealth />
      </div>
      <BusySyncPanel />
    </div>
  );
}
