import type { Metadata } from "next";
import { PageHeader } from "@/components/section";

export const metadata: Metadata = { title: "Calendar" };

export default function CalendarPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Calendar" description="The calendar arrives in a later phase." />
    </div>
  );
}
