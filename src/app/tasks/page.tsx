import type { Metadata } from "next";
import { Card, ItemList, PageHeader } from "@/components/section";
import { listTasks } from "@/services/tasks";

export const metadata: Metadata = { title: "Tasks" };

export default function TasksPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Tasks" description="Your saved tasks. Boards and editing arrive in a later phase." />
      <Card>
        <ItemList items={listTasks().map((task) => ({ ...task, detail: task.dueDate }))} empty="No tasks yet. Press Alt + T to add one." />
      </Card>
    </div>
  );
}
