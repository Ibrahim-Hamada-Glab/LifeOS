import type { Metadata } from "next";
import { PageHeader } from "@/components/section";

export const metadata: Metadata = { title: "AI Chat" };

export default function ChatPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="AI Chat" description="AI Chat is not connected yet. It arrives in a later phase." />
    </div>
  );
}
