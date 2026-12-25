import type { Metadata } from "next";
import { Card, ItemList, PageHeader } from "@/components/section";
import { listHabits } from "@/services/habits";

export const metadata: Metadata = { title: "Habits & Journal" };

export default function HabitsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Habits & Journal" description="Your daily habits. Tracking and the journal arrive in a later phase." />
      <Card>
        <ItemList items={listHabits()} empty="No habits yet." />
      </Card>
    </div>
  );
}
