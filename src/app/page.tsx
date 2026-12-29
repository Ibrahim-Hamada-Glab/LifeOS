import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { greetingForHour } from "@/components/dashboard/ui-utils";
import { TaskLinksProvider } from "@/components/tasks/task-badges";
import { currentHour, dayEndsAt, todayLocal } from "@/lib/date";
import { isGuest } from "@/lib/tenant";
import { withRequestTimeZone } from "@/lib/timezone";
import { getTodayFocusMinutes } from "@/services/focus";
import { listHabitLogs, listHabits } from "@/services/habits";
import { listConnectedEvents } from "@/services/integrations/calendar-events";
import { getAdoSyncStatus, listConnectedPullRequests } from "@/services/integrations/pull-requests";
import { listTaskLinks } from "@/services/integrations/source-links";
import { listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export default async function DashboardPage() {
  return withRequestTimeZone(async () => {
    const now = new Date();
    const today = todayLocal();
    const initialGreeting = greetingForHour(currentHour(now));

    const guest = await isGuest();
    const [allTasks, allHabits, allLogs, allProjects, allPages, todayFocusMinutes, todayEvents, links, pullRequests, adoSync] =
      await Promise.all([
        listTasks(),
        listHabits(),
        listHabitLogs(),
        listProjects(),
        listPages(),
        getTodayFocusMinutes(today),
        guest ? null : listConnectedEvents(today, today),
        guest ? null : listTaskLinks(),
        guest ? null : listConnectedPullRequests(),
        guest ? null : getAdoSyncStatus(),
      ]);

    // Project only the columns needed by the Dashboard to minimize SSR serialization payload
    const tasks = allTasks.map(
      ({ id, title, status, priority, dueDate, projectId, order, recurrenceRule, recurrenceInterval, totalFocusMinutes }) => ({
        id,
        title,
        status,
        priority,
        dueDate,
        projectId,
        order,
        recurrenceRule,
        recurrenceInterval,
        totalFocusMinutes,
      }),
    );
    const habits = allHabits.map(({ id, title, icon, color }) => ({ id, title, icon, color }));
    const habitLogs = allLogs.map(({ habitId, date, completed }) => ({ habitId, date, completed }));
    const projects = allProjects.map(({ id, title, color, status, targetDate }) => ({
      id,
      title,
      color,
      status,
      targetDate,
    }));
    const notes = allPages.map(({ id, title, icon, tags, isFavorite, updatedAt }) => ({
      id,
      title,
      icon,
      tags,
      isFavorite,
      updatedAt,
    }));

    return (
      <TaskLinksProvider links={links}>
        <DashboardClient
          today={today}
          todayEndsAt={dayEndsAt(today)}
          initialNowMs={now.getTime()}
          initialGreeting={initialGreeting}
          initialTasks={tasks}
          initialHabits={habits}
          initialHabitLogs={habitLogs}
          initialProjects={projects}
          initialNotes={notes}
          todayEvents={todayEvents}
          pullRequests={pullRequests}
          adoSync={adoSync}
          initialTodayFocusMinutes={todayFocusMinutes}
        />
      </TaskLinksProvider>
    );
  });
}
