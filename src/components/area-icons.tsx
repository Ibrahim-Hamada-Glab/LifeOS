import type { ComponentType, ReactNode, SVGProps } from "react";

/** The LifeOS symbols: heavy strokes, square ends and one round corner, on a 100 unit grid. */
type AreaIconProps = Pick<SVGProps<SVGSVGElement>, "className" | "aria-hidden"> & { "data-inbox-target"?: string };

export type AreaIcon = ComponentType<AreaIconProps>;

function areaIcon(shape: ReactNode): AreaIcon {
  return function Icon(props: AreaIconProps) {
    return (
      <svg viewBox="0 0 100 100" fill="currentColor" {...props}>
        {shape}
      </svg>
    );
  };
}

export const DashboardIcon = areaIcon(
  <path transform="translate(8 0)" d="M0 0H24V62A14 14 0 0 0 38 76H60V58H84V100H38A38 38 0 0 1 0 62Z" />,
);
export const InboxIcon = areaIcon(
  <>
    <path fill="none" stroke="currentColor" strokeWidth="20" d="M14 42V62A22 22 0 0 0 36 84H86V42" />
    <path d="M40 6H60V34H74L50 60L26 34H40Z" />
  </>,
);
export const NotesIcon = areaIcon(
  <path fillRule="evenodd" d="M8 4H92V96H46A38 38 0 0 1 8 58ZM28 24V38H72V24ZM28 52V66H72V52Z" />,
);
export const LessonsIcon = areaIcon(
  <path d="M39 4H61V60A12 12 0 0 0 73 72H78V56H100V94H73A34 34 0 0 1 50 84A34 34 0 0 1 27 94H0V56H22V72H27A12 12 0 0 0 39 60Z" />,
);
export const TasksIcon = areaIcon(
  <path fill="none" stroke="currentColor" strokeWidth="22" d="M10 50V58A20 20 0 0 0 30 78H34L92 20" />,
);
export const CalendarIcon = areaIcon(
  <path d="M6 8H94V30H6ZM6 40H30V62H6ZM38 40H62V62H38ZM70 40H94V62H70ZM38 72H62V94H38ZM30 72V94A22 22 0 0 1 6 72Z" />,
);
export const HabitsIcon = areaIcon(
  <>
    <path fill="none" stroke="currentColor" strokeWidth="22" d="M56 15H38A23 23 0 0 0 15 38V62A23 23 0 0 0 38 85H62A23 23 0 0 0 85 62V44" />
    <path d="M70 4H96V30H70Z" />
  </>,
);
export const JournalIcon = areaIcon(
  <path d="M12 58A38 38 0 0 1 88 58ZM0 70H100V92H0Z" />,
);
export const ProjectsIcon = areaIcon(
  <path d="M6 10H94V32H6ZM6 40H72V62H6ZM6 70H50V92H28A22 22 0 0 1 6 70Z" />,
);
export const InsightsIcon = areaIcon(
  <path d="M6 54H28V92A22 22 0 0 1 6 70ZM39 32H61V92H39ZM72 8H94V92H72Z" />,
);
export const ChatIcon = areaIcon(
  <path d="M6 10H94V72H48L24 94V72A18 18 0 0 1 6 54Z" />,
);

/** The journal symbol whose sun sets behind the horizon once the day is written. */
export function SunsetIcon({ set, className = "size-8" }: { set: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="currentColor" className={className} aria-hidden="true">
      {/* The inner svg cuts the sun off at the horizon. */}
      <svg width="100" height="58" viewBox="0 0 100 58">
        <path className="sun" data-set={set || undefined} d="M12 58A38 38 0 0 1 88 58Z" />
      </svg>
      <path d="M0 70H100V92H0Z" />
    </svg>
  );
}
