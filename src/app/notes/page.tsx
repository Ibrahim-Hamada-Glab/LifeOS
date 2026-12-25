import type { Metadata } from "next";
import { Card, ItemList, PageHeader } from "@/components/section";
import { listPages } from "@/services/pages";

export const metadata: Metadata = { title: "Notes" };

export default function NotesPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Notes" description="Your saved notes. The editor arrives in a later phase." />
      <Card>
        <ItemList items={listPages()} empty="No notes yet. Press Alt + N to create one." />
      </Card>
    </div>
  );
}
